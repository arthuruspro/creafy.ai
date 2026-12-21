import assert from "node:assert/strict";
import test from "node:test";
import { BODY_SWAP_USD_PER_SECOND, bodySwapCostUsd, productAdCostUsd, VIDEO_TRANSLATE_USD_PER_SECOND } from "../credits.ts";
import { buildInternalCosts, providerLabel, resolveVideoCost } from "./internal-costs.ts";

test("credits are tracked beside real API cost, and HeyGen duration bills at $0.05/s", () => {
  const result = buildInternalCosts({
    videos: [
      {
        user_id: "user-1",
        provider: "wavespeed",
        type: "face_swap",
        duration_seconds: 10,
        estimated_cost_usd: 0.1,
        credits_charged: 10,
      },
      {
        user_id: "user-1",
        provider: "heygen",
        type: "talking_photo",
        duration_seconds: 8,
        estimated_cost_usd: 0.99,
        credits_charged: 40,
      },
    ],
    payments: [
      { user_id: "user-1", amount_cents: 2900, refunded_cents: 0, currency: "usd" },
    ],
    emails: new Map([["user-1", "pro@example.com"]]),
    usdBrlRate: 5,
    range: "30d",
    since: "2026-11-18",
    until: "2026-12-18",
  });

  assert.equal(result.totals.videos_count, 2);
  assert.equal(result.totals.credits_charged, 50);
  assert.equal(result.totals.total_cost_usd, 0.5);
  assert.equal(result.totals.total_cost_brl, 2.5);
  assert.equal(result.by_user[0].credits_charged, 50);
  assert.equal(result.by_user[0].revenue_brl, 145);
  assert.equal(result.by_provider.find((row) => row.provider === "heygen")?.credits_charged, 40);
  assert.equal(result.by_provider.find((row) => row.provider === "heygen")?.cost_usd, 0.4);
  assert.equal(result.by_provider.find((row) => row.provider === "wavespeed")?.credits_charged, 10);
  assert.equal(result.by_user[0].providers.heygen.credits_charged, 40);
});

test("body swap is tracked apart from face swap at US$ 0.04 per second", () => {
  const result = buildInternalCosts({
    videos: [
      {
        user_id: "user-1",
        provider: "wavespeed",
        type: "face_swap",
        duration_seconds: 10,
        estimated_cost_usd: 0.1,
        credits_charged: 10,
      },
      {
        user_id: "user-1",
        provider: "wavespeed",
        type: "body_swap",
        duration_seconds: 8,
        estimated_cost_usd: 0.96,
        credits_charged: 96,
      },
      {
        user_id: "user-1",
        provider: "heygen",
        type: "talking_photo",
        duration_seconds: 4,
        estimated_cost_usd: null,
        credits_charged: 20,
      },
    ],
    payments: [],
    emails: new Map([["user-1", "pro@example.com"]]),
    usdBrlRate: 5,
    range: "30d",
    since: "2026-11-18",
    until: "2026-12-18",
  });

  assert.equal(BODY_SWAP_USD_PER_SECOND, 0.04);
  assert.equal(result.totals.credits_charged, 126);
  assert.equal(result.totals.total_cost_usd, 1.26);
  const bodySwap = result.by_provider.find((row) => row.provider === "body_swap");
  assert.equal(bodySwap?.videos_count, 1);
  assert.equal(bodySwap?.total_seconds, 8);
  assert.equal(bodySwap?.credits_charged, 96);
  assert.equal(bodySwap?.cost_usd, 0.96);
  assert.equal(
    bodySwap?.label,
    "Body Swap (wavespeed-ai/flash-swap, 720p · US$ 0.04/s, min 3s · 12 créditos/s; optional Voice Changer US$ 0.004/s + LatentSync US$ 0.01/s, min 3s, total US$ 0.054/s)",
  );
  assert.equal(result.by_provider.find((row) => row.provider === "wavespeed")?.credits_charged, 10);
  assert.equal(result.by_provider.find((row) => row.provider === "wavespeed")?.cost_usd, 0.1);
  assert.equal(result.by_provider.find((row) => row.provider === "heygen")?.cost_usd, 0.2);
  assert.equal(result.by_user[0].providers.body_swap.credits_charged, 96);
  assert.equal(result.by_user[0].providers.body_swap.cost_brl, 4.8);
  assert.equal(providerLabel("body_swap"), bodySwap?.label);

  assert.deepEqual(
    resolveVideoCost({
      user_id: "user-1",
      provider: "wavespeed",
      type: "body_swap",
      duration_seconds: 8,
      estimated_cost_usd: null,
      credits_charged: 0,
    }),
    { provider: "body_swap", seconds: 8, costUsd: bodySwapCostUsd(8) },
  );

  assert.deepEqual(
    resolveVideoCost({
      user_id: "user-1",
      provider: "wavespeed",
      type: "body_swap",
      duration_seconds: null,
      estimated_cost_usd: null,
      credits_charged: 96,
    }),
    { provider: "body_swap", seconds: 0, costUsd: bodySwapCostUsd(8) },
  );
});

test("optional voice plus LatentSync is US$ 0.024/s on face swap and US$ 0.054/s on body swap", () => {
  assert.equal(
    providerLabel("wavespeed"),
    "Face Swap (WaveSpeedAI · US$ 0.01/s · 1 cr/s; optional Voice Changer elevenlabs/voice-changer US$ 0.004/s + LatentSync US$ 0.01/s, min 3s, total US$ 0.024/s, max 5 min)",
  );
  assert.deepEqual(
    resolveVideoCost({
      user_id: "user-1",
      provider: "wavespeed",
      type: "face_swap",
      duration_seconds: 10,
      estimated_cost_usd: 0.24,
      credits_charged: 24,
      voice_swap_enabled: true,
    }),
    { provider: "wavespeed", seconds: 10, costUsd: 0.24 },
  );
  assert.deepEqual(
    resolveVideoCost({
      user_id: "user-1",
      provider: "wavespeed",
      type: "face_swap",
      duration_seconds: 10,
      estimated_cost_usd: null,
      credits_charged: 0,
      voice_swap_enabled: true,
    }),
    { provider: "wavespeed", seconds: 10, costUsd: 0.24 },
  );
  assert.deepEqual(
    resolveVideoCost({
      user_id: "user-1",
      provider: "wavespeed",
      type: "face_swap",
      duration_seconds: 3,
      estimated_cost_usd: null,
      credits_charged: 8,
      voice_swap_enabled: true,
    }),
    { provider: "wavespeed", seconds: 3, costUsd: 0.072 },
  );
  assert.deepEqual(
    resolveVideoCost({
      user_id: "user-1",
      provider: "wavespeed",
      type: "body_swap",
      duration_seconds: 10,
      estimated_cost_usd: null,
      credits_charged: 134,
      voice_swap_enabled: true,
    }),
    { provider: "body_swap", seconds: 10, costUsd: 0.54 },
  );
  assert.deepEqual(
    resolveVideoCost({
      user_id: "user-1",
      provider: "wavespeed",
      type: "body_swap",
      duration_seconds: 1,
      estimated_cost_usd: null,
      credits_charged: 16,
      voice_swap_enabled: true,
    }),
    { provider: "body_swap", seconds: 1, costUsd: 0.154 },
  );
  assert.deepEqual(
    resolveVideoCost({
      user_id: "user-1",
      provider: "wavespeed",
      type: "body_swap",
      duration_seconds: 10,
      estimated_cost_usd: 1.34,
      credits_charged: 134,
      voice_swap_enabled: true,
    }),
    { provider: "body_swap", seconds: 10, costUsd: 1.34 },
  );
});

test("product ad keeps the composite image even after the provider switches to HeyGen", () => {
  const result = buildInternalCosts({
    videos: [
      {
        user_id: "user-1",
        provider: "wavespeed",
        type: "product_ad",
        duration_seconds: 30,
        estimated_cost_usd: 1.5396,
        credits_charged: 154,
      },
      {
        user_id: "user-1",
        provider: "heygen",
        type: "product_ad",
        duration_seconds: 30,
        estimated_cost_usd: 1.5396,
        credits_charged: 154,
      },
      {
        user_id: "user-1",
        provider: "heygen",
        type: "talking_photo",
        duration_seconds: 8,
        estimated_cost_usd: 0.4,
        credits_charged: 40,
      },
    ],
    payments: [],
    emails: new Map([["user-1", "pro@example.com"]]),
    usdBrlRate: 5,
    range: "30d",
    since: "2026-11-18",
    until: "2026-12-18",
  });

  const productAd = result.by_provider.find((row) => row.provider === "product_ad");
  assert.equal(productAd?.videos_count, 2);
  assert.equal(productAd?.credits_charged, 308);
  assert.equal(productAd?.cost_usd, 3.0792);
  assert.equal(
    productAd?.label,
    "Product Ad (google/nano-banana-3/edit · US$ 0.036/imagem + US$ 0.0018/ref · 4 créditos + HeyGen Avatar 6 Turbo 1080p · US$ 0.05/s · 5 créditos/s)",
  );
  assert.equal(result.by_provider.find((row) => row.provider === "heygen")?.cost_usd, 0.4);
  assert.equal(result.by_provider.find((row) => row.provider === "wavespeed"), undefined);
  assert.equal(result.by_user[0].providers.product_ad.credits_charged, 308);

  assert.deepEqual(
    resolveVideoCost({
      user_id: "user-1",
      provider: "heygen",
      type: "product_ad",
      duration_seconds: 30,
      estimated_cost_usd: null,
      credits_charged: 0,
    }),
    { provider: "product_ad", seconds: 30, costUsd: productAdCostUsd(30) },
  );
  assert.deepEqual(
    resolveVideoCost({
      user_id: "user-1",
      provider: "wavespeed",
      type: "product_ad",
      duration_seconds: null,
      estimated_cost_usd: null,
      credits_charged: 154,
    }),
    { provider: "product_ad", seconds: 0, costUsd: 1.54 },
  );
});

test("ultra tiers and native UGC keep their own API rates", () => {
  assert.equal(
    resolveVideoCost({
      user_id: "user-1",
      provider: "wavespeed",
      type: "product_ad",
      duration_seconds: 30,
      estimated_cost_usd: null,
      credits_charged: 0,
      quality: "ultra",
    }).provider,
    "product_ad_ultra",
  );
  assert.deepEqual(
    resolveVideoCost({
      user_id: "user-1",
      provider: "wavespeed",
      type: "native_ugc",
      duration_seconds: 10,
      estimated_cost_usd: null,
      credits_charged: 80,
      quality: "ultra",
    }),
    { provider: "native_ugc", seconds: 10, costUsd: 0.8 },
  );
  assert.deepEqual(
    resolveVideoCost({
      user_id: "user-1",
      provider: "wavespeed",
      type: "body_swap",
      duration_seconds: 10,
      estimated_cost_usd: null,
      credits_charged: 160,
      quality: "ultra",
    }),
    { provider: "body_swap_ultra", seconds: 10, costUsd: 1.6 },
  );
  assert.deepEqual(
    resolveVideoCost({
      user_id: "user-1",
      provider: "wavespeed",
      type: "talking_photo",
      duration_seconds: 8,
      estimated_cost_usd: null,
      credits_charged: 80,
      quality: "ultra",
    }),
    { provider: "talking_photo_ultra", seconds: 8, costUsd: 0.8 },
  );
});

test("video translate stays off the Talking Photo rate", () => {
  const result = buildInternalCosts({
    videos: [
      {
        user_id: "user-1",
        provider: "heygen",
        type: "video_translate",
        duration_seconds: 30,
        estimated_cost_usd: 0.75,
        credits_charged: 75,
      },
      {
        user_id: "user-1",
        provider: "heygen",
        type: "video_translate",
        duration_seconds: 60,
        estimated_cost_usd: "1.5",
        credits_charged: 150,
      },
      {
        user_id: "user-1",
        provider: "heygen",
        type: "talking_photo",
        duration_seconds: 8,
        estimated_cost_usd: 0.4,
        credits_charged: 40,
      },
    ],
    payments: [],
    emails: new Map([["user-1", "pro@example.com"]]),
    usdBrlRate: 5,
    range: "30d",
    since: "2026-11-18",
    until: "2026-12-18",
  });

  const translated = result.by_provider.find((row) => row.provider === "video_translate");
  assert.equal(translated?.videos_count, 2);
  assert.equal(translated?.total_seconds, 90);
  assert.equal(translated?.credits_charged, 225);
  assert.equal(translated?.cost_usd, 2.25);
  assert.equal(
    translated?.label,
    "Video Translator (HeyGen Video Translate v3 precision, lip-sync, 187 idiomas · US$ 0.025/s · 2,5 créditos/s)",
  );
  assert.equal(result.by_provider.find((row) => row.provider === "heygen")?.cost_usd, 0.4);
  assert.equal(result.by_user[0].providers.video_translate.credits_charged, 225);
  assert.equal(providerLabel("video_translate"), translated?.label);
  assert.equal(VIDEO_TRANSLATE_USD_PER_SECOND, 0.025);

  assert.deepEqual(
    resolveVideoCost({
      user_id: "user-1",
      provider: "heygen",
      type: "video_translate",
      duration_seconds: 60,
      estimated_cost_usd: null,
      credits_charged: 0,
    }),
    { provider: "video_translate", seconds: 60, costUsd: 1.5 },
  );
  assert.deepEqual(
    resolveVideoCost({
      user_id: "user-1",
      provider: "heygen",
      type: "video_translate",
      duration_seconds: null,
      estimated_cost_usd: null,
      credits_charged: 75,
    }),
    { provider: "video_translate", seconds: 0, costUsd: 0.75 },
  );
});

test("missing costs fall back to credits, then the legacy provider rates", () => {
  assert.deepEqual(
    resolveVideoCost({
      user_id: "user-1",
      provider: "wavespeed",
      type: "face_swap",
      duration_seconds: 12,
      estimated_cost_usd: null,
      credits_charged: 12,
    }),
    { provider: "wavespeed", seconds: 12, costUsd: 0.12 },
  );

  assert.deepEqual(
    resolveVideoCost({
      user_id: "user-1",
      provider: "wavespeed",
      type: "face_swap",
      duration_seconds: null,
      estimated_cost_usd: null,
      credits_charged: 0,
    }),
    { provider: "wavespeed", seconds: 30, costUsd: 0.3 },
  );

  assert.deepEqual(
    resolveVideoCost({
      user_id: "user-1",
      provider: "heygen",
      type: "talking_photo",
      duration_seconds: null,
      estimated_cost_usd: null,
      credits_charged: null,
    }),
    { provider: "heygen", seconds: 10, costUsd: 0.5 },
  );
});
