import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { NextRequest } from "next/server";
import { installFetch, type FetchCall } from "../../../test/fetch-mock.ts";

process.env.STRIPE_SECRET_KEY = "sk_test_portal";
process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";

const { POST } = await import("./route.ts");

let restore = () => {};
afterEach(() => restore());

describe("POST /api/customer-portal", () => {
  test("opening the cancel screen does not delete videos", async () => {
    const installed = installFetch((call: FetchCall) => {
      if (call.url.includes("/auth/v1/user")) return { body: { id: "11111111-1111-4111-8111-111111111111" } };
      if (call.url.includes("/rest/v1/profiles")) return { body: [{ stripe_customer_id: "cus_1" }] };
      if (call.url.includes("/v1/billing_portal/sessions")) {
        return { body: { url: "https://billing.stripe.com/p/session_test" } };
      }
      return { status: 500, body: { error: "unexpected" } };
    });
    restore = installed.restore;

    const res = await POST(new NextRequest("http://localhost/api/customer-portal", {
      method: "POST",
      headers: { authorization: "Bearer session-token" },
    }));
    assert.equal(res.status, 200);
    assert.equal((await res.json()).url, "https://billing.stripe.com/p/session_test");
    assert.equal(
      installed.calls.some((call) => call.url.includes("/rest/v1/videos") || call.url.includes("/storage/v1/")),
      false,
    );
  });
});
