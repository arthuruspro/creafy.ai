import { NextRequest, NextResponse } from "next/server";

const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || "";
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
    const { session_id } = await req.json();

    if (!session_id || typeof session_id !== "string") {
      return jsonResponse({ error: "session_id is required" }, 400);
    }

    if (!STRIPE_SECRET_KEY || !SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
      console.error("Missing env vars for auto-login");
      return jsonResponse({ error: "Server error" }, 500);
    }

    const stripeRes = await fetch(
      `https://api.stripe.com/v1/checkout/sessions/${session_id}`,
      {
        headers: {
          Authorization: `Basic ${btoa(STRIPE_SECRET_KEY + ":")}`,
        },
      }
    );

    if (!stripeRes.ok) {
      console.error("Failed to fetch Stripe session:", await stripeRes.text());
      return jsonResponse({ error: "Invalid session" }, 400);
    }

    const stripeSession = await stripeRes.json();
    const email = stripeSession.customer_email || stripeSession.customer_details?.email;

    if (!email) {
      console.error("No email found in Stripe session:", session_id);
      return jsonResponse({ error: "No email in session" }, 400);
    }

    if (stripeSession.payment_status !== "paid") {
      return jsonResponse({ error: "Payment not completed" }, 400);
    }

    const cleanEmail = email.trim().toLowerCase();

    const linkRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/generate_link`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
        apikey: SUPABASE_SERVICE_KEY,
      },
      body: JSON.stringify({
        type: "magiclink",
        email: cleanEmail,
        options: {
          redirectTo: "https://app.creafy.ai",
        },
      }),
    });

    if (!linkRes.ok) {
      const err = await linkRes.text();
      console.error("Failed to generate auto-login link:", err);
      return jsonResponse(
        { error: "account_not_ready", message: "Account is being created, please wait..." },
        202
      );
    }

    const linkData = await linkRes.json();
    const hashedToken = linkData.hashed_token;
    const actionLink = linkData.action_link;

    if (hashedToken) {
      console.log(`Auto-login token generated for: ${cleanEmail}`);
      return jsonResponse({
        token_hash: hashedToken,
        type: "magiclink",
        email: cleanEmail,
      });
    }

    if (actionLink) {
      try {
        const url = new URL(actionLink);
        const token = url.searchParams.get("token");
        if (token) {
          console.log(`Auto-login token extracted from link for: ${cleanEmail}`);
          return jsonResponse({
            token_hash: token,
            type: "magiclink",
            email: cleanEmail,
          });
        }
      } catch {}
    }

    console.error("No token found in generate_link response");
    return jsonResponse({ error: "Failed to generate login token" }, 500);
  } catch (error) {
    console.error("auto-login error:", error);
    return jsonResponse({ error: "Server error" }, 500);
  }
}
