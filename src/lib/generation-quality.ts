export type GenerationQuality = "standard" | "ultra";

// Accepts `quality` or `tier`. Missing values stay Standard so existing clients keep the current path.
export function parseGenerationQuality(value: unknown, fallback: unknown = undefined): {
  quality: GenerationQuality;
  error?: string;
} {
  const raw = value === undefined || value === null || value === "" ? fallback : value;
  if (raw === undefined || raw === null || raw === "") return { quality: "standard" };
  if (typeof raw !== "string") return { quality: "standard", error: "quality must be standard or ultra" };
  const normalized = raw.trim().toLowerCase();
  if (normalized === "standard" || normalized === "ultra") return { quality: normalized };
  return { quality: "standard", error: "quality must be standard or ultra" };
}

export function isUltraQuality(value: unknown): boolean {
  return typeof value === "string" && value.trim().toLowerCase() === "ultra";
}
