/*
  Monthly Pro credits. 1 credit = US$ 0.01 of real API cost.
  Pro is US$ 29/month = 1,000 credits, reset every billing period (they do not accumulate).

  Face Swap (WaveSpeedAI video-face-swap) is 1 credit per second (US$ 0.01/s).
  Optional voice swap adds WaveSpeed elevenlabs/voice-changer (US$ 0.004/s)
  and LatentSync (wavespeed-ai/latentsync, US$ 0.01/s, whole seconds, minimum 3s).
  Face + voice + lip sync is US$ 0.024/s above 3 seconds, max 5 minutes.
  Body Swap (WaveSpeedAI wavespeed-ai/flash-swap, 720p) stays 12 credits per second.
  Real API cost is US$ 0.04/s, duration rounded up, minimum 3 billed seconds (10s = US$ 0.40).
  Body + voice + lip sync real cost is US$ 0.054/s above 3 seconds. Lip sync is still at least 3 credits.
  Credits for voice stay Body Swap credits + ceil(seconds × 0.4) + max(3, seconds).
  Talking Photo (HeyGen Avatar 6 Turbo 1080p) is 5 credits per second (US$ 0.05/s).
  Talking Photo seconds are estimated at ~15 characters of script per second.
  Product Ad is one WaveSpeed google/nano-banana-pro/edit image (US$ 0.126 = 13 credits)
  plus Talking Photo seconds (US$ 0.05/s = 5 credits/s).
  Video Translator (HeyGen Video Translate v3 precision) is US$ 0.025/s.
  Credits are Math.max(1, Math.ceil(duration × 2.5)). The saved cost is the real
  API price, duration × US$ 0.025, which is not always equal to credits × US$ 0.01.
*/

export const PRO_CREDITS_LIMIT = 1000;
export const CREDIT_USD = 0.01;

export const FACE_SWAP_CREDITS_PER_SECOND = 1;
export const FACE_SWAP_USD_PER_SECOND = FACE_SWAP_CREDITS_PER_SECOND * CREDIT_USD;
export const VOICE_CHANGER_USD_PER_SECOND = 0.004;
export const LIP_SYNC_USD_PER_SECOND = 0.01;
export const LIP_SYNC_MIN_SECONDS = 3;
// Rates at or above the 3s lip-sync minimum. Shorter clips still pay for 3s of LatentSync.
export const FACE_AND_VOICE_USD_PER_SECOND = FACE_SWAP_USD_PER_SECOND + VOICE_CHANGER_USD_PER_SECOND + LIP_SYNC_USD_PER_SECOND;
export const BODY_SWAP_CREDITS_PER_SECOND = 12;
export const TALKING_PHOTO_CREDITS_PER_SECOND = 5;
export const TALKING_PHOTO_CHARS_PER_SECOND = 15;
export const TALKING_PHOTO_USD_PER_SECOND = TALKING_PHOTO_CREDITS_PER_SECOND * CREDIT_USD;
// Flash Swap 720p is US$ 0.04/s. Credits stay 12/s, so this is no longer credits × US$ 0.01.
export const BODY_SWAP_USD_PER_SECOND = 0.04;
export const BODY_SWAP_MIN_BILLED_SECONDS = 3;
export const BODY_AND_VOICE_USD_PER_SECOND = BODY_SWAP_USD_PER_SECOND + VOICE_CHANGER_USD_PER_SECOND + LIP_SYNC_USD_PER_SECOND;

// google/nano-banana-pro/edit at 1k is US$ 0.126. 1 credit is US$ 0.01, so the image is 13 credits.
export const PRODUCT_AD_COMPOSITE_USD = 0.126;
export const PRODUCT_AD_COMPOSITE_CREDITS = 13;

export const MIN_FACE_SWAP_SECONDS = 3;
export const MAX_FACE_SWAP_SECONDS = 600;
export const MAX_FACE_AND_VOICE_SECONDS = 300;
export const MIN_BODY_SWAP_SECONDS = 1;
export const MAX_BODY_SWAP_SECONDS = 120;
export const VIDEO_TRANSLATE_USD_PER_SECOND = 0.025;
export const MIN_VIDEO_TRANSLATE_SECONDS = 1;
export const MAX_VIDEO_TRANSLATE_SECONDS = 120;
export const MAX_TALKING_PHOTO_CHARS = 5000;

export type CreditBalance = {
  success: boolean;
  credits_used: number | null;
  credits_limit: number | null;
  credits_remaining: number | null;
};

export function faceSwapDurationError(durationSeconds: unknown): string | null {
  if (typeof durationSeconds !== "number" || !Number.isFinite(durationSeconds)) {
    return "duration_seconds is required";
  }
  if (durationSeconds < MIN_FACE_SWAP_SECONDS || durationSeconds > MAX_FACE_SWAP_SECONDS) {
    return "Videos must be between 3 seconds and 10 minutes";
  }
  return null;
}

export function faceSwapCredits(durationSeconds: number): number {
  return Math.ceil(durationSeconds) * FACE_SWAP_CREDITS_PER_SECOND;
}

export function faceSwapWithVoiceDurationError(durationSeconds: unknown): string | null {
  if (typeof durationSeconds !== "number" || !Number.isFinite(durationSeconds)) {
    return "duration_seconds is required";
  }
  if (durationSeconds < MIN_FACE_SWAP_SECONDS || durationSeconds > MAX_FACE_AND_VOICE_SECONDS) {
    return "Videos with voice swap must be between 3 seconds and 5 minutes";
  }
  return null;
}

// Whole seconds, same rounding body swap and LatentSync use. Face swap's own
// credit function ceils too; durations below 1s are already rejected by the routes.
export function billedSeconds(durationSeconds: number): number {
  return Math.max(1, Math.ceil(durationSeconds));
}

// US$ 0.004/s = 0.4 credit/s, rounded up to a whole credit.
export function voiceChangerCredits(durationSeconds: number): number {
  const milliCredits = billedSeconds(durationSeconds) * 400;
  return Math.max(1, Math.ceil(milliCredits / 1000));
}

// US$ 0.01/s, duration rounded up, minimum 3 seconds (3 credits).
export function lipSyncCredits(durationSeconds: number): number {
  return Math.max(LIP_SYNC_MIN_SECONDS, billedSeconds(durationSeconds));
}

function voiceAndLipSyncCostUsd(baseUsdPerSecond: number, durationSeconds: number): number {
  const seconds = billedSeconds(durationSeconds);
  const lipSeconds = lipSyncCredits(durationSeconds);
  return Number((seconds * baseUsdPerSecond + seconds * VOICE_CHANGER_USD_PER_SECOND + lipSeconds * LIP_SYNC_USD_PER_SECOND).toFixed(4));
}

// Face credits + voice credits + lip-sync credits. 10s = 10 + 4 + 10 = 24.
export function faceSwapWithVoiceCredits(durationSeconds: number): number {
  return faceSwapCredits(durationSeconds) + voiceChangerCredits(durationSeconds) + lipSyncCredits(durationSeconds);
}

export function faceSwapWithVoiceCostUsd(durationSeconds: number): number {
  return voiceAndLipSyncCostUsd(FACE_SWAP_USD_PER_SECOND, durationSeconds);
}

export function bodySwapDurationError(durationSeconds: unknown): string | null {
  if (typeof durationSeconds !== "number" || !Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return "duration_seconds is required";
  }
  if (durationSeconds < MIN_BODY_SWAP_SECONDS || durationSeconds > MAX_BODY_SWAP_SECONDS) {
    return "Videos must be between 1 second and 2 minutes";
  }
  return null;
}

// Credits stay 12 per rounded-up second, 1s minimum. The API bills at least 3 seconds.
export function bodySwapCredits(durationSeconds: number): number {
  return Math.max(1, Math.ceil(durationSeconds)) * BODY_SWAP_CREDITS_PER_SECOND;
}

// Flash Swap 720p: US$ 0.04/s, input duration rounded up, minimum 3 billed seconds.
export function bodySwapBilledSeconds(durationSeconds: number): number {
  return Math.max(BODY_SWAP_MIN_BILLED_SECONDS, Math.ceil(durationSeconds));
}

export function bodySwapCostUsd(durationSeconds: number): number {
  return Number((bodySwapBilledSeconds(durationSeconds) * BODY_SWAP_USD_PER_SECOND).toFixed(4));
}

// Body credits plus only the voice-changer and LatentSync portions. 10s = 120 + 4 + 10 = 134.
// A 1s clip is 12 + 1 + 3 = 16 because LatentSync bills at least 3 seconds.
export function bodySwapWithVoiceCredits(durationSeconds: number): number {
  return bodySwapCredits(durationSeconds) + voiceChangerCredits(durationSeconds) + lipSyncCredits(durationSeconds);
}

export function bodySwapWithVoiceCostUsd(durationSeconds: number): number {
  const voiceSeconds = billedSeconds(durationSeconds);
  const lipSeconds = lipSyncCredits(durationSeconds);
  return Number((
    bodySwapCostUsd(durationSeconds) +
    voiceSeconds * VOICE_CHANGER_USD_PER_SECOND +
    lipSeconds * LIP_SYNC_USD_PER_SECOND
  ).toFixed(4));
}

export function talkingPhotoSecondsFromScript(script: string): number {
  const charCount = script.trim().length;
  return Math.max(1, Math.ceil(charCount / TALKING_PHOTO_CHARS_PER_SECOND));
}

export function talkingPhotoCreditsFromScript(script: string): number {
  return talkingPhotoSecondsFromScript(script) * TALKING_PHOTO_CREDITS_PER_SECOND;
}

export function talkingPhotoCreditsFromDuration(durationSeconds: number): number {
  return Math.ceil(durationSeconds) * TALKING_PHOTO_CREDITS_PER_SECOND;
}

// Same script estimate as Talking Photo: at least 1 second, then 15 characters per second.
export function productAdSecondsFromScript(script: string): number {
  return talkingPhotoSecondsFromScript(script);
}

export function productAdCreditsFromSeconds(estSeconds: number): number {
  return PRODUCT_AD_COMPOSITE_CREDITS + Math.max(1, Math.ceil(estSeconds)) * TALKING_PHOTO_CREDITS_PER_SECOND;
}

export function productAdCreditsFromScript(script: string): number {
  return productAdCreditsFromSeconds(productAdSecondsFromScript(script));
}

// Real API cost, not the credit price. 13 credits cover a US$ 0.126 image.
export function productAdCostUsd(estSeconds: number): number {
  const seconds = Math.max(1, Math.ceil(estSeconds));
  return Number((PRODUCT_AD_COMPOSITE_USD + seconds * TALKING_PHOTO_USD_PER_SECOND).toFixed(4));
}

export function videoTranslateDurationError(durationSeconds: unknown): string | null {
  if (typeof durationSeconds !== "number" || !Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return "duration_seconds is required";
  }
  if (durationSeconds < MIN_VIDEO_TRANSLATE_SECONDS || durationSeconds > MAX_VIDEO_TRANSLATE_SECONDS) {
    return "Videos must be between 1 second and 2 minutes";
  }
  return null;
}

// US$ 0.025/s. 30s = 75 credits, 60s = 150 credits. 1s rounds 2.5 up to 3.
export function videoTranslateCredits(durationSeconds: number): number {
  return Math.max(1, Math.ceil(durationSeconds * 2.5));
}

export function videoTranslateCostUsd(durationSeconds: number): number {
  return Number((durationSeconds * VIDEO_TRANSLATE_USD_PER_SECOND).toFixed(4));
}

export function creditsToUsd(credits: number): number {
  return Number((credits * CREDIT_USD).toFixed(4));
}

export function insufficientCreditsPayload(creditsRequired: number, balance: CreditBalance) {
  const credits_remaining = balance.credits_remaining ?? 0;
  const credits_limit = balance.credits_limit ?? 0;
  return {
    error: "insufficient_credits" as const,
    message: `Not enough credits for this video. It costs ${creditsRequired} credits and you have ${credits_remaining} of ${credits_limit} remaining this month.`,
    credits_required: creditsRequired,
    credits_remaining,
    credits_limit,
  };
}

export function parseCreditBalance(body: unknown): CreditBalance | null {
  if (!body || typeof body !== "object") return null;
  const record = body as Record<string, unknown>;
  if (typeof record.success !== "boolean") return null;
  return {
    success: record.success,
    credits_used: integerOrNull(record.credits_used),
    credits_limit: integerOrNull(record.credits_limit),
    credits_remaining: integerOrNull(record.credits_remaining),
  };
}

function integerOrNull(value: unknown): number | null {
  if (typeof value === "number" && Number.isInteger(value)) return value;
  if (typeof value === "string" && /^-?\d+$/.test(value)) return Number(value);
  return null;
}
