import { createHash, createHmac, timingSafeEqual } from "crypto";

export const GROW_COOKIE = "creafy_grow_session";
export const GROW_SESSION_TTL_SECONDS = 60 * 60 * 24 * 14;

export type AuthDecision =
  | { ok: true }
  | { ok: false; status: 401 | 503; error: string };

function sha256(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

export function safeEqual(a: string, b: string): boolean {
  return timingSafeEqual(sha256(a), sha256(b));
}

function sign(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

export function createSessionToken(secret: string, now = Date.now()): string {
  const payload = Buffer.from(
    JSON.stringify({ v: 1, exp: now + GROW_SESSION_TTL_SECONDS * 1000 }),
  ).toString("base64url");
  return `${payload}.${sign(payload, secret)}`;
}

export function verifySessionToken(token: string, secret: string, now = Date.now()): boolean {
  if (!token || !secret) return false;
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return false;
  const payload = token.slice(0, dot);
  const signature = token.slice(dot + 1);
  const expected = sign(payload, secret);
  const actualBuf = Buffer.from(signature);
  const expectedBuf = Buffer.from(expected);
  if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { exp?: unknown };
    return typeof data.exp === "number" && data.exp > now;
  } catch {
    return false;
  }
}

export function sessionCookieOptions(secure: boolean) {
  return {
    httpOnly: true as const,
    secure,
    sameSite: "lax" as const,
    path: "/",
    maxAge: GROW_SESSION_TTL_SECONDS,
  };
}

/*
  Accepts, in order:
  - x-grow-admin-key equal to GROW_ADMIN_KEY
  - Authorization: Bearer CRON_SECRET (Vercel Cron)
  - HMAC session cookie creafy_grow_session
  Missing GROW_ADMIN_KEY always refuses, even if a cron secret is present.
*/
export function decideGrowAuth(input: {
  adminKey: string;
  cronSecret: string;
  headerKey: string;
  authorization: string;
  cookie: string;
  now?: number;
}): AuthDecision {
  const adminKey = input.adminKey.trim();
  if (!adminKey) {
    return { ok: false, status: 503, error: "GROW_ADMIN_KEY is not configured" };
  }

  if (input.headerKey && safeEqual(input.headerKey.trim(), adminKey)) {
    return { ok: true };
  }

  const cronSecret = input.cronSecret.trim();
  const match = /^Bearer\s+(\S+)\s*$/i.exec(input.authorization.trim());
  const bearer = match?.[1] ?? "";
  if (cronSecret && bearer && safeEqual(bearer, cronSecret)) {
    return { ok: true };
  }

  if (verifySessionToken(input.cookie, adminKey, input.now)) {
    return { ok: true };
  }

  return { ok: false, status: 401, error: "Unauthorized" };
}
