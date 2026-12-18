import { parseCreditBalance, type CreditBalance } from "./credits";

export type SupabaseRequest = (path: string, options?: RequestInit) => Promise<Response>;

// applied: balance changed. rejected: RPC answered and did not change it.
// unavailable: no trustworthy response, so the caller may retry.
export type RefundResult = "applied" | "rejected" | "unavailable";

function positiveInt(value: unknown): number | null {
  if (typeof value === "number" && Number.isInteger(value) && value > 0) return value;
  if (typeof value === "string" && /^\d+$/.test(value)) {
    const parsed = Number(value);
    return parsed > 0 ? parsed : null;
  }
  return null;
}

function firstRow(body: unknown): Record<string, unknown> | null {
  if (Array.isArray(body)) {
    const row = body[0];
    return row && typeof row === "object" ? (row as Record<string, unknown>) : null;
  }
  if (body && typeof body === "object" && "id" in body) return body as Record<string, unknown>;
  return null;
}

export async function deductCredits(
  supabaseFetch: SupabaseRequest,
  userId: string,
  amount: number,
): Promise<CreditBalance | null> {
  if (!Number.isInteger(amount) || amount <= 0) {
    console.error("deduct_credits rejected non-positive amount", amount);
    return null;
  }

  try {
    const res = await supabaseFetch("/rest/v1/rpc/deduct_credits", {
      method: "POST",
      body: JSON.stringify({ p_user_id: userId, p_amount: amount }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      console.error("deduct_credits failed:", res.status);
      return null;
    }
    const balance = parseCreditBalance(body);
    if (!balance) console.error("deduct_credits returned an unexpected body");
    return balance;
  } catch (error) {
    console.error("deduct_credits threw:", error);
    return null;
  }
}

// Retries only when the RPC did not return a response. A 2xx is never repeated:
// refund_credits always subtracts, so a second call would grant the credits twice.
export async function refundCredits(
  supabaseFetch: SupabaseRequest,
  userId: string,
  amount: number,
): Promise<RefundResult> {
  if (!Number.isInteger(amount) || amount <= 0) {
    console.error("refund_credits rejected non-positive amount", amount);
    return "rejected";
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await supabaseFetch("/rest/v1/rpc/refund_credits", {
        method: "POST",
        body: JSON.stringify({ p_user_id: userId, p_amount: amount }),
      });
      const body = await res.json().catch(() => null);
      if (res.ok) return parseCreditBalance(body)?.success === true ? "applied" : "rejected";
      console.error("refund_credits failed:", res.status, attempt);
    } catch (error) {
      console.error("refund_credits threw:", error);
    }
  }
  return "unavailable";
}

// Claim the refund on the video row before calling refund_credits.
// Concurrent polls lose the WHERE credits_refunded = false filter and do not refund again.
export async function failVideoAndRefundCredits(
  supabaseFetch: SupabaseRequest,
  videoId: string,
  fields: Record<string, unknown>,
): Promise<boolean> {
  const claimRes = await supabaseFetch(
    `/rest/v1/videos?id=eq.${encodeURIComponent(videoId)}&credits_refunded=eq.false&credits_charged=gt.0`,
    {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ ...fields, credits_refunded: true }),
    },
  );
  const claimed = claimRes.ok ? firstRow(await claimRes.json().catch(() => null)) : null;

  if (claimed) {
    const amount = positiveInt(claimed.credits_charged);
    const userId = typeof claimed.user_id === "string" ? claimed.user_id : "";
    if (!amount || !userId) {
      console.error("Claimed credit refund without a payable amount", videoId);
      await supabaseFetch(`/rest/v1/videos?id=eq.${encodeURIComponent(videoId)}`, {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ credits_refunded: false }),
      });
      return true;
    }

    const refunded = await refundCredits(supabaseFetch, userId, amount);
    if (refunded !== "applied") {
      console.error(`CREDIT_REFUND_FAILED video=${videoId} user=${userId} amount=${amount} result=${refunded}`);
    }
    // A delivered rejection did not change the balance. Leave the claim so polls do not loop.
    // An unavailable RPC may not have run, so release the claim for the next poll.
    if (refunded === "unavailable") {
      await supabaseFetch(`/rest/v1/videos?id=eq.${encodeURIComponent(videoId)}`, {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ credits_refunded: false }),
      });
    }
    return true;
  }

  if (!claimRes.ok) {
    console.error("Failed to claim credit refund:", videoId, claimRes.status);
  }

  const patchRes = await supabaseFetch(`/rest/v1/videos?id=eq.${encodeURIComponent(videoId)}`, {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify(fields),
  });
  if (!patchRes.ok) console.error("Failed to update video:", videoId, patchRes.status);
  return patchRes.ok;
}
