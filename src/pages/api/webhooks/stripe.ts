import type { APIRoute } from "astro";
import { json, noStore } from "@/lib/api-response";
import { handleStripeWebhook } from "@/lib/server/agents/payments/webhook";

export const prerender = false;

/** Stripe events are small; anything far bigger is not Stripe. */
const MAX_BODY_BYTES = 512 * 1024;

/**
 * Stripe webhook. The only API write exempt from the Origin check (see middleware): its protection is the
 * Stripe-Signature HMAC over the raw body, verified before anything else is read.
 */
export const POST: APIRoute = async ({ request }) => {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) return json({ error: "Cuerpo demasiado grande." }, { status: 413, headers: noStore });
  const rawBody = await request.text();
  if (rawBody.length > MAX_BODY_BYTES) return json({ error: "Cuerpo demasiado grande." }, { status: 413, headers: noStore });
  try {
    const result = await handleStripeWebhook(rawBody, request.headers.get("stripe-signature"));
    return json(result.body, { status: result.status, headers: noStore });
  } catch {
    console.error("Stripe webhook failed before processing.");
    return json({ error: "No se ha podido procesar el evento. Stripe lo reintentará." }, { status: 500, headers: noStore });
  }
};
