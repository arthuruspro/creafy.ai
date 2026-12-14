import { NextRequest, NextResponse } from "next/server";

/*
  Sales by Ad — lista todas as vendas do Stripe com UTMs da metadata

  Consulta o Stripe para buscar Checkout Sessions completadas e retorna
  os UTMs que foram salvos na metadata de cada session.

  Isso permite cruzar vendas com criativos do Facebook Ads.

  Query params:
  - key: auth secret (required)
  - days: quantos dias pra trás buscar (default: 30, max: 90)

  Env vars:
  - STRIPE_SECRET_KEY
*/

const STRIPE_SECRET_KEY = (process.env.STRIPE_SECRET_KEY || "").trim();
const API_SECRET = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();

export async function GET(req: NextRequest) {
  const key = req.nextUrl.searchParams.get("key");
  if (!key || key !== API_SECRET) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!STRIPE_SECRET_KEY) {
    return NextResponse.json({ error: "Missing STRIPE_SECRET_KEY" }, { status: 500 });
  }

  const days = Math.min(parseInt(req.nextUrl.searchParams.get("days") || "30") || 30, 90);

  // UTC-5 (EST) = 3h atrás do Brasil (UTC-3)
  // Midnight EST (05:00 UTC) = 3am Brazil time
  const ET_OFFSET_HOURS = -5;
  const nowUTC = Date.now();
  const nowET = nowUTC + ET_OFFSET_HOURS * 3600000;
  const todayET = new Date(nowET);
  // Midnight today in ET = set hours to 0 in ET, then convert back to UTC
  const midnightET = new Date(Date.UTC(
    todayET.getUTCFullYear(),
    todayET.getUTCMonth(),
    todayET.getUTCDate(),
    -ET_OFFSET_HOURS, 0, 0 // -(-5) = 5am UTC = midnight EST
  ));
  // Go back (days-1) days
  const sinceMs = midnightET.getTime() - (days - 1) * 86400000;
  const since = Math.floor(sinceMs / 1000);

  try {
    const sales: any[] = [];
    let hasMore = true;
    let startingAfter = "";

    while (hasMore) {
      const params = new URLSearchParams({
        "status": "complete",
        "created[gte]": String(since),
        "limit": "100",
        "expand[]": "data.customer",
      });
      if (startingAfter) params.set("starting_after", startingAfter);

      const res = await fetch(
        `https://api.stripe.com/v1/checkout/sessions?${params.toString()}`,
        {
          headers: {
            Authorization: `Basic ${btoa(STRIPE_SECRET_KEY + ":")}`,
          },
        }
      );

      if (!res.ok) {
        const err = await res.text();
        console.error("Stripe API error:", err);
        return NextResponse.json({ error: "Stripe API error" }, { status: 500 });
      }

      const data = await res.json();

      for (const session of data.data) {
        const metadata = session.metadata || {};
        const email = session.customer_email || session.customer_details?.email || "";
        const amount = session.amount_total ? session.amount_total / 100 : 0;
        const currency = (session.currency || "usd").toUpperCase();
        const created = new Date(session.created * 1000).toISOString();

        sales.push({
          id: session.id,
          email,
          amount,
          currency,
          created,
          utm_source: metadata.utm_source || null,
          utm_medium: metadata.utm_medium || null,
          utm_campaign: metadata.utm_campaign || null,
          utm_content: metadata.utm_content || null,
          utm_term: metadata.utm_term || null,
        });
      }

      hasMore = data.has_more;
      if (hasMore && data.data.length > 0) {
        startingAfter = data.data[data.data.length - 1].id;
      } else {
        hasMore = false;
      }
    }

    // Summary: group by utm_content (ad ID) and utm_campaign
    const byAd: Record<string, { count: number; revenue: number; emails: string[] }> = {};
    let withUtm = 0;
    let withoutUtm = 0;

    for (const sale of sales) {
      if (sale.utm_source) {
        withUtm++;
        const adKey = sale.utm_content || "unknown_ad";
        if (!byAd[adKey]) byAd[adKey] = { count: 0, revenue: 0, emails: [] };
        byAd[adKey].count++;
        byAd[adKey].revenue += sale.amount;
        byAd[adKey].emails.push(sale.email);
      } else {
        withoutUtm++;
      }
    }

    return NextResponse.json({
      total_sales: sales.length,
      with_utm: withUtm,
      without_utm: withoutUtm,
      period_days: days,
      by_ad: byAd,
      sales,
    });
  } catch (error: any) {
    console.error("sales-by-ad error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
