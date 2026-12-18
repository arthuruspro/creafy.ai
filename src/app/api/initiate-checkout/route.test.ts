import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { NextRequest } from "next/server";
import { installFetch } from "../../../test/fetch-mock.ts";

process.env.META_CAPI_PIXEL_ID = "pixel-test";
process.env.META_CAPI_TOKEN = "token-test";

const { POST } = await import("./route.ts");

let restore = () => {};
afterEach(() => restore());

function post(body: unknown) {
  return new NextRequest("http://localhost/api/initiate-checkout", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/initiate-checkout", { concurrency: 1 }, () => {
  test("Pro monthly stays at 29 USD", async () => {
    const installed = installFetch(() => ({ body: { events_received: 1 } }));
    restore = installed.restore;
    const res = await POST(post({ event_id: "ic_pro" }));
    assert.equal(res.status, 200);
    const event = (installed.calls[0]?.body as { data: { event_name: string; event_id: string; custom_data: { value: number; currency: string; content_name?: string } }[] }).data[0];
    assert.equal(event.event_name, "InitiateCheckout");
    assert.equal(event.event_id, "ic_pro");
    assert.deepEqual(event.custom_data, { value: 29, currency: "USD" });
    assert.equal(event.custom_data.content_name, undefined);
  });

  test("other plans send their list price and currency", async () => {
    const installed = installFetch(() => ({ body: { events_received: 1 } }));
    restore = installed.restore;
    const res = await POST(post({ event_id: "ic_scale", plan: "scale", interval: "year", value: 1 }));
    assert.equal(res.status, 200);
    const event = (installed.calls[0]?.body as { data: { custom_data: { value: number; currency: string } }[] }).data[0];
    assert.equal(event.custom_data.value, 1788);
    assert.equal(event.custom_data.currency, "USD");
    assert.equal(installed.calls[0]?.url.includes("pixel-test"), true);
  });

  test("an unknown plan does not report a Pro value", async () => {
    const installed = installFetch(() => ({ body: { events_received: 1 } }));
    restore = installed.restore;
    const res = await POST(post({ event_id: "ic_bad", plan: "enterprise" }));
    assert.equal(res.status, 400);
    assert.equal(installed.calls.length, 0);
  });
});
