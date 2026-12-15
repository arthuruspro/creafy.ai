import { NextRequest, NextResponse } from "next/server";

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

export async function POST(req: NextRequest) {
  try {
    if (!STRIPE_SECRET_KEY) {
      console.error("Missing STRIPE_SECRET_KEY");
      return NextResponse.json({ error: "Server error" }, { status: 500 });
    }

    // Parse UTM data + Facebook cookies from request body
    let utm: Record<string, string> = {};
    let fbc = "";
    let fbp = "";
    let fbclid = "";
    try {
      const json = await req.json();
      if (json.utm && typeof json.utm === "object") {
        utm = json.utm;
      }
      if (json.fbc) fbc = String(json.fbc);
      if (json.fbp) fbp = String(json.fbp);
      if (json.fbclid) fbclid = String(json.fbclid);
    } catch {}

    // $29/month, no trial. Subscription mode creates the Customer itself.
    const bodyParts = [
      "mode=subscription",
      `line_items[0][price]=${checkoutPriceId()}`,
      "line_items[0][quantity]=1",
      "success_url=" + encodeURIComponent("https://app.creafy.ai?checkout=success&session_id={CHECKOUT_SESSION_ID}"),
      "cancel_url=" + encodeURIComponent("https://creafy.ai/pricing"),
      "allow_promotion_codes=true",
    ];

    // Add UTM params as metadata on the Checkout Session
    const utmKeys = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"];
    for (const key of utmKeys) {
      if (utm[key]) {
        bodyParts.push(`metadata[${key}]=${encodeURIComponent(utm[key])}`);
      }
    }

    // Add Facebook attribution data (fbc, fbp, fbclid) — critical for CAPI Purchase attribution
    if (fbc) bodyParts.push(`metadata[fbc]=${encodeURIComponent(fbc)}`);
    if (fbp) bodyParts.push(`metadata[fbp]=${encodeURIComponent(fbp)}`);
    if (fbclid) bodyParts.push(`metadata[fbclid]=${encodeURIComponent(fbclid)}`);

    // Client IP and user agent for Meta CAPI Purchase matching
    const clientIp =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip") ||
      "";
    const userAgent = (req.headers.get("user-agent") || "").slice(0, 500);
    if (clientIp) bodyParts.push(`metadata[client_ip]=${encodeURIComponent(clientIp)}`);
    if (userAgent) bodyParts.push(`metadata[user_agent]=${encodeURIComponent(userAgent)}`);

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
