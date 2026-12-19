import type { APIRoute } from "astro";
import { fail, ok, readBody } from "@/lib/server/http";
import { databaseFailure, failCode } from "@/lib/server/agents/api";
import { loadIntegrations, verifyStripeConnection } from "@/lib/server/agents/integrations";
import { requireOwner } from "@/lib/server/agents/owner";

export const prerender = false;

/** Integration status. Stripe reflects its real server configuration and the last check of the current key. */
export const GET: APIRoute = async ({ locals }) => {
  const owner = requireOwner(locals);
  if (!owner.ok) return owner.response;
  try {
    return ok({ integrations: await loadIntegrations() });
  } catch (error) {
    return databaseFailure(error);
  }
};

/**
 * `{ action: "verify", id: "stripe" }`: one authenticated call to Stripe with the server key; the outcome is stored
 * for this key and mode and the refreshed list is returned. An incomplete configuration is a 409 and Stripe is not called.
 */
export const POST: APIRoute = async ({ locals, request }) => {
  const owner = requireOwner(locals);
  if (!owner.ok) return owner.response;
  const body = await readBody(request);
  if (!body || body.action !== "verify" || body.id !== "stripe") return fail("Acción no válida. Usa verify con la integración stripe.", 400);
  try {
    const result = await verifyStripeConnection();
    if (!result.ready) return failCode(result.message, 409, "stripe_not_ready");
    const integrations = await loadIntegrations();
    return ok(result.verified ? { verified: true, integrations } : { verified: false, error: result.error, integrations });
  } catch (error) {
    return databaseFailure(error);
  }
};
