import { failVideoAndRefundCredits, type SupabaseRequest } from "./credit-ledger";
import { isVoiceChangerVoiceId } from "./voice-changer-voices";

/*
  Face swap with optional voice changer, advanced by GET /api/video-status.

  face_swapping -> (claim) extracting_audio -> voice_swapping
  voice_swapping -> (claim) muxing -> completed

  The claim is a conditional update on pipeline_stage so two polls cannot both
  submit the voice changer or both mux. A thrown error marks the video failed
  and refunds credits_charged once.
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
  download: (url: string, destPath: string) => Promise<void>;
  mux: (videoPath: string, audioPath: string, outPath: string) => Promise<void>;
  tmpPath: (name: string) => string;
  cleanup: (paths: string[]) => Promise<void>;
};

export type VoiceSwapVideo = {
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

async function advanceFaceStage(
  videoId: string,
  video: VoiceSwapVideo,
  deps: VoiceSwapDeps,
): Promise<VoiceSwapAdvanceResult> {
  const jobId = video.provider_job_id || "";
  const job = await deps.pollJob(jobId, "Face swap");
  if (!job.ok) return processing("face_swapping");

  if (FAILURE_STATUSES.has(job.status)) {
    return failAndRefund(deps, videoId, job.errorMessage || `Face swap ${job.status}`, "face_swapping");
  }
  if (!SUCCESS_STATUSES.has(job.status)) return processing("face_swapping");
  if (!job.outputUrl || !isHttps(job.outputUrl)) {
    return failAndRefund(deps, videoId, "Face swap completed without an output URL", "face_swapping");
  }

  const claimed = await claimStage(deps.supabaseFetch, videoId, "face_swapping", "extracting_audio", {
    face_swapped_video_url: job.outputUrl,
  });
  if (!claimed) return processing("face_swapping");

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
    return failAndRefund(deps, videoId, "Voice swap failed", "extracting_audio");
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

  const claimed = await claimStage(deps.supabaseFetch, videoId, "voice_swapping", "muxing", {});
  if (!claimed) return processing("voice_swapping");

  const tmpFiles: string[] = [];
  try {
    const userId = typeof video.user_id === "string" ? video.user_id : "";
    if (!ownedStoragePrefix(userId)) throw new Error("Voice swap is missing the user");

    const id = safeId(videoId);
    const videoPath = deps.tmpPath(`creafy-${id}-video.mp4`);
    const audioPath = deps.tmpPath(`creafy-${id}-voice.mp3`);
    const outPath = deps.tmpPath(`creafy-${id}-mux.mp4`);
    tmpFiles.push(videoPath, audioPath, outPath);

    await deps.download(swapped, videoPath);
    await deps.download(job.outputUrl, audioPath);
    await deps.mux(videoPath, audioPath, outPath);

    const finalUrl = await deps.uploadObject(outPath, `${userId}/face-voice-${id}.mp4`, "video/mp4");
    if (!isHttps(finalUrl)) throw new Error("Final video URL is not https");

    const saved = await patchVideo(deps.supabaseFetch, videoId, {
      video_url: finalUrl,
      status: "completed",
      pipeline_stage: "completed",
      completed_at: new Date().toISOString(),
    });
    if (!saved) throw new Error("Could not save final video");

    return { statusCode: 200, body: { status: "completed", video_url: finalUrl } };
  } catch (error) {
    console.error("voice swap mux failed:", error instanceof Error ? error.message : "error");
    return failAndRefund(deps, videoId, "Voice swap failed", "muxing");
  } finally {
    await deps.cleanup(tmpFiles);
  }
}

export async function advanceVoiceSwap(
  videoId: string,
  video: VoiceSwapVideo,
  deps: VoiceSwapDeps,
): Promise<VoiceSwapAdvanceResult> {
  const stage = typeof video.pipeline_stage === "string" && video.pipeline_stage ? video.pipeline_stage : "face_swapping";
  if (stage === "extracting_audio" || stage === "muxing") return processing(stage);
  if (!video.provider_job_id) return processing(stage);
  if (stage === "voice_swapping") return advanceVoiceStage(videoId, video, deps);
  if (stage === "face_swapping") return advanceFaceStage(videoId, video, deps);
  return processing(stage);
}
