import { NextRequest, NextResponse } from "next/server";

const SUPABASE_URL = process.env.SUPABASE_URL || "";
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "https://app.creafy.ai",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 200, headers: CORS_HEADERS });
}

function jsonResponse(data: any, status: number = 200) {
  return NextResponse.json(data, { status, headers: CORS_HEADERS });
}

export async function POST(req: NextRequest) {
  try {
    const { email } = await req.json();

    if (!email || typeof email !== "string") {
      return jsonResponse({ error: "Email is required" }, 400);
    }

    if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
      console.error("Missing SUPABASE env vars");
      return jsonResponse({ error: "Server error" }, 500);
    }

    const cleanEmail = email.trim().toLowerCase();

    // Check if user exists
    const listRes = await fetch(
      `${SUPABASE_URL}/auth/v1/admin/users?filter=${encodeURIComponent(cleanEmail)}`,
      {
        headers: {
          Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
          apikey: SUPABASE_SERVICE_KEY,
        },
      }
    );

    if (!listRes.ok) {
      console.error("Failed to check user:", await listRes.text());
      return jsonResponse({ error: "Server error" }, 500);
    }

    const listData = await listRes.json();
    const existingUser = listData?.users?.find(
      (u: any) => u.email?.toLowerCase() === cleanEmail
    );

    if (!existingUser) {
      return jsonResponse({ error: "no_account" }, 404);
    }

    // Send magic link
    const magicRes = await fetch(`${SUPABASE_URL}/auth/v1/magiclink`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: SUPABASE_SERVICE_KEY,
      },
      body: JSON.stringify({ email: cleanEmail }),
    });

    if (!magicRes.ok) {
      const err = await magicRes.text();
      console.error("Failed to send magic link:", err);
      return jsonResponse({ error: "Failed to send magic link" }, 500);
    }

    console.log(`Magic link sent to: ${cleanEmail}`);
    return jsonResponse({ sent: true });
  } catch (error) {
    console.error("send-magic-link error:", error);
    return jsonResponse({ error: "Server error" }, 500);
  }
}
