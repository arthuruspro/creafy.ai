import { NextRequest, NextResponse } from "next/server";

/*
  Upload URL — URL assinada pra upload direto no bucket privado creafy-uploads.

  POST /api/upload-url
  Authorization: Bearer <supabase_jwt>
  Body: { kind: "video" | "face_image" | "character_image" | "person_image" | "product_image" | "audio", contentType, fileSize, filename? }

  Retorna { path, signedUrl, token }. O browser envia o arquivo com PUT no signedUrl.

  Env vars: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
*/

const SUPABASE_URL = (process.env.SUPABASE_URL || "").trim();
const SUPABASE_SERVICE_KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();

const BUCKET = "creafy-uploads";
const MAX_VIDEO_BYTES = 100 * 1024 * 1024;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_AUDIO_BYTES = 20 * 1024 * 1024;

const VIDEO_EXTENSIONS: Record<string, string> = {
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
};

const IMAGE_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

const AUDIO_EXTENSIONS: Record<string, string> = {
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/mp4": "m4a",
  "audio/x-m4a": "m4a",
  "audio/ogg": "ogg",
};

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "https://app.creafy.ai",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 200, headers: CORS_HEADERS });
}

function jsonResponse(data: any, status: number = 200) {
  return NextResponse.json(data, { status, headers: CORS_HEADERS });
}

function storageHeaders(): Record<string, string> {
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
    apikey: SUPABASE_SERVICE_KEY,
  };
}

function normalizeContentType(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.split(";")[0].trim().toLowerCase();
}

function resolveStorageUrl(relativeOrAbsolute: string): string {
  const value = relativeOrAbsolute.replace(/\s+/g, "");
  if (/^https?:\/\//i.test(value)) return value;
  const base = `${SUPABASE_URL.trim().replace(/\/+$/, "")}/storage/v1`;
  if (value.startsWith("/")) return `${base}${value}`;
  return `${base}/${value}`;
}

function tokenFromSignedUrl(signedUrl: string): string {
  try {
    return new URL(signedUrl).searchParams.get("token") || "";
  } catch {
    return "";
  }
}

export async function POST(req: NextRequest) {
  try {
    if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
      console.error("Missing env vars for upload-url");
      return jsonResponse({ error: "Server error" }, 500);
    }

    const authHeader = req.headers.get("authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return jsonResponse({ error: "Unauthorized" }, 401);
    }
    const token = authHeader.split(" ")[1];

    const userRes = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { Authorization: `Bearer ${token}`, apikey: SUPABASE_SERVICE_KEY },
    });
    if (!userRes.ok) {
      return jsonResponse({ error: "Invalid token" }, 401);
    }
    const user = await userRes.json();
    const userId = user?.id;
    if (typeof userId !== "string" || !userId || userId.includes("/") || userId.includes("..")) {
      return jsonResponse({ error: "Invalid token" }, 401);
    }

    let body: any;
    try {
      body = await req.json();
    } catch {
      return jsonResponse({ error: "Invalid JSON" }, 400);
    }

    const kind = body?.kind;
    const contentType = normalizeContentType(body?.contentType);
    const fileSize = body?.fileSize;

    if (
      kind !== "video" &&
      kind !== "face_image" &&
      kind !== "character_image" &&
      kind !== "person_image" &&
      kind !== "product_image" &&
      kind !== "audio"
    ) {
      return jsonResponse(
        { error: "kind must be video, face_image, character_image, person_image, product_image, or audio" },
        400,
      );
    }
    if (!contentType) {
      return jsonResponse({ error: "contentType is required" }, 400);
    }
    if (typeof fileSize !== "number" || !Number.isFinite(fileSize) || fileSize <= 0) {
      return jsonResponse({ error: "fileSize must be greater than 0" }, 400);
    }

    const isVideo = kind === "video";
    const isAudio = kind === "audio";
    const extension = isVideo
      ? VIDEO_EXTENSIONS[contentType]
      : isAudio
        ? AUDIO_EXTENSIONS[contentType]
        : IMAGE_EXTENSIONS[contentType];
    if (!extension) {
      return jsonResponse({ error: "Unsupported content type" }, 400);
    }

    const maxBytes = isVideo ? MAX_VIDEO_BYTES : isAudio ? MAX_AUDIO_BYTES : MAX_IMAGE_BYTES;
    if (fileSize > maxBytes) {
      const limitLabel = isVideo ? "100 MB" : isAudio ? "20 MB" : "10 MB";
      return jsonResponse({ error: `File must be ${limitLabel} or smaller` }, 400);
    }

    const path = `${userId}/${kind}-${crypto.randomUUID()}.${extension}`;
    const encodedPath = path.split("/").map((segment) => encodeURIComponent(segment)).join("/");

    const signRes = await fetch(
      `${SUPABASE_URL}/storage/v1/object/upload/sign/${BUCKET}/${encodedPath}`,
      {
        method: "POST",
        headers: storageHeaders(),
        body: JSON.stringify({}),
      }
    );
    const signData = await signRes.json().catch(() => null);
    const relativeUrl = typeof signData?.url === "string" ? signData.url : "";
    if (!signRes.ok || !relativeUrl) {
      console.error("Signed upload URL failed:", signRes.status);
      return jsonResponse({ error: "Could not create upload URL" }, 500);
    }

    const signedUrl = resolveStorageUrl(relativeUrl);
    const uploadToken =
      typeof signData?.token === "string" && signData.token
        ? signData.token
        : tokenFromSignedUrl(signedUrl);
    if (!uploadToken) {
      console.error("Signed upload URL missing token");
      return jsonResponse({ error: "Could not create upload URL" }, 500);
    }

    return jsonResponse({ path, signedUrl, token: uploadToken });
  } catch (error) {
    console.error("upload-url error:", error);
    return jsonResponse({ error: "Server error" }, 500);
  }
}
