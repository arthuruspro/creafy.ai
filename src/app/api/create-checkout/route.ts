import { NextRequest, NextResponse } from "next/server";

// $29 USD one-time price on product prod_U9O4pSJuBzRIGd.
const ONETIME_PRICE_ID = "price_1Umfx1INXbaHuzvboPEQOvF5";

// Previous subscription offer. Ignored so a stale STRIPE_PRICE_ID cannot
// recreate the $1 trial / $39 month checkout.
const LEGACY_PRICE_IDS = new Set([
  "price_1TB5IiINXbaHuzvb5n2ABPv6",
  "price_1TEBvOINXbaHuzvbZNH6DUCB",
]);

const STRIPE_SECRET_KEY = (process.env.STRIPE_SECRET_KEY || "").trim();

function checkoutPriceId() {
  const fromEnv = (process.env.STRIPE_PRICE_ID || "").trim();
  if (fromEnv && !LEGACY_PRICE_IDS.has(fromEnv)) return fromEnv;
  return ONETIME_PRICE_ID;
}

export async function POST(req: NextRequest) {
  try {
    if (!STRIPE_SECRET_KEY) {
      console.error("Missing STRIPE_SECRET_KEY");
      return NextResponse.json({ error: "Server error" }, { status: 500 });
    }

    const metadata: Record<string, string> = {};
    try {
      const json = await req.json();
      if (json?.utm && typeof json.utm === "object") {
        for (const [key, value] of Object.entries(json.utm)) {
          if (typeof value === "string" && value) metadata[key] = value;
        }
      }
      for (const key of ["fbp", "fbc", "fbclid"]) {
        const value = json?.[key];
        if (typeof value === "string" && value) metadata[key] = value;
      }
    } catch {
      // Checkout can be created with an empty body.
    }

    const params = new URLSearchParams();
    params.set("mode", "payment");
    params.set(
      "success_url",
      "https://app.creafy.ai?checkout=success&session_id={CHECKOUT_SESSION_ID}"
    );
    params.set("cancel_url", "https://creafy.ai/pricing");
    params.set("allow_promotion_codes", "true");
    params.set("customer_creation", "always");
    params.set("adaptive_pricing[enabled]", "true");
    params.set("branding_settings[display_name]", "Creafy");
    params.set("branding_settings[background_color]", "#f7f4f0");
    params.set("branding_settings[border_style]", "rounded");
    params.set("branding_settings[button_color]", "#577def");
    params.set("branding_settings[font_family]", "default");
    params.set("line_items[0][price]", checkoutPriceId());
    params.set("line_items[0][quantity]", "1");
    for (const [key, value] of Object.entries(metadata)) {
      params.set(`metadata[${key}]`, value);
    }

    const stripeRes = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${STRIPE_SECRET_KEY}:`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: params,
    });

    const session = await stripeRes.json();
    if (!stripeRes.ok || typeof session.url !== "string") {
      console.error("Stripe checkout error", session?.error?.message || stripeRes.status);
      return NextResponse.json({ error: "Server error" }, { status: 500 });
    }

    return NextResponse.json({ url: session.url });
  } catch (err) {
    console.error("create-checkout failed", err);
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}
