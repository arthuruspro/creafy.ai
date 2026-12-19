import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { NextRequest } from "next/server";
import { installFetch, type FetchCall } from "../../../test/fetch-mock.ts";

process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";

const { OPTIONS, POST } = await import("./route.ts");

const USER = "11111111-1111-4111-8111-111111111111";
const FEEDBACK_ID = "22222222-2222-4222-8222-222222222222";

let restore = () => {};
afterEach(() => restore());

function post(body: unknown, token?: string, extraHeaders: Record<string, string> = {}) {
  return new NextRequest("http://localhost/api/feedback", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "user-agent": "CreafyTest/1.0",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...extraHeaders,
    },
    body: body == null ? undefined : JSON.stringify(body),
  });
}

function install(options: { unauthorized?: boolean; plan?: string | null } = {}) {
  const installed = installFetch((call: FetchCall) => {
    if (call.url.includes("/auth/v1/user")) {
      if (options.unauthorized) return { status: 401, body: { error: "invalid" } };
      return { body: { id: USER, email: "user@creafy.ai" } };
    }
    if (call.url.includes("/rest/v1/profiles")) {
      return { body: [{ plan: options.plan === undefined ? "growth" : options.plan }] };
    }
    if (call.method === "POST" && call.url.includes("/rest/v1/user_feedback")) {
      return { body: [{ id: FEEDBACK_ID }] };
    }
    return { status: 500, body: { error: "unexpected" } };
  });
  restore = installed.restore;
  return installed;
}

describe("POST /api/feedback", { concurrency: 1 }, () => {
  test("OPTIONS returns CORS headers for the app origin", async () => {
    const res = await OPTIONS();
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Access-Control-Allow-Origin"), "https://app.creafy.ai");
    assert.match(res.headers.get("Access-Control-Allow-Methods") || "", /POST/);
  });

  test("stores a valid submission with email, plan, and request user-agent", async () => {
    const installed = install();
    const res = await POST(post({
      category: "bug",
      message: "  The export button does nothing.  ",
      page_context: " /dashboard ",
    }, "session-token"));
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.deepEqual(body, { ok: true, id: FEEDBACK_ID });
    assert.equal(res.headers.get("Access-Control-Allow-Origin"), "https://app.creafy.ai");

    const insert = installed.calls.find((call) => call.method === "POST" && call.url.includes("/rest/v1/user_feedback"));
    assert.ok(insert);
    assert.equal(insert.headers.authorization, "Bearer service-role-key");
    assert.equal(insert.headers.apikey, "service-role-key");
    assert.deepEqual(insert.body, {
      user_id: USER,
      user_email: "user@creafy.ai",
      user_plan: "growth",
      category: "bug",
      message: "The export button does nothing.",
      page_context: "/dashboard",
      user_agent: "CreafyTest/1.0",
      status: "open",
    });
  });

  test("rejects an unknown category", async () => {
    const installed = install();
    const res = await POST(post({ category: "other", message: "Something broke" }, "session-token"));
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /category/);
    assert.equal(installed.calls.some((call) => call.url.includes("/rest/v1/user_feedback")), false);
  });

  test("rejects a message that is too short after trim", async () => {
    const installed = install();
    const res = await POST(post({ category: "suggestion", message: "  hi  " }, "session-token"));
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /message/);
    assert.equal(installed.calls.some((call) => call.url.includes("/rest/v1/user_feedback")), false);
  });

  test("rejects a missing bearer token", async () => {
    const installed = install();
    const res = await POST(post({ category: "bug", message: "Broken player" }));
    assert.equal(res.status, 401);
    assert.equal((await res.json()).error, "Unauthorized");
    assert.equal(installed.calls.length, 0);
  });

  test("rejects an invalid supabase token", async () => {
    const installed = install({ unauthorized: true });
    const res = await POST(post({ category: "billing", message: "Charged twice" }, "bad-token"));
    assert.equal(res.status, 401);
    assert.equal((await res.json()).error, "Invalid token");
    assert.equal(installed.calls.some((call) => call.url.includes("/rest/v1/user_feedback")), false);
  });
});
