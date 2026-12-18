import { NextRequest, NextResponse } from "next/server";
import { GROW_COOKIE, decideGrowAuth } from "./auth";

export const NO_STORE = { "Cache-Control": "no-store" };

export function requireGrowAuth(req: NextRequest): NextResponse | null {
  const decision = decideGrowAuth({
    adminKey: process.env.GROW_ADMIN_KEY || "",
    cronSecret: process.env.CRON_SECRET || "",
    headerKey: req.headers.get("x-grow-admin-key") || "",
    authorization: req.headers.get("authorization") || "",
    cookie: req.cookies.get(GROW_COOKIE)?.value || "",
  });
  if (decision.ok) return null;
  return NextResponse.json({ error: decision.error }, { status: decision.status, headers: NO_STORE });
}

export function growJson(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: NO_STORE });
}

export function growError(error: unknown) {
  const status = typeof error === "object" && error && "status" in error && typeof error.status === "number" ? error.status : 500;
  const message = error instanceof Error ? error.message : "Erro interno";
  console.error("grow:", message);
  return NextResponse.json({ error: message }, { status, headers: NO_STORE });
}
