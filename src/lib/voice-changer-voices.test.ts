import assert from "node:assert/strict";
import test from "node:test";
import { VOICE_CHANGER_VOICES, isVoiceChangerVoiceId } from "./voice-changer-voices.ts";

test("the voice changer catalog is the 41 WaveSpeed presets", () => {
  assert.equal(VOICE_CHANGER_VOICES.length, 41);
  const ids = new Set<string>();
  let female = 0;
  let male = 0;
  for (const voice of VOICE_CHANGER_VOICES) {
    assert.equal(voice.voice_id, voice.name);
    assert.ok(voice.voice_id.length > 0);
    assert.ok(voice.gender === "female" || voice.gender === "male" || voice.gender === "neutral");
    assert.ok(voice.accent.length > 0);
    assert.ok(voice.description.length > 0);
    assert.match(voice.preview_audio, /^https:\/\/.+/);
    ids.add(voice.voice_id);
    if (voice.gender === "female") female += 1;
    if (voice.gender === "male") male += 1;
  }
  assert.equal(ids.size, 41);
  assert.ok(female > 0);
  assert.ok(male > 0);
  assert.equal(isVoiceChangerVoiceId("Alicia"), true);
  assert.equal(isVoiceChangerVoiceId("adam"), false);
  assert.equal(isVoiceChangerVoiceId("Clyde"), false);
});
