import { NextRequest, NextResponse } from "next/server";

/*
  User feedback — signed-in users send a bug, billing issue, complaint, or suggestion.

  POST /api/feedback
  Authorization: Bearer <supabase_jwt>
  Body: { category, message, page_context?, user_agent? }

  Env vars: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
*/

const SUPABASE_URL = process.env.SUPABASE_URL || "";
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "https://app.creafy.ai",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

const CATEGORIES = new Set(["bug", "billing", "complaint", "suggestion"]);
const MESSAGE_MIN = 3;
const MESSAGE_MAX = 4000;
const PAGE_CONTEXT_MAX = 200;
const USER_AGENT_MAX = 300;

export async function OPTIONS() {
  return new NextResponse(null, { status: 200, headers: CORS_HEADERS });
}

function jsonResponse(data: unknown, status: number = 200) {
  return NextResponse.json(data, { status, headers: CORS_HEADERS });
}

function optionalText(value: unknown, max: number): { ok: true; value: string | null } | { ok: false } {
  if (value == null || value === "") return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false };
  const trimmed = value.trim();
  if (!trimmed) return { ok: true, value: null };
  if (trimmed.length > max) return { ok: false };
  return { ok: true, value: trimmed };
}

export async function POST(req: NextRequest) {
  try {
    if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
      console.error("Missing env vars for feedback");
      return jsonResponse({ error: "Server error" }, 500);
    }

    const authHeader = req.headers.get("authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return jsonResponse({ error: "Unauthorized" }, 401);
    }
    const token = authHeader.split(" ")[1];

    const userRes = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { Authorization: `Bearer ${token}`, apikey: SUPABASE_SERVICE_KEY },
    });
    if (!userRes.ok) {
      return jsonResponse({ error: "Invalid token" }, 401);
    }
    const user = await userRes.json();
    const userId = typeof user?.id === "string" ? user.id : "";
    if (!userId) return jsonResponse({ error: "Invalid token" }, 401);
    const userEmail = typeof user?.email === "string" && user.email.trim() ? user.email.trim() : null;

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return jsonResponse({ error: "Invalid JSON" }, 400);
    }
    if (!body || typeof body !== "object") {
      return jsonResponse({ error: "Invalid request" }, 400);
    }
    const payload = body as Record<string, unknown>;

    const category = typeof payload.category === "string" ? payload.category.trim() : "";
    if (!CATEGORIES.has(category)) {
      return jsonResponse({ error: "category must be bug, billing, complaint, or suggestion" }, 400);
    }

    if (typeof payload.message !== "string") {
      return jsonResponse({ error: "message must be a string" }, 400);
    }
    const message = payload.message.trim();
    if (message.length < MESSAGE_MIN || message.length > MESSAGE_MAX) {
      return jsonResponse({ error: "message must be 3 to 4000 characters" }, 400);
    }

    const pageContext = optionalText(payload.page_context, PAGE_CONTEXT_MAX);
    if (!pageContext.ok) {
      return jsonResponse({ error: "page_context must be at most 200 characters" }, 400);
    }

    let userAgent: string | null = null;
    if (payload.user_agent != null && payload.user_agent !== "") {
      const parsed = optionalText(payload.user_agent, USER_AGENT_MAX);
      if (!parsed.ok) {
        return jsonResponse({ error: "user_agent must be at most 300 characters" }, 400);
      }
      userAgent = parsed.value;
    } else {
      const headerAgent = (req.headers.get("user-agent") || "").trim();
      userAgent = headerAgent ? headerAgent.slice(0, USER_AGENT_MAX) : null;
    }

    const profileRes = await fetch(
      `${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=plan&limit=1`,
      {
        headers: {
          Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
          apikey: SUPABASE_SERVICE_KEY,
        },
      }
    );
    if (!profileRes.ok) {
      console.error("Failed to load profile plan:", await profileRes.text());
      return jsonResponse({ error: "Server error" }, 500);
    }
    const profiles = await profileRes.json();
    const userPlan = typeof profiles?.[0]?.plan === "string" && profiles[0].plan.trim()
      ? profiles[0].plan.trim()
      : null;

    const insertRes = await fetch(`${SUPABASE_URL}/rest/v1/user_feedback`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
        apikey: SUPABASE_SERVICE_KEY,
        "Content-Type": "application/json",
        Prefer: "return=representation",
      },
      body: JSON.stringify({
        user_id: userId,
        user_email: userEmail,
        user_plan: userPlan,
        category,
        message,
        page_context: pageContext.value,
        user_agent: userAgent,
        status: "open",
      }),
    });
    if (!insertRes.ok) {
      console.error("Failed to insert feedback:", await insertRes.text());
      return jsonResponse({ error: "Server error" }, 500);
    }
    const rows = await insertRes.json();
    const id = rows?.[0]?.id;
    if (typeof id !== "string" || !id) {
      console.error("Feedback insert returned no id");
      return jsonResponse({ error: "Server error" }, 500);
    }

    return jsonResponse({ ok: true, id });
  } catch (error) {
    console.error("feedback error:", error);
    return jsonResponse({ error: "Server error" }, 500);
  }
}
