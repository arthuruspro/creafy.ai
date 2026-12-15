/*
  Sends one Meta Conversions API event to every configured pixel.

  Pairs (skipped when either value is missing):
  - META_PIXEL_ID + META_ACCESS_TOKEN
  - META_CAPI_PIXEL_ID + META_CAPI_TOKEN

  Never log access tokens.
*/

export type MetaCapiEvent = {
  event_name: string;
  event_time: number;
  event_id: string;
  event_source_url: string;
  action_source: "website";
  user_data: Record<string, string | string[]>;
  custom_data?: {
    value: number;
    currency: string;
  };
};

type PixelCredentials = {
  pixelId: string;
  accessToken: string;
};

function redactSecrets(value: unknown): string {
  const text = value instanceof Error ? `${value.name}: ${value.message}` : JSON.stringify(value);
  return text.replace(/access_token=[^&\s"]+/gi, "access_token=[redacted]");
}

function configuredPixels(): PixelCredentials[] {
  const pairs: { pixelId?: string; accessToken?: string; label: string }[] = [
    {
      label: "META_PIXEL_ID",
      pixelId: process.env.META_PIXEL_ID,
      accessToken: process.env.META_ACCESS_TOKEN,
    },
    {
      label: "META_CAPI_PIXEL_ID",
      pixelId: process.env.META_CAPI_PIXEL_ID,
      accessToken: process.env.META_CAPI_TOKEN,
    },
  ];

  const ready: PixelCredentials[] = [];
  for (const pair of pairs) {
    const pixelId = pair.pixelId?.trim();
    const accessToken = pair.accessToken?.trim();
    if (pixelId && accessToken) {
      ready.push({ pixelId, accessToken });
    } else if (pixelId || accessToken) {
      console.error(`Meta CAPI skipped incomplete pair ${pair.label}`);
    }
  }
  return ready;
}

export async function sendMetaCapiEvent(event: MetaCapiEvent) {
  const pixels = configuredPixels();
  if (pixels.length === 0) {
    console.error("No Meta CAPI pixel configured");
    return [] as { events_received?: number }[];
  }

  return Promise.all(
    pixels.map(async (pixel) => {
      const url = `https://graph.facebook.com/v21.0/${pixel.pixelId}/events?access_token=${pixel.accessToken}`;
      try {
        const response = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ data: [event] }),
        });
        const result = (await response.json()) as { events_received?: number };
        console.log(
          `CAPI ${event.event_name} pixel=${pixel.pixelId}:`,
          redactSecrets(result)
        );
        return result;
      } catch (error) {
        console.error(
          `CAPI ${event.event_name} pixel=${pixel.pixelId} error:`,
          redactSecrets(error)
        );
        return {};
      }
    })
  );
}
