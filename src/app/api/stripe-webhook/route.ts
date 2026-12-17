import { NextRequest, NextResponse } from "next/server";
import { createHmac, createHash } from "crypto";
import { sendMetaCapiEvent } from "../../../lib/meta-capi";

/*
  Stripe Webhook

  checkout.session.completed:
  1. Cria conta no Supabase (ou encontra existente) via Admin API
  2. Marca o profile como Pro (20 videos/mes, subscription ativa)
  3. Gera magic link de auto-login e envia por email
  4. Envia Purchase event pro Meta CAPI (somente neste evento)

  Tambem trata o ciclo da assinatura, sem CAPI:
  - customer.subscription.updated
  - customer.subscription.deleted
  - invoice.payment_failed
  - invoice.paid (somente subscription_cycle; nunca dispara Purchase)

  Env vars necessarias:
  - STRIPE_WEBHOOK_SECRET
  - SUPABASE_URL (https://rkzktdyjoifyrbfxitmi.supabase.co)
  - SUPABASE_SERVICE_ROLE_KEY
  - META_CAPI_PIXEL_ID
  - META_CAPI_TOKEN
*/

const SUPABASE_URL = process.env.SUPABASE_URL || "";
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.text();
    const sig = req.headers.get("stripe-signature");
    const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET?.trim();

    if (!sig || !webhookSecret) {
      console.error("Missing stripe-signature header or STRIPE_WEBHOOK_SECRET");
      return NextResponse.json({ error: "Missing signature" }, { status: 400 });
    }

    const event = verifyStripeSignature(rawBody, sig, webhookSecret);
    if (!event) {
      console.error("Invalid Stripe signature");
      return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
    }

    console.log("Stripe webhook received:", event.type);
    console.log(
      `META env: capi_pixel=${!!process.env.META_CAPI_PIXEL_ID}, capi_token=${!!process.env.META_CAPI_TOKEN}`
    );

    if (event.type === "checkout.session.completed") {
      const session = event.data.object;

      const email = session.customer_email || session.customer_details?.email || "";
      const stripeCustomerId = session.customer || "";
      const stripeSubscriptionId = session.subscription || "";
      const amountTotal = session.amount_total;
      const currency = (session.currency || "usd").toUpperCase();
      const value = amountTotal ? amountTotal / 100 : 0;

      // Extract UTM params from session metadata
      const metadata = session.metadata || {};
      const utmData: Record<string, string> = {};
      for (const key of ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"]) {
        if (metadata[key]) utmData[key] = metadata[key];
      }

      // Extract Facebook attribution data + client hints stored at checkout
      const fbc = metadata.fbc || "";
      const fbp = metadata.fbp || "";
      const clientIp = metadata.client_ip || "";
      const userAgent = metadata.user_agent || "";

      console.log(`Purchase: email=${email}, value=${value} ${currency}, utm=${JSON.stringify(utmData)}, fbc=${!!fbc}, fbp=${!!fbp}, ip=${!!clientIp}, ua=${!!userAgent}`);

      // 1. Criar conta no Supabase + gerar magic link
      if (email) {
        await createAccountAndSendMagicLink(email, stripeCustomerId, stripeSubscriptionId, utmData);
      }

      // 2. Enviar Purchase pro Meta CAPI (com fbc/fbp pra atribuição correta)
      // event_id is the Checkout Session id (stable across webhook retries).
      await sendPurchaseEvent({
        email,
        value,
        currency,
        fbc,
        fbp,
        eventId: session.id || "",
        clientIp,
        userAgent,
      });
    } else if (event.type === "customer.subscription.updated") {
      await handleSubscriptionUpdated(event.data.object);
    } else if (event.type === "customer.subscription.deleted") {
      await handleSubscriptionDeleted(event.data.object);
    } else if (event.type === "invoice.payment_failed") {
      await handleInvoicePaymentFailed(event.data.object);
    } else if (event.type === "invoice.paid") {
      // Renewal only. Never send Meta CAPI Purchase on invoice.paid.
      await handleInvoicePaid(event.data.object);
    }

    return NextResponse.json({ received: true });
  } catch (error) {
    console.error("Stripe webhook error:", error);
    return NextResponse.json({ error: "Webhook error" }, { status: 500 });
  }
}

// ──────────────────────────────────────────────
// Supabase — Cria conta + envia magic link
// ──────────────────────────────────────────────
async function createAccountAndSendMagicLink(
  email: string,
  stripeCustomerId: string,
  stripeSubscriptionId: string,
  utmData: Record<string, string> = {}
) {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
    console.error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
    return;
  }

  try {
    // Gera senha aleatoria (usuario nunca vai usar, login e via magic link)
    const randomPassword = crypto.randomUUID() + crypto.randomUUID();

    // Tenta criar usuario via Admin API
    const createRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
        apikey: SUPABASE_SERVICE_KEY,
      },
      body: JSON.stringify({
        email: email.trim().toLowerCase(),
        password: randomPassword,
        email_confirm: true, // Marca email como confirmado (pagou = verificado)
      }),
    });

    const createData = await createRes.json();
    let userId = createData?.id;

    if (!createRes.ok) {
      // Se usuario ja existe (email duplicado), busca o existente
      if (createData?.msg?.includes("already been registered") || createData?.message?.includes("already been registered")) {
        console.log(`User already exists: ${email}, fetching...`);

        // Busca user por email
        const listRes = await fetch(
          `${SUPABASE_URL}/auth/v1/admin/users?filter=${encodeURIComponent(email.trim().toLowerCase())}`,
          {
            headers: {
              Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
              apikey: SUPABASE_SERVICE_KEY,
            },
          }
        );
        const listData = await listRes.json();
        const existingUser = listData?.users?.find(
          (u: any) => u.email?.toLowerCase() === email.trim().toLowerCase()
        );
        userId = existingUser?.id;
      } else {
        console.error("Failed to create user:", JSON.stringify(createData));
        return;
      }
    } else {
      console.log(`User created: ${email} (${userId})`);
    }

    // Atualiza profile com plano Pro, Stripe IDs + UTM data
    if (userId) {
      await updateProfileStripeIds(userId, stripeCustomerId, stripeSubscriptionId, utmData);
    }

    // Gera magic link e envia por email via Supabase
    const magicRes = await fetch(`${SUPABASE_URL}/auth/v1/magiclink`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: SUPABASE_SERVICE_KEY,
      },
      body: JSON.stringify({
        email: email.trim().toLowerCase(),
      }),
    });

    if (magicRes.ok) {
      console.log(`Magic link sent to: ${email}`);
    } else {
      const magicErr = await magicRes.text();
      console.error(`Failed to send magic link to ${email}:`, magicErr);
    }

    // NOTA: NÃO gerar link via generate_link aqui no webhook.
    // Cada generate_link invalida tokens anteriores do mesmo email.
    // O auto-login pós-compra (/api/auto-login) gera seu próprio token —
    // se o webhook gerar um aqui, invalida o que o auto-login precisa.
  } catch (error) {
    console.error("createAccountAndSendMagicLink error:", error);
  }
}

// ──────────────────────────────────────────────
// Atualiza profile com Stripe IDs + UTM
// ──────────────────────────────────────────────
async function updateProfileStripeIds(
  userId: string,
  stripeCustomerId: string,
  stripeSubscriptionId: string,
  utmData: Record<string, string> = {}
) {
  try {
    const updateData: any = {
      plan: "pro",
      videos_limit: 20,
      subscription_status: "active",
      cancel_at_period_end: false,
    };
    if (stripeCustomerId) updateData.stripe_customer_id = stripeCustomerId;
    if (stripeSubscriptionId) updateData.stripe_subscription_id = stripeSubscriptionId;
    updateData.billing_cycle_start = new Date().toISOString();
    updateData.plan_started_at = new Date().toISOString();

    // Add UTM data if present (will be silently ignored if columns don't exist yet)
    for (const key of ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"]) {
      if (utmData[key]) updateData[key] = utmData[key];
    }

    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/profiles?id=eq.${userId}`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
          apikey: SUPABASE_SERVICE_KEY,
          Prefer: "return=minimal",
        },
        body: JSON.stringify(updateData),
      }
    );

    if (res.ok) {
      console.log(`Profile updated with Stripe IDs for user ${userId}`);
    } else {
      const err = await res.text();
      // If UTM columns don't exist, retry without them
      if (err.includes("utm_")) {
        console.log("UTM columns not in DB yet, updating without UTMs...");
        const basicData: any = {
          plan: "pro",
          videos_limit: 20,
          subscription_status: "active",
          cancel_at_period_end: false,
        };
        if (stripeCustomerId) basicData.stripe_customer_id = stripeCustomerId;
        if (stripeSubscriptionId) basicData.stripe_subscription_id = stripeSubscriptionId;
        basicData.billing_cycle_start = new Date().toISOString();
        basicData.plan_started_at = new Date().toISOString();

        await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${userId}`, {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
            apikey: SUPABASE_SERVICE_KEY,
            Prefer: "return=minimal",
          },
          body: JSON.stringify(basicData),
        });
      } else {
        console.error(`Failed to update profile:`, err);
      }
    }
  } catch (error) {
    console.error("updateProfileStripeIds error:", error);
  }
}

// ──────────────────────────────────────────────
// Subscription lifecycle (no Meta CAPI)
// ──────────────────────────────────────────────
function asStripeId(value: any): string {
  if (!value) return "";
  if (typeof value === "string") return value;
  if (typeof value === "object" && typeof value.id === "string") return value.id;
  return "";
}

function unixToIso(unix: any): string | null {
  const n = typeof unix === "number" ? unix : NaN;
  if (!Number.isFinite(n) || n <= 0) return null;
  return new Date(n * 1000).toISOString();
}

function subscriptionPeriodEndIso(subscription: any): string | null {
  return (
    unixToIso(subscription?.current_period_end) ||
    unixToIso(subscription?.items?.data?.[0]?.current_period_end)
  );
}

function invoiceSubscriptionId(invoice: any): string {
  return (
    asStripeId(invoice?.subscription) ||
    asStripeId(invoice?.parent?.subscription_details?.subscription)
  );
}

function invoiceLinePeriodEndIso(invoice: any): string | null {
  const lines = invoice?.lines?.data;
  if (!Array.isArray(lines)) return null;
  for (const line of lines) {
    const iso = unixToIso(line?.period?.end);
    if (iso) return iso;
  }
  return null;
}

async function findProfileId(subscriptionId: string, customerId: string): Promise<string | null> {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
    console.error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
    return null;
  }

  const lookup = async (column: string, value: string) => {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/profiles?${column}=eq.${encodeURIComponent(value)}&select=id&limit=1`,
      {
        headers: {
          Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
          apikey: SUPABASE_SERVICE_KEY,
        },
      }
    );
    if (!res.ok) {
      console.error(`Profile lookup failed (${column}):`, await res.text());
      return null;
    }
    const rows = await res.json();
    return rows?.[0]?.id || null;
  };

  if (subscriptionId) {
    const id = await lookup("stripe_subscription_id", subscriptionId);
    if (id) return id;
  }
  if (customerId) {
    return lookup("stripe_customer_id", customerId);
  }
  return null;
}

async function patchProfile(userId: string, data: Record<string, any>) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${userId}`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
      apikey: SUPABASE_SERVICE_KEY,
      Prefer: "return=minimal",
    },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    console.error(`Failed to update profile ${userId}:`, await res.text());
  }
}

async function handleSubscriptionUpdated(subscription: any) {
  try {
    const subscriptionId = asStripeId(subscription?.id);
    const customerId = asStripeId(subscription?.customer);
    const userId = await findProfileId(subscriptionId, customerId);
    if (!userId) {
      console.error(`No profile for subscription update: sub=${subscriptionId} cus=${customerId}`);
      return;
    }

    const update: any = {
      subscription_status: subscription.status,
      cancel_at_period_end: Boolean(subscription.cancel_at_period_end),
    };
    const periodEnd = subscriptionPeriodEndIso(subscription);
    if (periodEnd) update.current_period_end = periodEnd;

    await patchProfile(userId, update);
    console.log(`Subscription updated for ${userId}: status=${subscription.status}`);
  } catch (error) {
    console.error("handleSubscriptionUpdated error:", error);
  }
}

async function handleSubscriptionDeleted(subscription: any) {
  try {
    const subscriptionId = asStripeId(subscription?.id);
    const customerId = asStripeId(subscription?.customer);
    const userId = await findProfileId(subscriptionId, customerId);
    if (!userId) {
      console.error(`No profile for subscription delete: sub=${subscriptionId} cus=${customerId}`);
      return;
    }

    await patchProfile(userId, {
      subscription_status: "canceled",
      cancel_at_period_end: false,
      videos_limit: 0,
    });
    console.log(`Subscription canceled for ${userId}`);
  } catch (error) {
    console.error("handleSubscriptionDeleted error:", error);
  }
}

async function handleInvoicePaymentFailed(invoice: any) {
  try {
    const subscriptionId = invoiceSubscriptionId(invoice);
    const customerId = asStripeId(invoice?.customer);
    const userId = await findProfileId(subscriptionId, customerId);
    if (!userId) {
      console.error(`No profile for payment failure: sub=${subscriptionId} cus=${customerId}`);
      return;
    }

    await patchProfile(userId, { subscription_status: "past_due" });
    console.log(`Subscription past_due for ${userId}`);
  } catch (error) {
    console.error("handleInvoicePaymentFailed error:", error);
  }
}

async function handleInvoicePaid(invoice: any) {
  // Purchase is sent only from checkout.session.completed.
  if (invoice?.billing_reason !== "subscription_cycle") return;

  try {
    const subscriptionId = invoiceSubscriptionId(invoice);
    const customerId = asStripeId(invoice?.customer);
    const userId = await findProfileId(subscriptionId, customerId);
    if (!userId) {
      console.error(`No profile for renewal: sub=${subscriptionId} cus=${customerId}`);
      return;
    }

    const update: any = {
      videos_used: 0,
      billing_cycle_start: new Date().toISOString(),
      subscription_status: "active",
    };
    const periodEnd = invoiceLinePeriodEndIso(invoice);
    if (periodEnd) update.current_period_end = periodEnd;

    await patchProfile(userId, update);
    console.log(`Billing cycle reset for ${userId}`);
  } catch (error) {
    console.error("handleInvoicePaid error:", error);
  }
}

// ──────────────────────────────────────────────
// Stripe signature verification (no SDK)
// ──────────────────────────────────────────────
function verifyStripeSignature(
  payload: string,
  sigHeader: string,
  secret: string
): any | null {
  try {
    const elements = sigHeader.split(",");
    const timestamp = elements
      .find((e) => e.startsWith("t="))
      ?.split("=")[1];
    const signatures = elements
      .filter((e) => e.startsWith("v1="))
      .map((e) => e.split("=").slice(1).join("="));

    if (!timestamp || signatures.length === 0) {
      console.error(`Stripe sig parse failed: timestamp=${!!timestamp}, v1_count=${signatures.length}`);
      return null;
    }

    const now = Math.floor(Date.now() / 1000);
    const age = now - parseInt(timestamp);
    if (age > 300) {
      console.error(`Stripe sig expired: age=${age}s (max 300s)`);
      return null;
    }

    const signedPayload = `${timestamp}.${payload}`;
    const expectedSignature = createHmac("sha256", secret)
      .update(signedPayload)
      .digest("hex");

    for (const sig of signatures) {
      if (expectedSignature === sig) {
        return JSON.parse(payload);
      }
    }

    console.error(`Stripe sig mismatch: v1_count=${signatures.length}, secret_len=${secret.length}`);
    return null;
  } catch (err) {
    console.error("Stripe sig verification exception:", err);
    return null;
  }
}

// ──────────────────────────────────────────────
// Meta Conversion API — Purchase event
// ──────────────────────────────────────────────
async function sendPurchaseEvent({
  email,
  value,
  currency,
  fbc,
  fbp,
  eventId,
  clientIp,
  userAgent,
}: {
  email: string;
  value: number;
  currency: string;
  fbc?: string;
  fbp?: string;
  eventId: string;
  clientIp?: string;
  userAgent?: string;
}) {
  const hashedEmail = email
    ? createHash("sha256").update(email.trim().toLowerCase()).digest("hex")
    : undefined;

  // Build user_data with all available identifiers for proper attribution
  const userData: Record<string, string | string[]> = {};
  if (hashedEmail) userData.em = [hashedEmail];
  if (fbc) userData.fbc = fbc;       // Facebook Click ID — links purchase to the exact ad click
  if (fbp) userData.fbp = fbp;       // Facebook Browser ID — links purchase to the browser session
  if (clientIp) userData.client_ip_address = clientIp;
  if (userAgent) userData.client_user_agent = userAgent;

  console.log(`CAPI Purchase user_data: email=${!!hashedEmail}, fbc=${!!fbc}, fbp=${!!fbp}, ip=${!!clientIp}, ua=${!!userAgent}, event_id=${eventId}`);

  try {
    await sendMetaCapiEvent({
      event_name: "Purchase",
      event_time: Math.floor(Date.now() / 1000),
      event_id: eventId,
      event_source_url: "https://creafy.ai/pricing",
      action_source: "website",
      user_data: userData,
      custom_data: {
        value,
        currency,
      },
    });
  } catch (error) {
    console.error("CAPI Purchase error:", error);
  }
}
