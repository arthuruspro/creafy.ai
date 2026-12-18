import { NextRequest } from "next/server";
import { GROW_COOKIE, createSessionToken, decideGrowAuth, safeEqual, sessionCookieOptions } from "@/lib/grow/auth";
import { growJson, requireGrowAuth } from "@/lib/grow/guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function secureCookie(req: NextRequest): boolean {
  return req.nextUrl.protocol === "https:" || process.env.NODE_ENV === "production";
}

export async function GET(req: NextRequest) {
  const denied = requireGrowAuth(req);
  if (denied) return denied;
  return growJson({ ok: true });
}

export async function POST(req: NextRequest) {
  const adminKey = (process.env.GROW_ADMIN_KEY || "").trim();
  const decision = decideGrowAuth({
    adminKey,
    cronSecret: "",
    headerKey: "",
    authorization: "",
    cookie: "",
  });
  if (!decision.ok && decision.status === 503) return growJson({ error: decision.error }, 503);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return growJson({ error: "JSON inválido" }, 400);
  }
  const key = body && typeof body === "object" && "key" in body && typeof body.key === "string" ? body.key.trim() : "";
  if (!key || !safeEqual(key, adminKey)) return growJson({ error: "Unauthorized" }, 401);

  const res = growJson({ ok: true });
  res.cookies.set(GROW_COOKIE, createSessionToken(adminKey), sessionCookieOptions(secureCookie(req)));
  return res;
}

export async function DELETE(req: NextRequest) {
  const denied = requireGrowAuth(req);
  if (denied && denied.status === 503) return denied;
  const res = growJson({ ok: true });
  res.cookies.set(GROW_COOKIE, "", { ...sessionCookieOptions(secureCookie(req)), maxAge: 0 });
  return res;
}
