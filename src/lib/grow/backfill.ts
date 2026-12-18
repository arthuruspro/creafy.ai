import { redactSecrets } from "./redact";
import { GrowError, readSupabaseError, supabaseEnv, supabaseFetch, supabaseSelectAll } from "./supabase";

const PRICE_TO_PLAN: Record<string, string> = {
  price_1UmhYSINXbaHuzvbjIcwyQe2: "pro",
  price_1TEBvOINXbaHuzvbZNH6DUCB: "pro",
  price_1TB5IiINXbaHuzvb5n2ABPv6: "pro",
  price_1Umfx1INXbaHuzvboPEQOvF5: "pro",
};
const PLAN_IDS = new Set(["growth", "pro", "scale"]);
const BACKFILL_DAYS = 90;

type Profile = {
  id: string;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_content: string | null;
  utm_term: string | null;
  campaign_id: string | null;
  adset_id: string | null;
  ad_id: string | null;
};

type StripeId = string | { id?: string } | null | undefined;

type CheckoutSession = {
  id: string;
  mode?: string;
  payment_status?: string;
  amount_total?: number | null;
  currency?: string | null;
  customer?: StripeId;
  customer_email?: string | null;
  customer_details?: { email?: string | null } | null;
  payment_intent?: StripeId;
  invoice?: StripeId;
  subscription?: StripeId;
  metadata?: Record<string, string> | null;
  created?: number;
  line_items?: { data?: { price?: string | { id?: string } | null }[] };
};

type Charge = {
  id: string;
  amount?: number;
  amount_refunded?: number;
  payment_intent?: string | null;
  invoice?: string | null;
  created?: number;
  currency?: string | null;
  status?: string;
};

type Refund = {
  id: string;
  amount?: number;
  charge?: string | null;
  payment_intent?: string | null;
  status?: string;
};

type ExistingPayment = {
  id: string;
  stripe_session_id: string | null;
  stripe_payment_intent_id: string | null;
  stripe_invoice_id: string | null;
  stripe_charge_id: string | null;
  amount_cents: number;
  refunded_cents: number;
};

type PaymentWrite = {
  user_id: string;
  stripe_session_id: string;
  stripe_payment_intent_id: string | null;
  stripe_invoice_id: string | null;
  stripe_charge_id: string | null;
  stripe_subscription_id: string | null;
  stripe_customer_id: string | null;
  amount_cents: number;
  refunded_cents: number;
  currency: string;
  status: string;
  plan_id: string | null;
  type: "checkout";
  is_renewal: false;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_content: string | null;
  utm_term: string | null;
  campaign_id: string | null;
  adset_id: string | null;
  ad_id: string | null;
  paid_at: string;
};

function idOf(value: StripeId): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (value && typeof value === "object" && typeof value.id === "string" && value.id.trim()) return value.id.trim();
  return null;
}

function clean(value: string | null | undefined): string | null {
  const trimmed = (value || "").trim();
  return trimmed || null;
}

function numericId(value: string | null): string | null {
  return value && /^\d{6,}$/.test(value) ? value : null;
}

function paymentStatus(amount: number, refunded: number): string {
  if (refunded <= 0) return "paid";
  if (refunded >= amount) return "refunded";
  return "partially_refunded";
}

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

async function stripeGet(path: string, params: URLSearchParams): Promise<{ data?: unknown[]; has_more?: boolean }> {
  const secret = (process.env.STRIPE_SECRET_KEY || "").trim();
  if (!secret) throw new GrowError("Missing STRIPE_SECRET_KEY", 500);
  const res = await fetch(`https://api.stripe.com/v1/${path}?${params}`, {
    headers: { Authorization: `Basic ${Buffer.from(`${secret}:`).toString("base64")}` },
    cache: "no-store",
    signal: AbortSignal.timeout(25_000),
  });
  const json = (await res.json().catch(() => null)) as { error?: { message?: string }; data?: unknown[]; has_more?: boolean } | null;
  if (!res.ok) {
    throw new GrowError(redactSecrets(json?.error?.message || "Stripe API error"), 502);
  }
  return json || {};
}

async function stripeList<T>(path: string, base: URLSearchParams): Promise<T[]> {
  const out: T[] = [];
  let startingAfter = "";
  for (let page = 0; page < 30; page++) {
    const params = new URLSearchParams(base);
    params.set("limit", "100");
    if (startingAfter) params.set("starting_after", startingAfter);
    const json = await stripeGet(path, params);
    const batch = Array.isArray(json.data) ? (json.data as T[]) : [];
    out.push(...batch);
    const last = batch[batch.length - 1] as { id?: string } | undefined;
    if (!json.has_more || !last?.id) break;
    startingAfter = last.id;
  }
  return out;
}

async function loadProfiles(): Promise<Profile[]> {
  return supabaseSelectAll<Profile>(
    "/rest/v1/profiles?select=id,stripe_customer_id,stripe_subscription_id,utm_source,utm_medium,utm_campaign,utm_content,utm_term,campaign_id,adset_id,ad_id",
  );
}

async function loadEmails(profileIds: Set<string>): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  try {
    const { url, key } = supabaseEnv();
    for (let page = 1; page <= 20; page++) {
      const res = await fetch(`${url}/auth/v1/admin/users?page=${page}&per_page=200`, {
        headers: { Authorization: `Bearer ${key}`, apikey: key },
        cache: "no-store",
      });
      if (!res.ok) break;
      const json = (await res.json()) as { users?: { id?: string; email?: string }[] };
      const users = Array.isArray(json.users) ? json.users : [];
      for (const user of users) {
        const email = clean(user.email)?.toLowerCase();
        if (email && user.id && profileIds.has(user.id)) map.set(email, user.id);
      }
      if (users.length < 200) break;
    }
  } catch {
    return map;
  }
  return map;
}

async function loadExisting(column: string, ids: string[]): Promise<ExistingPayment[]> {
  const rows: ExistingPayment[] = [];
  const unique = [...new Set(ids.filter(Boolean))];
  for (const group of chunks(unique, 50)) {
    const list = group.map((id) => encodeURIComponent(id)).join(",");
    const found = await supabaseSelectAll<ExistingPayment>(
      `/rest/v1/payments?select=id,stripe_session_id,stripe_payment_intent_id,stripe_invoice_id,stripe_charge_id,amount_cents,refunded_cents&${column}=in.(${list})`,
    );
    rows.push(...found);
  }
  return rows;
}

function attribution(metadata: Record<string, string> | null | undefined, profile: Profile | null) {
  const fromMeta = (key: string) => clean(metadata?.[key]);
  const utm_campaign = fromMeta("utm_campaign") || clean(profile?.utm_campaign);
  const utm_content = fromMeta("utm_content") || clean(profile?.utm_content);
  const utm_term = fromMeta("utm_term") || clean(profile?.utm_term);
  return {
    utm_source: fromMeta("utm_source") || clean(profile?.utm_source),
    utm_medium: fromMeta("utm_medium") || clean(profile?.utm_medium),
    utm_campaign,
    utm_content,
    utm_term,
    campaign_id: fromMeta("campaign_id") || numericId(utm_campaign) || clean(profile?.campaign_id),
    adset_id: fromMeta("adset_id") || numericId(utm_term) || clean(profile?.adset_id),
    ad_id: fromMeta("ad_id") || numericId(utm_content) || clean(profile?.ad_id),
  };
}

function planIdFor(session: CheckoutSession): string | null {
  const explicit = clean(session.metadata?.plan_id);
  if (explicit && PLAN_IDS.has(explicit)) return explicit;
  const price = session.line_items?.data?.[0]?.price;
  const priceId = typeof price === "string" ? price : price?.id;
  if (priceId && PRICE_TO_PLAN[priceId]) return PRICE_TO_PLAN[priceId];
  if (session.mode === "subscription") return "pro";
  return null;
}

async function writePayment(row: PaymentWrite, existing: ExistingPayment | undefined): Promise<"inserted" | "updated"> {
  if (!existing) {
    let payload: PaymentWrite | Omit<PaymentWrite, "plan_id"> & { plan_id: null } = row;
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await supabaseFetch("/rest/v1/payments", {
        method: "POST",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify(payload),
      });
      if (res.ok) return "inserted";
      const error = await readSupabaseError(res);
      if (payload.plan_id && error.includes("payments_plan_id_fkey")) {
        payload = { ...payload, plan_id: null };
        continue;
      }
      if (error.includes("23505") || error.includes("duplicate")) {
        throw new GrowError(`duplicate:${row.stripe_session_id}`, 409);
      }
      throw new GrowError(error, 502);
    }
  }

  const patch: Record<string, unknown> = {
    amount_cents: row.amount_cents,
    refunded_cents: row.refunded_cents,
    currency: row.currency,
    status: row.status,
    paid_at: row.paid_at,
  };
  const optional: (keyof PaymentWrite)[] = [
    "stripe_session_id",
    "stripe_payment_intent_id",
    "stripe_invoice_id",
    "stripe_charge_id",
    "stripe_subscription_id",
    "stripe_customer_id",
    "plan_id",
    "utm_source",
    "utm_medium",
    "utm_campaign",
    "utm_content",
    "utm_term",
    "campaign_id",
    "adset_id",
    "ad_id",
  ];
  for (const key of optional) {
    if (row[key]) patch[key] = row[key];
  }
  if (!existing) throw new GrowError("Pagamento não encontrado para atualizar", 500);
  const res = await supabaseFetch(`/rest/v1/payments?id=eq.${existing.id}`, {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new GrowError(await readSupabaseError(res), 502);
  return "updated";
}

export async function backfillStripePayments() {
  const since = Math.floor(Date.now() / 1000) - BACKFILL_DAYS * 24 * 60 * 60;
  const created = new URLSearchParams({ "created[gte]": String(since) });
  const sessionParams = new URLSearchParams(created);
  sessionParams.set("status", "complete");
  sessionParams.append("expand[]", "data.line_items");

  let sessions: CheckoutSession[] = [];
  try {
    sessions = await stripeList<CheckoutSession>("checkout/sessions", sessionParams);
  } catch (error) {
    if (!(error instanceof GrowError)) throw error;
    const fallback = new URLSearchParams(created);
    fallback.set("status", "complete");
    sessions = await stripeList<CheckoutSession>("checkout/sessions", fallback);
  }

  const [charges, refunds, profiles] = await Promise.all([
    stripeList<Charge>("charges", created),
    stripeList<Refund>("refunds", created),
    loadProfiles(),
  ]);

  const profileIds = new Set(profiles.map((profile) => profile.id));
  const emails = await loadEmails(profileIds);
  const byCustomer = new Map<string, Profile>();
  const bySubscription = new Map<string, Profile>();
  const byId = new Map<string, Profile>();
  for (const profile of profiles) {
    byId.set(profile.id, profile);
    if (profile.stripe_customer_id) byCustomer.set(profile.stripe_customer_id, profile);
    if (profile.stripe_subscription_id) bySubscription.set(profile.stripe_subscription_id, profile);
  }

  const chargeByPi = new Map<string, Charge>();
  const chargeByInvoice = new Map<string, Charge>();
  for (const charge of charges) {
    if (charge.status && charge.status !== "succeeded") continue;
    const remember = (map: Map<string, Charge>, key: string | null | undefined) => {
      if (!key) return;
      const prev = map.get(key);
      if (!prev || (charge.created || 0) >= (prev.created || 0)) map.set(key, charge);
    };
    remember(chargeByPi, charge.payment_intent);
    remember(chargeByInvoice, charge.invoice);
  }

  const refundsByCharge = new Map<string, number>();
  const refundsByPi = new Map<string, number>();
  let refundsSeen = 0;
  for (const refund of refunds) {
    if (refund.status && refund.status !== "succeeded") continue;
    refundsSeen += 1;
    const amount = Math.max(0, Math.round(refund.amount || 0));
    if (refund.charge) refundsByCharge.set(refund.charge, (refundsByCharge.get(refund.charge) || 0) + amount);
    if (refund.payment_intent) refundsByPi.set(refund.payment_intent, (refundsByPi.get(refund.payment_intent) || 0) + amount);
  }

  const paid = sessions.filter((session) => session.payment_status === "paid" && session.id);
  const sessionIds = paid.map((session) => session.id);
  const piIds = paid.map((session) => idOf(session.payment_intent)).filter((id): id is string => Boolean(id));
  const invoiceIds = paid.map((session) => idOf(session.invoice)).filter((id): id is string => Boolean(id));
  const [bySessionRows, byPiRows, byInvoiceRows] = await Promise.all([
    loadExisting("stripe_session_id", sessionIds),
    loadExisting("stripe_payment_intent_id", piIds),
    loadExisting("stripe_invoice_id", invoiceIds),
  ]);

  const existingBySession = new Map<string, ExistingPayment>();
  const existingByPi = new Map<string, ExistingPayment>();
  const existingByInvoice = new Map<string, ExistingPayment>();
  for (const row of [...bySessionRows, ...byPiRows, ...byInvoiceRows]) {
    if (row.stripe_session_id) existingBySession.set(row.stripe_session_id, row);
    if (row.stripe_payment_intent_id) existingByPi.set(row.stripe_payment_intent_id, row);
    if (row.stripe_invoice_id) existingByInvoice.set(row.stripe_invoice_id, row);
  }

  let inserted = 0;
  let updated = 0;
  let skippedNoProfile = 0;
  let refundsApplied = 0;
  const skippedSessionIds: string[] = [];
  const errors: string[] = [];
  const matchedCharges = new Set<string>();
  const matchedPis = new Set<string>();

  for (const session of paid) {
    const customerId = idOf(session.customer);
    const subscriptionId = idOf(session.subscription);
    const email = clean(session.customer_email || session.customer_details?.email)?.toLowerCase() || null;
    const profile =
      (customerId && byCustomer.get(customerId)) ||
      (subscriptionId && bySubscription.get(subscriptionId)) ||
      (email && byId.get(emails.get(email) || "")) ||
      null;
    if (!profile) {
      skippedNoProfile += 1;
      if (skippedSessionIds.length < 8) skippedSessionIds.push(session.id);
      continue;
    }

    const paymentIntentId = idOf(session.payment_intent);
    const invoiceId = idOf(session.invoice);
    const charge = (paymentIntentId && chargeByPi.get(paymentIntentId)) || (invoiceId && chargeByInvoice.get(invoiceId)) || null;
    const amountCents = Math.max(0, Math.round(session.amount_total ?? charge?.amount ?? 0));
    const refundedCents = Math.max(
      charge?.amount_refunded || 0,
      (charge && refundsByCharge.get(charge.id)) || 0,
      (paymentIntentId && refundsByPi.get(paymentIntentId)) || 0,
    );
    if (charge) matchedCharges.add(charge.id);
    if (paymentIntentId) matchedPis.add(paymentIntentId);
    const paidAt = new Date(((charge?.created || session.created || since) as number) * 1000).toISOString();
    const row: PaymentWrite = {
      user_id: profile.id,
      stripe_session_id: session.id,
      stripe_payment_intent_id: paymentIntentId,
      stripe_invoice_id: invoiceId,
      stripe_charge_id: charge?.id || null,
      stripe_subscription_id: subscriptionId,
      stripe_customer_id: customerId,
      amount_cents: amountCents,
      refunded_cents: refundedCents,
      currency: (session.currency || charge?.currency || "usd").toLowerCase(),
      status: paymentStatus(amountCents, refundedCents),
      plan_id: planIdFor(session),
      type: "checkout",
      is_renewal: false,
      ...attribution(session.metadata, profile),
      paid_at: paidAt,
    };

    const existing =
      existingBySession.get(session.id) ||
      (paymentIntentId && existingByPi.get(paymentIntentId)) ||
      (invoiceId && existingByInvoice.get(invoiceId)) ||
      undefined;

    try {
      const result = await writePayment(row, existing);
      if (result === "inserted") inserted += 1;
      else updated += 1;
      if (refundedCents > 0 && (!existing || existing.refunded_cents !== refundedCents)) refundsApplied += 1;
    } catch (error) {
      if (errors.length < 8) errors.push(redactSecrets(error instanceof Error ? error.message : "Falha ao gravar pagamento"));
    }
  }

  const refundChargeIds = [...refundsByCharge.keys()].filter((id) => !matchedCharges.has(id));
  const refundPiIds = [...refundsByPi.keys()].filter((id) => !matchedPis.has(id));
  const [refundCharges, refundPis] = await Promise.all([
    loadExisting("stripe_charge_id", refundChargeIds),
    loadExisting("stripe_payment_intent_id", refundPiIds),
  ]);
  const refundTargets = new Map<string, ExistingPayment>();
  for (const row of [...refundCharges, ...refundPis]) refundTargets.set(row.id, row);

  let refundsUnmatched = 0;
  const touchedRefundKeys = new Set<string>();
  for (const row of refundTargets.values()) {
    const desired = Math.max(
      row.stripe_charge_id ? refundsByCharge.get(row.stripe_charge_id) || 0 : 0,
      row.stripe_payment_intent_id ? refundsByPi.get(row.stripe_payment_intent_id) || 0 : 0,
    );
    if (row.stripe_charge_id) touchedRefundKeys.add(`c:${row.stripe_charge_id}`);
    if (row.stripe_payment_intent_id) touchedRefundKeys.add(`p:${row.stripe_payment_intent_id}`);
    if (desired <= row.refunded_cents) continue;
    const res = await supabaseFetch(`/rest/v1/payments?id=eq.${row.id}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        refunded_cents: desired,
        status: paymentStatus(row.amount_cents, desired),
      }),
    });
    if (res.ok) refundsApplied += 1;
    else if (errors.length < 8) errors.push(await readSupabaseError(res));
  }

  for (const chargeId of refundsByCharge.keys()) {
    if (!matchedCharges.has(chargeId) && !touchedRefundKeys.has(`c:${chargeId}`)) refundsUnmatched += 1;
  }

  return {
    days: BACKFILL_DAYS,
    sessions_seen: sessions.length,
    paid_sessions: paid.length,
    inserted,
    updated,
    skipped_no_profile: skippedNoProfile,
    skipped_session_ids: skippedSessionIds,
    refunds_seen: refundsSeen,
    refunds_applied: refundsApplied,
    refunds_unmatched: refundsUnmatched,
    errors,
  };
}
