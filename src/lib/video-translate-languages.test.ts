import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { installFetch } from "../test/fetch-mock.ts";
import {
  clearVideoTranslateLanguageCache,
  listVideoTranslateLanguages,
  planLanguagesFromBody,
  videoTranslateLanguageError,
} from "./video-translate-languages.ts";

afterEach(() => clearVideoTranslateLanguageCache());

test("plan languages keep only the current plan, trimmed and sorted", () => {
  assert.deepEqual(
    planLanguagesFromBody({
      data: {
        languages: ["English", "Secret Dialect"],
        available_on_current_plan: [" Portuguese (Brazil) ", "English", "English", "", 12],
      },
    }),
    ["English", "Portuguese (Brazil)"],
  );
  assert.equal(planLanguagesFromBody({ data: { languages: ["English"], available_on_current_plan: null } }), null);
  assert.equal(planLanguagesFromBody({ languages: ["English"] }), null);
  assert.equal(videoTranslateLanguageError("  "), "target_language is required");
  assert.equal(videoTranslateLanguageError("Portuguese (Brazil)"), null);
});

test("language list is cached for an hour and is not cached on failure", async () => {
  let calls = 0;
  const installed = installFetch(() => {
    calls += 1;
    if (calls === 1) return { status: 502, body: { error: { message: "down" } } };
    return {
      body: {
        data: {
          languages: ["English", "Not on plan"],
          available_on_current_plan: ["Spanish (Spain)", "English"],
        },
      },
    };
  });

  assert.deepEqual(await listVideoTranslateLanguages("key"), { ok: false });
  const first = await listVideoTranslateLanguages("key");
  const second = await listVideoTranslateLanguages("key");
  assert.deepEqual(first, { ok: true, languages: ["English", "Spanish (Spain)"] });
  assert.deepEqual(second, first);
  assert.equal(calls, 2);
  assert.equal(installed.calls[1].headers["x-api-key"], "key");
  assert.equal(installed.calls[1].url, "https://api.heygen.com/v3/video-translations/languages");
  installed.restore();
});
