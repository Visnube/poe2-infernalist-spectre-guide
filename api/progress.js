import { get, put } from "@vercel/blob";

const BLOB_PATH = "tenuun/progress.json";
const MAX_BYTES = 64 * 1024;
const NO_CACHE_HEADERS = { "Cache-Control": "no-store, max-age=0" };

async function readCloudProgress() {
  try {
    const result = await get(BLOB_PATH, {
      access: "private",
      useCache: false,
    });
    if (!result || result.statusCode === 404) {
      return null;
    }
    const parsed = await new Response(result.stream).json();
    if (!parsed || typeof parsed !== "object") {
      return null;
    }
    return {
      state: parsed.state ?? null,
      updatedAt: Number(parsed.updatedAt) || 0,
    };
  } catch (err) {
    if (
      err?.name === "BlobNotFoundError" ||
      err?.status === 404 ||
      /not found/i.test(String(err?.message))
    ) {
      return null;
    }
    throw err;
  }
}

export async function GET() {
  try {
    const data = await readCloudProgress();
    if (!data) {
      return Response.json(
        { state: null, updatedAt: 0 },
        { status: 200, headers: NO_CACHE_HEADERS }
      );
    }
    return Response.json(
      {
        state: data.state ?? null,
        updatedAt: Number(data.updatedAt) || 0,
      },
      { status: 200, headers: NO_CACHE_HEADERS }
    );
  } catch (err) {
    console.error("[api/progress] GET failed:", err);
    return Response.json(
      { error: "Cloud sync read failed" },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}

export async function PUT(request) {
  try {
    const raw = await request.text();
    if (Buffer.byteLength(raw, "utf8") > MAX_BYTES) {
      return Response.json(
        { error: "Payload too large" },
        { status: 413, headers: NO_CACHE_HEADERS }
      );
    }

    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return Response.json(
        { error: "Invalid JSON" },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const { state, updatedAt, baseUpdatedAt, force } = body || {};
    if (
      !state ||
      typeof state !== "object" ||
      Array.isArray(state) ||
      !state.calc ||
      typeof state.calc !== "object"
    ) {
      return Response.json(
        { error: "Invalid state payload" },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const existing = await readCloudProgress();
    const incomingTs = Number(updatedAt) || 0;
    const baseTs = Number(baseUpdatedAt) || 0;

    if (
      !force &&
      existing &&
      Number(existing.updatedAt) > incomingTs &&
      Number(existing.updatedAt) !== baseTs
    ) {
      return Response.json(
        {
          conflict: true,
          state: existing.state,
          updatedAt: existing.updatedAt,
        },
        { status: 409, headers: NO_CACHE_HEADERS }
      );
    }

    const savedAt = Math.max(Date.now(), incomingTs);
    await put(
      BLOB_PATH,
      JSON.stringify({ version: 1, updatedAt: savedAt, state }),
      {
        access: "private",
        contentType: "application/json",
        addRandomSuffix: false,
        allowOverwrite: true,
        cacheControlMaxAge: 0,
      }
    );

    return Response.json(
      { ok: true, updatedAt: savedAt },
      { status: 200, headers: NO_CACHE_HEADERS }
    );
  } catch (err) {
    console.error("[api/progress] PUT failed:", err);
    return Response.json(
      { error: "Cloud sync write failed" },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
