import assert from "node:assert/strict";
import test from "node:test";

process.env.WAVESPEED_API_KEY = "test-wavespeed";
process.env.SUPABASE_URL = "https://supabase.example";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role";

const { NextRequest } = await import("next/server");
const { POST } = await import("./route.ts");

type Mode = "ok" | "insufficient" | "insert-fail" | "wavespeed-fail";

function installFetch(mode: Mode) {
  const calls: { url: string; body: any }[] = [];
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ url, body });
    if (url.includes("/auth/v1/user")) return Response.json({ id: "user-1" });
    if (url.includes("/rest/v1/profiles")) return Response.json([{ subscription_status: "active" }]);
    if (url.includes("/storage/v1/object/sign/")) {
      return Response.json({ signedURL: "/object/sign/creafy-uploads/file?token=abc" });
    }
    if (url.includes("/rpc/deduct_credits")) {
      if (mode === "insufficient") {
        return Response.json({ success: false, credits_used: 990, credits_limit: 1000, credits_remaining: 2 });
      }
      return Response.json({
        success: true,
        credits_used: body.p_amount,
        credits_limit: 1000,
        credits_remaining: 1000 - body.p_amount,
      });
    }
    if (url.includes("/rpc/refund_credits")) {
      return Response.json({ success: true, credits_used: 0, credits_limit: 1000, credits_remaining: 1000 });
    }
    if (url.includes("wavespeed-ai/flash-swap") || url.includes("muse-video-2/video-edit")) {
      if (mode === "wavespeed-fail") return Response.json({ message: "nope" }, { status: 502 });
      return Response.json({ data: { id: "job-body" } });
    }
    if (url.includes("/rest/v1/videos")) {
      if (mode === "insert-fail") return Response.json({ message: "nope" }, { status: 500 });
      return Response.json([{ id: "video-1" }]);
    }
    return Response.json({ error: "unmocked" }, { status: 500 });
  };
  return calls;
}

function post(payload: Record<string, unknown>) {
  return new NextRequest("https://creafy.ai/api/body-swap", {
    method: "POST",
    headers: { authorization: "Bearer token", "content-type": "application/json" },
    body: JSON.stringify({
      source_video_path: "user-1/clip.mp4",
      character_image_path: "user-1/character.png",
      duration_seconds: 10,
      ...payload,
    }),
  });
}

function deducted(calls: { url: string; body: any }[]) {
  return calls.find((call) => call.url.includes("/rpc/deduct_credits"))?.body?.p_amount;
}

function inserted(calls: { url: string; body: any }[]) {
  return calls.find((call) => call.url.includes("/rest/v1/videos") && !call.url.includes("/rpc/"))?.body;
}

function refunded(calls: { url: string; body: any }[]) {
  return calls.filter((call) => call.url.includes("/rpc/refund_credits")).map((call) => call.body?.p_amount);
}

function swapCall(calls: { url: string; body: any }[]) {
  return calls.find((call) => call.url.includes("wavespeed-ai/flash-swap"));
}

test("POST /api/body-swap keeps body-only billing and prices optional voice plus lip sync", async () => {
  let calls = installFetch("ok");
  let res = await POST(post({}));
  assert.equal(res.status, 200);
  assert.equal(deducted(calls), 120);
  assert.equal(inserted(calls).pipeline_stage, "body_swap");
  assert.equal(inserted(calls).credits_charged, 120);
  assert.equal(inserted(calls).estimated_cost_usd, 0.4);
  assert.equal(inserted(calls).voice_swap_enabled, undefined);
  assert.equal(inserted(calls).type, "body_swap");
  assert.equal(swapCall(calls)?.url, "https://api.wavespeed.ai/api/v3/wavespeed-ai/flash-swap");
  assert.equal(inserted(calls).quality, "standard");
  assert.deepEqual(Object.keys(swapCall(calls)?.body).sort(), ["image", "resolution", "video"]);
  assert.equal(swapCall(calls)?.body.resolution, "720p");
  assert.equal(typeof swapCall(calls)?.body.image, "string");
  assert.equal(typeof swapCall(calls)?.body.video, "string");

  calls = installFetch("ok");
  res = await POST(post({ voice_swap_enabled: false, target_voice_id: "not-a-voice", duration_seconds: 120, prompt: "keep the jacket" }));
  assert.equal(res.status, 200);
  assert.equal(deducted(calls), 1440);
  assert.equal(inserted(calls).pipeline_stage, "body_swap");
  assert.equal(inserted(calls).estimated_cost_usd, 4.8);
  assert.equal(inserted(calls).voice_swap_enabled, undefined);
  assert.equal(swapCall(calls)?.body.prompt, undefined);

  calls = installFetch("ok");
  res = await POST(post({ duration_seconds: 1 }));
  assert.equal(res.status, 200);
  assert.equal(deducted(calls), 12);
  assert.equal(inserted(calls).estimated_cost_usd, 0.12);

  calls = installFetch("ok");
  res = await POST(post({ voice_swap_enabled: true, target_voice_id: "Alicia", duration_seconds: 10 }));
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.credits_charged, 134);
  assert.equal(deducted(calls), 134);
  assert.equal(inserted(calls).voice_swap_enabled, true);
  assert.equal(inserted(calls).target_voice_id, "Alicia");
  assert.equal(inserted(calls).pipeline_stage, "body_swapping");
  assert.equal(inserted(calls).credits_charged, 134);
  assert.equal(inserted(calls).estimated_cost_usd, 0.54);
  assert.deepEqual(Object.keys(swapCall(calls)?.body).sort(), ["image", "resolution", "video"]);

  calls = installFetch("ok");
  res = await POST(post({ voice_swap_enabled: true, target_voice_id: "Sarah", duration_seconds: 1 }));
  assert.equal(res.status, 200);
  assert.equal(deducted(calls), 16);
  assert.equal(inserted(calls).estimated_cost_usd, 0.154);
  assert.equal(inserted(calls).duration_seconds, 1);

  calls = installFetch("ok");
  res = await POST(post({ voice_swap_enabled: true, target_voice_id: "Sarah", duration_seconds: 2 }));
  assert.equal(deducted(calls), 28);
  assert.equal(inserted(calls).estimated_cost_usd, 0.158);

  calls = installFetch("ok");
  res = await POST(post({ voice_swap_enabled: true, target_voice_id: "Sarah", duration_seconds: 121 }));
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /2 minutes/);
  assert.equal(deducted(calls), undefined);

  calls = installFetch("ok");
  res = await POST(post({ voice_swap_enabled: "yes", duration_seconds: 10 }));
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, "voice_swap_enabled must be a boolean");
  assert.equal(deducted(calls), undefined);

  calls = installFetch("ok");
  res = await POST(post({ voice_swap_enabled: true, target_voice_id: "not-a-voice", duration_seconds: 10 }));
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, "target_voice_id is not a supported voice");
  assert.equal(deducted(calls), undefined);

  calls = installFetch("insufficient");
  res = await POST(post({ voice_swap_enabled: true, target_voice_id: "Alicia", duration_seconds: 10 }));
  assert.equal(res.status, 402);
  const denied = await res.json();
  assert.equal(denied.error, "insufficient_credits");
  assert.equal(denied.credits_required, 134);
  assert.equal(calls.some((call) => call.url.includes("wavespeed-ai/flash-swap")), false);

  calls = installFetch("insert-fail");
  res = await POST(post({ voice_swap_enabled: true, target_voice_id: "Alicia", duration_seconds: 10 }));
  assert.equal(res.status, 500);
  assert.deepEqual(refunded(calls), [134]);

  calls = installFetch("insert-fail");
  res = await POST(post({ duration_seconds: 10 }));
  assert.equal(res.status, 500);
  assert.deepEqual(refunded(calls), [120]);

  calls = installFetch("wavespeed-fail");
  res = await POST(post({ voice_swap_enabled: true, target_voice_id: "Alicia", duration_seconds: 10 }));
  assert.equal(res.status, 502);
  assert.deepEqual(refunded(calls), [134]);
  assert.equal(inserted(calls), undefined);

  calls = installFetch("ok");
  res = await POST(post({ quality: "ultra", duration_seconds: 31 }));
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /30 seconds/);
  assert.equal(deducted(calls), undefined);

  calls = installFetch("ok");
  res = await POST(post({ quality: "ultra", duration_seconds: 10 }));
  assert.equal(res.status, 200);
  assert.equal(deducted(calls), 160);
  assert.equal(inserted(calls).quality, "ultra");
  assert.equal(inserted(calls).estimated_cost_usd, 1.6);
  const ultraCall = calls.find((call) => call.url.includes("muse-video-2/video-edit"));
  assert.equal(ultraCall?.url, "https://api.wavespeed.ai/api/v3/meta/muse-video-2/video-edit");
  assert.equal(typeof ultraCall?.body.video, "string");
  assert.equal(Array.isArray(ultraCall?.body.reference_images), true);
});
