import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { NextRequest } from "next/server";
import { installFetch, type FetchCall } from "../../../../test/fetch-mock.ts";

process.env.GROW_ADMIN_KEY = "grow-admin-key";
process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";

const { POST } = await import("./route.ts");

let restore = () => {};
afterEach(() => restore());

function post(body: unknown, headers: Record<string, string> = { "x-grow-admin-key": "grow-admin-key" }) {
  return new NextRequest("http://localhost/api/grow/campaign-budget", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

describe("POST /api/grow/campaign-budget", { concurrency: 1 }, () => {
  test("rejects unauthenticated requests", async () => {
    const res = await POST(post({ amount: 50 }, {}));
    assert.equal(res.status, 401);
  });

  test("updates Meta in cents and writes an audit row", async () => {
    const mock = installFetch((call: FetchCall) => {
      if (call.url.includes("/rest/v1/meta_ad_accounts")) {
        return { body: [{ access_token: "meta-token", currency: "USD", status: "active" }] };
      }
      if (call.method === "GET" && call.url.includes("graph.facebook.com/v21.0/555")) {
        return { body: { id: "555", name: "Prospecting", daily_budget: "5000", lifetime_budget: "0" } };
      }
      if (call.method === "POST" && call.url.includes("graph.facebook.com/v21.0/555")) {
        return { body: { success: true } };
      }
      if (call.url.includes("/rest/v1/meta_budget_changes")) {
        return { status: 201, body: [] };
      }
      return { status: 500, body: { error: "unexpected" } };
    });
    restore = mock.restore;

    const res = await POST(
      post({
        ad_account_id: "act_1",
        object_id: "555",
        object_type: "campaign",
        budget_kind: "daily_budget",
        amount: 50,
      }),
    );
    const body = (await res.json()) as { ok: boolean; cents: number; audit: boolean };
    assert.equal(res.status, 200);
    assert.equal(body.ok, true);
    assert.equal(body.cents, 5000);
    assert.equal(body.audit, true);

    const metaWrite = mock.calls.find((call) => call.method === "POST" && call.url.includes("graph.facebook.com/v21.0/555"));
    assert.equal(typeof metaWrite?.body, "string");
    assert.match(String(metaWrite?.body), /daily_budget=5000/);
    assert.equal(String(metaWrite?.body).includes("meta-token"), true);

    const audit = mock.calls.find((call) => call.url.includes("/rest/v1/meta_budget_changes"));
    assert.deepEqual(audit?.body, {
      ad_account_id: "act_1",
      object_type: "campaign",
      object_id: "555",
      object_name: "Prospecting",
      budget_kind: "daily_budget",
      previous_cents: 5000,
      new_cents: 5000,
      currency: "USD",
      confirmed: false,
    });
  });

  test("requires confirm when the new budget is more than double", async () => {
    const mock = installFetch((call: FetchCall) => {
      if (call.url.includes("/rest/v1/meta_ad_accounts")) {
        return { body: [{ access_token: "meta-token", currency: "USD", status: "active" }] };
      }
      if (call.method === "GET" && call.url.includes("graph.facebook.com/v21.0/555")) {
        return { body: { id: "555", name: "Prospecting", daily_budget: "2000" } };
      }
      return { status: 500, body: { error: "should not write" } };
    });
    restore = mock.restore;

    const res = await POST(
      post({
        ad_account_id: "act_1",
        object_id: "555",
        object_type: "campaign",
        budget_kind: "daily_budget",
        amount: 50,
      }),
    );
    const body = (await res.json()) as { ok: boolean; error: string };
    assert.equal(res.status, 409);
    assert.equal(body.ok, false);
    assert.match(body.error, /Confirme/);
    assert.equal(mock.calls.some((call) => call.method === "POST" && call.url.includes("graph.facebook.com")), false);
  });

  test("surfaces ads_management permission errors", async () => {
    const mock = installFetch((call: FetchCall) => {
      if (call.url.includes("/rest/v1/meta_ad_accounts")) {
        return { body: [{ access_token: "meta-token", currency: "USD", status: "active" }] };
      }
      if (call.method === "GET" && call.url.includes("graph.facebook.com/v21.0/555")) {
        return { body: { id: "555", name: "Prospecting", daily_budget: "5000" } };
      }
      if (call.method === "POST" && call.url.includes("graph.facebook.com/v21.0/555")) {
        return { status: 403, body: { error: { message: "Permissions error", code: 200 } } };
      }
      return { status: 500, body: { error: "unexpected" } };
    });
    restore = mock.restore;

    const res = await POST(
      post({
        ad_account_id: "act_1",
        object_id: "555",
        object_type: "campaign",
        budget_kind: "daily_budget",
        amount: 50,
      }),
    );
    const body = (await res.json()) as { error: string };
    assert.equal(res.status, 403);
    assert.match(body.error, /ads_management/);
  });
});
