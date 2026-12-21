import assert from "node:assert/strict";
import test from "node:test";

process.env.WAVESPEED_API_KEY = "test-wavespeed";
process.env.SUPABASE_URL = "https://supabase.example";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role";

const { NextRequest } = await import("next/server");
const { POST } = await import("./route.ts");

type Mode = "ok" | "insufficient" | "insert-fail";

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
    if (url.includes("video-face-swap")) return Response.json({ data: { id: "job-face" } });
    if (url.includes("/rest/v1/videos")) {
      if (mode === "insert-fail") return Response.json({ message: "nope" }, { status: 500 });
      return Response.json([{ id: "video-1" }]);
    }
    return Response.json({ error: "unmocked" }, { status: 500 });
  };
  return calls;
}

function post(payload: Record<string, unknown>) {
  return new NextRequest("https://creafy.ai/api/face-swap", {
    method: "POST",
    headers: { authorization: "Bearer token", "content-type": "application/json" },
    body: JSON.stringify({
      source_video_path: "user-1/clip.mp4",
      face_image_path: "user-1/face.png",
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

test("POST /api/face-swap keeps face-only billing and prices optional voice swap", async () => {
  let calls = installFetch("ok");
  let res = await POST(post({}));
  assert.equal(res.status, 200);
  assert.equal(deducted(calls), 10);
  assert.equal(inserted(calls).pipeline_stage, "face_swap");
  assert.equal(inserted(calls).credits_charged, 10);
  assert.equal(inserted(calls).estimated_cost_usd, 0.1);
  assert.equal(inserted(calls).voice_swap_enabled, undefined);
  assert.deepEqual(
    calls.find((call) => call.url.includes("video-face-swap"))?.body,
    { video: calls.find((call) => call.url.includes("video-face-swap"))?.body.video, face_image: calls.find((call) => call.url.includes("video-face-swap"))?.body.face_image },
  );
  assert.equal(Object.keys(calls.find((call) => call.url.includes("video-face-swap"))?.body).sort().join(), "face_image,video");

  calls = installFetch("ok");
  res = await POST(post({ voice_swap_enabled: false, target_voice_id: "not-a-voice", duration_seconds: 600 }));
  assert.equal(res.status, 200);
  assert.equal(deducted(calls), 600);
  assert.equal(inserted(calls).pipeline_stage, "face_swap");
  assert.equal(inserted(calls).estimated_cost_usd, 6);

  calls = installFetch("ok");
  res = await POST(post({ voice_swap_enabled: true, target_voice_id: "Alicia", duration_seconds: 10 }));
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.credits_charged, 24);
  assert.equal(deducted(calls), 24);
  assert.equal(inserted(calls).voice_swap_enabled, true);
  assert.equal(inserted(calls).target_voice_id, "Alicia");
  assert.equal(inserted(calls).pipeline_stage, "face_swapping");
  assert.equal(inserted(calls).credits_charged, 24);
  assert.equal(inserted(calls).estimated_cost_usd, 0.24);
  assert.equal(Object.keys(calls.find((call) => call.url.includes("video-face-swap"))?.body).sort().join(), "face_image,video");

  calls = installFetch("ok");
  res = await POST(post({ voice_swap_enabled: true, target_voice_id: "Sarah", duration_seconds: 30 }));
  assert.equal(deducted(calls), 72);
  assert.equal(inserted(calls).estimated_cost_usd, 0.72);

  calls = installFetch("ok");
  res = await POST(post({ voice_swap_enabled: true, target_voice_id: "Sarah", duration_seconds: 60 }));
  assert.equal(deducted(calls), 144);
  assert.equal(inserted(calls).estimated_cost_usd, 1.44);

  calls = installFetch("ok");
  res = await POST(post({ voice_swap_enabled: true, target_voice_id: "Sarah", duration_seconds: 301 }));
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /5 minutes/);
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
  assert.equal(denied.credits_required, 24);
  assert.equal(calls.some((call) => call.url.includes("video-face-swap")), false);

  calls = installFetch("insert-fail");
  res = await POST(post({ voice_swap_enabled: true, target_voice_id: "Alicia", duration_seconds: 10 }));
  assert.equal(res.status, 500);
  assert.deepEqual(refunded(calls), [24]);

  calls = installFetch("insert-fail");
  res = await POST(post({ duration_seconds: 10 }));
  assert.equal(res.status, 500);
  assert.deepEqual(refunded(calls), [10]);
});
