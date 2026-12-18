import assert from "node:assert/strict";
import test from "node:test";
import {
  CREDIT_USD,
  MAX_TALKING_PHOTO_CHARS,
  PRO_CREDITS_LIMIT,
  creditsToUsd,
  faceSwapCredits,
  faceSwapDurationError,
  insufficientCreditsPayload,
  parseCreditBalance,
  talkingPhotoCreditsFromDuration,
  talkingPhotoCreditsFromScript,
} from "./credits.ts";

test("Pro is 1,000 credits and one credit is one cent of API cost", () => {
  assert.equal(PRO_CREDITS_LIMIT, 1000);
  assert.equal(CREDIT_USD, 0.01);
  assert.equal(creditsToUsd(PRO_CREDITS_LIMIT), 10);
  assert.equal(creditsToUsd(5), 0.05);
  assert.equal(creditsToUsd(1), 0.01);
});

test("face swap bills 1 credit per rounded-up second inside 3s..600s", () => {
  assert.equal(faceSwapDurationError(2.9), "Videos must be between 3 seconds and 10 minutes");
  assert.equal(faceSwapDurationError(600.1), "Videos must be between 3 seconds and 10 minutes");
  assert.equal(faceSwapDurationError("10"), "duration_seconds is required");
  assert.equal(faceSwapDurationError(3), null);
  assert.equal(faceSwapDurationError(600), null);
  assert.equal(faceSwapCredits(3), 3);
  assert.equal(faceSwapCredits(3.1), 4);
  assert.equal(faceSwapCredits(600), 600);
  assert.equal(creditsToUsd(faceSwapCredits(10.2)), 0.11);
});

test("talking photo bills 5 credits per second from script length or audio duration", () => {
  assert.equal(talkingPhotoCreditsFromScript("a"), 5);
  assert.equal(talkingPhotoCreditsFromScript("a".repeat(15)), 5);
  assert.equal(talkingPhotoCreditsFromScript("a".repeat(16)), 10);
  assert.equal(talkingPhotoCreditsFromScript(`  ${"a".repeat(15)}  `), 5);
  assert.equal(talkingPhotoCreditsFromScript("a".repeat(MAX_TALKING_PHOTO_CHARS)), 1670);
  assert.equal(talkingPhotoCreditsFromDuration(1), 5);
  assert.equal(talkingPhotoCreditsFromDuration(1.2), 10);
  assert.equal(creditsToUsd(talkingPhotoCreditsFromDuration(8)), 0.4);
});

test("insufficient credit responses use the stable error code and balances", () => {
  const payload = insufficientCreditsPayload(40, {
    success: false,
    credits_used: 990,
    credits_limit: 1000,
    credits_remaining: 10,
  });
  assert.deepEqual(payload, {
    error: "insufficient_credits",
    message: "Not enough credits for this video. It costs 40 credits and you have 10 of 1000 remaining this month.",
    credits_required: 40,
    credits_remaining: 10,
    credits_limit: 1000,
  });
});

test("credit RPC bodies accept numeric strings from PostgREST", () => {
  assert.deepEqual(parseCreditBalance({ success: true, credits_used: "40", credits_limit: 1000, credits_remaining: 960 }), {
    success: true,
    credits_used: 40,
    credits_limit: 1000,
    credits_remaining: 960,
  });
  assert.equal(parseCreditBalance({ success: false, credits_used: null, credits_limit: null, credits_remaining: null })?.credits_limit, null);
  assert.equal(parseCreditBalance(null), null);
});
