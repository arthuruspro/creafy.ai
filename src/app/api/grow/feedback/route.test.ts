import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { NextRequest } from "next/server";
import { installFetch, type FetchCall } from "../../../../test/fetch-mock.ts";

process.env.GROW_ADMIN_KEY = "grow-admin-key";
process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";

const { GET, PATCH } = await import("./route.ts");

const FEEDBACK_ID = "22222222-2222-4222-8222-222222222222";

let restore = () => {};
afterEach(() => restore());

function growGet(headers: Record<string, string> = { "x-grow-admin-key": "grow-admin-key" }) {
  return new NextRequest("http://localhost/api/grow/feedback", { method: "GET", headers });
}

function growPatch(body: unknown, headers: Record<string, string> = { "x-grow-admin-key": "grow-admin-key" }) {
  return new NextRequest("http://localhost/api/grow/feedback", {
    method: "PATCH",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

const SAMPLE = {
  id: FEEDBACK_ID,
  user_id: "11111111-1111-4111-8111-111111111111",
  user_email: "user@creafy.ai",
  user_plan: "pro",
  category: "bug",
  message: "Player stuck",
  page_context: "/dashboard",
  user_agent: "Mozilla/5.0",
  status: "open",
  created_at: "2026-12-19T12:00:00.000Z",
};

describe("GET /api/grow/feedback", { concurrency: 1 }, () => {
  test("rejects requests without grow auth", async () => {
    const installed = installFetch(() => ({ body: [] }));
    restore = installed.restore;
    const res = await GET(growGet({}));
    assert.equal(res.status, 401);
    assert.equal((await res.json()).error, "Unauthorized");
    assert.equal(installed.calls.length, 0);
  });

  test("lists feedback newest first with summary counts", async () => {
    const installed = installFetch((call: FetchCall) => {
      if (call.url.includes("/rest/v1/user_feedback")) {
        return {
          body: [
            SAMPLE,
            { ...SAMPLE, id: "33333333-3333-4333-8333-333333333333", status: "resolved", category: "billing" },
          ],
        };
      }
      return { status: 500, body: { error: "unexpected" } };
    });
    restore = installed.restore;

    const res = await GET(growGet());
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.items.length, 2);
    assert.deepEqual(body.counts, { total: 2, open: 1, resolved: 1 });
    assert.match(installed.calls[0]?.url || "", /order=created_at\.desc/);
    assert.match(installed.calls[0]?.url || "", /limit=200/);
    assert.equal(installed.calls[0]?.headers.authorization, "Bearer service-role-key");
  });
});

describe("PATCH /api/grow/feedback", { concurrency: 1 }, () => {
  test("rejects requests without grow auth", async () => {
    const installed = installFetch(() => ({ body: [] }));
    restore = installed.restore;
    const res = await PATCH(growPatch({ id: FEEDBACK_ID, status: "resolved" }, {}));
    assert.equal(res.status, 401);
    assert.equal(installed.calls.length, 0);
  });

  test("marks an item resolved", async () => {
    const installed = installFetch((call: FetchCall) => {
      if (call.method === "PATCH" && call.url.includes("/rest/v1/user_feedback")) {
        return { body: [{ ...SAMPLE, status: "resolved" }] };
      }
      return { status: 500, body: { error: "unexpected" } };
    });
    restore = installed.restore;

    const res = await PATCH(growPatch({ id: FEEDBACK_ID, status: "resolved" }));
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.item.status, "resolved");
    assert.equal(installed.calls[0]?.method, "PATCH");
    assert.match(installed.calls[0]?.url || "", new RegExp(`id=eq\\.${FEEDBACK_ID}`));
    assert.deepEqual(installed.calls[0]?.body, { status: "resolved" });
  });

  test("rejects an invalid status", async () => {
    const installed = installFetch(() => ({ body: [] }));
    restore = installed.restore;
    const res = await PATCH(growPatch({ id: FEEDBACK_ID, status: "closed" }));
    assert.equal(res.status, 400);
    assert.equal(installed.calls.length, 0);
  });
});
