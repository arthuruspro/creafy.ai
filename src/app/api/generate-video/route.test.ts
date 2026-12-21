import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { NextRequest } from "next/server";
import { installFetch, type FetchCall, type FetchResult } from "../../../test/fetch-mock.ts";

process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";
process.env.HEYGEN_API_KEY = "heygen-test-key";
process.env.WAVESPEED_API_KEY = "wavespeed-test-key";

const { POST } = await import("./route.ts");

const USER = "user-1";
let restore = () => {};
afterEach(() => restore());

function post(body: unknown) {
  return new NextRequest("http://localhost/api/generate-video", {
    method: "POST",
    headers: { authorization: "Bearer jwt", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function mockApi(overrides: {
  deduct?: unknown;
  heygenStatus?: number;
  insertStatus?: number;
  insertBody?: unknown;
  wavespeedStatus?: number;
} = {}) {
  const installed = installFetch((call: FetchCall): FetchResult => {
    if (call.url.endsWith("/auth/v1/user")) return { body: { id: USER } };
    if (call.url.includes("/rest/v1/profiles")) return { body: [{ subscription_status: "active" }] };
    if (call.url.includes("/object/sign/creafy-uploads/")) {
      const encoded = call.url.split("/object/sign/creafy-uploads/")[1];
      return { body: { signedURL: `https://cdn.example.test/${decodeURIComponent(encoded)}` } };
    }
    if (call.url.includes("/rpc/deduct_credits")) {
      return {
        body: overrides.deduct ?? { success: true, credits_used: 5, credits_limit: 1000, credits_remaining: 995 },
      };
    }
    if (call.url.includes("/rpc/refund_credits")) {
      return { body: { success: true, credits_used: 0, credits_limit: 1000, credits_remaining: 1000 } };
    }
    if (call.url === "https://api.heygen.com/v3/videos") {
      return { status: overrides.heygenStatus ?? 200, body: { data: { video_id: "hg-1" } } };
    }
    if (call.url.includes("elevenlabs/eleven-v4-turbo") || call.url.includes("omni-human-2.0")) {
      return { status: overrides.wavespeedStatus ?? 200, body: { data: { id: "ws-ultra-1" } } };
    }
    if (call.url.endsWith("/rest/v1/videos") && call.method === "POST") {
      return { status: overrides.insertStatus ?? 201, body: overrides.insertBody ?? [{ id: "video-1" }] };
    }
    return { status: 500, body: { error: `unexpected ${call.method} ${call.url}` } };
  });
  restore = installed.restore;
  return installed;
}

describe("POST /api/generate-video", { concurrency: 1 }, () => {
  test("standard charges 5 credits per script second and refunds a failed HeyGen submit", async () => {
    const installed = mockApi({ heygenStatus: 500 });
    const res = await POST(post({
      script: "a".repeat(15),
      avatar_id: "avatar-1",
      voice_id: "voice-1",
    }));
    assert.equal(res.status, 502);
    const deduct = installed.calls.find((call) => call.url.includes("deduct_credits"));
    assert.deepEqual(deduct?.body, { p_user_id: USER, p_amount: 5 });
    const refund = installed.calls.find((call) => call.url.includes("refund_credits"));
    assert.deepEqual(refund?.body, { p_user_id: USER, p_amount: 5 });
  });

  test("standard refunds when the video row is not saved", async () => {
    const installed = mockApi({ insertStatus: 500, insertBody: { message: "db down" } });
    const res = await POST(post({
      script: "a".repeat(15),
      avatar_id: "avatar-1",
      voice_id: "voice-1",
    }));
    assert.equal(res.status, 500);
    const refund = installed.calls.find((call) => call.url.includes("refund_credits"));
    assert.deepEqual(refund?.body, { p_user_id: USER, p_amount: 5 });
  });

  test("ultra starts TTS, bills 10 credits per second with a 4s minimum, and refunds a failed submit", async () => {
    const installed = mockApi({
      deduct: { success: true, credits_used: 41, credits_limit: 1000, credits_remaining: 959 },
    });
    const res = await POST(post({
      quality: "ultra",
      script: "a".repeat(15),
      person_image_path: `${USER}/person_image-a.jpg`,
      tts_voice_id: "Alicia",
    }));
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.credits_charged, 41);
    assert.equal(body.quality, "ultra");
    assert.equal(body.pipeline_stage, "generating_tts");
    const tts = installed.calls.find((call) => call.url.includes("eleven-v4-turbo"));
    assert.equal(tts?.url, "https://api.wavespeed.ai/api/v3/elevenlabs/eleven-v4-turbo");
    assert.deepEqual(tts?.body, { text: "a".repeat(15), voice_id: "Alicia" });

    restore();
    const failed = mockApi({ wavespeedStatus: 500 });
    const failRes = await POST(post({
      quality: "ultra",
      script: "a".repeat(15),
      person_image_path: `${USER}/person_image-a.jpg`,
      tts_voice_id: "Alicia",
    }));
    assert.equal(failRes.status, 502);
    const refund = failed.calls.find((call) => call.url.includes("refund_credits"));
    assert.deepEqual(refund?.body, { p_user_id: USER, p_amount: 41 });
  });
});
