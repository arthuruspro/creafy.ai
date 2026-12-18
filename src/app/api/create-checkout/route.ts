import { NextRequest, NextResponse } from "next/server";
import { pickMetadata, PROFILE_ATTRIBUTION_KEYS, STRIPE_METADATA_KEYS } from "../../../lib/attribution";

/*
  Create Checkout Session — gera sessao Stripe com success_url dinamica

  Em vez de usar Payment Link (URL estatica), cria um Checkout Session via API.
  Isso permite incluir o session_id na success_url, que o app usa pra auto-login.

  Fluxo:
  1. Frontend chama POST /api/create-checkout
  2. Backend cria Checkout Session no Stripe com success_url contendo {CHECKOUT_SESSION_ID}
  3. Retorna URL do checkout pro frontend
  4. Frontend redireciona pro Stripe
  5. Apos pagamento, Stripe redireciona pra app.creafy.ai?checkout=success&session_id=xxx
  6. App chama /api/auto-login com session_id pra logar automaticamente

  Env vars:
  - STRIPE_SECRET_KEY
  - STRIPE_PRICE_ID ($29/month). Legacy trial, monthly, and one-time ids are ignored.
*/

const STRIPE_SECRET_KEY = (process.env.STRIPE_SECRET_KEY || "").trim();
// $29/month recurring price, no trial.
const NEW_PRICE_ID = "price_1UmhYSINXbaHuzvbjIcwyQe2";
const LEGACY_PRICE_IDS = new Set([
  "price_1TEBvOINXbaHuzvbZNH6DUCB",
  "price_1TB5IiINXbaHuzvb5n2ABPv6",
  "price_1Umfx1INXbaHuzvboPEQOvF5",
]);

function checkoutPriceId() {
  const fromEnv = (process.env.STRIPE_PRICE_ID || "").trim();
  if (fromEnv && !LEGACY_PRICE_IDS.has(fromEnv)) return fromEnv;
  return NEW_PRICE_ID;
}

function appendStripeMetadata(
  parts: string[],
  mode: "subscription" | "payment",
  metadata: Record<string, string>
) {
  const prefixes = ["metadata"];
  if (mode === "subscription") prefixes.push("subscription_data[metadata]");
  if (mode === "payment") prefixes.push("payment_intent_data[metadata]");

  for (const [key, value] of Object.entries(metadata)) {
    if (!value) continue;
    for (const prefix of prefixes) {
      parts.push(`${prefix}[${key}]=${encodeURIComponent(value)}`);
    }
  }
}

export async function POST(req: NextRequest) {
  try {
    if (!STRIPE_SECRET_KEY) {
      console.error("Missing STRIPE_SECRET_KEY");
      return NextResponse.json({ error: "Server error" }, { status: 500 });
    }

    // Accept the flat attribution payload and the previous nested `utm` shape.
    const rawAttribution: Record<string, unknown> = {};
    try {
      const json = await req.json();
      if (json && typeof json === "object") {
        if (json.utm && typeof json.utm === "object") {
          Object.assign(rawAttribution, json.utm);
        }
        for (const key of PROFILE_ATTRIBUTION_KEYS) {
          if (json[key]) rawAttribution[key] = json[key];
        }
      }
    } catch {
      // Checkout still works when the browser sends no attribution.
    }

    const clientIp =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip") ||
      "";
    const userAgent = req.headers.get("user-agent") || "";
    const metadata = pickMetadata(
      {
        ...rawAttribution,
        client_ip: clientIp,
        user_agent: userAgent,
      },
      STRIPE_METADATA_KEYS
    );

    // $29/month, no trial. Subscription mode creates the Customer itself.
    // payment mode would use payment_intent_data.metadata instead of subscription_data.
    const mode = "subscription" as "subscription" | "payment";
    const bodyParts = [
      `mode=${mode}`,
      `line_items[0][price]=${checkoutPriceId()}`,
      "line_items[0][quantity]=1",
      "success_url=" + encodeURIComponent("https://app.creafy.ai?checkout=success&session_id={CHECKOUT_SESSION_ID}"),
      "cancel_url=" + encodeURIComponent("https://creafy.ai/pricing"),
      "allow_promotion_codes=true",
    ];
    appendStripeMetadata(bodyParts, mode, metadata);

    const body = bodyParts.join("&");

    const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: {
        Authorization: `Basic ${btoa(STRIPE_SECRET_KEY + ":")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: body,
    });

    const session = await res.json();

    if (!res.ok) {
      console.error("Stripe create session error:", JSON.stringify(session));
      return NextResponse.json({ error: "Failed to create checkout" }, { status: 500 });
    }

    return NextResponse.json({ url: session.url });
  } catch (error) {
    console.error("create-checkout error:", error);
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}
