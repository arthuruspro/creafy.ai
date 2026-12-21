import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { NextRequest } from "next/server";
import { installFetch, type FetchCall, type FetchResult } from "../../../test/fetch-mock.ts";

process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";
process.env.WAVESPEED_API_KEY = "wavespeed-test-key";
process.env.HEYGEN_API_KEY = "heygen-test-key";

const { GET } = await import("./route.ts");

let restore = () => {};
afterEach(() => restore());

function statusRequest() {
  return new NextRequest("http://localhost/api/video-status?video_id=video-1", {
    headers: { authorization: "Bearer jwt" },
  });
}

type VideoRow = Record<string, unknown>;

function productAdRow(overrides: VideoRow = {}): VideoRow {
  return {
    id: "video-1",
    user_id: "user-1",
    type: "product_ad",
    provider: "wavespeed",
    pipeline_stage: "generating_composite",
    status: "processing",
    provider_job_id: "ws-job-1",
    script: "Buy this product today.",
    provider_voice_id: "voice_123",
    thumbnail_url: null,
    face_swapped_video_url: null,
    video_url: null,
    duration_seconds: 2,
    credits_charged: 23,
    credits_refunded: false,
    estimated_cost_usd: 0.226,
    ...overrides,
  };
}

function mockStatus(video: VideoRow, providers: {
  wavespeed?: FetchResult;
  heygenGet?: FetchResult;
  heygenPost?: FetchResult;
  heygenTranslation?: FetchResult;
  claim?: "ok" | "lost";
} = {}) {
  const installed = installFetch((call: FetchCall): FetchResult => {
    if (call.url.endsWith("/auth/v1/user")) return { body: { id: "user-1" } };
    if (call.method === "GET" && call.url.includes("/rest/v1/videos")) return { body: [{ ...video }] };
    if (call.url.includes("api.wavespeed.ai")) {
      return providers.wavespeed ?? { body: { data: { id: "ws-job-1", status: "processing", outputs: [] } } };
    }
    if (call.method === "POST" && call.url === "https://api.heygen.com/v3/videos") {
      return providers.heygenPost ?? { body: { data: { video_id: "hg-video-1" } } };
    }
    if (call.method === "GET" && call.url.includes("/v3/video-translations/")) {
      return providers.heygenTranslation ?? { status: 500, body: { error: "unexpected translation poll" } };
    }
    if (call.method === "GET" && call.url.includes("api.heygen.com/v3/videos/")) {
      return providers.heygenGet ?? { body: { data: { status: "processing" } } };
    }
    if (call.url.includes("credits_refunded=eq.false")) {
      if (video.credits_refunded === true) return { body: [] };
      Object.assign(video, call.body, { credits_refunded: true });
      return { body: [{ ...video }] };
    }
    if (call.url.includes("pipeline_stage=eq.generating_composite")) {
      if (providers.claim === "lost" || video.pipeline_stage !== "generating_composite") return { body: [] };
      Object.assign(video, call.body);
      return { body: [{ ...video }] };
    }
    if (call.url.includes("pipeline_stage=eq.submitting_video")) {
      if (video.pipeline_stage !== "submitting_video") return { body: [] };
      Object.assign(video, call.body);
      return { body: [{ ...video }] };
    }
    if (call.url.includes("/rpc/refund_credits")) {
      return { body: { success: true, credits_used: 0, credits_limit: 1000, credits_remaining: 1000 } };
    }
    if (call.method === "PATCH" && call.url.includes("/rest/v1/videos")) {
      Object.assign(video, call.body);
      return { body: [] };
    }
    return { status: 500, body: { error: `unexpected ${call.method} ${call.url}` } };
  });
  restore = installed.restore;
  return installed;
}

function heygenPosts(calls: FetchCall[]) {
  return calls.filter((call) => call.method === "POST" && call.url === "https://api.heygen.com/v3/videos");
}

describe("GET /api/video-status product ad", { concurrency: 1 }, () => {
  test("keeps polling WaveSpeed while the composite is processing", async () => {
    const installed = mockStatus(productAdRow());
    const res = await GET(statusRequest());
    assert.deepEqual(await res.json(), { status: "processing", pipeline_stage: "generating_composite" });
    assert.equal(heygenPosts(installed.calls).length, 0);
    assert.equal(installed.calls.some((call) => call.url.includes("refund_credits")), false);
  });

  test("refunds once when the composite fails, including on a second poll", async () => {
    const video = productAdRow();
    const installed = mockStatus(video, {
      wavespeed: { body: { data: { status: "failed", error: "model rejected the product" } } },
    });
    const first = await GET(statusRequest());
    assert.equal(first.status, 200);
    assert.deepEqual(await first.json(), { status: "failed", error_message: "model rejected the product" });
    const refunds = installed.calls.filter((call) => call.url.includes("refund_credits"));
    assert.equal(refunds.length, 1);
    assert.deepEqual(refunds[0].body, { p_user_id: "user-1", p_amount: 23 });

    const second = await GET(statusRequest());
    assert.equal((await second.json()).status, "failed");
    assert.equal(installed.calls.filter((call) => call.url.includes("refund_credits")).length, 1);
  });

  test("moves generating_composite to generating_video with one HeyGen submit", async () => {
    const video = productAdRow();
    const composite = "https://cdn.example.test/composite.png";
    const installed = mockStatus(video, {
      wavespeed: { body: { data: { status: "completed", outputs: [composite] } } },
    });
    const res = await GET(statusRequest());
    assert.deepEqual(await res.json(), {
      status: "processing",
      pipeline_stage: "generating_video",
      thumbnail_url: composite,
    });
    assert.equal(video.provider, "heygen");
    assert.equal(video.provider_job_id, "hg-video-1");
    assert.equal(video.pipeline_stage, "generating_video");
    assert.equal(video.thumbnail_url, composite);
    assert.equal(video.face_swapped_video_url, composite);

    const submit = heygenPosts(installed.calls);
    assert.equal(submit.length, 1);
    assert.equal(submit[0].headers["x-api-key"], "heygen-test-key");
    assert.deepEqual(submit[0].body, {
      type: "image",
      image: { type: "url", url: composite },
      script: "Buy this product today.",
      voice_id: "voice_123",
      resolution: "1080p",
      aspect_ratio: "9:16",
      engine: { type: "heygen-avatar-6-turbo" },
    });

    const again = await GET(statusRequest());
    assert.equal((await again.json()).pipeline_stage, "generating_video");
    assert.equal(heygenPosts(installed.calls).length, 1);
  });

  test("a lost composite claim does not submit HeyGen", async () => {
    const installed = mockStatus(productAdRow(), {
      wavespeed: { body: { data: { status: "succeeded", outputs: [{ url: "https://cdn.example.test/composite.png" }] } } },
      claim: "lost",
    });
    const res = await GET(statusRequest());
    assert.deepEqual(await res.json(), {
      status: "processing",
      pipeline_stage: "submitting_video",
      thumbnail_url: "https://cdn.example.test/composite.png",
    });
    assert.equal(heygenPosts(installed.calls).length, 0);
  });

  test("refunds once when the HeyGen submit fails", async () => {
    const video = productAdRow();
    const installed = mockStatus(video, {
      wavespeed: { body: { data: { status: "completed", outputs: ["https://cdn.example.test/composite.png"] } } },
      heygenPost: { status: 400, body: { error: { message: "No face detected" } } },
    });
    const res = await GET(statusRequest());
    assert.deepEqual(await res.json(), { status: "failed", error_message: "No face detected" });
    assert.equal(video.status, "failed");
    assert.equal(video.credits_refunded, true);
    const refunds = installed.calls.filter((call) => call.url.includes("refund_credits"));
    assert.equal(refunds.length, 1);
    assert.deepEqual(refunds[0].body, { p_user_id: "user-1", p_amount: 23 });
    assert.equal(video.pipeline_stage, "failed");
  });

  test("completes stage 2 from HeyGen without replacing the quoted cost", async () => {
    const video = productAdRow({
      provider: "heygen",
      pipeline_stage: "generating_video",
      provider_job_id: "hg-video-1",
      thumbnail_url: "https://cdn.example.test/composite.png",
    });
    const installed = mockStatus(video, {
      heygenGet: { body: { data: { status: "completed", video_url: "https://files.heygen.ai/out.mp4", duration: 4, thumbnail_url: "https://files.heygen.ai/thumb.jpg" } } },
    });
    const res = await GET(statusRequest());
    const body = await res.json();
    assert.equal(body.status, "completed");
    assert.equal(body.pipeline_stage, "completed");
    assert.equal(body.video_url, "https://files.heygen.ai/out.mp4");
    assert.equal(body.thumbnail_url, "https://cdn.example.test/composite.png");
    assert.equal(body.duration_seconds, 2);
    assert.equal(video.status, "completed");
    assert.equal(video.estimated_cost_usd, 0.226);
    assert.equal(typeof video.completed_at, "string");
    assert.equal(installed.calls.some((call) => call.url.includes("refund_credits")), false);
  });

  test("refunds once when the HeyGen video fails", async () => {
    const video = productAdRow({
      provider: "heygen",
      pipeline_stage: "generating_video",
      provider_job_id: "hg-video-1",
    });
    const installed = mockStatus(video, {
      heygenGet: { body: { data: { status: "failed", failure_message: "voice failed" } } },
    });
    const first = await GET(statusRequest());
    assert.deepEqual(await first.json(), { status: "failed", error_message: "voice failed" });
    assert.equal(installed.calls.filter((call) => call.url.includes("refund_credits")).length, 1);
    const second = await GET(statusRequest());
    assert.equal((await second.json()).status, "failed");
    assert.equal(installed.calls.filter((call) => call.url.includes("refund_credits")).length, 1);
  });

  test("runs the composite, the talking video, and completion in order", async () => {
    const video = productAdRow();
    const composite = "https://cdn.example.test/composite.png";
    let wavespeedPolls = 0;
    let heygenGets = 0;
    const installed = installFetch((call: FetchCall): FetchResult => {
      if (call.url.endsWith("/auth/v1/user")) return { body: { id: "user-1" } };
      if (call.method === "GET" && call.url.includes("/rest/v1/videos")) return { body: [{ ...video }] };
      if (call.url.includes("api.wavespeed.ai")) {
        wavespeedPolls += 1;
        const status = wavespeedPolls === 1 ? "processing" : "completed";
        return { body: { data: { status, outputs: status === "completed" ? [composite] : [] } } };
      }
      if (call.method === "POST" && call.url === "https://api.heygen.com/v3/videos") {
        return { body: { data: { video_id: "hg-video-1" } } };
      }
      if (call.method === "GET" && call.url.includes("api.heygen.com/v3/videos/")) {
        heygenGets += 1;
        const status = heygenGets === 1 ? "processing" : "completed";
        return { body: { data: { status, video_url: status === "completed" ? "https://files.heygen.ai/final.mp4" : "" } } };
      }
      if (call.url.includes("pipeline_stage=eq.generating_composite")) {
        Object.assign(video, call.body);
        return { body: [{ ...video }] };
      }
      if (call.url.includes("pipeline_stage=eq.submitting_video")) {
        Object.assign(video, call.body);
        return { body: [{ ...video }] };
      }
      if (call.method === "PATCH" && call.url.includes("/rest/v1/videos")) {
        Object.assign(video, call.body);
        return { body: [] };
      }
      return { status: 500, body: { error: "unexpected" } };
    });
    restore = installed.restore;

    const waiting = await (await GET(statusRequest())).json();
    assert.equal(waiting.pipeline_stage, "generating_composite");

    const submitted = await (await GET(statusRequest())).json();
    assert.equal(submitted.status, "processing");
    assert.equal(submitted.pipeline_stage, "generating_video");
    assert.equal(submitted.thumbnail_url, composite);

    const rendering = await (await GET(statusRequest())).json();
    assert.equal(rendering.pipeline_stage, "generating_video");

    const done = await (await GET(statusRequest())).json();
    assert.equal(done.status, "completed");
    assert.equal(done.pipeline_stage, "completed");
    assert.equal(done.video_url, "https://files.heygen.ai/final.mp4");
    assert.equal(heygenPosts(installed.calls).length, 1);
    assert.equal(video.provider, "heygen");
  });

  test("face swap still polls WaveSpeed and does not call HeyGen", async () => {
    const installed = mockStatus({
      id: "video-1",
      user_id: "user-1",
      type: "face_swap",
      provider: "wavespeed",
      pipeline_stage: "face_swap",
      status: "processing",
      provider_job_id: "ws-face",
      credits_charged: 10,
      credits_refunded: false,
    }, {
      wavespeed: { body: { data: { status: "processing", outputs: [] } } },
    });
    const body = await (await GET(statusRequest())).json();
    assert.deepEqual(body, { status: "processing" });
    assert.equal(installed.calls.some((call) => call.url.includes("heygen.com")), false);
  });
});

function translateRow(overrides: VideoRow = {}): VideoRow {
  return {
    id: "video-1",
    user_id: "user-1",
    type: "video_translate",
    provider: "heygen",
    pipeline_stage: "video_translate",
    status: "processing",
    provider_job_id: "vt-job-1",
    source_video_path: "user-1/video-a.mp4",
    video_url: null,
    thumbnail_url: null,
    duration_seconds: 30,
    credits_charged: 75,
    credits_refunded: false,
    estimated_cost_usd: 0.75,
    ...overrides,
  };
}

describe("GET /api/video-status video translate", { concurrency: 1 }, () => {
  test("keeps polling while HeyGen reports pending or running", async () => {
    for (const status of ["pending", "running"]) {
      const installed = mockStatus(translateRow(), {
        heygenTranslation: { body: { data: { status } } },
      });
      const res = await GET(statusRequest());
      assert.deepEqual(await res.json(), { status: "processing", pipeline_stage: "video_translate" });
      const poll = installed.calls.find((call) => call.url.includes("/v3/video-translations/"));
      assert.equal(poll?.url, "https://api.heygen.com/v3/video-translations/vt-job-1");
      assert.equal(poll?.headers["x-api-key"], "heygen-test-key");
      assert.equal(installed.calls.some((call) => call.url.includes("/v3/videos/")), false);
      assert.equal(installed.calls.some((call) => call.url.includes("refund_credits")), false);
      restore();
    }
  });

  test("stores data.video_url and marks the row completed", async () => {
    const video = translateRow();
    const installed = mockStatus(video, {
      heygenTranslation: {
        body: {
          data: {
            status: "completed",
            url: "https://files.heygen.ai/not-the-video.mp4",
            video_url: "https://files.heygen.ai/translated.mp4",
            srt_caption_url: "https://files.heygen.ai/translated.srt",
            vtt_caption_url: "https://files.heygen.ai/translated.vtt",
            duration: 28,
          },
        },
      },
    });
    const res = await GET(statusRequest());
    assert.deepEqual(await res.json(), {
      status: "completed",
      pipeline_stage: "completed",
      video_url: "https://files.heygen.ai/translated.mp4",
      thumbnail_url: null,
      duration_seconds: 30,
    });
    assert.equal(video.status, "completed");
    assert.equal(video.pipeline_stage, "completed");
    assert.equal(video.video_url, "https://files.heygen.ai/translated.mp4");
    assert.equal(video.estimated_cost_usd, 0.75);
    assert.equal(video.duration_seconds, 30);
    assert.equal(typeof video.completed_at, "string");
    assert.equal(installed.calls.some((call) => call.url.includes("/v3/videos/")), false);
    assert.equal(installed.calls.some((call) => call.url.includes("refund_credits")), false);
  });

  test("refunds once when the translation fails, including on a second poll", async () => {
    const video = translateRow();
    const installed = mockStatus(video, {
      heygenTranslation: { body: { data: { status: "failed", failure_message: "no speech detected", failure_code: "no_speech" } } },
    });
    const first = await GET(statusRequest());
    assert.deepEqual(await first.json(), { status: "failed", error_message: "no speech detected" });
    assert.equal(video.credits_refunded, true);
    assert.equal(video.pipeline_stage, "failed");
    const refunds = installed.calls.filter((call) => call.url.includes("refund_credits"));
    assert.equal(refunds.length, 1);
    assert.deepEqual(refunds[0].body, { p_user_id: "user-1", p_amount: 75 });

    const second = await GET(statusRequest());
    assert.equal((await second.json()).status, "failed");
    assert.equal(installed.calls.filter((call) => call.url.includes("refund_credits")).length, 1);
    assert.equal(installed.calls.filter((call) => call.url.includes("/v3/video-translations/")).length, 1);
  });

  test("refunds once when completed has no video_url", async () => {
    const installed = mockStatus(translateRow(), {
      heygenTranslation: { body: { data: { status: "completed", url: "https://files.heygen.ai/ignored.mp4" } } },
    });
    const res = await GET(statusRequest());
    assert.deepEqual(await res.json(), { status: "failed", error_message: "Video translation completed without a video URL" });
    assert.equal(installed.calls.filter((call) => call.url.includes("refund_credits")).length, 1);
  });
});

describe("GET /api/video-status body swap voice", { concurrency: 1 }, () => {
  test("body swap without voice still completes from the WaveSpeed result", async () => {
    const video: VideoRow = {
      id: "video-1",
      user_id: "user-1",
      type: "body_swap",
      provider: "wavespeed",
      pipeline_stage: "body_swap",
      status: "processing",
      provider_job_id: "ws-body",
      credits_charged: 120,
      credits_refunded: false,
      duration_seconds: 10,
      thumbnail_url: null,
    };
    const installed = mockStatus(video, {
      wavespeed: { body: { data: { status: "completed", outputs: ["https://cdn.example/body.mp4"] } } },
    });
    const body = await (await GET(statusRequest())).json();
    assert.equal(body.status, "completed");
    assert.equal(body.video_url, "https://cdn.example/body.mp4");
    assert.equal(video.status, "completed");
    assert.equal(video.pipeline_stage, "completed");
    assert.equal(installed.calls.some((call) => call.url.includes("latentsync")), false);
    assert.equal(installed.calls.some((call) => call.url.includes("voice-changer")), false);
  });

  test("body swap with voice does not finish when the swap result is ready", async () => {
    const video: VideoRow = {
      id: "video-1",
      user_id: "user-1",
      type: "body_swap",
      provider: "wavespeed",
      pipeline_stage: "body_swapping",
      status: "processing",
      provider_job_id: "ws-body",
      source_video_path: "user-1/clip.mp4",
      target_voice_id: "Alicia",
      voice_swap_enabled: true,
      credits_charged: 134,
      credits_refunded: false,
      duration_seconds: 10,
    };
    const installed = mockStatus(video, {
      wavespeed: { body: { data: { status: "completed", outputs: ["https://cdn.example/body.mp4"] } } },
    });
    const body = await (await GET(statusRequest())).json();
    assert.equal(body.status, "processing");
    assert.equal(body.pipeline_stage, "body_swapping");
    assert.equal(video.status, "processing");
    assert.equal(installed.calls.some((call) => call.url.includes("latentsync")), false);
    assert.equal(installed.calls.some((call) => call.url.includes("voice-changer")), false);
  });

  test("face swap with voice does not finish when the swap result is ready", async () => {
    const video: VideoRow = {
      id: "video-1",
      user_id: "user-1",
      type: "face_swap",
      provider: "wavespeed",
      pipeline_stage: "face_swapping",
      status: "processing",
      provider_job_id: "ws-face",
      source_video_path: "user-1/clip.mp4",
      target_voice_id: "Alicia",
      voice_swap_enabled: true,
      credits_charged: 24,
      credits_refunded: false,
      duration_seconds: 10,
    };
    const installed = mockStatus(video, {
      wavespeed: { body: { data: { status: "completed", outputs: ["https://cdn.example/face.mp4"] } } },
    });
    const body = await (await GET(statusRequest())).json();
    assert.equal(body.status, "processing");
    assert.equal(body.pipeline_stage, "face_swapping");
    assert.notEqual(video.status, "completed");
    assert.equal(installed.calls.some((call) => call.url.includes("latentsync")), false);
  });

  test("body swap with voice refunds the full charge when the swap fails", async () => {
    const video: VideoRow = {
      id: "video-1",
      user_id: "user-1",
      type: "body_swap",
      provider: "wavespeed",
      pipeline_stage: "body_swapping",
      status: "processing",
      provider_job_id: "ws-body",
      voice_swap_enabled: true,
      target_voice_id: "Alicia",
      credits_charged: 134,
      credits_refunded: false,
    };
    const installed = mockStatus(video, {
      wavespeed: { body: { data: { status: "failed", error: "model rejected the clip" } } },
    });
    const first = await GET(statusRequest());
    assert.deepEqual(await first.json(), { status: "failed", error_message: "model rejected the clip" });
    const refunds = installed.calls.filter((call) => call.url.includes("refund_credits"));
    assert.equal(refunds.length, 1);
    assert.deepEqual(refunds[0].body, { p_user_id: "user-1", p_amount: 134 });
    assert.equal(installed.calls.some((call) => call.url.includes("latentsync")), false);

    const second = await GET(statusRequest());
    assert.equal((await second.json()).status, "failed");
    assert.equal(installed.calls.filter((call) => call.url.includes("refund_credits")).length, 1);
  });

  test("native UGC refunds once when WaveSpeed polling fails", async () => {
    const video: VideoRow = {
      id: "video-1",
      user_id: "user-1",
      type: "native_ugc",
      provider: "wavespeed",
      pipeline_stage: "native_ugc",
      status: "processing",
      provider_job_id: "ws-ugc",
      credits_charged: 64,
      credits_refunded: false,
      quality: "ultra",
    };
    const installed = mockStatus(video, {
      wavespeed: { body: { data: { status: "failed", error: "muse rejected the clip" } } },
    });
    const first = await GET(statusRequest());
    assert.deepEqual(await first.json(), { status: "failed", error_message: "muse rejected the clip" });
    assert.equal(installed.calls.filter((call) => call.url.includes("refund_credits")).length, 1);
    const second = await GET(statusRequest());
    assert.equal((await second.json()).status, "failed");
    assert.equal(installed.calls.filter((call) => call.url.includes("refund_credits")).length, 1);
  });
});
