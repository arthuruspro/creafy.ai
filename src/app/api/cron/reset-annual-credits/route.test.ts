import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { NextRequest } from "next/server";
import { installFetch } from "../../../../test/fetch-mock.ts";

process.env.CRON_SECRET = "cron-test-secret";
process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";

const { GET } = await import("./route.ts");

let restore = () => {};
afterEach(() => restore());

function cron(token?: string) {
  return new NextRequest("http://localhost/api/cron/reset-annual-credits", {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
}

describe("GET /api/cron/reset-annual-credits", { concurrency: 1 }, () => {
  test("rejects callers that do not have the cron secret", async () => {
    const installed = installFetch(() => ({ body: [] }));
    restore = installed.restore;
    const res = await GET(cron("wrong"));
    assert.equal(res.status, 401);
    assert.equal(installed.calls.length, 0);
  });

  test("resets only annual subscribers whose credit month has elapsed", async () => {
    const due = new Date();
    due.setUTCMonth(due.getUTCMonth() - 2);
    const fresh = new Date();
    fresh.setUTCDate(fresh.getUTCDate() - 10);
    const installed = installFetch((call) => {
      if (call.method === "GET") {
        return {
          body: [
            { id: "annual-due", credits_period_start: due.toISOString() },
            { id: "annual-fresh", credits_period_start: fresh.toISOString() },
          ],
        };
      }
      return { body: {} };
    });
    restore = installed.restore;

    const res = await GET(cron("cron-test-secret"));
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.checked, 2);
    assert.equal(body.reset, 1);
    const lookup = installed.calls[0];
    assert.match(lookup.url, /billing_interval=eq\.year/);
    assert.match(lookup.url, /subscription_status=eq\.active/);
    assert.doesNotMatch(lookup.url, /billing_interval=eq\.month/);
    const patches = installed.calls.filter((call) => call.method === "PATCH");
    assert.equal(patches.length, 1);
    assert.match(patches[0].url, /id=eq\.annual-due/);
    assert.match(patches[0].url, /billing_interval=eq\.year/);
    const patched = patches[0].body as { credits_used: number; videos_used: number; credits_period_start: string };
    assert.equal(patched.credits_used, 0);
    assert.equal(patched.videos_used, 0);
    assert.ok(patched.credits_period_start);
  });
});
