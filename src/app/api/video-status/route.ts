import { readFile, unlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { failVideoAndRefundCredits } from "../../../lib/credit-ledger";
import { TALKING_PHOTO_USD_PER_SECOND } from "../../../lib/credits";
import { extractAudioMp3 } from "../../../lib/ffmpeg-media";
import { isUltraQuality } from "../../../lib/generation-quality";
import { advanceVoiceSwap, type PolledJob } from "../../../lib/voice-swap-pipeline";
import { submitWaveSpeedJob, wavespeedErrorMessage } from "../../../lib/wavespeed";

/*
  Video Status — polls o provider do vídeo e atualiza Supabase.
  Quando o job vira failed, devolve credits_charged uma única vez.

  GET /api/video-status?video_id=xxx
  Authorization: Bearer <user_token>

  HeyGen (provider diferente de wavespeed):
  1. Valida auth + ownership
  2. Se video ja ta ready/failed → retorna direto
  3. Se processing → chama HeyGen GET /v3/videos/{id}
  4. Se completed → atualiza Supabase (status: ready, video_url, thumbnail_url, duration_seconds, estimated_cost_usd)
  5. Se failed → atualiza Supabase (status: failed, error_message)

  WaveSpeed (provider wavespeed, status processing):
  Face swap and body swap both poll GET /api/v3/predictions/{id}/result.
  completed/succeeded → status completed, video_url, face_swapped_video_url
  failed (e cancelled/timeout/deleted) → status failed, refund único de credits_charged

  Face swap e body swap com voice_swap_enabled:
  face_swapping | body_swapping → extrai o áudio, envia ao elevenlabs/voice-changer, vira voice_swapping
  voice_swapping → envia o vídeo trocado e o áudio novo ao wavespeed-ai/latentsync, vira lip_syncing
  lip_syncing → o output do LatentSync já tem a voz nova e é o vídeo final (sem mux)
  Um poll concorrente perde o update condicional de pipeline_stage e não envia de novo.
  Sem voice_swap_enabled, face swap e body swap completam no primeiro resultado da WaveSpeed.

  Product Ad (type product_ad) é um pipeline de duas etapas e é tratado antes do
  provider, porque a etapa 2 troca provider pra heygen:
  generating_composite → poll WaveSpeed. Ao completar, um PATCH condicional
  (pipeline_stage = generating_composite → submitting_video) garante um único
  POST HeyGen /v3/videos type image. generating_video → poll HeyGen.
  Falha em qualquer etapa devolve credits_charged uma vez.

  Env vars: HEYGEN_API_KEY, WAVESPEED_API_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
*/

const HEYGEN_API_KEY = process.env.HEYGEN_API_KEY || "";
const WAVESPEED_API_KEY = (process.env.WAVESPEED_API_KEY || "").trim();
const SUPABASE_URL = (process.env.SUPABASE_URL || "").trim();
const SUPABASE_SERVICE_KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();

export const runtime = "nodejs";
export const maxDuration = 300;

const BUCKET = "creafy-uploads";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "https://app.creafy.ai",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 200, headers: CORS_HEADERS });
}

function jsonResponse(data: any, status: number = 200) {
  return NextResponse.json(data, { status, headers: CORS_HEADERS });
}

async function supabaseFetch(path: string, options: RequestInit = {}) {
  return fetch(`${SUPABASE_URL}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
      apikey: SUPABASE_SERVICE_KEY,
      ...(options.headers as Record<string, string> || {}),
    },
  });
}

function readWaveSpeedTask(body: any): any {
  if (body?.data && typeof body.data === "object" && !Array.isArray(body.data)) {
    return body.data;
  }
  return body && typeof body === "object" ? body : {};
}

function readOutputUrl(task: any, body: any): string {
  const pools = [task?.outputs, body?.data?.outputs, body?.outputs];
  for (const outputs of pools) {
    if (!Array.isArray(outputs) || outputs.length === 0) continue;
    const first = outputs[0];
    if (typeof first === "string" && first.trim()) return first.trim();
    if (first && typeof first === "object") {
      const url = first.url || first.video_url || first.video;
      if (typeof url === "string" && url.trim()) return url.trim();
    }
  }
  return "";
}

function readWaveSpeedError(task: any, status: string, product: string): string {
  const error = task?.error;
  if (typeof error === "string" && error.trim()) return error.trim().slice(0, 1000);
  if (error && typeof error === "object") {
    if (typeof error.message === "string" && error.message.trim()) {
      return error.message.trim().slice(0, 1000);
    }
    try {
      return JSON.stringify(error).slice(0, 1000);
    } catch {
      return status;
    }
  }
  if (status === "failed") return `${product} failed`;
  return `${product} ${status}`;
}

async function updateVideo(videoId: string, fields: Record<string, unknown>) {
  const patchRes = await supabaseFetch(`/rest/v1/videos?id=eq.${encodeURIComponent(videoId)}`, {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify(fields),
  });
  if (!patchRes.ok) {
    console.error("Failed to update video:", videoId, patchRes.status);
  }
  return patchRes.ok;
}

function needsCreditRefund(video: any): boolean {
  const charged = Number(video?.credits_charged);
  return video?.credits_refunded !== true && Number.isFinite(charged) && charged > 0;
}

// Already-failed rows can still owe a refund if the previous attempt crashed after the status write.
async function refundSettledFailure(videoId: string, video: any) {
  if (video?.status !== "failed" || !needsCreditRefund(video)) return;
  const fields: Record<string, unknown> = { status: "failed" };
  if (typeof video.error_message === "string" && video.error_message) fields.error_message = video.error_message;
  if (typeof video.pipeline_stage === "string" && video.pipeline_stage) fields.pipeline_stage = video.pipeline_stage;
  await failVideoAndRefundCredits(supabaseFetch, videoId, fields);
}

// Terminal WaveSpeed failures besides `failed`. Stop polling; deletion and timeout do not recover.
const WAVESPEED_FAILURE_STATUSES = new Set(["failed", "cancelled", "canceled", "timeout", "deleted"]);

function encodedObjectPath(objectPath: string): string {
  return objectPath.split("/").map((segment) => encodeURIComponent(segment)).join("/");
}

function resolveStorageUrl(relativeOrAbsolute: string): string {
  const value = relativeOrAbsolute.replace(/\s+/g, "");
  if (/^https?:\/\//i.test(value)) return value;
  const base = `${SUPABASE_URL.trim().replace(/\/+$/, "")}/storage/v1`;
  if (value.startsWith("/")) return `${base}${value}`;
  return `${base}/${value}`;
}

async function createSignedReadUrl(objectPath: string, expiresIn: number): Promise<string | null> {
  const signRes = await fetch(
    `${SUPABASE_URL}/storage/v1/object/sign/${BUCKET}/${encodedObjectPath(objectPath)}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
        apikey: SUPABASE_SERVICE_KEY,
      },
      body: JSON.stringify({ expiresIn }),
    },
  );
  const signData = await signRes.json().catch(() => null);
  const relative = signData?.signedURL || signData?.signedUrl;
  if (!signRes.ok || typeof relative !== "string" || !relative) return null;
  return resolveStorageUrl(relative);
}

async function uploadObject(localPath: string, objectPath: string, contentType: string): Promise<string> {
  const bytes = await readFile(localPath);
  const uploadRes = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}/${encodedObjectPath(objectPath)}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
      apikey: SUPABASE_SERVICE_KEY,
      "Content-Type": contentType,
      "x-upsert": "true",
    },
    body: bytes,
  });
  if (!uploadRes.ok) {
    console.error("Storage upload failed:", uploadRes.status);
    throw new Error("Storage upload failed");
  }
  const ttl = contentType.startsWith("video/") ? 60 * 60 * 24 * 365 : 6 * 60 * 60;
  const signed = await createSignedReadUrl(objectPath, ttl);
  if (!signed) throw new Error("Could not sign uploaded file");
  return signed;
}

async function pollWaveSpeedJob(jobId: string, product: string): Promise<PolledJob> {
  const resultRes = await fetch(
    `https://api.wavespeed.ai/api/v3/predictions/${encodeURIComponent(jobId)}/result`,
    {
      headers: { Authorization: `Bearer ${WAVESPEED_API_KEY}` },
      cache: "no-store",
    },
  );
  if (!resultRes.ok) {
    console.error("WaveSpeed status check failed:", resultRes.status);
    return { ok: false, status: "", outputUrl: "", errorMessage: "" };
  }
  const body = await resultRes.json().catch(() => null);
  const task = readWaveSpeedTask(body);
  const status = typeof task?.status === "string" ? task.status.toLowerCase() : "";
  return {
    ok: true,
    status,
    outputUrl: readOutputUrl(task, body),
    errorMessage: readWaveSpeedError(task, status, product),
  };
}

function readPredictionId(body: any): string {
  const id = body?.data?.id ?? body?.id;
  return typeof id === "string" ? id.trim() : "";
}

async function submitVoiceChanger(audioUrl: string, voiceId: string): Promise<{ ok: boolean; jobId: string }> {
  const res = await fetch("https://api.wavespeed.ai/api/v3/elevenlabs/voice-changer", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${WAVESPEED_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ audio: audioUrl, voice_id: voiceId }),
  });
  const data = await res.json().catch(() => null);
  const jobId = readPredictionId(data);
  if (!res.ok || !jobId) {
    console.error("WaveSpeed voice changer failed:", data?.message || data?.error || res.status);
    return { ok: false, jobId: "" };
  }
  return { ok: true, jobId };
}

async function submitLipSync(videoUrl: string, audioUrl: string): Promise<{ ok: boolean; jobId: string }> {
  const res = await fetch("https://api.wavespeed.ai/api/v3/wavespeed-ai/latentsync", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${WAVESPEED_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ video: videoUrl, audio: audioUrl }),
  });
  const data = await res.json().catch(() => null);
  const jobId = readPredictionId(data);
  if (!res.ok || !jobId) {
    console.error("WaveSpeed lip sync failed:", data?.message || data?.error || res.status);
    return { ok: false, jobId: "" };
  }
  return { ok: true, jobId };
}

async function handleVoiceSwap(videoId: string, video: any) {
  if (video.status !== "processing") {
    await refundSettledFailure(videoId, video);
    return jsonResponse({
      status: video.status,
      video_url: video.video_url,
      pipeline_stage: video.pipeline_stage,
      ...(video.status === "failed" ? { error_message: video.error_message } : {}),
    });
  }

  if (!WAVESPEED_API_KEY) {
    console.error("Missing WAVESPEED_API_KEY for video-status");
    return jsonResponse({ error: "Server error" }, 500);
  }

  const result = await advanceVoiceSwap(videoId, video, {
    supabaseFetch,
    pollJob: pollWaveSpeedJob,
    signedReadUrl: (objectPath) => createSignedReadUrl(objectPath, 60 * 60),
    extractAudio: extractAudioMp3,
    uploadObject,
    submitVoiceChanger,
    submitLipSync,
    tmpPath: (name) => path.join(os.tmpdir(), name.replace(/[^a-zA-Z0-9._-]/g, "").slice(0, 120)),
    cleanup: async (paths) => {
      await Promise.all(paths.map((file) => unlink(file).catch(() => undefined)));
    },
  });
  return jsonResponse(result.body, result.statusCode);
}

function isHttpsUrl(value: string): boolean {
  if (!value || /\s/.test(value)) return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function rowsFrom(body: unknown): any[] {
  if (Array.isArray(body)) {
    return body.filter((row) => row && typeof row === "object" && typeof row.id === "string");
  }
  if (body && typeof body === "object" && typeof (body as any).id === "string") return [body];
  return [];
}

function productAdProcessing(stage: string, thumbnailUrl?: string | null) {
  return jsonResponse({
    status: "processing",
    pipeline_stage: stage,
    ...(thumbnailUrl ? { thumbnail_url: thumbnailUrl } : {}),
  });
}

async function claimProductAdComposite(videoId: string, compositeImageUrl: string): Promise<"claimed" | "lost" | "error"> {
  const patchRes = await supabaseFetch(
    `/rest/v1/videos?id=eq.${encodeURIComponent(videoId)}&pipeline_stage=eq.generating_composite`,
    {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({
        pipeline_stage: "submitting_video",
        thumbnail_url: compositeImageUrl,
        face_swapped_video_url: compositeImageUrl,
      }),
    },
  );
  if (!patchRes.ok) {
    console.error("Failed to claim product ad composite:", videoId, patchRes.status);
    return "error";
  }
  const rows = rowsFrom(await patchRes.json().catch(() => null));
  return rows.length > 0 ? "claimed" : "lost";
}

async function failProductAd(videoId: string, errorMsg: string, fallbackStage: string) {
  const saved = await failVideoAndRefundCredits(supabaseFetch, videoId, {
    status: "failed",
    pipeline_stage: "failed",
    error_message: errorMsg,
  });
  if (!saved) return productAdProcessing(fallbackStage);
  return jsonResponse({ status: "failed", error_message: errorMsg });
}

async function claimProductAdStage(videoId: string, fromStage: string, compositeImageUrl: string, nextStage: string): Promise<"claimed" | "lost" | "error"> {
  const patchRes = await supabaseFetch(
    `/rest/v1/videos?id=eq.${encodeURIComponent(videoId)}&pipeline_stage=eq.${encodeURIComponent(fromStage)}`,
    {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({
        pipeline_stage: nextStage,
        thumbnail_url: compositeImageUrl,
        face_swapped_video_url: compositeImageUrl,
      }),
    },
  );
  if (!patchRes.ok) {
    console.error("Failed to claim product ad stage:", videoId, patchRes.status);
    return "error";
  }
  const rows = rowsFrom(await patchRes.json().catch(() => null));
  return rows.length > 0 ? "claimed" : "lost";
}

function productAdMusePrompt(script: string): string {
  const spoken = script.replace(/"/g, "'");
  return `Photorealistic UGC video, vertical 9:16. The person in the image presents the product to the camera, casual smartphone framing, natural lighting. They look at the camera and say: "${spoken}"`;
}

async function submitProductAdMuse(videoId: string, video: any, compositeImageUrl: string) {
  const script = typeof video.script === "string" ? video.script.trim() : "";
  const duration = typeof video.duration_seconds === "number" ? video.duration_seconds : 4;
  if (!script || !isHttpsUrl(compositeImageUrl)) {
    return failProductAd(videoId, "Product ad could not start the talking video", "submitting_muse_video");
  }
  if (!WAVESPEED_API_KEY) {
    console.error("Missing WAVESPEED_API_KEY for product ad ultra");
    return jsonResponse({ error: "Server error" }, 500);
  }

  const submitted = await submitWaveSpeedJob(WAVESPEED_API_KEY, "meta/muse-video-2/image-to-video", {
    image: compositeImageUrl,
    prompt: productAdMusePrompt(script),
    duration: Math.min(30, Math.max(4, Math.ceil(duration))),
    aspect_ratio: "9:16",
  });
  if (!submitted.ok) {
    const errorMsg = wavespeedErrorMessage(submitted.body, submitted.status) || "Product ad video submit failed";
    console.error("WaveSpeed product ad ultra submit failed:", errorMsg);
    return failProductAd(videoId, errorMsg, "submitting_muse_video");
  }

  let saved = false;
  for (let attempt = 0; attempt < 2 && !saved; attempt++) {
    const patchRes = await supabaseFetch(
      `/rest/v1/videos?id=eq.${encodeURIComponent(videoId)}&pipeline_stage=eq.submitting_muse_video`,
      {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({
          provider: "wavespeed",
          provider_job_id: submitted.jobId,
          pipeline_stage: "generating_video",
        }),
      },
    );
    saved = patchRes.ok && rowsFrom(await patchRes.json().catch(() => null)).length > 0;
  }
  if (!saved) {
    console.error(`WaveSpeed product ad ${submitted.jobId} was created but the video row was not updated`, videoId);
    return productAdProcessing("submitting_muse_video", compositeImageUrl);
  }

  return jsonResponse({
    status: "processing",
    pipeline_stage: "generating_video",
    thumbnail_url: compositeImageUrl,
  });
}

async function submitProductAdHeyGen(videoId: string, video: any, compositeImageUrl: string) {
  const script = typeof video.script === "string" ? video.script.trim() : "";
  const voiceId = typeof video.provider_voice_id === "string" ? video.provider_voice_id.trim() : "";
  if (!script || !voiceId || !isHttpsUrl(compositeImageUrl)) {
    return failProductAd(videoId, "Product ad could not start the talking video", "submitting_video");
  }

  let heygenRes: Response;
  try {
    heygenRes = await fetch("https://api.heygen.com/v3/videos", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Api-Key": HEYGEN_API_KEY,
      },
      cache: "no-store",
      body: JSON.stringify({
        type: "image",
        image: { type: "url", url: compositeImageUrl },
        script,
        voice_id: voiceId,
        resolution: "1080p",
        aspect_ratio: "9:16",
        engine: { type: "heygen-avatar-6-turbo" },
      }),
    });
  } catch (error) {
    console.error("HeyGen product ad submit threw:", error);
    return failProductAd(videoId, "Product ad video submit failed", "submitting_video");
  }

  const heygenData = await heygenRes.json().catch(() => null);
  const heygenVideoId = typeof heygenData?.data?.video_id === "string" ? heygenData.data.video_id.trim() : "";
  if (!heygenRes.ok || heygenData?.error || !heygenVideoId) {
    const raw =
      heygenData?.error?.message ||
      heygenData?.error ||
      heygenData?.message ||
      "Product ad video submit failed";
    const errorMsg = String(typeof raw === "string" ? raw : JSON.stringify(raw)).slice(0, 1000);
    console.error("HeyGen product ad submit failed:", errorMsg);
    return failProductAd(videoId, errorMsg, "submitting_video");
  }

  let saved = false;
  for (let attempt = 0; attempt < 2 && !saved; attempt++) {
    const patchRes = await supabaseFetch(
      `/rest/v1/videos?id=eq.${encodeURIComponent(videoId)}&pipeline_stage=eq.submitting_video`,
      {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({
          provider: "heygen",
          provider_job_id: heygenVideoId,
          pipeline_stage: "generating_video",
        }),
      },
    );
    saved = patchRes.ok && rowsFrom(await patchRes.json().catch(() => null)).length > 0;
  }
  if (!saved) {
    console.error(`HeyGen product ad ${heygenVideoId} was created but the video row was not updated`, videoId);
    return productAdProcessing("submitting_video", compositeImageUrl);
  }

  return jsonResponse({
    status: "processing",
    pipeline_stage: "generating_video",
    thumbnail_url: compositeImageUrl,
  });
}

async function pollProductAdComposite(videoId: string, video: any) {
  if (!video.provider_job_id) {
    return productAdProcessing("generating_composite");
  }
  if (!WAVESPEED_API_KEY) {
    console.error("Missing WAVESPEED_API_KEY for product ad");
    return jsonResponse({ error: "Server error" }, 500);
  }

  const resultRes = await fetch(
    `https://api.wavespeed.ai/api/v3/predictions/${encodeURIComponent(video.provider_job_id)}/result`,
    {
      headers: { Authorization: `Bearer ${WAVESPEED_API_KEY}` },
      cache: "no-store",
    },
  );
  if (!resultRes.ok) {
    console.error("WaveSpeed product ad status check failed:", resultRes.status);
    return productAdProcessing("generating_composite");
  }

  const body = await resultRes.json().catch(() => null);
  const task = readWaveSpeedTask(body);
  const wavespeedStatus = typeof task?.status === "string" ? task.status.toLowerCase() : "";

  if (wavespeedStatus === "completed" || wavespeedStatus === "succeeded") {
    const compositeImageUrl = readOutputUrl(task, body);
    if (!compositeImageUrl) {
      console.error(`WaveSpeed job ${video.provider_job_id} completed without an output URL`);
      return failProductAd(videoId, "Product ad completed without an output URL", "generating_composite");
    }
    if (!HEYGEN_API_KEY) {
      console.error("Missing HEYGEN_API_KEY for product ad");
      return jsonResponse({ error: "Server error" }, 500);
    }
    if (isUltraQuality(video.quality)) {
      const claim = await claimProductAdStage(videoId, "generating_composite", compositeImageUrl, "submitting_muse_video");
      if (claim !== "claimed") {
        return productAdProcessing(claim === "lost" ? "submitting_muse_video" : "generating_composite", compositeImageUrl);
      }
      return submitProductAdMuse(videoId, video, compositeImageUrl);
    }
    const claim = await claimProductAdComposite(videoId, compositeImageUrl);
    if (claim !== "claimed") {
      return productAdProcessing(claim === "lost" ? "submitting_video" : "generating_composite", compositeImageUrl);
    }
    return submitProductAdHeyGen(videoId, video, compositeImageUrl);
  }

  if (WAVESPEED_FAILURE_STATUSES.has(wavespeedStatus)) {
    const errorMsg = readWaveSpeedError(task, wavespeedStatus, "Product ad");
    console.log(`Product ad ${videoId} composite failed: ${errorMsg}`);
    return failProductAd(videoId, errorMsg, "generating_composite");
  }

  return productAdProcessing("generating_composite");
}

async function pollProductAdHeyGen(videoId: string, video: any) {
  const thumbnailUrl = typeof video.thumbnail_url === "string" ? video.thumbnail_url : null;
  if (!video.provider_job_id) {
    return productAdProcessing("generating_video", thumbnailUrl);
  }
  if (!HEYGEN_API_KEY) {
    console.error("Missing HEYGEN_API_KEY for product ad");
    return jsonResponse({ error: "Server error" }, 500);
  }

  const heygenRes = await fetch(
    `https://api.heygen.com/v3/videos/${encodeURIComponent(video.provider_job_id)}`,
    { headers: { "X-Api-Key": HEYGEN_API_KEY }, cache: "no-store" },
  );
  if (!heygenRes.ok) {
    console.error("HeyGen product ad status check failed:", heygenRes.status);
    return productAdProcessing("generating_video", thumbnailUrl);
  }

  const heygenData = await heygenRes.json().catch(() => null);
  const data = heygenData?.data;
  const heygenStatus = data?.status;

  if (heygenStatus === "completed") {
    const videoUrl = typeof data.video_url === "string" ? data.video_url.trim() : "";
    if (!videoUrl) {
      return failProductAd(videoId, "Product ad completed without a video URL", "generating_video");
    }
    const saved = await updateVideo(videoId, {
      status: "completed",
      pipeline_stage: "completed",
      video_url: videoUrl,
      completed_at: new Date().toISOString(),
    });
    if (!saved) return productAdProcessing("generating_video", thumbnailUrl);
    console.log(`Product ad ${videoId} completed`);
    return jsonResponse({
      status: "completed",
      pipeline_stage: "completed",
      video_url: videoUrl,
      thumbnail_url: thumbnailUrl,
      duration_seconds: video.duration_seconds,
    });
  }

  if (heygenStatus === "failed") {
    const raw =
      data.failure_message ||
      data.failure_code ||
      (typeof data.error === "string" ? data.error : data.error ? JSON.stringify(data.error) : "Product ad video failed");
    const errorMsg = String(raw).slice(0, 1000);
    console.log(`Product ad ${videoId} video failed: ${errorMsg}`);
    return failProductAd(videoId, errorMsg, "generating_video");
  }

  return productAdProcessing("generating_video", thumbnailUrl);
}

async function handleProductAdVideo(videoId: string, video: any) {
  if (video.status !== "processing") {
    await refundSettledFailure(videoId, video);
    return jsonResponse({
      status: video.status,
      pipeline_stage: video.pipeline_stage,
      video_url: video.video_url,
      thumbnail_url: video.thumbnail_url,
      duration_seconds: video.duration_seconds,
      ...(video.status === "failed" ? { error_message: video.error_message } : {}),
    });
  }

  if (video.pipeline_stage === "generating_video") {
    return isUltraQuality(video.quality)
      ? pollWaveSpeedOutput(videoId, video, "Product ad")
      : pollProductAdHeyGen(videoId, video);
  }
  if (video.pipeline_stage === "generating_composite") {
    return pollProductAdComposite(videoId, video);
  }
  return productAdProcessing(typeof video.pipeline_stage === "string" ? video.pipeline_stage : "generating_composite", video.thumbnail_url);
}

function videoTranslateProcessing() {
  return jsonResponse({ status: "processing", pipeline_stage: "video_translate" });
}

function readTranslationFailure(data: any): string {
  const message = typeof data?.failure_message === "string" ? data.failure_message.trim() : "";
  if (message) return message.slice(0, 1000);
  const code = typeof data?.failure_code === "string" ? data.failure_code.trim() : "";
  if (code) return code.slice(0, 1000);
  return "Video translation failed";
}

async function handleVideoTranslate(videoId: string, video: any) {
  if (video.status !== "processing") {
    await refundSettledFailure(videoId, video);
    return jsonResponse({
      status: video.status,
      pipeline_stage: video.pipeline_stage,
      video_url: video.video_url,
      thumbnail_url: video.thumbnail_url,
      duration_seconds: video.duration_seconds,
      ...(video.status === "failed" ? { error_message: video.error_message } : {}),
    });
  }

  if (!video.provider_job_id) return videoTranslateProcessing();
  if (!HEYGEN_API_KEY) {
    console.error("Missing HEYGEN_API_KEY for video translate");
    return jsonResponse({ error: "Server error" }, 500);
  }

  const heygenRes = await fetch(
    `https://api.heygen.com/v3/video-translations/${encodeURIComponent(video.provider_job_id)}`,
    { headers: { "x-api-key": HEYGEN_API_KEY }, cache: "no-store" },
  );
  if (!heygenRes.ok) {
    console.error("HeyGen video translate status check failed:", heygenRes.status);
    return videoTranslateProcessing();
  }

  const heygenData = await heygenRes.json().catch(() => null);
  const data = heygenData?.data;
  const heygenStatus = typeof data?.status === "string" ? data.status.toLowerCase() : "";

  if (heygenStatus === "completed") {
    // The finished file is data.video_url. data.url is not the result.
    const videoUrl = typeof data.video_url === "string" ? data.video_url.trim() : "";
    if (!videoUrl) {
      const errorMsg = "Video translation completed without a video URL";
      const saved = await failVideoAndRefundCredits(supabaseFetch, videoId, {
        status: "failed",
        pipeline_stage: "failed",
        error_message: errorMsg,
      });
      if (!saved) return videoTranslateProcessing();
      return jsonResponse({ status: "failed", error_message: errorMsg });
    }

    const saved = await updateVideo(videoId, {
      status: "completed",
      pipeline_stage: "completed",
      video_url: videoUrl,
      completed_at: new Date().toISOString(),
    });
    if (!saved) return videoTranslateProcessing();
    console.log(`Video translate ${videoId} completed`);
    return jsonResponse({
      status: "completed",
      pipeline_stage: "completed",
      video_url: videoUrl,
      thumbnail_url: video.thumbnail_url ?? null,
      duration_seconds: video.duration_seconds,
    });
  }

  if (heygenStatus === "failed") {
    const errorMsg = readTranslationFailure(data);
    const saved = await failVideoAndRefundCredits(supabaseFetch, videoId, {
      status: "failed",
      pipeline_stage: "failed",
      error_message: errorMsg,
    });
    if (!saved) return videoTranslateProcessing();
    console.log(`Video translate ${videoId} failed: ${errorMsg}`);
    return jsonResponse({ status: "failed", error_message: errorMsg });
  }

  // pending | running, and any status HeyGen has not finished.
  return videoTranslateProcessing();
}

async function pollWaveSpeedOutput(videoId: string, video: any, product: string) {
  const thumbnailUrl = typeof video.thumbnail_url === "string" ? video.thumbnail_url : null;
  if (!video.provider_job_id) {
    return jsonResponse({ status: "processing", pipeline_stage: video.pipeline_stage, thumbnail_url: thumbnailUrl });
  }
  if (!WAVESPEED_API_KEY) {
    console.error("Missing WAVESPEED_API_KEY for video-status");
    return jsonResponse({ error: "Server error" }, 500);
  }

  const polled = await pollWaveSpeedJob(video.provider_job_id, product);
  if (!polled.ok) {
    return jsonResponse({ status: "processing", pipeline_stage: video.pipeline_stage, thumbnail_url: thumbnailUrl });
  }

  if (polled.status === "completed" || polled.status === "succeeded") {
    if (!polled.outputUrl) {
      const errorMsg = `${product} completed without an output URL`;
      const saved = await failVideoAndRefundCredits(supabaseFetch, videoId, {
        status: "failed",
        pipeline_stage: "failed",
        error_message: errorMsg,
      });
      if (!saved) return jsonResponse({ status: "processing", pipeline_stage: video.pipeline_stage });
      return jsonResponse({ status: "failed", error_message: errorMsg });
    }
    const saved = await updateVideo(videoId, {
      status: "completed",
      pipeline_stage: "completed",
      video_url: polled.outputUrl,
      completed_at: new Date().toISOString(),
    });
    if (!saved) return jsonResponse({ status: "processing", pipeline_stage: video.pipeline_stage, thumbnail_url: thumbnailUrl });
    return jsonResponse({
      status: "completed",
      pipeline_stage: "completed",
      video_url: polled.outputUrl,
      thumbnail_url: thumbnailUrl,
      duration_seconds: video.duration_seconds,
    });
  }

  if (WAVESPEED_FAILURE_STATUSES.has(polled.status)) {
    const saved = await failVideoAndRefundCredits(supabaseFetch, videoId, {
      status: "failed",
      pipeline_stage: "failed",
      error_message: polled.errorMessage,
    });
    if (!saved) return jsonResponse({ status: "processing", pipeline_stage: video.pipeline_stage });
    return jsonResponse({ status: "failed", error_message: polled.errorMessage });
  }

  return jsonResponse({ status: "processing", pipeline_stage: video.pipeline_stage, thumbnail_url: thumbnailUrl });
}

async function talkingPhotoImageUrl(video: any): Promise<string | null> {
  if (typeof video.face_image_path === "string" && video.face_image_path) {
    return createSignedReadUrl(video.face_image_path, 60 * 60);
  }
  if (typeof video.thumbnail_url === "string" && isHttpsUrl(video.thumbnail_url)) return video.thumbnail_url;
  return null;
}

async function handleTalkingPhotoUltra(videoId: string, video: any) {
  if (video.status !== "processing") {
    await refundSettledFailure(videoId, video);
    return jsonResponse({
      status: video.status,
      pipeline_stage: video.pipeline_stage,
      video_url: video.video_url,
      thumbnail_url: video.thumbnail_url,
      duration_seconds: video.duration_seconds,
      ...(video.status === "failed" ? { error_message: video.error_message } : {}),
    });
  }

  if (video.pipeline_stage === "generating_tts") {
    if (!video.provider_job_id) {
      return jsonResponse({ status: "processing", pipeline_stage: "generating_tts" });
    }
    const polled = await pollWaveSpeedJob(video.provider_job_id, "Talking photo speech");
    if (!polled.ok) return jsonResponse({ status: "processing", pipeline_stage: "generating_tts" });
    if (WAVESPEED_FAILURE_STATUSES.has(polled.status)) {
      const saved = await failVideoAndRefundCredits(supabaseFetch, videoId, {
        status: "failed",
        pipeline_stage: "failed",
        error_message: polled.errorMessage,
      });
      if (!saved) return jsonResponse({ status: "processing", pipeline_stage: "generating_tts" });
      return jsonResponse({ status: "failed", error_message: polled.errorMessage });
    }
    if (polled.status !== "completed" && polled.status !== "succeeded") {
      return jsonResponse({ status: "processing", pipeline_stage: "generating_tts" });
    }
    if (!polled.outputUrl) {
      const errorMsg = "Talking photo speech completed without an audio URL";
      const saved = await failVideoAndRefundCredits(supabaseFetch, videoId, {
        status: "failed",
        pipeline_stage: "failed",
        error_message: errorMsg,
      });
      if (!saved) return jsonResponse({ status: "processing", pipeline_stage: "generating_tts" });
      return jsonResponse({ status: "failed", error_message: errorMsg });
    }

    const claimRes = await supabaseFetch(
      `/rest/v1/videos?id=eq.${encodeURIComponent(videoId)}&pipeline_stage=eq.generating_tts`,
      {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({ pipeline_stage: "submitting_omnihuman" }),
      },
    );
    const claimed = claimRes.ok && rowsFrom(await claimRes.json().catch(() => null)).length > 0;
    if (!claimed) return jsonResponse({ status: "processing", pipeline_stage: "submitting_omnihuman" });

    const imageUrl = await talkingPhotoImageUrl(video);
    if (!imageUrl || !isHttpsUrl(imageUrl) || !WAVESPEED_API_KEY) {
      const errorMsg = "Talking photo could not start the ultra video";
      const saved = await failVideoAndRefundCredits(supabaseFetch, videoId, {
        status: "failed",
        pipeline_stage: "failed",
        error_message: errorMsg,
      });
      if (!saved) return jsonResponse({ status: "processing", pipeline_stage: "submitting_omnihuman" });
      return jsonResponse({ status: "failed", error_message: errorMsg });
    }

    const submitted = await submitWaveSpeedJob(WAVESPEED_API_KEY, "bytedance/omni-human-2.0", {
      image: imageUrl,
      audio: polled.outputUrl,
    });
    if (!submitted.ok) {
      const errorMsg = wavespeedErrorMessage(submitted.body, submitted.status) || "Talking photo video submit failed";
      const saved = await failVideoAndRefundCredits(supabaseFetch, videoId, {
        status: "failed",
        pipeline_stage: "failed",
        error_message: errorMsg,
      });
      if (!saved) return jsonResponse({ status: "processing", pipeline_stage: "submitting_omnihuman" });
      return jsonResponse({ status: "failed", error_message: errorMsg });
    }

    await supabaseFetch(
      `/rest/v1/videos?id=eq.${encodeURIComponent(videoId)}&pipeline_stage=eq.submitting_omnihuman`,
      {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({
          provider_job_id: submitted.jobId,
          pipeline_stage: "generating_video",
        }),
      },
    );
    return jsonResponse({ status: "processing", pipeline_stage: "generating_video" });
  }

  if (video.pipeline_stage === "generating_video") {
    return pollWaveSpeedOutput(videoId, video, "Talking photo");
  }
  if (video.pipeline_stage === "submitting_omnihuman") {
    return jsonResponse({ status: "processing", pipeline_stage: "submitting_omnihuman" });
  }

  return jsonResponse({
    status: "processing",
    pipeline_stage: typeof video.pipeline_stage === "string" ? video.pipeline_stage : "generating_video",
  });
}

async function handleWaveSpeedVideo(videoId: string, video: any) {
  if ((video?.type === "face_swap" || video?.type === "body_swap") && video?.voice_swap_enabled === true) {
    return handleVoiceSwap(videoId, video);
  }

  const product =
    video?.type === "body_swap" ? "Body swap"
      : video?.type === "native_ugc" ? "Native UGC"
        : video?.type === "talking_photo" ? "Talking photo"
          : "Face swap";

  if (video.status !== "processing") {
    await refundSettledFailure(videoId, video);
    return jsonResponse({
      status: video.status,
      video_url: video.video_url,
      face_swapped_video_url: video.face_swapped_video_url,
      thumbnail_url: video.thumbnail_url,
      duration_seconds: video.duration_seconds,
      ...(video.status === "failed" ? { error_message: video.error_message } : {}),
    });
  }

  if (!video.provider_job_id) {
    return jsonResponse({ status: "processing" });
  }

  if (!WAVESPEED_API_KEY) {
    console.error("Missing WAVESPEED_API_KEY for video-status");
    return jsonResponse({ error: "Server error" }, 500);
  }

  const resultRes = await fetch(
    `https://api.wavespeed.ai/api/v3/predictions/${encodeURIComponent(video.provider_job_id)}/result`,
    {
      headers: { Authorization: `Bearer ${WAVESPEED_API_KEY}` },
      cache: "no-store",
    }
  );

  if (!resultRes.ok) {
    console.error("WaveSpeed status check failed:", resultRes.status);
    return jsonResponse({ status: "processing" });
  }

  const body = await resultRes.json().catch(() => null);
  const task = readWaveSpeedTask(body);
  const wavespeedStatus = typeof task?.status === "string" ? task.status.toLowerCase() : "";

  if (wavespeedStatus === "completed" || wavespeedStatus === "succeeded") {
    const videoUrl = readOutputUrl(task, body);
    if (!videoUrl) {
      console.error(`WaveSpeed job ${video.provider_job_id} completed without an output URL`);
      const errorMsg = `${product} completed without an output URL`;
      const saved = await failVideoAndRefundCredits(supabaseFetch, videoId, {
        status: "failed",
        pipeline_stage: "failed",
        error_message: errorMsg,
      });
      if (!saved) return jsonResponse({ status: "processing" });
      return jsonResponse({ status: "failed", error_message: errorMsg });
    }

    const saved = await updateVideo(videoId, {
      status: "completed",
      pipeline_stage: "completed",
      video_url: videoUrl,
      face_swapped_video_url: videoUrl,
      completed_at: new Date().toISOString(),
    });
    if (!saved) return jsonResponse({ status: "processing" });

    console.log(`${product} ${videoId} completed`);

    return jsonResponse({
      status: "completed",
      video_url: videoUrl,
      face_swapped_video_url: videoUrl,
      thumbnail_url: video.thumbnail_url,
      duration_seconds: video.duration_seconds,
    });
  }

  if (WAVESPEED_FAILURE_STATUSES.has(wavespeedStatus)) {
    const errorMsg = readWaveSpeedError(task, wavespeedStatus, product);
    const saved = await failVideoAndRefundCredits(supabaseFetch, videoId, {
      status: "failed",
      pipeline_stage: "failed",
      error_message: errorMsg,
    });
    if (!saved) return jsonResponse({ status: "processing" });

    console.log(`${product} ${videoId} failed: ${errorMsg}`);
    return jsonResponse({ status: "failed", error_message: errorMsg });
  }

  return jsonResponse({ status: "processing" });
}

export async function GET(req: NextRequest) {
  try {
    if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
      return jsonResponse({ error: "Server error" }, 500);
    }

    // 1. Auth
    const authHeader = req.headers.get("authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return jsonResponse({ error: "Unauthorized" }, 401);
    }
    const token = authHeader.split(" ")[1];

    const userRes = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { Authorization: `Bearer ${token}`, apikey: SUPABASE_SERVICE_KEY },
    });
    if (!userRes.ok) return jsonResponse({ error: "Invalid token" }, 401);
    const user = await userRes.json();

    // 2. Get video_id
    const videoId = req.nextUrl.searchParams.get("video_id");
    if (!videoId) return jsonResponse({ error: "video_id required" }, 400);

    // 3. Fetch video (verify ownership)
    const videoRes = await supabaseFetch(
      `/rest/v1/videos?id=eq.${encodeURIComponent(videoId)}&user_id=eq.${encodeURIComponent(user.id)}&select=*`
    );
    const videos = await videoRes.json();
    if (!videos || videos.length === 0) {
      return jsonResponse({ error: "Video not found" }, 404);
    }
    const video = videos[0];

    // Product Ad changes provider from wavespeed to heygen between stages.
    if (video.type === "product_ad") {
      return handleProductAdVideo(videoId, video);
    }

    if (video.type === "talking_photo" && isUltraQuality(video.quality)) {
      return handleTalkingPhotoUltra(videoId, video);
    }

    // Video Translate polls /v3/video-translations/{id}, not /v3/videos/{id}.
    if (video.type === "video_translate") {
      return handleVideoTranslate(videoId, video);
    }

    if (video.provider === "wavespeed") {
      return handleWaveSpeedVideo(videoId, video);
    }

    if (!HEYGEN_API_KEY) {
      return jsonResponse({ error: "Server error" }, 500);
    }

    // Se ja ta pronto ou falhou, retorna direto
    if (video.status === "ready" || video.status === "failed") {
      await refundSettledFailure(videoId, video);
      return jsonResponse({
        status: video.status,
        video_url: video.video_url,
        thumbnail_url: video.thumbnail_url,
        duration_seconds: video.duration_seconds,
      });
    }

    // 4. Poll HeyGen
    if (!video.provider_job_id) {
      return jsonResponse({ status: video.status });
    }

    const heygenRes = await fetch(
      `https://api.heygen.com/v3/videos/${encodeURIComponent(video.provider_job_id)}`,
      { headers: { "X-Api-Key": HEYGEN_API_KEY } }
    );

    if (!heygenRes.ok) {
      console.error("HeyGen status check failed:", await heygenRes.text());
      return jsonResponse({ status: "processing" });
    }

    const heygenData = await heygenRes.json();
    const data = heygenData.data;
    const heygenStatus = data?.status;

    if (heygenStatus === "completed") {
      const videoUrl = data.video_url || "";
      const thumbnailUrl = data.thumbnail_url || "";
      const durationSeconds = data.duration ? Math.round(data.duration) : null;
      // Avatar 6 Turbo 1080p is $0.05/s. credits_charged stays at the quoted amount.
      const estimatedCostUsd =
        typeof durationSeconds === "number" && durationSeconds > 0
          ? Number((durationSeconds * TALKING_PHOTO_USD_PER_SECOND).toFixed(4))
          : null;

      await supabaseFetch(`/rest/v1/videos?id=eq.${encodeURIComponent(videoId)}`, {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({
          status: "ready",
          video_url: videoUrl,
          thumbnail_url: thumbnailUrl,
          duration_seconds: durationSeconds,
          ...(estimatedCostUsd !== null ? { estimated_cost_usd: estimatedCostUsd } : {}),
          completed_at: new Date().toISOString(),
        }),
      });

      console.log(`Video ${videoId} completed: ${videoUrl}`);

      return jsonResponse({
        status: "ready",
        video_url: videoUrl,
        thumbnail_url: thumbnailUrl,
        duration_seconds: durationSeconds,
      });
    }

    if (heygenStatus === "failed") {
      const errorMsg =
        data.failure_message ||
        data.failure_code ||
        (typeof data.error === "string"
          ? data.error
          : data.error
            ? JSON.stringify(data.error)
            : "Video generation failed");

      await failVideoAndRefundCredits(supabaseFetch, videoId, {
        status: "failed",
        error_message: errorMsg,
      });

      console.log(`Video ${videoId} failed: ${errorMsg}`);

      return jsonResponse({ status: "failed", error_message: errorMsg });
    }

    // Ainda processando
    return jsonResponse({ status: "processing" });
  } catch (error) {
    console.error("video-status error:", error);
    return jsonResponse({ error: "Server error" }, 500);
  }
}
