import { failVideoAndRefundCredits, type SupabaseRequest } from "./credit-ledger";
import { isVoiceChangerVoiceId } from "./voice-changer-voices";

/*
  Optional voice swap for face swap and body swap, advanced by GET /api/video-status.

  face_swapping | body_swapping -> (claim) extracting_audio -> voice_swapping
  voice_swapping -> (claim) submitting_lip_sync -> lip_syncing
  lip_syncing -> (claim) completed

  Voice changer is WaveSpeed elevenlabs/voice-changer. Lip sync is
  wavespeed-ai/latentsync. Its output already contains the new voice, so nothing
  is muxed back onto the swapped video.

  The claim is a conditional update on pipeline_stage so two polls cannot both
  submit the voice changer or both submit LatentSync. A thrown error marks the
  video failed and refunds credits_charged once.
*/

const FAILURE_STATUSES = new Set(["failed", "cancelled", "canceled", "timeout", "deleted"]);
const SUCCESS_STATUSES = new Set(["completed", "succeeded"]);

export type PolledJob = {
  ok: boolean;
  status: string;
  outputUrl: string;
  errorMessage: string;
};

export type VoiceSwapDeps = {
  supabaseFetch: SupabaseRequest;
  pollJob: (jobId: string, product: string) => Promise<PolledJob>;
  signedReadUrl: (objectPath: string) => Promise<string | null>;
  extractAudio: (sourceUrl: string, destPath: string) => Promise<void>;
  uploadObject: (localPath: string, objectPath: string, contentType: string) => Promise<string>;
  submitVoiceChanger: (audioUrl: string, voiceId: string) => Promise<{ ok: boolean; jobId: string }>;
  submitLipSync: (videoUrl: string, audioUrl: string) => Promise<{ ok: boolean; jobId: string }>;
  tmpPath: (name: string) => string;
  cleanup: (paths: string[]) => Promise<void>;
};

export type VoiceSwapVideo = {
  type?: string | null;
  provider_job_id?: string | null;
  pipeline_stage?: string | null;
  source_video_path?: string | null;
  face_swapped_video_url?: string | null;
  target_voice_id?: string | null;
  user_id?: string | null;
};

export type VoiceSwapAdvanceResult = {
  statusCode: number;
  body: Record<string, unknown>;
};

function processing(stage: string): VoiceSwapAdvanceResult {
  return { statusCode: 200, body: { status: "processing", pipeline_stage: stage } };
}

function isHttps(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function safeId(videoId: string): string {
  const cleaned = videoId.replace(/[^a-zA-Z0-9_-]/g, "");
  return cleaned.slice(0, 80) || "video";
}

function ownedStoragePrefix(userId: string): boolean {
  return Boolean(userId) && !userId.includes("/") && !userId.includes("..") && !userId.includes("\\");
}

function swapStage(video: VoiceSwapVideo): { stage: string; product: string } {
  if (video.pipeline_stage === "body_swapping" || video.type === "body_swap") {
    return { stage: "body_swapping", product: "Body swap" };
  }
  return { stage: "face_swapping", product: "Face swap" };
}

function failureMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (message === "Source video has no audio") return message;
  return "Voice swap failed";
}

async function claimStage(
  supabaseFetch: SupabaseRequest,
  videoId: string,
  fromStage: string,
  toStage: string,
  extra: Record<string, unknown>,
): Promise<boolean> {
  const res = await supabaseFetch(
    `/rest/v1/videos?id=eq.${encodeURIComponent(videoId)}&pipeline_stage=eq.${encodeURIComponent(fromStage)}`,
    {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ pipeline_stage: toStage, ...extra }),
    },
  );
  if (!res.ok) return false;
  const rows = await res.json().catch(() => null);
  if (Array.isArray(rows)) return rows.length > 0;
  return Boolean(rows && typeof rows === "object" && "id" in rows);
}

async function patchVideo(
  supabaseFetch: SupabaseRequest,
  videoId: string,
  fields: Record<string, unknown>,
): Promise<boolean> {
  const res = await supabaseFetch(`/rest/v1/videos?id=eq.${encodeURIComponent(videoId)}`, {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify(fields),
  });
  return res.ok;
}

async function failAndRefund(
  deps: VoiceSwapDeps,
  videoId: string,
  message: string,
  stage: string,
): Promise<VoiceSwapAdvanceResult> {
  const saved = await failVideoAndRefundCredits(deps.supabaseFetch, videoId, {
    status: "failed",
    pipeline_stage: "failed",
    error_message: message.slice(0, 1000),
  });
  if (!saved) return processing(stage);
  return { statusCode: 200, body: { status: "failed", error_message: message.slice(0, 1000) } };
}

async function advanceSwapStage(
  videoId: string,
  video: VoiceSwapVideo,
  deps: VoiceSwapDeps,
): Promise<VoiceSwapAdvanceResult> {
  const { stage, product } = swapStage(video);
  const jobId = video.provider_job_id || "";
  const job = await deps.pollJob(jobId, product);
  if (!job.ok) return processing(stage);

  if (FAILURE_STATUSES.has(job.status)) {
    return failAndRefund(deps, videoId, job.errorMessage || `${product} ${job.status}`, stage);
  }
  if (!SUCCESS_STATUSES.has(job.status)) return processing(stage);
  if (!job.outputUrl || !isHttps(job.outputUrl)) {
    return failAndRefund(deps, videoId, `${product} completed without an output URL`, stage);
  }

  const claimed = await claimStage(deps.supabaseFetch, videoId, stage, "extracting_audio", {
    face_swapped_video_url: job.outputUrl,
  });
  if (!claimed) return processing(stage);

  const tmpFiles: string[] = [];
  try {
    const sourcePath = typeof video.source_video_path === "string" ? video.source_video_path : "";
    const userId = typeof video.user_id === "string" ? video.user_id : "";
    const voiceId = typeof video.target_voice_id === "string" ? video.target_voice_id.trim() : "";
    if (!sourcePath || !ownedStoragePrefix(userId) || !isVoiceChangerVoiceId(voiceId)) {
      throw new Error("Voice swap is missing the source video or voice");
    }

    const signed = await deps.signedReadUrl(sourcePath);
    if (!signed || !isHttps(signed)) throw new Error("Could not read source video");

    const mp3 = deps.tmpPath(`creafy-${safeId(videoId)}-source.mp3`);
    tmpFiles.push(mp3);
    await deps.extractAudio(signed, mp3);

    const audioUrl = await deps.uploadObject(mp3, `${userId}/voice-swap-${safeId(videoId)}.mp3`, "audio/mpeg");
    if (!isHttps(audioUrl)) throw new Error("Uploaded audio URL is not https");

    const submitted = await deps.submitVoiceChanger(audioUrl, voiceId);
    if (!submitted.ok || !submitted.jobId) throw new Error("Voice changer submit failed");

    const saved = await patchVideo(deps.supabaseFetch, videoId, {
      provider_job_id: submitted.jobId,
      pipeline_stage: "voice_swapping",
    });
    if (!saved) throw new Error("Could not save voice changer job");

    return processing("voice_swapping");
  } catch (error) {
    console.error("voice swap extract failed:", error instanceof Error ? error.message : "error");
    return failAndRefund(deps, videoId, failureMessage(error), "extracting_audio");
  } finally {
    await deps.cleanup(tmpFiles);
  }
}

async function advanceVoiceStage(
  videoId: string,
  video: VoiceSwapVideo,
  deps: VoiceSwapDeps,
): Promise<VoiceSwapAdvanceResult> {
  const jobId = video.provider_job_id || "";
  const job = await deps.pollJob(jobId, "Voice changer");
  if (!job.ok) return processing("voice_swapping");

  if (FAILURE_STATUSES.has(job.status)) {
    return failAndRefund(deps, videoId, job.errorMessage || `Voice changer ${job.status}`, "voice_swapping");
  }
  if (!SUCCESS_STATUSES.has(job.status)) return processing("voice_swapping");

  const swapped = typeof video.face_swapped_video_url === "string" ? video.face_swapped_video_url : "";
  if (!job.outputUrl || !isHttps(job.outputUrl) || !swapped || !isHttps(swapped)) {
    return failAndRefund(deps, videoId, "Voice changer completed without an output URL", "voice_swapping");
  }

  const claimed = await claimStage(deps.supabaseFetch, videoId, "voice_swapping", "submitting_lip_sync", {});
  if (!claimed) return processing("voice_swapping");

  try {
    const submitted = await deps.submitLipSync(swapped, job.outputUrl);
    if (!submitted.ok || !submitted.jobId) throw new Error("Lip sync submit failed");

    const saved = await patchVideo(deps.supabaseFetch, videoId, {
      provider_job_id: submitted.jobId,
      pipeline_stage: "lip_syncing",
    });
    if (!saved) throw new Error("Could not save lip sync job");

    return processing("lip_syncing");
  } catch (error) {
    console.error("lip sync submit failed:", error instanceof Error ? error.message : "error");
    return failAndRefund(deps, videoId, "Lip sync failed", "submitting_lip_sync");
  }
}

async function advanceLipSyncStage(
  videoId: string,
  video: VoiceSwapVideo,
  deps: VoiceSwapDeps,
): Promise<VoiceSwapAdvanceResult> {
  const jobId = video.provider_job_id || "";
  const job = await deps.pollJob(jobId, "Lip sync");
  if (!job.ok) return processing("lip_syncing");

  if (FAILURE_STATUSES.has(job.status)) {
    return failAndRefund(deps, videoId, job.errorMessage || `Lip sync ${job.status}`, "lip_syncing");
  }
  if (!SUCCESS_STATUSES.has(job.status)) return processing("lip_syncing");
  if (!job.outputUrl || !isHttps(job.outputUrl)) {
    return failAndRefund(deps, videoId, "Lip sync completed without an output URL", "lip_syncing");
  }

  const claimed = await claimStage(deps.supabaseFetch, videoId, "lip_syncing", "completed", {
    video_url: job.outputUrl,
    status: "completed",
    completed_at: new Date().toISOString(),
  });
  if (!claimed) return processing("lip_syncing");

  return { statusCode: 200, body: { status: "completed", video_url: job.outputUrl } };
}

export async function advanceVoiceSwap(
  videoId: string,
  video: VoiceSwapVideo,
  deps: VoiceSwapDeps,
): Promise<VoiceSwapAdvanceResult> {
  const stage =
    typeof video.pipeline_stage === "string" && video.pipeline_stage
      ? video.pipeline_stage
      : swapStage(video).stage;
  // extracting_audio and submitting_lip_sync are the in-flight claims. A second
  // poll must not extract again or submit LatentSync again.
  if (stage === "extracting_audio" || stage === "submitting_lip_sync") return processing(stage);
  if (!video.provider_job_id) return processing(stage);
  if (stage === "lip_syncing") return advanceLipSyncStage(videoId, video, deps);
  if (stage === "voice_swapping") return advanceVoiceStage(videoId, video, deps);
  if (stage === "face_swapping" || stage === "body_swapping") return advanceSwapStage(videoId, video, deps);
  return processing(stage);
}
