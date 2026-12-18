import { NextRequest, NextResponse } from "next/server";
import { sendMetaCapiEvent } from "../../../lib/meta-capi";
import { listPriceDollars, resolvePlanSelection } from "../../../lib/plans";

/*
  Browser InitiateCheckout is deduped with this server event by event_id.
  The value is the list price of the selected plan. Omitting plan keeps Pro
  monthly at 29, which is what the original pricing button sends.
*/

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { event_id, fbp, fbc } = body;
    const selected = resolvePlanSelection(body?.plan, body?.interval);
    if (!selected.ok) {
      return NextResponse.json({ ok: false, error: selected.error }, { status: 400 });
    }

    const userAgent = req.headers.get("user-agent") || "";
    const clientIp =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip") ||
      "";

    const results = await sendMetaCapiEvent({
      event_name: "InitiateCheckout",
      event_time: Math.floor(Date.now() / 1000),
      event_id,
      event_source_url: "https://creafy.ai/pricing",
      action_source: "website",
      user_data: {
        client_ip_address: clientIp,
        client_user_agent: userAgent,
        ...(fbp ? { fbp } : {}),
        ...(fbc ? { fbc } : {}),
      },
      custom_data: {
        value: listPriceDollars(selected.plan),
        currency: "USD",
      },
    });

    const eventsReceived = results.reduce(
      (sum, result) => sum + (result.events_received || 0),
      0
    );

    return NextResponse.json({ ok: true, events_received: eventsReceived });
  } catch (error) {
    console.error("InitiateCheckout CAPI error:", error);
    return NextResponse.json({ ok: true });
  }
}
