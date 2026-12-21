import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { NextRequest } from "next/server";
import { installFetch, type FetchCall, type FetchResult } from "../../../test/fetch-mock.ts";

process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";
process.env.WAVESPEED_API_KEY = "wavespeed-test-key";

const { POST } = await import("./route.ts");

const USER = "user-1";
let restore = () => {};
afterEach(() => restore());

function post(body: unknown) {
  return new NextRequest("http://localhost/api/native-ugc", {
    method: "POST",
    headers: { authorization: "Bearer jwt", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function mockApi(overrides: { wavespeedStatus?: number; insertStatus?: number } = {}) {
  const installed = installFetch((call: FetchCall): FetchResult => {
    if (call.url.endsWith("/auth/v1/user")) return { body: { id: USER } };
    if (call.url.includes("/rest/v1/profiles")) return { body: [{ subscription_status: "active" }] };
    if (call.url.includes("/object/sign/creafy-uploads/")) {
      const encoded = call.url.split("/object/sign/creafy-uploads/")[1];
      return { body: { signedURL: `https://cdn.example.test/${decodeURIComponent(encoded)}` } };
    }
    if (call.url.includes("/rpc/deduct_credits")) {
      return { body: { success: true, credits_used: 64, credits_limit: 1000, credits_remaining: 936 } };
    }
    if (call.url.includes("/rpc/refund_credits")) {
      return { body: { success: true, credits_used: 0, credits_limit: 1000, credits_remaining: 1000 } };
    }
    if (call.url.includes("muse-video-2/")) {
      return { status: overrides.wavespeedStatus ?? 200, body: { data: { id: "ws-ugc-1" } } };
    }
    if (call.url.endsWith("/rest/v1/videos") && call.method === "POST") {
      if (overrides.insertStatus) return { status: overrides.insertStatus, body: { message: "db down" } };
      return { status: 201, body: [{ id: "video-1" }] };
    }
    return { status: 500, body: { error: `unexpected ${call.method} ${call.url}` } };
  });
  restore = installed.restore;
  return installed;
}

describe("POST /api/native-ugc", { concurrency: 1 }, () => {
  test("rejects duration outside 4..30 before charging", async () => {
    const installed = mockApi();
    const res = await POST(post({
      prompt: "A creator talks to camera",
      duration_seconds: 3,
      person_image_path: `${USER}/person_image-a.jpg`,
    }));
    assert.equal(res.status, 400);
    assert.equal(installed.calls.some((call) => call.url.includes("deduct_credits")), false);
  });

  test("charges 8 credits per second and uses image-to-video for one image", async () => {
    const installed = mockApi();
    const res = await POST(post({
      script: "Try this today.",
      duration_seconds: 8,
      person_image_path: `${USER}/person_image-a.jpg`,
    }));
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.credits_charged, 64);
    const muse = installed.calls.find((call) => call.url.includes("muse-video-2/image-to-video"));
    assert.equal(muse?.url, "https://api.wavespeed.ai/api/v3/meta/muse-video-2/image-to-video");
    assert.equal((muse?.body as { duration: number }).duration, 8);
  });

  test("refunds the charge when WaveSpeed fails or the row is not saved", async () => {
    let installed = mockApi({ wavespeedStatus: 500 });
    let res = await POST(post({
      prompt: "A creator talks to camera",
      duration_seconds: 8,
      person_image_path: `${USER}/person_image-a.jpg`,
    }));
    assert.equal(res.status, 502);
    assert.deepEqual(installed.calls.find((call) => call.url.includes("refund_credits"))?.body, {
      p_user_id: USER,
      p_amount: 64,
    });

    restore();
    installed = mockApi({ insertStatus: 500 });
    res = await POST(post({
      prompt: "A creator talks to camera",
      duration_seconds: 8,
      person_image_path: `${USER}/person_image-a.jpg`,
    }));
    assert.equal(res.status, 500);
    assert.deepEqual(installed.calls.find((call) => call.url.includes("refund_credits"))?.body, {
      p_user_id: USER,
      p_amount: 64,
    });
  });
});
