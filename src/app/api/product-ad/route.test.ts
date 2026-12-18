import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { NextRequest } from "next/server";
import { installFetch, type FetchCall, type FetchResult } from "../../../test/fetch-mock.ts";

process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";
process.env.WAVESPEED_API_KEY = "wavespeed-test-key";

const { OPTIONS, POST } = await import("./route.ts");

const USER = "user-1";
const PERSON = `${USER}/person_image-a.jpg`;
const PRODUCT = `${USER}/product_image-b.png`;
const AVATAR = "https://files2.heygen.ai/avatar/preview.webp";

let restore = () => {};
afterEach(() => restore());

function post(body: unknown, token = "jwt") {
  return new NextRequest("http://localhost/api/product-ad", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function mockApi(overrides: {
  authStatus?: number;
  profile?: unknown;
  deduct?: unknown;
  wavespeedStatus?: number;
  wavespeedBody?: unknown;
  insertStatus?: number;
  insertBody?: unknown;
} = {}) {
  const installed = installFetch((call: FetchCall): FetchResult => {
    if (call.url.endsWith("/auth/v1/user")) {
      if (overrides.authStatus) return { status: overrides.authStatus, body: {} };
      return { body: { id: USER } };
    }
    if (call.url.includes("/rest/v1/profiles")) {
      return { body: overrides.profile ?? [{ subscription_status: "active" }] };
    }
    if (call.url.includes("/object/sign/creafy-uploads/")) {
      const encoded = call.url.split("/object/sign/creafy-uploads/")[1];
      return { body: { signedURL: `https://cdn.example.test/${decodeURIComponent(encoded)}` } };
    }
    if (call.url.includes("/rpc/deduct_credits")) {
      return {
        body: overrides.deduct ?? {
          success: true,
          credits_used: 18,
          credits_limit: 1000,
          credits_remaining: 982,
        },
      };
    }
    if (call.url.includes("/rpc/refund_credits")) {
      return { body: { success: true, credits_used: 0, credits_limit: 1000, credits_remaining: 1000 } };
    }
    if (call.url.includes("/google/nano-banana-pro/edit")) {
      return {
        status: overrides.wavespeedStatus ?? 200,
        body: overrides.wavespeedBody ?? { data: { id: "ws-job-1" } },
      };
    }
    if (call.url.endsWith("/rest/v1/videos") && call.method === "POST") {
      return { status: overrides.insertStatus ?? 201, body: overrides.insertBody ?? [{ id: "video-1" }] };
    }
    return { status: 500, body: { error: `unexpected ${call.method} ${call.url}` } };
  });
  restore = installed.restore;
  return installed;
}

const validBody = {
  person_image_path: PERSON,
  product_image_path: PRODUCT,
  script: "a",
  voice_id: "voice_123",
};

describe("POST /api/product-ad", { concurrency: 1 }, () => {
  test("rejects auth, JSON, and input before charging", async () => {
    mockApi();
    assert.equal((await POST(new NextRequest("http://localhost/api/product-ad", { method: "POST" }))).status, 401);
    assert.equal((await POST(post("not-json"))).status, 400);
    assert.equal((await mockAndPost({ ...validBody, script: "   " })).status, 400);
    assert.equal((await mockAndPost({ ...validBody, script: "a".repeat(5001) })).status, 400);
    assert.equal((await mockAndPost({ ...validBody, voice_id: "  " })).status, 400);
    assert.equal((await mockAndPost({ ...validBody, scene_preset: "unboxing" })).status, 400);
    assert.equal((await mockAndPost({ ...validBody, custom_prompt: "x".repeat(501) })).status, 400);
    assert.equal((await mockAndPost({ product_image_path: PRODUCT, script: "a", voice_id: "voice_123" })).status, 400);

    const both = await mockAndPost({ ...validBody, avatar_image_url: AVATAR });
    assert.equal(both.status, 400);
    assert.match((await both.json()).error, /not both/);

    const badHost = await mockAndPost({ ...validBody, person_image_path: undefined, avatar_image_url: "https://notheygen.ai/a.png" });
    assert.equal(badHost.status, 400);

    const httpAvatar = await mockAndPost({
      product_image_path: PRODUCT,
      avatar_image_url: "http://files2.heygen.ai/a.png",
      script: "a",
      voice_id: "voice_123",
    });
    assert.equal(httpAvatar.status, 400);

    const otherUser = await mockAndPost({ ...validBody, product_image_path: "other-user/product_image-b.png" });
    assert.equal(otherUser.status, 403);

    const traversal = await mockAndPost({ ...validBody, person_image_path: `${USER}/../secret.png` });
    assert.equal(traversal.status, 403);
  });

  test("returns 402 insufficient_credits and does not call WaveSpeed", async () => {
    const installed = mockApi({
      deduct: { success: false, credits_used: 990, credits_limit: 1000, credits_remaining: 10 },
    });
    const res = await POST(post(validBody));
    const body = await res.json();
    assert.equal(res.status, 402);
    assert.equal(body.error, "insufficient_credits");
    assert.equal(body.credits_required, 18);
    assert.equal(body.credits_remaining, 10);
    assert.equal(body.credits_limit, 1000);
    assert.equal(installed.calls.some((call) => call.url.includes("nano-banana-pro")), false);
    assert.equal(installed.calls.some((call) => call.url.includes("refund_credits")), false);
  });

  test("blocks an inactive subscription before the credit deduction", async () => {
    const installed = mockApi({ profile: [{ subscription_status: "canceled" }] });
    const res = await POST(post(validBody));
    assert.equal(res.status, 403);
    assert.equal((await res.json()).error, "Subscription inactive");
    assert.equal(installed.calls.some((call) => call.url.includes("deduct_credits")), false);
  });

  test("charges 13 + estimated seconds * 5 and submits the composite", async () => {
    const installed = mockApi();
    const res = await POST(post({ ...validBody, script: `  ${"a".repeat(15)}  ` }));
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("access-control-allow-origin"), "https://app.creafy.ai");
    assert.deepEqual(body, {
      video_id: "video-1",
      status: "processing",
      pipeline_stage: "generating_composite",
      credits_charged: 18,
      credits_remaining: 982,
      credits_limit: 1000,
    });

    const deduct = installed.calls.find((call) => call.url.includes("deduct_credits"));
    assert.deepEqual(deduct?.body, { p_user_id: USER, p_amount: 18 });

    const wavespeed = installed.calls.find((call) => call.url.includes("nano-banana-pro/edit"));
    assert.equal(wavespeed?.url, "https://api.wavespeed.ai/api/v3/google/nano-banana-pro/edit");
    assert.equal(wavespeed?.headers.authorization, "Bearer wavespeed-test-key");
    const submitted = wavespeed?.body as { images: string[]; prompt: string; aspect_ratio: string; resolution: string };
    assert.deepEqual(submitted.images, [
      `https://cdn.example.test/${PERSON}`,
      `https://cdn.example.test/${PRODUCT}`,
    ]);
    assert.equal(submitted.aspect_ratio, "9:16");
    assert.equal(submitted.resolution, "1k");
    assert.match(submitted.prompt, /exact person's face/i);
    assert.match(submitted.prompt, /exact product label/i);
    assert.match(submitted.prompt, /holding the product/i);
    assert.deepEqual(Object.keys(submitted).sort(), ["aspect_ratio", "images", "prompt", "resolution"]);

    const insert = installed.calls.find((call) => call.method === "POST" && call.url.endsWith("/rest/v1/videos"));
    assert.deepEqual(insert?.body, {
      user_id: USER,
      type: "product_ad",
      provider: "wavespeed",
      pipeline_stage: "generating_composite",
      status: "processing",
      provider_job_id: "ws-job-1",
      script: "a".repeat(15),
      provider_voice_id: "voice_123",
      face_image_path: PERSON,
      duration_seconds: 1,
      credits_charged: 18,
      estimated_cost_usd: 0.176,
      credits_refunded: false,
    });
  });

  test("a 450 character script is 30 seconds, 163 credits, and US$ 1.626", async () => {
    const installed = mockApi({
      deduct: { success: true, credits_used: 163, credits_limit: 1000, credits_remaining: 837 },
    });
    const res = await POST(post({ ...validBody, script: "a".repeat(450), scene_preset: "desk" }));
    const body = await res.json();
    assert.equal(body.credits_charged, 163);
    const deduct = installed.calls.find((call) => call.url.includes("deduct_credits"));
    assert.equal((deduct?.body as { p_amount: number }).p_amount, 163);
    const insert = installed.calls.find((call) => call.method === "POST" && call.url.endsWith("/rest/v1/videos"));
    const row = insert?.body as { duration_seconds: number; credits_charged: number; estimated_cost_usd: number };
    assert.equal(row.duration_seconds, 30);
    assert.equal(row.credits_charged, 163);
    assert.equal(row.estimated_cost_usd, 1.626);
    const prompt = (installed.calls.find((call) => call.url.includes("nano-banana-pro"))?.body as { prompt: string }).prompt;
    assert.match(prompt, /desk/);
  });

  test("an avatar URL is the first image and a custom prompt is appended", async () => {
    const installed = mockApi();
    const res = await POST(post({
      avatar_image_url: AVATAR,
      product_image_path: PRODUCT,
      script: "a".repeat(16),
      voice_id: "voice_123",
      scene_preset: "selfie",
      custom_prompt: "  golden hour  ",
    }));
    assert.equal(res.status, 200);
    assert.equal((await res.json()).credits_charged, 23);
    const wavespeed = installed.calls.find((call) => call.url.includes("nano-banana-pro"));
    const submitted = wavespeed?.body as { images: string[]; prompt: string };
    assert.deepEqual(submitted.images, [AVATAR, `https://cdn.example.test/${PRODUCT}`]);
    assert.match(submitted.prompt, /selfie/);
    assert.match(submitted.prompt, /golden hour$/);
    const insert = installed.calls.find((call) => call.method === "POST" && call.url.endsWith("/rest/v1/videos"));
    const row = insert?.body as { face_image_path: string | null; duration_seconds: number; estimated_cost_usd: number };
    assert.equal(row.face_image_path, null);
    assert.equal(row.duration_seconds, 2);
    assert.equal(row.estimated_cost_usd, 0.226);
  });

  test("refunds the full charge when WaveSpeed does not create a job", async () => {
    const installed = mockApi({ wavespeedStatus: 500, wavespeedBody: { message: "busy" } });
    const res = await POST(post(validBody));
    assert.equal(res.status, 502);
    const refund = installed.calls.find((call) => call.url.includes("refund_credits"));
    assert.deepEqual(refund?.body, { p_user_id: USER, p_amount: 18 });
    assert.equal(installed.calls.some((call) => call.url.endsWith("/rest/v1/videos")), false);
  });

  test("refunds the full charge when the video row is not saved", async () => {
    const installed = mockApi({ insertStatus: 500, insertBody: { message: "db down" } });
    const res = await POST(post(validBody));
    assert.equal(res.status, 500);
    assert.equal((await res.json()).error, "Failed to save video");
    const refund = installed.calls.find((call) => call.url.includes("refund_credits"));
    assert.deepEqual(refund?.body, { p_user_id: USER, p_amount: 18 });
  });

  test("OPTIONS allows the app origin", async () => {
    const res = await OPTIONS();
    assert.equal(res.headers.get("access-control-allow-origin"), "https://app.creafy.ai");
  });
});

async function mockAndPost(body: unknown) {
  restore();
  const installed = mockApi();
  const res = await POST(post(body));
  if (res.status >= 400) {
    assert.equal(installed.calls.some((call) => call.url.includes("deduct_credits")), false);
  }
  return res;
}
