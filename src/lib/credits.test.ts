import assert from "node:assert/strict";
import test from "node:test";
import {
  CREDIT_USD,
  MAX_TALKING_PHOTO_CHARS,
  PRO_CREDITS_LIMIT,
  creditsToUsd,
  BODY_SWAP_CREDITS_PER_SECOND,
  BODY_SWAP_USD_PER_SECOND,
  bodySwapCostUsd,
  bodySwapCredits,
  bodySwapDurationError,
  BODY_AND_VOICE_USD_PER_SECOND,
  FACE_AND_VOICE_USD_PER_SECOND,
  FACE_SWAP_USD_PER_SECOND,
  LIP_SYNC_MIN_SECONDS,
  LIP_SYNC_USD_PER_SECOND,
  MAX_FACE_AND_VOICE_SECONDS,
  VOICE_CHANGER_USD_PER_SECOND,
  bodySwapWithVoiceCostUsd,
  bodySwapWithVoiceCredits,
  faceSwapCredits,
  faceSwapDurationError,
  faceSwapWithVoiceCostUsd,
  faceSwapWithVoiceCredits,
  faceSwapWithVoiceDurationError,
  lipSyncCredits,
  voiceChangerCredits,
  insufficientCreditsPayload,
  parseCreditBalance,
  PRODUCT_AD_COMPOSITE_CREDITS,
  PRODUCT_AD_COMPOSITE_USD,
  productAdCostUsd,
  productAdCreditsFromScript,
  productAdCreditsFromSeconds,
  productAdDurationError,
  productAdSecondsFromScript,
  talkingPhotoCreditsFromDuration,
  talkingPhotoCreditsFromScript,
  talkingPhotoCostUsd,
  ttsCredits,
  nativeUgcCredits,
  nativeUgcCostUsd,
  museVideoDurationError,
  quoteCredits,
  VIDEO_TRANSLATE_USD_PER_SECOND,
  videoTranslateCostUsd,
  videoTranslateCredits,
  videoTranslateDurationError,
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

test("face, voice, and lip sync bill 2.4 credits/s inside 3s..300s, with a 3s lip-sync minimum", () => {
  assert.equal(FACE_SWAP_USD_PER_SECOND, 0.01);
  assert.equal(VOICE_CHANGER_USD_PER_SECOND, 0.004);
  assert.equal(LIP_SYNC_USD_PER_SECOND, 0.01);
  assert.equal(LIP_SYNC_MIN_SECONDS, 3);
  assert.equal(FACE_AND_VOICE_USD_PER_SECOND, 0.024);
  assert.equal(MAX_FACE_AND_VOICE_SECONDS, 300);
  assert.equal(faceSwapWithVoiceDurationError(2.9), "Videos with voice swap must be between 3 seconds and 5 minutes");
  assert.equal(faceSwapWithVoiceDurationError(300.01), "Videos with voice swap must be between 3 seconds and 5 minutes");
  assert.equal(faceSwapWithVoiceDurationError(600), "Videos with voice swap must be between 3 seconds and 5 minutes");
  assert.equal(faceSwapWithVoiceDurationError("10"), "duration_seconds is required");
  assert.equal(faceSwapWithVoiceDurationError(3), null);
  assert.equal(faceSwapWithVoiceDurationError(300), null);
  assert.equal(voiceChangerCredits(10), 4);
  assert.equal(lipSyncCredits(10), 10);
  assert.equal(lipSyncCredits(1), 3);
  assert.equal(faceSwapWithVoiceCredits(10), 24);
  assert.equal(faceSwapWithVoiceCredits(30), 72);
  assert.equal(faceSwapWithVoiceCredits(60), 144);
  assert.equal(faceSwapWithVoiceCredits(300), 720);
  assert.equal(faceSwapWithVoiceCredits(3), 8);
  assert.equal(faceSwapWithVoiceCostUsd(10), 0.24);
  assert.equal(faceSwapWithVoiceCostUsd(30), 0.72);
  assert.equal(faceSwapWithVoiceCostUsd(60), 1.44);
  assert.equal(faceSwapWithVoiceCostUsd(3), 0.072);
  assert.equal(faceSwapCredits(10), 10);
  assert.equal(faceSwapDurationError(600), null);
});

test("body swap bills 12 credits per rounded-up second inside 1s..120s", () => {
  assert.equal(BODY_SWAP_CREDITS_PER_SECOND, 12);
  assert.equal(BODY_SWAP_USD_PER_SECOND, 0.04);
  assert.equal(bodySwapDurationError(undefined), "duration_seconds is required");
  assert.equal(bodySwapDurationError("10"), "duration_seconds is required");
  assert.equal(bodySwapDurationError(0), "duration_seconds is required");
  assert.equal(bodySwapDurationError(-1), "duration_seconds is required");
  assert.equal(bodySwapDurationError(Number.NaN), "duration_seconds is required");
  assert.equal(bodySwapDurationError(0.4), "Videos must be between 1 second and 2 minutes");
  assert.equal(bodySwapDurationError(120.01), "Videos must be between 1 second and 2 minutes");
  assert.equal(bodySwapDurationError(1), null);
  assert.equal(bodySwapDurationError(120), null);
  assert.equal(bodySwapCredits(0.2), 12);
  assert.equal(bodySwapCredits(1), 12);
  assert.equal(bodySwapCredits(1.01), 24);
  assert.equal(bodySwapCredits(10), 120);
  assert.equal(bodySwapCredits(120), 1440);
  assert.equal(creditsToUsd(bodySwapCredits(10.2)), 1.32);
  assert.equal(creditsToUsd(bodySwapCredits(1)), 0.12);
  assert.equal(bodySwapCostUsd(10), 0.4);
  assert.equal(bodySwapCostUsd(60), 2.4);
  assert.equal(bodySwapCostUsd(1), 0.12);
  assert.equal(bodySwapCostUsd(2), 0.12);
  assert.equal(BODY_AND_VOICE_USD_PER_SECOND, 0.054);
  assert.equal(voiceChangerCredits(1), 1);
  assert.equal(voiceChangerCredits(2), 1);
  assert.equal(bodySwapWithVoiceCredits(10), 134);
  assert.equal(bodySwapWithVoiceCredits(1), 16);
  assert.equal(bodySwapWithVoiceCredits(2), 28);
  assert.equal(bodySwapWithVoiceCredits(120), 1608);
  assert.equal(bodySwapWithVoiceCostUsd(120), 6.48);
  assert.equal(bodySwapWithVoiceCostUsd(10), 0.54);
  assert.equal(bodySwapWithVoiceCostUsd(1), 0.154);
  assert.equal(bodySwapWithVoiceCostUsd(2), 0.158);
  assert.equal(bodySwapCredits(10), 120);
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

test("talking photo ultra bills 10 credits per second with a 4s minimum plus TTS", () => {
  assert.equal(talkingPhotoCreditsFromDuration(1, "ultra"), 40);
  assert.equal(talkingPhotoCreditsFromDuration(4, "ultra"), 40);
  assert.equal(talkingPhotoCreditsFromDuration(4.1, "ultra"), 50);
  assert.equal(talkingPhotoCostUsd(8, "ultra"), 0.8);
  assert.equal(ttsCredits("a"), 1);
  assert.equal(ttsCredits("a".repeat(250)), 1);
  assert.equal(ttsCredits("a".repeat(251)), 2);
  assert.equal(talkingPhotoCreditsFromScript("a".repeat(15), "ultra"), 41);
  assert.equal(talkingPhotoCostUsd(1, "ultra", "a".repeat(15)), 0.4006);
});

test("product ad bills 4 credits plus 5 per estimated second", () => {
  assert.equal(PRODUCT_AD_COMPOSITE_USD, 0.0396);
  assert.equal(PRODUCT_AD_COMPOSITE_CREDITS, 4);
  for (const chars of [1, 15, 16, 450, 5000]) {
    const script = "a".repeat(chars);
    const estSeconds = Math.max(1, Math.ceil(chars / 15));
    assert.equal(productAdSecondsFromScript(script), estSeconds);
    assert.equal(productAdCreditsFromScript(`  ${script}  `), 4 + estSeconds * 5);
    assert.equal(productAdCreditsFromSeconds(estSeconds), 4 + estSeconds * 5);
    assert.equal(productAdCostUsd(estSeconds), Number((0.0396 + estSeconds * 0.05).toFixed(4)));
  }
  assert.equal(productAdCreditsFromSeconds(30), 154);
  assert.equal(productAdCostUsd(30), 1.5396);
});

test("product ad ultra bills 4 credits plus 8 per second and rejects scripts over 30s", () => {
  assert.equal(productAdDurationError("a".repeat(450), "ultra"), null);
  assert.equal(
    productAdDurationError("a".repeat(451), "ultra"),
    "Ultra Realism Product Ad scripts must fit in 30 seconds (about 450 characters)",
  );
  assert.equal(productAdCreditsFromSeconds(1, "ultra"), 36);
  assert.equal(productAdCreditsFromSeconds(30, "ultra"), 244);
  assert.equal(productAdCostUsd(1, "ultra"), 0.3596);
  assert.equal(productAdCostUsd(30, "ultra"), 2.4396);
});

test("native UGC and body swap ultra bill Muse seconds inside 4s..30s", () => {
  assert.equal(museVideoDurationError(3), "Videos must be between 4 and 30 seconds");
  assert.equal(museVideoDurationError(30), null);
  assert.equal(museVideoDurationError(4.5), "Videos must be between 4 and 30 seconds");
  assert.equal(nativeUgcCredits(4), 32);
  assert.equal(nativeUgcCredits(30), 240);
  assert.equal(nativeUgcCostUsd(10), 0.8);
  assert.equal(bodySwapDurationError(3, "ultra"), "Ultra Realism Body Swap videos must be between 4 and 30 seconds");
  assert.equal(bodySwapDurationError(30.1, "ultra"), "Ultra Realism Body Swap videos must be 30 seconds or shorter");
  assert.equal(bodySwapDurationError(10, "ultra"), null);
  assert.equal(bodySwapCredits(10, "ultra"), 160);
  assert.equal(bodySwapCostUsd(10, "ultra"), 1.6);
});

test("credit quotes expose the exact pre-click cost", () => {
  assert.deepEqual(quoteCredits({ feature: "product_ad", script: "a".repeat(15) }), {
    feature: "product_ad",
    quality: "standard",
    billed_seconds: 1,
    credits_required: 9,
    estimated_cost_usd: 0.0896,
  });
  assert.deepEqual(quoteCredits({ feature: "native_ugc", duration_seconds: 8 }), {
    feature: "native_ugc",
    quality: "ultra",
    billed_seconds: 8,
    credits_required: 64,
    estimated_cost_usd: 0.64,
  });
  assert.equal("error" in quoteCredits({ feature: "body_swap", quality: "ultra", duration_seconds: 31 }), true);
});

test("video translate bills ceil(duration × 2.5) credits inside 1s..120s", () => {
  assert.equal(VIDEO_TRANSLATE_USD_PER_SECOND, 0.025);
  assert.equal(videoTranslateDurationError(undefined), "duration_seconds is required");
  assert.equal(videoTranslateDurationError("30"), "duration_seconds is required");
  assert.equal(videoTranslateDurationError(0), "duration_seconds is required");
  assert.equal(videoTranslateDurationError(0.4), "Videos must be between 1 second and 2 minutes");
  assert.equal(videoTranslateDurationError(120.01), "Videos must be between 1 second and 2 minutes");
  assert.equal(videoTranslateDurationError(1), null);
  assert.equal(videoTranslateDurationError(120), null);
  assert.equal(videoTranslateCredits(1), 3);
  assert.equal(videoTranslateCredits(30), 75);
  assert.equal(videoTranslateCredits(60), 150);
  assert.equal(videoTranslateCredits(120), 300);
  assert.equal(videoTranslateCostUsd(1), 0.025);
  assert.equal(videoTranslateCostUsd(30), 0.75);
  assert.equal(videoTranslateCostUsd(60), 1.5);
  assert.equal(videoTranslateCostUsd(120), 3);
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
