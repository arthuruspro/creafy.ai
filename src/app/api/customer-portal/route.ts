import { NextRequest, NextResponse } from "next/server";

/*
  Customer Portal — abre o Stripe Billing Portal para o usuario autenticado
  cancelar ou gerenciar a assinatura Pro.

  Env vars: STRIPE_SECRET_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
*/

const STRIPE_SECRET_KEY = (process.env.STRIPE_SECRET_KEY || "").trim();
const SUPABASE_URL = process.env.SUPABASE_URL || "";
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "https://app.creafy.ai",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 200, headers: CORS_HEADERS });
}

function jsonResponse(data: any, status: number = 200) {
  return NextResponse.json(data, { status, headers: CORS_HEADERS });
}

export async function POST(req: NextRequest) {
  try {
    if (!STRIPE_SECRET_KEY || !SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
      console.error("Missing env vars for customer-portal");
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
    const userId = user.id;

    const profileRes = await fetch(
      `${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=stripe_customer_id`,
      {
        headers: {
          Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
          apikey: SUPABASE_SERVICE_KEY,
        },
      }
    );
    if (!profileRes.ok) {
      console.error("Failed to load profile:", await profileRes.text());
      return jsonResponse({ error: "Server error" }, 500);
    }

    const profiles = await profileRes.json();
    const customerId = profiles?.[0]?.stripe_customer_id;
    if (!customerId) {
      return jsonResponse({ error: "No Stripe customer found" }, 400);
    }

    const portalRes = await fetch("https://api.stripe.com/v1/billing_portal/sessions", {
      method: "POST",
      headers: {
        Authorization: `Basic ${btoa(STRIPE_SECRET_KEY + ":")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: `customer=${encodeURIComponent(customerId)}&return_url=${encodeURIComponent("https://app.creafy.ai")}`,
    });

    const portalSession = await portalRes.json();
    if (!portalRes.ok || !portalSession.url) {
      console.error("Stripe portal error:", JSON.stringify(portalSession));
      return jsonResponse({ error: "Failed to create portal session" }, 500);
    }

    return jsonResponse({ url: portalSession.url });
  } catch (error) {
    console.error("customer-portal error:", error);
    return jsonResponse({ error: "Server error" }, 500);
  }
}
