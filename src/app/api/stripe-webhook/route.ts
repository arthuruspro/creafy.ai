import { NextRequest, NextResponse } from "next/server";
import { createHmac, createHash } from "crypto";
import { PRO_CREDITS_LIMIT } from "../../../lib/credits";
import { sendMetaCapiEvent } from "../../../lib/meta-capi";
import {
  PAYMENT_ATTRIBUTION_KEYS,
  pickMetadata,
  PROFILE_ATTRIBUTION_KEYS,
} from "../../../lib/attribution";

/*
  Stripe Webhook

  checkout.session.completed:
  1. Cria conta no Supabase (ou encontra existente) via Admin API
  2. Marca o profile como Pro (1.000 creditos/mes, sem acumular, subscription ativa) e grava a atribuicao.
     videos_limit legado continua sendo gravado para compatibilidade.
  3. Grava a linha em public.payments (is_renewal false)
  4. Gera magic link de auto-login e envia por email
  5. Envia Purchase event pro Meta CAPI (somente neste evento)

  Tambem trata o ciclo da assinatura, sem CAPI:
  - customer.subscription.updated
  - customer.subscription.deleted
  - invoice.payment_failed
  - invoice.paid (renovacao em public.payments; nunca dispara Purchase)
  - charge.refunded (atualiza refunded_cents e status)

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
      const stripeCustomerId = asStripeId(session.customer);
      const stripeSubscriptionId = asStripeId(session.subscription);
      const amountTotal = session.amount_total;
      const currency = (session.currency || "usd").toUpperCase();
      const value = amountTotal ? amountTotal / 100 : 0;

      const metadata = session.metadata || {};
      const attribution = pickMetadata(metadata, PROFILE_ATTRIBUTION_KEYS);
      const fbc = attribution.fbc || "";
      const fbp = attribution.fbp || "";
      const clientIp = sanitizeStoredValue(metadata.client_ip);
      const userAgent = sanitizeStoredValue(metadata.user_agent);

      console.log(
        `Purchase: email=${email}, value=${value} ${currency}, attr=${Object.keys(attribution).join(",") || "none"}, fbc=${!!fbc}, fbp=${!!fbp}, ip=${!!clientIp}, ua=${!!userAgent}`
      );

      // 1. Criar conta no Supabase + gerar magic link + gravar atribuicao no profile
      let userId: string | null = null;
      if (email) {
        userId = await createAccountAndSendMagicLink(
          email,
          stripeCustomerId,
          stripeSubscriptionId,
          attribution
        );
      }

      // 2. Gravar o pagamento inicial. Purchase abaixo continua com event_id = session.id.
      await recordCheckoutPayment(session, userId, attribution);

      // 3. Enviar Purchase pro Meta CAPI (com fbc/fbp pra atribuição correta)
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
      // Renewal bookkeeping only. Never send Meta CAPI Purchase on invoice.paid.
      await handleInvoicePaid(event.data.object);
    } else if (event.type === "charge.refunded") {
      await handleChargeRefunded(event.data.object);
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
): Promise<string | null> {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
    console.error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
    return null;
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
        return null;
      }
    } else {
      console.log(`User created: ${email} (${userId})`);
    }

    // Atualiza profile com plano Pro, Stripe IDs + attribution (first touch only)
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
    return userId || null;
  } catch (error) {
    console.error("createAccountAndSendMagicLink error:", error);
    return null;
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
      credits_used: 0,
      credits_limit: PRO_CREDITS_LIMIT,
      subscription_status: "active",
      cancel_at_period_end: false,
    };
    if (stripeCustomerId) updateData.stripe_customer_id = stripeCustomerId;
    if (stripeSubscriptionId) updateData.stripe_subscription_id = stripeSubscriptionId;
    updateData.billing_cycle_start = new Date().toISOString();
    updateData.plan_started_at = new Date().toISOString();

    // First touch: fill attribution columns that are still empty.
    // fbp/fbc are included and only written when the profile does not have them yet.
    const incoming = pickMetadata(utmData, PROFILE_ATTRIBUTION_KEYS);
    const existing = await existingProfileAttribution(userId);
    for (const key of PROFILE_ATTRIBUTION_KEYS) {
      if (incoming[key] && !existing[key]) updateData[key] = incoming[key];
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
      // If an attribution column is rejected, still activate the subscription.
      const failedOnAttribution = PROFILE_ATTRIBUTION_KEYS.some((key) => err.includes(key));
      if (failedOnAttribution) {
        console.log("Attribution columns rejected, updating profile without them...");
        const basicData: any = {
          plan: "pro",
          videos_limit: 20,
          credits_used: 0,
          credits_limit: PRO_CREDITS_LIMIT,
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
      credits_limit: 0,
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
  if (invoice?.billing_reason === "subscription_cycle") {
    await resetRenewalQuota(invoice);
  }
  await recordRenewalPayment(invoice);
}

async function resetRenewalQuota(invoice: any) {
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
      credits_used: 0,
      credits_limit: PRO_CREDITS_LIMIT,
      billing_cycle_start: new Date().toISOString(),
      subscription_status: "active",
    };
    const periodEnd = invoiceLinePeriodEndIso(invoice);
    if (periodEnd) update.current_period_end = periodEnd;

    await patchProfile(userId, update);
    console.log(`Billing cycle reset for ${userId}`);
  } catch (error) {
    console.error("resetRenewalQuota error:", error);
  }
}

async function existingProfileAttribution(userId: string): Promise<Record<string, string>> {
  try {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=${PROFILE_ATTRIBUTION_KEYS.join(",")}&limit=1`,
      {
        headers: {
          Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
          apikey: SUPABASE_SERVICE_KEY,
        },
      }
    );
    if (!res.ok) {
      console.error("Profile attribution lookup failed:", await res.text());
      return {};
    }
    const rows = await res.json();
    return pickMetadata(rows?.[0], PROFILE_ATTRIBUTION_KEYS);
  } catch (error) {
    console.error("existingProfileAttribution error:", error);
    return {};
  }
}

async function profilePaymentAttribution(customerId: string): Promise<Record<string, string>> {
  try {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/profiles?stripe_customer_id=eq.${encodeURIComponent(customerId)}&select=${PAYMENT_ATTRIBUTION_KEYS.join(",")}&limit=1`,
      {
        headers: {
          Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
          apikey: SUPABASE_SERVICE_KEY,
        },
      }
    );
    if (!res.ok) {
      console.error("Profile payment attribution lookup failed:", await res.text());
      return {};
    }
    const rows = await res.json();
    return pickMetadata(rows?.[0], PAYMENT_ATTRIBUTION_KEYS);
  } catch (error) {
    console.error("profilePaymentAttribution error:", error);
    return {};
  }
}

function invoicePaymentIntentId(invoice: any): string {
  const payments = invoice?.payments?.data;
  if (Array.isArray(payments)) {
    for (const item of payments) {
      const id = asStripeId(item?.payment?.payment_intent);
      if (id) return id;
    }
  }
  return asStripeId(invoice?.payment_intent);
}

function invoiceChargeId(invoice: any): string {
  const payments = invoice?.payments?.data;
  if (Array.isArray(payments)) {
    for (const item of payments) {
      const id = asStripeId(item?.payment?.charge);
      if (id) return id;
    }
  }
  return asStripeId(invoice?.charge);
}

function integerCents(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n);
}

function currencyCode(value: unknown): string {
  const code = sanitizeStoredValue(value).toLowerCase();
  return /^[a-z]{3}$/.test(code) ? code : "usd";
}

function sanitizeStoredValue(value: unknown): string {
  return pickMetadata({ value }, ["value"]).value || "";
}

function compactRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (value === undefined || value === null || value === "") continue;
    out[key] = value;
  }
  return out;
}

async function stripeGet(path: string): Promise<any | null> {
  const key = (process.env.STRIPE_SECRET_KEY || "").trim();
  if (!key) return null;
  try {
    const res = await fetch(`https://api.stripe.com${path}`, {
      headers: { Authorization: `Basic ${btoa(key + ":")}` },
    });
    if (!res.ok) {
      console.error(`Stripe GET ${path} failed: ${res.status}`);
      return null;
    }
    return await res.json();
  } catch (error) {
    console.error(`Stripe GET ${path} error:`, error);
    return null;
  }
}

async function resolveCheckoutPaymentIds(session: any): Promise<{
  paymentIntentId: string;
  chargeId: string;
  invoiceId: string;
}> {
  let paymentIntentId = asStripeId(session?.payment_intent);
  let chargeId = asStripeId(session?.charge);
  let invoiceId = asStripeId(session?.invoice);

  if (!invoiceId && !paymentIntentId) {
    const subscriptionId = asStripeId(session?.subscription);
    if (subscriptionId) {
      const subscription = await stripeGet(`/v1/subscriptions/${encodeURIComponent(subscriptionId)}`);
      invoiceId = asStripeId(subscription?.latest_invoice);
    }
  }

  if (invoiceId && (!paymentIntentId || !chargeId)) {
    const invoice = await stripeGet(`/v1/invoices/${encodeURIComponent(invoiceId)}`);
    if (!paymentIntentId) paymentIntentId = invoicePaymentIntentId(invoice);
    if (!chargeId) chargeId = invoiceChargeId(invoice);
  }

  return { paymentIntentId, chargeId, invoiceId };
}

async function findPayment(
  column: "stripe_session_id" | "stripe_invoice_id" | "stripe_payment_intent_id" | "stripe_charge_id",
  value: string
): Promise<{ id: string } | null> {
  if (!value) return null;
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/payments?${column}=eq.${encodeURIComponent(value)}&select=id&limit=1`,
    {
      headers: {
        Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
        apikey: SUPABASE_SERVICE_KEY,
      },
    }
  );
  if (!res.ok) {
    throw new Error(`payment lookup failed (${column}): ${await res.text()}`);
  }
  const rows = await res.json();
  return rows?.[0]?.id ? { id: rows[0].id } : null;
}

async function patchPayment(id: string, row: Record<string, unknown>) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/payments?id=eq.${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
      apikey: SUPABASE_SERVICE_KEY,
      Prefer: "return=minimal",
    },
    body: JSON.stringify(compactRow(row)),
  });
  if (!res.ok) {
    throw new Error(`payment update failed: ${await res.text()}`);
  }
}

async function upsertPayment(
  column: "stripe_session_id" | "stripe_invoice_id",
  value: string,
  row: Record<string, unknown>
) {
  if (!value) throw new Error(`Missing ${column} for payment upsert`);
  const existing = await findPayment(column, value);
  if (existing?.id) {
    await patchPayment(existing.id, row);
    console.log(`Payment updated ${column}=${value}`);
    return;
  }

  const res = await fetch(`${SUPABASE_URL}/rest/v1/payments`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
      apikey: SUPABASE_SERVICE_KEY,
      Prefer: "return=minimal",
    },
    body: JSON.stringify(compactRow(row)),
  });
  if (res.ok) {
    console.log(`Payment inserted ${column}=${value}`);
    return;
  }

  const errText = await res.text();
  if (res.status === 409) {
    const again = await findPayment(column, value);
    if (again?.id) {
      await patchPayment(again.id, row);
      return;
    }
    const paymentIntentId =
      typeof row.stripe_payment_intent_id === "string" ? row.stripe_payment_intent_id : "";
    if (paymentIntentId && (await findPayment("stripe_payment_intent_id", paymentIntentId))) {
      console.log(`Payment already stored for payment_intent ${paymentIntentId}`);
      return;
    }
  }
  throw new Error(`payment upsert failed (${res.status}): ${errText}`);
}

async function recordCheckoutPayment(
  session: any,
  userId: string | null,
  attribution: Record<string, string>
) {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
    console.error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
    return;
  }
  const sessionId = asStripeId(session?.id);
  if (!sessionId) return;
  if (!userId) {
    console.error(`No user for checkout payment ${sessionId}`);
    return;
  }

  const ids = await resolveCheckoutPaymentIds(session);
  await upsertPayment("stripe_session_id", sessionId, {
    user_id: userId,
    plan_id: "pro",
    type: "subscription",
    status: "paid",
    is_renewal: false,
    amount_cents: integerCents(session?.amount_total),
    currency: currencyCode(session?.currency),
    paid_at: unixToIso(session?.created) || new Date().toISOString(),
    stripe_session_id: sessionId,
    stripe_payment_intent_id: ids.paymentIntentId,
    stripe_charge_id: ids.chargeId,
    stripe_invoice_id: ids.invoiceId,
    stripe_subscription_id: asStripeId(session?.subscription),
    stripe_customer_id: asStripeId(session?.customer),
    ...pickMetadata(attribution, PAYMENT_ATTRIBUTION_KEYS),
  });
}

async function attributionForRenewal(
  invoice: any,
  subscriptionId: string,
  customerId: string
): Promise<Record<string, string>> {
  const profile = customerId ? await profilePaymentAttribution(customerId) : {};
  let subscriptionMeta: Record<string, string> = {};
  if (subscriptionId) {
    const subscription = await stripeGet(`/v1/subscriptions/${encodeURIComponent(subscriptionId)}`);
    subscriptionMeta = pickMetadata(subscription?.metadata, PAYMENT_ATTRIBUTION_KEYS);
  }
  const invoiceMeta = {
    ...pickMetadata(invoice?.parent?.subscription_details?.metadata, PAYMENT_ATTRIBUTION_KEYS),
    ...pickMetadata(invoice?.subscription_details?.metadata, PAYMENT_ATTRIBUTION_KEYS),
    ...pickMetadata(invoice?.metadata, PAYMENT_ATTRIBUTION_KEYS),
  };
  return {
    ...profile,
    ...subscriptionMeta,
    ...invoiceMeta,
  };
}

async function findInitialPaymentBySubscription(subscriptionId: string): Promise<{ id: string } | null> {
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/payments?stripe_subscription_id=eq.${encodeURIComponent(subscriptionId)}&is_renewal=eq.false&select=id&limit=1`,
    {
      headers: {
        Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
        apikey: SUPABASE_SERVICE_KEY,
      },
    }
  );
  if (!res.ok) {
    throw new Error(`initial payment lookup failed: ${await res.text()}`);
  }
  const rows = await res.json();
  return rows?.[0]?.id ? { id: rows[0].id } : null;
}

async function backfillCheckoutPayment(invoice: any) {
  const invoiceId = asStripeId(invoice?.id);
  const paymentIntentId = invoicePaymentIntentId(invoice);
  const chargeId = invoiceChargeId(invoice);
  const subscriptionId = invoiceSubscriptionId(invoice);

  let row = paymentIntentId ? await findPayment("stripe_payment_intent_id", paymentIntentId) : null;
  if (!row && invoiceId) row = await findPayment("stripe_invoice_id", invoiceId);
  if (!row && subscriptionId) row = await findInitialPaymentBySubscription(subscriptionId);
  if (!row?.id) return;

  await patchPayment(row.id, {
    stripe_invoice_id: invoiceId,
    stripe_payment_intent_id: paymentIntentId,
    stripe_charge_id: chargeId,
  });
}

async function recordRenewalPayment(invoice: any) {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
    console.error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
    return;
  }

  // The initial invoice is already stored from checkout.session.completed.
  // Attach charge and payment-intent ids onto that row so refunds can match,
  // without inserting a second payment.
  if (invoice?.billing_reason === "subscription_create") {
    await backfillCheckoutPayment(invoice);
    console.log("invoice.paid subscription_create skipped; initial payment is recorded on checkout");
    return;
  }

  const invoiceId = asStripeId(invoice?.id);
  const paymentIntentId = invoicePaymentIntentId(invoice);
  if (invoiceId && (await findPayment("stripe_invoice_id", invoiceId))) return;
  if (paymentIntentId && (await findPayment("stripe_payment_intent_id", paymentIntentId))) {
    console.log(`invoice.paid already recorded for payment_intent ${paymentIntentId}`);
    return;
  }
  if (!invoiceId) {
    console.error("invoice.paid missing invoice id");
    return;
  }

  const subscriptionId = invoiceSubscriptionId(invoice);
  const customerId = asStripeId(invoice?.customer);
  const userId = await findProfileId(subscriptionId, customerId);
  if (!userId) {
    console.error(`No profile for renewal payment: sub=${subscriptionId} cus=${customerId}`);
    return;
  }

  const attribution = await attributionForRenewal(invoice, subscriptionId, customerId);
  await upsertPayment("stripe_invoice_id", invoiceId, {
    user_id: userId,
    plan_id: "pro",
    type: "subscription",
    status: "paid",
    is_renewal: true,
    amount_cents: integerCents(invoice?.amount_paid ?? invoice?.amount_due),
    currency: currencyCode(invoice?.currency),
    paid_at:
      unixToIso(invoice?.status_transitions?.paid_at) ||
      unixToIso(invoice?.created) ||
      new Date().toISOString(),
    stripe_invoice_id: invoiceId,
    stripe_payment_intent_id: paymentIntentId,
    stripe_charge_id: invoiceChargeId(invoice),
    stripe_subscription_id: subscriptionId,
    stripe_customer_id: customerId,
    ...attribution,
  });
}

async function handleChargeRefunded(charge: any) {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
    console.error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
    return;
  }

  const chargeId = asStripeId(charge?.id);
  const paymentIntentId = asStripeId(charge?.payment_intent);
  let row = chargeId ? await findPayment("stripe_charge_id", chargeId) : null;
  if (!row && paymentIntentId) {
    row = await findPayment("stripe_payment_intent_id", paymentIntentId);
  }
  if (!row?.id) {
    console.error(`No payment for refund charge=${chargeId} pi=${paymentIntentId}`);
    return;
  }

  const refundedCents = integerCents(charge?.amount_refunded);
  const status = charge?.refunded ? "refunded" : "partially_refunded";
  await patchPayment(row.id, {
    refunded_cents: refundedCents,
    status,
    stripe_charge_id: chargeId,
  });
  console.log(`Payment ${row.id} refund updated: status=${status} refunded_cents=${refundedCents}`);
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
