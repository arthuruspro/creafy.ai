import assert from "node:assert/strict";
import test from "node:test";
import { GET, OPTIONS } from "./route.ts";

test("GET /api/voice-changer-voices returns 41 voices for app.creafy.ai", async () => {
  const res = await GET();
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("access-control-allow-origin"), "https://app.creafy.ai");
  const body = await res.json();
  assert.equal(body.voices.length, 41);
  for (const voice of body.voices) {
    assert.equal(typeof voice.voice_id, "string");
    assert.ok(voice.gender);
    assert.match(voice.preview_audio, /^https:\/\//);
  }
  const preflight = await OPTIONS();
  assert.equal(preflight.status, 200);
  assert.match(preflight.headers.get("access-control-allow-methods") || "", /GET/);
});
