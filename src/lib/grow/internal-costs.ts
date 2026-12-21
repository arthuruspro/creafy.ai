import {
  BODY_SWAP_CREDITS_PER_SECOND,
  MUSE_VIDEO_USD_PER_SECOND,
  PRODUCT_AD_COMPOSITE_USD,
  TALKING_PHOTO_USD_PER_SECOND,
  bodySwapCostUsd,
  bodySwapWithVoiceCostUsd,
  faceSwapWithVoiceCostUsd,
  nativeUgcCostUsd,
  talkingPhotoCostUsd,
} from "../credits";
import { isUltraQuality } from "../generation-quality";

export type VideoCostInput = {
  user_id: string | null;
  provider: string | null;
  type: string | null;
  duration_seconds: number | string | null;
  estimated_cost_usd: number | string | null;
  credits_charged?: number | string | null;
  voice_swap_enabled?: boolean | null;
  quality?: string | null;
};

export type PaymentCostInput = {
  user_id: string | null;
  amount_cents: number | string | null;
  refunded_cents: number | string | null;
  currency: string | null;
};

export type ProviderSlice = {
  videos: number;
  cost_brl: number;
  credits_charged: number;
};

export type InternalCostUser = {
  user_id: string;
  email: string | null;
  videos_count: number;
  credits_charged: number;
  providers: Record<string, ProviderSlice>;
  total_cost_usd: number;
  total_cost_brl: number;
  revenue_brl: number;
  margin_brl: number;
};

export type InternalCostProvider = {
  provider: string;
  label: string;
  videos_count: number;
  total_seconds: number;
  credits_charged: number;
  cost_usd: number;
  cost_brl: number;
};

// Keep these equal to PRODUCT_AD_COMPOSITE_USD and TALKING_PHOTO_USD_PER_SECOND in src/lib/credits.ts.
const PRODUCT_AD_IMAGE_USD = PRODUCT_AD_COMPOSITE_USD;
const PRODUCT_AD_USD_PER_SECOND = TALKING_PHOTO_USD_PER_SECOND;
// Keep this equal to VIDEO_TRANSLATE_USD_PER_SECOND in src/lib/credits.ts.
const VIDEO_TRANSLATE_USD_PER_SECOND = 0.025;

const LABELS: Record<string, string> = {
  wavespeed:
    "Face Swap (WaveSpeedAI · US$ 0.01/s · 1 cr/s; optional Voice Changer elevenlabs/voice-changer US$ 0.004/s + LatentSync US$ 0.01/s, min 3s, total US$ 0.024/s, max 5 min)",
  body_swap:
    "Body Swap (wavespeed-ai/flash-swap, 720p · US$ 0.04/s, min 3s · 12 créditos/s; optional Voice Changer US$ 0.004/s + LatentSync US$ 0.01/s, min 3s, total US$ 0.054/s)",
  body_swap_ultra:
    "Body Swap Ultra (meta/muse-video-2/video-edit · US$ 0.16/s · 16 créditos/s · 4–30s)",
  product_ad: "Product Ad (google/nano-banana-3/edit · US$ 0.036/imagem + US$ 0.0018/ref · 4 créditos + HeyGen Avatar 6 Turbo 1080p · US$ 0.05/s · 5 créditos/s)",
  product_ad_ultra:
    "Product Ad Ultra (google/nano-banana-3/edit · US$ 0.036/imagem + US$ 0.0018/ref · 4 créditos + meta/muse-video-2 · US$ 0.08/s · 8 créditos/s)",
  native_ugc: "Native AI UGC (meta/muse-video-2/reference-to-video · US$ 0.08/s · 8 créditos/s · 4–30s)",
  video_translate: "Video Translator (HeyGen Video Translate v3 precision, lip-sync, 187 idiomas · US$ 0.025/s · 2,5 créditos/s)",
  heygen: "Talking Photo (HeyGen · US$ 0.05/s · 5 cr/s)",
  talking_photo_ultra: "Talking Photo Ultra (bytedance/omni-human-2.0 · US$ 0.10/s · 10 créditos/s · min 4s; TTS elevenlabs/eleven-v4-turbo US$ 0.04/1k chars)",
  elevenlabs: "ElevenLabs",
  fal: "fal.ai",
};

function num(value: number | string | null | undefined): number {
  const parsed = typeof value === "number" ? value : Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function text(value: string | null | undefined): string {
  return (value || "").trim().toLowerCase();
}

export function canonicalProvider(provider: string | null | undefined, type: string | null | undefined): string {
  const name = text(provider);
  const kind = text(type);
  // Product Ad starts on WaveSpeed and finishes on HeyGen. Keep the image plus the video in one row.
  if (kind === "product_ad") return "product_ad";
  // Video Translate is HeyGen, but at US$ 0.025/s, so it stays out of Talking Photo.
  if (kind === "video_translate") return "video_translate";
  // Body swap is billed on WaveSpeed flash-swap at US$ 0.04/s, so it stays its own row.
  if (kind === "body_swap") return "body_swap";
  if (kind === "native_ugc") return "native_ugc";
  if (name === "wavespeed" || kind === "face_swap") return "wavespeed";
  if (name === "elevenlabs" || name === "eleven_labs") return "elevenlabs";
  if (name === "fal" || name === "fal.ai" || name === "falai") return "fal";
  if (name === "heygen" || kind === "talking_photo") return "heygen";
  return name || kind || "other";
}

export function canonicalProviderForRow(row: Pick<VideoCostInput, "provider" | "type" | "quality">): string {
  const base = canonicalProvider(row.provider, row.type);
  if (!isUltraQuality(row.quality)) return base;
  if (base === "product_ad") return "product_ad_ultra";
  if (base === "body_swap") return "body_swap_ultra";
  if (base === "heygen" || text(row.type) === "talking_photo") return "talking_photo_ultra";
  return base;
}

export function providerLabel(provider: string): string {
  return LABELS[provider] || provider;
}

function storedUsd(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = num(value);
  if (!Number.isFinite(parsed)) return null;
  return Math.max(0, parsed);
}

export function creditsCharged(row: Pick<VideoCostInput, "credits_charged">): number {
  const value = num(row.credits_charged);
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value);
}

export function resolveVideoCost(row: VideoCostInput): { provider: string; seconds: number; costUsd: number } {
  const provider = canonicalProviderForRow(row);
  const duration = num(row.duration_seconds);
  const hasDuration = row.duration_seconds !== null && row.duration_seconds !== undefined && row.duration_seconds !== "" && duration > 0;
  const stored = storedUsd(row.estimated_cost_usd);
  const wavespeed = provider === "wavespeed";
  const heygen = provider === "heygen";
  const credits = creditsCharged(row);

  // The saved cost is US$ 0.126 plus US$ 0.05 per estimated second. A stage-2 row
  // has provider heygen, but that must not drop the composite image from the total.
  if (provider === "product_ad" || provider === "product_ad_ultra") {
    if (stored !== null) {
      return { provider, seconds: hasDuration ? duration : 0, costUsd: stored };
    }
    const videoUsd = provider === "product_ad_ultra" ? MUSE_VIDEO_USD_PER_SECOND : PRODUCT_AD_USD_PER_SECOND;
    if (hasDuration) {
      return {
        provider,
        seconds: duration,
        costUsd: Number((PRODUCT_AD_IMAGE_USD + duration * videoUsd).toFixed(4)),
      };
    }
    if (credits > 0) {
      return { provider, seconds: 0, costUsd: Number((credits * 0.01).toFixed(4)) };
    }
    return { provider, seconds: 0, costUsd: PRODUCT_AD_IMAGE_USD };
  }

  if (provider === "native_ugc" && (stored !== null || hasDuration)) {
    return {
      provider,
      seconds: hasDuration ? duration : 0,
      costUsd: stored !== null ? stored : nativeUgcCostUsd(duration),
    };
  }

  if (provider === "talking_photo_ultra" && (stored !== null || hasDuration)) {
    return {
      provider,
      seconds: hasDuration ? duration : 0,
      costUsd: stored !== null ? stored : talkingPhotoCostUsd(duration, "ultra"),
    };
  }

  // HeyGen Video Translate v3 precision bills US$ 0.025/s. A saved estimate wins;
  // otherwise duration does. Never the Talking Photo US$ 0.05/s rate.
  if (provider === "video_translate" && (stored !== null || hasDuration)) {
    return {
      provider,
      seconds: hasDuration ? duration : 0,
      costUsd: stored !== null ? stored : Number((duration * VIDEO_TRANSLATE_USD_PER_SECOND).toFixed(4)),
    };
  }

  // Flash Swap 720p bills US$ 0.04/s, rounded up, minimum 3 seconds. A saved estimate wins.
  // With voice, the unsaved fallback is body + voice changer + LatentSync (min 3s).
  // Never the Face Swap US$ 0.01/s rate, and never credits × US$ 0.01.
  if ((provider === "body_swap" || provider === "body_swap_ultra") && (stored !== null || hasDuration)) {
    const costUsd =
      stored !== null
        ? stored
        : provider === "body_swap_ultra"
          ? bodySwapCostUsd(duration, "ultra")
          : row.voice_swap_enabled === true
            ? bodySwapWithVoiceCostUsd(duration)
            : bodySwapCostUsd(duration);
    return {
      provider,
      seconds: hasDuration ? duration : 0,
      costUsd,
    };
  }

  // HeyGen Avatar 6 Turbo 1080p bills $0.05/s. A saved cost is only a script
  // estimate until duration_seconds exists; then duration wins over that estimate
  // and over the old flat $0.25 placeholder. Unknown duration with no saved cost
  // assumes ~10s = $0.50.
  if (heygen && hasDuration) {
    return { provider, seconds: duration, costUsd: duration * 0.05 };
  }

  if (stored !== null) {
    return { provider, seconds: hasDuration ? duration : 0, costUsd: stored };
  }
  // Duration knows the real voice + LatentSync price, including the 3s minimum.
  // Credits × US$ 0.01 can be a cent above that after the 0.4 credit/s rounding.
  if (wavespeed && row.voice_swap_enabled === true && hasDuration) {
    return { provider, seconds: duration, costUsd: faceSwapWithVoiceCostUsd(duration) };
  }
  // Body swap credits are 12/s, not the US$ 0.04/s API price. Recover seconds when voice is off.
  if (provider === "body_swap" && row.voice_swap_enabled !== true && credits > 0 && credits % BODY_SWAP_CREDITS_PER_SECOND === 0) {
    return { provider, seconds: 0, costUsd: bodySwapCostUsd(credits / BODY_SWAP_CREDITS_PER_SECOND) };
  }
  // 1 credit = US$ 0.01. Use it when the real cost was not stored on the row.
  if (credits > 0) {
    return { provider, seconds: hasDuration ? duration : 0, costUsd: credits * 0.01 };
  }
  if (wavespeed) {
    const seconds = hasDuration ? duration : 30;
    if (row.voice_swap_enabled === true) {
      return { provider, seconds, costUsd: faceSwapWithVoiceCostUsd(seconds) };
    }
    return { provider, seconds, costUsd: seconds * 0.01 };
  }
  if (heygen) {
    return { provider, seconds: 10, costUsd: 0.5 };
  }
  return { provider, seconds: hasDuration ? duration : 0, costUsd: 0 };
}

function currencyCode(value: string | null | undefined): string {
  const code = (value || "").trim().toUpperCase();
  return code || "USD";
}

function netBrlCents(payment: PaymentCostInput, rate: number, unknown: Set<string>): number {
  const amount = Math.max(0, Math.round(num(payment.amount_cents)));
  const refunded = Math.max(0, Math.round(num(payment.refunded_cents)));
  const net = amount - refunded;
  const currency = currencyCode(payment.currency);
  if (currency === "BRL") return net;
  if (currency === "USD") return Math.round(net * rate);
  unknown.add(currency);
  return net;
}

type UsageSlice = { videos: number; seconds: number; costUsd: number; credits: number };

type UserBucket = {
  user_id: string;
  videos_count: number;
  seconds: number;
  costUsd: number;
  credits: number;
  providers: Map<string, UsageSlice>;
  revenueCents: number;
};

export function buildInternalCosts(input: {
  videos: VideoCostInput[];
  payments: PaymentCostInput[];
  emails: Map<string, string>;
  usdBrlRate: number;
  range: string;
  since: string;
  until: string;
}) {
  const unknown = new Set<string>();
  const users = new Map<string, UserBucket>();
  const providers = new Map<string, UsageSlice>();

  function userBucket(userId: string): UserBucket {
    const found = users.get(userId);
    if (found) return found;
    const created: UserBucket = {
      user_id: userId,
      videos_count: 0,
      seconds: 0,
      costUsd: 0,
      credits: 0,
      providers: new Map(),
      revenueCents: 0,
    };
    users.set(userId, created);
    return created;
  }

  for (const video of input.videos) {
    const userId = (video.user_id || "").trim();
    if (!userId) continue;
    const cost = resolveVideoCost(video);
    const charged = creditsCharged(video);
    const bucket = userBucket(userId);
    bucket.videos_count += 1;
    bucket.seconds += cost.seconds;
    bucket.costUsd += cost.costUsd;
    bucket.credits += charged;
    const slice = bucket.providers.get(cost.provider) || { videos: 0, seconds: 0, costUsd: 0, credits: 0 };
    slice.videos += 1;
    slice.seconds += cost.seconds;
    slice.costUsd += cost.costUsd;
    slice.credits += charged;
    bucket.providers.set(cost.provider, slice);

    const provider = providers.get(cost.provider) || { videos: 0, seconds: 0, costUsd: 0, credits: 0 };
    provider.videos += 1;
    provider.seconds += cost.seconds;
    provider.costUsd += cost.costUsd;
    provider.credits += charged;
    providers.set(cost.provider, provider);
  }

  for (const payment of input.payments) {
    const userId = (payment.user_id || "").trim();
    if (!userId || !users.has(userId)) continue;
    userBucket(userId).revenueCents += netBrlCents(payment, input.usdBrlRate, unknown);
  }

  const rate = input.usdBrlRate;
  const byUser: InternalCostUser[] = [...users.values()].map((bucket) => {
    const totalCostUsd = round4(bucket.costUsd);
    const totalCostBrl = round2(totalCostUsd * rate);
    const revenueBrl = round2(bucket.revenueCents / 100);
    const providerRecord: Record<string, ProviderSlice> = {};
    for (const [provider, slice] of bucket.providers) {
      providerRecord[provider] = {
        videos: slice.videos,
        cost_brl: round2(slice.costUsd * rate),
        credits_charged: Math.round(slice.credits),
      };
    }
    const email = input.emails.get(bucket.user_id)?.trim() || null;
    return {
      user_id: bucket.user_id,
      email,
      videos_count: bucket.videos_count,
      credits_charged: Math.round(bucket.credits),
      providers: providerRecord,
      total_cost_usd: totalCostUsd,
      total_cost_brl: totalCostBrl,
      revenue_brl: revenueBrl,
      margin_brl: round2(revenueBrl - totalCostBrl),
    };
  });
  byUser.sort((a, b) => b.total_cost_brl - a.total_cost_brl || b.total_cost_usd - a.total_cost_usd || (a.email || a.user_id).localeCompare(b.email || b.user_id));

  const byProvider: InternalCostProvider[] = [...providers.entries()].map(([provider, slice]) => {
    const costUsd = round4(slice.costUsd);
    return {
      provider,
      label: providerLabel(provider),
      videos_count: slice.videos,
      total_seconds: Math.round(slice.seconds),
      credits_charged: Math.round(slice.credits),
      cost_usd: costUsd,
      cost_brl: round2(costUsd * rate),
    };
  });
  byProvider.sort((a, b) => b.cost_brl - a.cost_brl || b.videos_count - a.videos_count || a.label.localeCompare(b.label));

  const totalCostUsd = round4(byUser.reduce((sum, user) => sum + user.total_cost_usd, 0));
  const totalCostBrl = round2(totalCostUsd * rate);
  const videosCount = byUser.reduce((sum, user) => sum + user.videos_count, 0);

  return {
    range: input.range,
    timezone: "America/Sao_Paulo",
    since: input.since,
    until: input.until,
    totals: {
      videos_count: videosCount,
      credits_charged: byUser.reduce((sum, user) => sum + user.credits_charged, 0),
      total_cost_usd: totalCostUsd,
      total_cost_brl: totalCostBrl,
      avg_cost_per_user_brl: byUser.length > 0 ? round2(totalCostBrl / byUser.length) : 0,
      usd_brl_rate: rate,
    },
    by_provider: byProvider,
    by_user: byUser,
    warnings: [...unknown].map((code) => `Moeda ${code} sem taxa de conversão; a receita foi somada como se fosse BRL.`),
  };
}
