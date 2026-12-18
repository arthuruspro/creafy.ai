import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { NextRequest } from "next/server";
import { installFetch, type FetchCall, type FetchResult } from "../../../test/fetch-mock.ts";
import { clearVideoTranslateLanguageCache } from "../../../lib/video-translate-languages.ts";

const MAX_VIDEO_BYTES = 32 * 1024 * 1024;

process.env.HEYGEN_API_KEY = "heygen-test-key";
process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";

const { OPTIONS, POST } = await import("./route.ts");

const USER = "user-1";
const VIDEO = `${USER}/video-a.mp4`;

let restore = () => {};
afterEach(() => {
  restore();
  clearVideoTranslateLanguageCache();
});

function post(body: unknown, token = "jwt") {
  return new NextRequest("http://localhost/api/video-translate", {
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
  infoStatus?: number;
  infoBody?: unknown;
  heygenStatus?: number;
  heygenBody?: unknown;
  languagesStatus?: number;
  languagesBody?: unknown;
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
    if (call.url.includes("/object/info/creafy-uploads/")) {
      return {
        status: overrides.infoStatus ?? 200,
        body: overrides.infoBody ?? { size: 1024, contentType: "video/mp4" },
      };
    }
    if (call.url.includes("/object/sign/creafy-uploads/")) {
      const encoded = call.url.split("/object/sign/creafy-uploads/")[1];
      return { body: { signedURL: `/object/sign/creafy-uploads/${encoded}?token=abc` } };
    }
    if (call.url === "https://api.heygen.com/v3/video-translations/languages") {
      return {
        status: overrides.languagesStatus ?? 200,
        body: overrides.languagesBody ?? {
          data: {
            languages: ["English", "Hidden"],
            available_on_current_plan: ["Portuguese (Brazil)", "English"],
          },
        },
      };
    }
    if (call.url.includes("/rpc/deduct_credits")) {
      return {
        body: overrides.deduct ?? {
          success: true,
          credits_used: 75,
          credits_limit: 1000,
          credits_remaining: 925,
        },
      };
    }
    if (call.url.includes("/rpc/refund_credits")) {
      return { body: { success: true, credits_used: 0, credits_limit: 1000, credits_remaining: 1000 } };
    }
    if (call.method === "POST" && call.url === "https://api.heygen.com/v3/video-translations") {
      return {
        status: overrides.heygenStatus ?? 200,
        body: overrides.heygenBody ?? { data: { video_translation_ids: ["vt-job-1"], warnings: [] } },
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
  video_path: VIDEO,
  duration_seconds: 30,
  target_language: "Portuguese (Brazil)",
};

describe("POST /api/video-translate", { concurrency: 1 }, () => {
  test("rejects auth, JSON, path, duration, language, and speaker before charging", async () => {
    assert.equal((await POST(new NextRequest("http://localhost/api/video-translate", { method: "POST" }))).status, 401);

    const cases: unknown[] = [
      "not-json",
      { duration_seconds: 30, target_language: "English" },
      { ...validBody, video_path: "other-user/video-a.mp4" },
      { ...validBody, video_path: `${USER}/../secret.mp4` },
      { ...validBody, duration_seconds: 0 },
      { ...validBody, duration_seconds: 120.01 },
      { ...validBody, duration_seconds: "30" },
      { ...validBody, target_language: "  " },
      { ...validBody, speaker_num: 0 },
      { ...validBody, speaker_num: 1.5 },
      { ...validBody, speaker_num: 21 },
    ];
    for (const body of cases) {
      restore();
      clearVideoTranslateLanguageCache();
      const installed = mockApi();
      const res = await POST(post(body));
      assert.ok(res.status === 400 || res.status === 403, `expected 400 or 403, got ${res.status}`);
      assert.equal(installed.calls.some((call) => call.url.includes("deduct_credits")), false);
      assert.equal(installed.calls.some((call) => call.method === "POST" && call.url.endsWith("/v3/video-translations")), false);
    }
  });

  test("rejects a file over 32 MB before charging", async () => {
    const installed = mockApi({ infoBody: { size: MAX_VIDEO_BYTES + 1 } });
    const res = await POST(post(validBody));
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error, "Video must be 32 MB or smaller");
    assert.equal(installed.calls.some((call) => call.url.includes("deduct_credits")), false);
    assert.equal(installed.calls.some((call) => call.url.includes("heygen.com")), false);
  });

  test("rejects a language that is not on the current plan", async () => {
    const installed = mockApi();
    const res = await POST(post({ ...validBody, target_language: "Hidden" }));
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error, "target_language is not available");
    assert.equal(installed.calls.some((call) => call.url.includes("deduct_credits")), false);
  });

  test("blocks an inactive subscription before the credit deduction", async () => {
    const installed = mockApi({ profile: [{ subscription_status: "past_due" }] });
    const res = await POST(post(validBody));
    assert.equal(res.status, 403);
    assert.equal((await res.json()).error, "Subscription inactive");
    assert.equal(installed.calls.some((call) => call.url.includes("deduct_credits")), false);
  });

  test("returns 402 and does not call HeyGen translate", async () => {
    const installed = mockApi({
      deduct: { success: false, credits_used: 990, credits_limit: 1000, credits_remaining: 10 },
    });
    const res = await POST(post(validBody));
    const body = await res.json();
    assert.equal(res.status, 402);
    assert.equal(body.error, "insufficient_credits");
    assert.equal(body.credits_required, 75);
    assert.equal(body.credits_remaining, 10);
    assert.equal(installed.calls.some((call) => call.method === "POST" && call.url === "https://api.heygen.com/v3/video-translations"), false);
  });

  test("charges 2.5 credits per second and submits precision mode", async () => {
    const installed = mockApi({ infoBody: { size: MAX_VIDEO_BYTES } });
    const res = await POST(post({ ...validBody, target_language: "  Portuguese (Brazil)  ", speaker_num: 2 }));
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("access-control-allow-origin"), "https://app.creafy.ai");
    assert.deepEqual(body, {
      video_id: "video-1",
      status: "processing",
      credits_charged: 75,
      credits_remaining: 925,
      credits_limit: 1000,
    });

    const deduct = installed.calls.find((call) => call.url.includes("deduct_credits"));
    assert.deepEqual(deduct?.body, { p_user_id: USER, p_amount: 75 });

    const heygen = installed.calls.find((call) => call.method === "POST" && call.url === "https://api.heygen.com/v3/video-translations");
    assert.equal(heygen?.headers["x-api-key"], "heygen-test-key");
    assert.match(String(heygen?.headers["idempotency-key"]), /^[0-9a-f-]{36}$/);
    assert.deepEqual(heygen?.body, {
      video: {
        type: "url",
        url: `https://example.supabase.co/storage/v1/object/sign/creafy-uploads/${encodeURIComponent(USER)}/${encodeURIComponent("video-a.mp4")}?token=abc`,
      },
      output_languages: ["Portuguese (Brazil)"],
      mode: "precision",
      title: "Creafy Video Translator",
      speaker_num: 2,
    });

    const insert = installed.calls.find((call) => call.method === "POST" && call.url.endsWith("/rest/v1/videos"));
    assert.deepEqual(insert?.body, {
      user_id: USER,
      script: "",
      type: "video_translate",
      provider: "heygen",
      pipeline_stage: "video_translate",
      status: "processing",
      provider_job_id: "vt-job-1",
      source_video_path: VIDEO,
      duration_seconds: 30,
      credits_charged: 75,
      credits_refunded: false,
      estimated_cost_usd: 0.75,
    });
  });

  test("a 60 second video is 150 credits and US$ 1.50", async () => {
    const installed = mockApi({
      deduct: { success: true, credits_used: 150, credits_limit: 1000, credits_remaining: 850 },
    });
    const res = await POST(post({ ...validBody, duration_seconds: 60, speaker_num: null }));
    assert.equal((await res.json()).credits_charged, 150);
    const deduct = installed.calls.find((call) => call.url.includes("deduct_credits"));
    assert.equal((deduct?.body as { p_amount: number }).p_amount, 150);
    const heygen = installed.calls.find((call) => call.method === "POST" && call.url === "https://api.heygen.com/v3/video-translations");
    assert.equal(Object.prototype.hasOwnProperty.call(heygen?.body, "speaker_num"), false);
    const row = installed.calls.find((call) => call.method === "POST" && call.url.endsWith("/rest/v1/videos"))?.body as {
      duration_seconds: number;
      credits_charged: number;
      estimated_cost_usd: number;
    };
    assert.equal(row.duration_seconds, 60);
    assert.equal(row.credits_charged, 150);
    assert.equal(row.estimated_cost_usd, 1.5);
  });

  test("one second rounds 2.5 credits up to 3 and stores the real US$ 0.025", async () => {
    const installed = mockApi();
    const res = await POST(post({ ...validBody, duration_seconds: 1 }));
    assert.equal((await res.json()).credits_charged, 3);
    const row = installed.calls.find((call) => call.method === "POST" && call.url.endsWith("/rest/v1/videos"))?.body as {
      credits_charged: number;
      estimated_cost_usd: number;
      duration_seconds: number;
    };
    assert.equal(row.credits_charged, 3);
    assert.equal(row.estimated_cost_usd, 0.025);
    assert.equal(row.duration_seconds, 1);
  });

  test("refunds the full charge when HeyGen does not create a job", async () => {
    const installed = mockApi({ heygenStatus: 400, heygenBody: { error: { message: "video too large" } } });
    const res = await POST(post(validBody));
    assert.equal(res.status, 502);
    const refund = installed.calls.find((call) => call.url.includes("refund_credits"));
    assert.deepEqual(refund?.body, { p_user_id: USER, p_amount: 75 });
    assert.equal(installed.calls.some((call) => call.url.endsWith("/rest/v1/videos")), false);
  });

  test("refunds the full charge when the video row is not saved", async () => {
    const installed = mockApi({ insertStatus: 500, insertBody: { message: "db down" } });
    const res = await POST(post(validBody));
    assert.equal(res.status, 500);
    assert.equal((await res.json()).error, "Failed to save video");
    const refund = installed.calls.find((call) => call.url.includes("refund_credits"));
    assert.deepEqual(refund?.body, { p_user_id: USER, p_amount: 75 });
  });

  test("OPTIONS allows the app origin", async () => {
    const res = await OPTIONS();
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("access-control-allow-origin"), "https://app.creafy.ai");
    assert.match(res.headers.get("access-control-allow-methods") || "", /POST/);
  });
});
