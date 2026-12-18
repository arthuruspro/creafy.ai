import assert from "node:assert/strict";
import test from "node:test";
import { advanceVoiceSwap, type PolledJob, type VoiceSwapDeps, type VoiceSwapVideo } from "./voice-swap-pipeline.ts";

type Row = Record<string, unknown>;

function createDb(initial: Row, options: { denyClaim?: boolean } = {}) {
  const row: Row = { ...initial };
  let refunds = 0;
  async function supabaseFetch(path: string, init: RequestInit = {}) {
    const method = init.method || "GET";
    const body = init.body ? JSON.parse(String(init.body)) : null;
    if (path.includes("/rpc/refund_credits")) {
      refunds += 1;
      return Response.json({ success: true, credits_used: 0, credits_limit: 1000, credits_remaining: 1000 });
    }
    if (method === "PATCH") {
      const url = new URL(path, "https://supabase.example");
      const stage = url.searchParams.get("pipeline_stage");
      if (stage?.startsWith("eq.") && row.pipeline_stage !== stage.slice(3)) return Response.json([]);
      if (options.denyClaim && stage) return Response.json([]);
      if (url.searchParams.get("credits_refunded") === "eq.false") {
        if (row.credits_refunded === true || Number(row.credits_charged) <= 0) return Response.json([]);
      }
      Object.assign(row, body);
      const prefer = new Headers(init.headers).get("prefer");
      if (prefer === "return=representation") return Response.json([{ ...row }]);
      return new Response(null, { status: 204 });
    }
    return Response.json([{ ...row }]);
  }
  return { supabaseFetch, row, refunds: () => refunds };
}

function baseVideo(overrides: VoiceSwapVideo = {}): VoiceSwapVideo {
  return {
    provider_job_id: "job-face",
    pipeline_stage: "face_swapping",
    source_video_path: "user-1/clip.mp4",
    target_voice_id: "Alicia",
    user_id: "user-1",
    face_swapped_video_url: null,
    ...overrides,
  };
}

function deps(db: ReturnType<typeof createDb>, extra: Partial<VoiceSwapDeps> = {}): VoiceSwapDeps & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    supabaseFetch: db.supabaseFetch,
    pollJob: async () => ({ ok: true, status: "processing", outputUrl: "", errorMessage: "" }),
    signedReadUrl: async () => "https://cdn.example/source.mp4",
    extractAudio: async () => {
      calls.push("extract");
    },
    uploadObject: async (_local, objectPath) => {
      calls.push(`upload:${objectPath}`);
      return `https://cdn.example/${objectPath}`;
    },
    submitVoiceChanger: async (audioUrl, voiceId) => {
      calls.push(`submit:${voiceId}:${audioUrl}`);
      return { ok: true, jobId: "job-voice" };
    },
    submitLipSync: async (videoUrl, audioUrl) => {
      calls.push(`lip:${videoUrl}:${audioUrl}`);
      return { ok: true, jobId: "job-lip" };
    },
    tmpPath: (name) => `/tmp/${name}`,
    cleanup: async () => {
      calls.push("cleanup");
    },
    ...extra,
  };
}

test("voice swap stages advance once and refund a failed provider job once", async () => {
  const processingDb = createDb({ pipeline_stage: "face_swapping", credits_charged: 14, credits_refunded: false, user_id: "user-1" });
  const processing = await advanceVoiceSwap("vid-1", baseVideo(), deps(processingDb));
  assert.deepEqual(processing.body, { status: "processing", pipeline_stage: "face_swapping" });
  assert.equal(processingDb.row.pipeline_stage, "face_swapping");

  const readyDb = createDb({ pipeline_stage: "face_swapping", credits_charged: 14, credits_refunded: false, user_id: "user-1" });
  const readyDeps = deps(readyDb, {
    pollJob: async () => ({ ok: true, status: "completed", outputUrl: "https://cdn.example/swapped.mp4", errorMessage: "" }),
  });
  const advanced = await advanceVoiceSwap("vid-1", baseVideo(), readyDeps);
  assert.deepEqual(advanced.body, { status: "processing", pipeline_stage: "voice_swapping" });
  assert.equal(readyDb.row.pipeline_stage, "voice_swapping");
  assert.equal(readyDb.row.provider_job_id, "job-voice");
  assert.equal(readyDb.row.face_swapped_video_url, "https://cdn.example/swapped.mp4");
  assert.deepEqual(readyDeps.calls.filter((call) => call !== "cleanup"), [
    "extract",
    "upload:user-1/voice-swap-vid-1.mp3",
    "submit:Alicia:https://cdn.example/user-1/voice-swap-vid-1.mp3",
  ]);

  const raced = createDb(
    { pipeline_stage: "face_swapping", credits_charged: 14, credits_refunded: false, user_id: "user-1" },
    { denyClaim: true },
  );
  const racedDeps = deps(raced, {
    pollJob: async () => ({ ok: true, status: "completed", outputUrl: "https://cdn.example/swapped.mp4", errorMessage: "" }),
  });
  const lost = await advanceVoiceSwap("vid-1", baseVideo(), racedDeps);
  assert.deepEqual(lost.body, { status: "processing", pipeline_stage: "face_swapping" });
  assert.equal(racedDeps.calls.includes("extract"), false);

  const failedDb = createDb({ pipeline_stage: "face_swapping", credits_charged: 14, credits_refunded: false, user_id: "user-1" });
  const failedJob: PolledJob = { ok: true, status: "failed", outputUrl: "", errorMessage: "Face swap failed" };
  const first = await advanceVoiceSwap("vid-1", baseVideo(), deps(failedDb, { pollJob: async () => failedJob }));
  assert.equal(first.body.status, "failed");
  assert.equal(failedDb.row.credits_refunded, true);
  assert.equal(failedDb.refunds(), 1);
  const second = await advanceVoiceSwap("vid-1", baseVideo(), deps(failedDb, { pollJob: async () => failedJob }));
  assert.equal(second.body.status, "failed");
  assert.equal(failedDb.refunds(), 1);

  const voiceDb = createDb({
    pipeline_stage: "voice_swapping",
    credits_charged: 24,
    credits_refunded: false,
    user_id: "user-1",
    face_swapped_video_url: "https://cdn.example/swapped.mp4",
  });
  const voiceDeps = deps(voiceDb, {
    pollJob: async () => ({ ok: true, status: "completed", outputUrl: "https://cdn.example/voice.mp3", errorMessage: "" }),
  });
  const voiced = await advanceVoiceSwap(
    "vid-1",
    baseVideo({
      pipeline_stage: "voice_swapping",
      provider_job_id: "job-voice",
      face_swapped_video_url: "https://cdn.example/swapped.mp4",
    }),
    voiceDeps,
  );
  assert.deepEqual(voiced.body, { status: "processing", pipeline_stage: "lip_syncing" });
  assert.equal(voiceDb.row.pipeline_stage, "lip_syncing");
  assert.equal(voiceDb.row.provider_job_id, "job-lip");
  assert.deepEqual(voiceDeps.calls.filter((call) => call.startsWith("lip:")), [
    "lip:https://cdn.example/swapped.mp4:https://cdn.example/voice.mp3",
  ]);

  const racedVoice = await advanceVoiceSwap(
    "vid-1",
    baseVideo({
      pipeline_stage: "voice_swapping",
      provider_job_id: "job-voice",
      face_swapped_video_url: "https://cdn.example/swapped.mp4",
    }),
    voiceDeps,
  );
  assert.deepEqual(racedVoice.body, { status: "processing", pipeline_stage: "voice_swapping" });
  assert.equal(voiceDeps.calls.filter((call) => call.startsWith("lip:")).length, 1);

  const lipDb = createDb({
    pipeline_stage: "lip_syncing",
    credits_charged: 24,
    credits_refunded: false,
    user_id: "user-1",
    face_swapped_video_url: "https://cdn.example/swapped.mp4",
  });
  const lipDeps = deps(lipDb, {
    pollJob: async () => ({ ok: true, status: "completed", outputUrl: "https://cdn.example/lipsync.mp4", errorMessage: "" }),
  });
  const done = await advanceVoiceSwap(
    "vid-1",
    baseVideo({
      pipeline_stage: "lip_syncing",
      provider_job_id: "job-lip",
      face_swapped_video_url: "https://cdn.example/swapped.mp4",
    }),
    lipDeps,
  );
  assert.equal(done.body.status, "completed");
  assert.equal(done.body.video_url, "https://cdn.example/lipsync.mp4");
  assert.equal(lipDb.row.status, "completed");
  assert.equal(lipDb.row.pipeline_stage, "completed");
  assert.equal(typeof lipDb.row.completed_at, "string");
  assert.equal(lipDeps.calls.some((call) => call.startsWith("lip:")), false);

  const broken = createDb({ pipeline_stage: "face_swapping", credits_charged: 14, credits_refunded: false, user_id: "user-1" });
  const brokenDeps = deps(broken, {
    pollJob: async () => ({ ok: true, status: "succeeded", outputUrl: "https://cdn.example/swapped.mp4", errorMessage: "" }),
    extractAudio: async () => {
      throw new Error("ffmpeg boom");
    },
  });
  const refunded = await advanceVoiceSwap("vid-1", baseVideo(), brokenDeps);
  assert.equal(refunded.body.status, "failed");
  assert.equal(refunded.body.error_message, "Voice swap failed");
  assert.equal(broken.row.pipeline_stage, "failed");
  assert.equal(broken.refunds(), 1);
  assert.equal(brokenDeps.calls.some((call) => call.startsWith("submit:")), false);

  const silent = createDb({ pipeline_stage: "face_swapping", credits_charged: 24, credits_refunded: false, user_id: "user-1" });
  const silentDeps = deps(silent, {
    pollJob: async () => ({ ok: true, status: "succeeded", outputUrl: "https://cdn.example/swapped.mp4", errorMessage: "" }),
    extractAudio: async () => {
      throw new Error("Source video has no audio");
    },
  });
  const noAudio = await advanceVoiceSwap("vid-1", baseVideo(), silentDeps);
  assert.equal(noAudio.body.status, "failed");
  assert.equal(noAudio.body.error_message, "Source video has no audio");
  assert.equal(silent.refunds(), 1);
  assert.equal(silentDeps.calls.some((call) => call.startsWith("submit:")), false);
  assert.equal(silentDeps.calls.some((call) => call.startsWith("lip:")), false);
});

test("body swap voice uses the same stages and LatentSync is the final video", async () => {
  const readyDb = createDb({ pipeline_stage: "body_swapping", credits_charged: 134, credits_refunded: false, user_id: "user-1" });
  const readyDeps = deps(readyDb, {
    pollJob: async () => ({ ok: true, status: "completed", outputUrl: "https://cdn.example/swapped.mp4", errorMessage: "" }),
  });
  const advanced = await advanceVoiceSwap(
    "vid-9",
    baseVideo({ type: "body_swap", pipeline_stage: "body_swapping" }),
    readyDeps,
  );
  assert.equal(advanced.body.pipeline_stage, "voice_swapping");
  assert.equal(readyDb.row.face_swapped_video_url, "https://cdn.example/swapped.mp4");
  assert.equal(readyDeps.calls.filter((call) => call !== "cleanup").length, 3);

  const voiceDb = createDb({
    pipeline_stage: "voice_swapping",
    credits_charged: 134,
    credits_refunded: false,
    user_id: "user-1",
    face_swapped_video_url: "https://cdn.example/swapped.mp4",
  });
  const voiceDeps = deps(voiceDb, {
    pollJob: async () => ({ ok: true, status: "completed", outputUrl: "https://cdn.example/voice.mp3", errorMessage: "" }),
  });
  const voiced = await advanceVoiceSwap(
    "vid-9",
    baseVideo({
      type: "body_swap",
      pipeline_stage: "voice_swapping",
      provider_job_id: "job-voice",
      face_swapped_video_url: "https://cdn.example/swapped.mp4",
    }),
    voiceDeps,
  );
  assert.equal(voiced.body.pipeline_stage, "lip_syncing");
  assert.deepEqual(voiceDeps.calls, ["lip:https://cdn.example/swapped.mp4:https://cdn.example/voice.mp3"]);

  const lipDb = createDb({
    pipeline_stage: "lip_syncing",
    credits_charged: 134,
    credits_refunded: false,
    user_id: "user-1",
  });
  const done = await advanceVoiceSwap(
    "vid-9",
    baseVideo({ type: "body_swap", pipeline_stage: "lip_syncing", provider_job_id: "job-lip" }),
    deps(lipDb, {
      pollJob: async () => ({ ok: true, status: "completed", outputUrl: "https://cdn.example/lipsync.mp4", errorMessage: "" }),
    }),
  );
  assert.equal(done.body.video_url, "https://cdn.example/lipsync.mp4");
  assert.equal(lipDb.row.status, "completed");

  const failedDb = createDb({ pipeline_stage: "body_swapping", credits_charged: 134, credits_refunded: false, user_id: "user-1" });
  const failed = await advanceVoiceSwap(
    "vid-9",
    baseVideo({ type: "body_swap", pipeline_stage: "body_swapping" }),
    deps(failedDb, {
      pollJob: async () => ({ ok: true, status: "failed", outputUrl: "", errorMessage: "" }),
    }),
  );
  assert.equal(failed.body.error_message, "Body swap failed");
  assert.equal(failedDb.refunds(), 1);
  const again = await advanceVoiceSwap(
    "vid-9",
    baseVideo({ type: "body_swap", pipeline_stage: "body_swapping" }),
    deps(failedDb, {
      pollJob: async () => ({ ok: true, status: "failed", outputUrl: "", errorMessage: "" }),
    }),
  );
  assert.equal(again.body.status, "failed");
  assert.equal(failedDb.refunds(), 1);

  const lipFail = createDb({ pipeline_stage: "lip_syncing", credits_charged: 134, credits_refunded: false, user_id: "user-1" });
  const lipFailed = await advanceVoiceSwap(
    "vid-9",
    baseVideo({ type: "body_swap", pipeline_stage: "lip_syncing", provider_job_id: "job-lip" }),
    deps(lipFail, {
      pollJob: async () => ({ ok: true, status: "failed", outputUrl: "", errorMessage: "Lip sync failed" }),
    }),
  );
  assert.equal(lipFailed.body.status, "failed");
  assert.equal(lipFail.row.credits_refunded, true);
  assert.equal(lipFail.refunds(), 1);
});
