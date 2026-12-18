import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { installFetch } from "../../../test/fetch-mock.ts";
import { clearVideoTranslateLanguageCache } from "../../../lib/video-translate-languages.ts";

process.env.HEYGEN_API_KEY = "heygen-test-key";

const { GET, OPTIONS } = await import("./route.ts");

let restore = () => {};
afterEach(() => {
  restore();
  clearVideoTranslateLanguageCache();
});

test("OPTIONS and GET return the plan languages for app.creafy.ai", async () => {
  const installed = installFetch(() => ({
    body: {
      data: {
        languages: ["English", "Hidden"],
        available_on_current_plan: ["Portuguese (Brazil)", "English"],
      },
    },
  }));
  restore = installed.restore;

  const preflight = await OPTIONS();
  assert.equal(preflight.status, 200);
  assert.equal(preflight.headers.get("access-control-allow-origin"), "https://app.creafy.ai");
  assert.match(preflight.headers.get("access-control-allow-methods") || "", /GET/);
  assert.match(preflight.headers.get("access-control-allow-headers") || "", /Authorization/);

  const first = await GET();
  assert.equal(first.status, 200);
  assert.equal(first.headers.get("access-control-allow-origin"), "https://app.creafy.ai");
  assert.deepEqual(await first.json(), { languages: ["English", "Portuguese (Brazil)"] });

  const second = await GET();
  assert.deepEqual(await second.json(), { languages: ["English", "Portuguese (Brazil)"] });
  assert.equal(installed.calls.length, 1);
  assert.equal(installed.calls[0].headers["x-api-key"], "heygen-test-key");
});

test("a missing plan list is a 502 and is not cached", async () => {
  let calls = 0;
  const installed = installFetch(() => {
    calls += 1;
    if (calls === 1) return { body: { data: { languages: ["English"], available_on_current_plan: null } } };
    return { body: { data: { languages: ["English"], available_on_current_plan: ["English"] } } };
  });
  restore = installed.restore;

  const failed = await GET();
  assert.equal(failed.status, 502);
  assert.equal((await failed.json()).error, "Failed to fetch languages");
  const recovered = await GET();
  assert.deepEqual(await recovered.json(), { languages: ["English"] });
});
