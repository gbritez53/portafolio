import type { APIRoute } from "astro";
import { fail, ok, readBody } from "@/lib/server/http";
import { databaseFailure, failCode, isEnum, isUuid, noAgent } from "@/lib/server/agents/api";
import { generatePaymentLink, markLinkShared, refreshPaymentLink, type LinkResult } from "@/lib/server/agents/payments/checkout";
import { loadOrders } from "@/lib/server/agents/queries";

export const prerender = false;

const ACTIONS = ["generate", "refresh", "shared"] as const;

/**
 * Stripe payment links of the agent's own orders.
 * - generate: create the link, reuse the active one, or renew an expired or failed one. The amount is the order's.
 * - refresh: "Consultar estado del pago", read from Stripe (never trusted from the client).
 * - shared: Vera copied the link for the customer.
 * The agent can never confirm, refund or change the amount of a payment here.
 */
export const POST: APIRoute = async ({ locals, request }) => {
  const agentId = locals.agentId;
  if (!agentId) return noAgent();
  const body = await readBody(request);
  if (!body || !isEnum(body.action, ACTIONS)) return fail("Acción no válida. Usa generate, refresh o shared.", 400);
  if (!isUuid(body.orderId)) return fail("Indica el pedido.", 400);
  try {
    let result: LinkResult;
    if (body.action === "generate") result = await generatePaymentLink(agentId, body.orderId);
    else if (body.action === "refresh") result = await refreshPaymentLink(agentId, body.orderId);
    else result = await markLinkShared(agentId, body.orderId);
    if (!result.ok) return failCode(result.error, result.status, result.code);
    const [order] = await loadOrders({ agentId }, { id: body.orderId });
    return ok({ order, checkout: order.checkout }, result.created ? 201 : 200);
  } catch (error) {
    return databaseFailure(error);
  }
};
