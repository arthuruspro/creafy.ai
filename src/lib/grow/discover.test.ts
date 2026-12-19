import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { installFetch, type FetchCall } from "../../test/fetch-mock.ts";
import { isProjectAdAccountName, parseMetaAdAccount } from "./discover.ts";

process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";

const { discoverMetaAdAccounts } = await import("./discover.ts");

let restore = () => {};
afterEach(() => {
  restore();
  delete process.env.META_ACCESS_TOKEN;
});

describe("Meta account discovery helpers", () => {
  test("keeps only Creafy and MINI ECOM account names", () => {
    assert.equal(isProjectAdAccountName("C08 - MINI ECOM - BMcom359"), true);
    assert.equal(isProjectAdAccountName("Creafy - Prime Gourmet"), true);
    assert.equal(isProjectAdAccountName("Roma Veículos"), false);
  });

  test("normalizes Graph ad account payloads", () => {
    assert.deepEqual(
      parseMetaAdAccount({
        id: "123",
        name: "C10 - MINI ECOM",
        account_status: 1,
        currency: "usd",
        timezone_name: "America/New_York",
      }),
      {
        ad_account_id: "act_123",
        name: "C10 - MINI ECOM",
        account_status: 1,
        currency: "USD",
        timezone: "America/New_York",
      },
    );
  });
});

describe("discoverMetaAdAccounts", { concurrency: 1 }, () => {
  test("upserts active project accounts, bans known disabled ones, and skips unknown banned accounts", async () => {
    process.env.META_ACCESS_TOKEN = "meta-discovery-token";
    const writes: FetchCall[] = [];
    const mock = installFetch((call) => {
      if (call.url.startsWith("https://graph.facebook.com/v21.0/me/adaccounts")) {
        if (call.url.includes("after=page2")) {
          return {
            body: {
              data: [
                { id: "act_3", name: "Roma Veículos", account_status: 2, currency: "BRL", timezone_name: "America/Sao_Paulo" },
                { id: "act_4", name: "C07 - MINI ECOM", account_status: 2, currency: "USD", timezone_name: "America/New_York" },
              ],
            },
          };
        }
        return {
          body: {
            data: [
              { id: "act_1", name: "C08 - MINI ECOM", account_status: 1, currency: "USD", timezone_name: "America/New_York" },
              { id: "act_2", name: "Other Brand", account_status: 1, currency: "USD", timezone_name: "America/New_York" },
            ],
            paging: { next: "https://graph.facebook.com/v21.0/me/adaccounts?after=page2" },
          },
        };
      }
      if (call.url.includes("/rest/v1/meta_ad_accounts") && call.method === "GET") {
        return { body: [{ id: "row-4", ad_account_id: "act_4", status: "active" }] };
      }
      writes.push(call);
      return { status: 201, body: [] };
    });
    restore = mock.restore;

    const result = await discoverMetaAdAccounts();
    assert.equal(result.ok, true);
    assert.equal(result.upserted, 1);
    assert.equal(result.banned, 1);

    const upsert = writes.find((call) => call.method === "POST" && call.url.includes("on_conflict=ad_account_id"));
    assert.ok(upsert);
    assert.deepEqual(upsert?.body, {
      label: "C08 - MINI ECOM",
      ad_account_id: "act_1",
      access_token: "meta-discovery-token",
      currency: "USD",
      timezone: "America/New_York",
      status: "active",
      updated_at: (upsert?.body as { updated_at: string }).updated_at,
    });

    const ban = writes.find((call) => call.method === "PATCH");
    assert.ok(ban?.url.includes("ad_account_id=eq.act_4"));
    assert.equal((ban?.body as { status: string }).status, "banned");
    assert.equal(
      writes.some((call) => JSON.stringify(call.body || {}).includes("act_3") || JSON.stringify(call.body || {}).includes("Roma")),
      false,
    );
  });

  test("logs discovery failure and does not throw", async () => {
    process.env.META_ACCESS_TOKEN = "meta-discovery-token";
    const mock = installFetch((call) => {
      if (call.url.includes("/me/adaccounts")) {
        return { status: 400, body: { error: { message: "Invalid OAuth access token.", code: 190 } } };
      }
      return { body: [] };
    });
    restore = mock.restore;

    const result = await discoverMetaAdAccounts();
    assert.equal(result.ok, false);
    assert.equal(result.error, "discovery_failed");
    assert.match(result.message || "", /token_expired|Token expirado/);
  });
});
