import type { APIRoute } from "astro";
import { fail, readBody } from "@/lib/server/http";
import { databaseFailure, failCode, isUuid } from "@/lib/server/agents/api";
import { ownerNotFound, requireOwner } from "@/lib/server/agents/owner";
import { getPaymentProvider, isSimulationAllowed, PaymentProviderUnavailable, recordPayment, SIMULATION_DISABLED_MESSAGE } from "@/lib/server/agents/payments";
import { releaseLinksForManualPayment } from "@/lib/server/agents/payments/checkout";
import { paymentResponse } from "@/lib/server/agents/payments/respond";
import { loadOrders } from "@/lib/server/agents/queries";
import { checkSimulatedPayment } from "@/lib/agents/orders";

export const prerender = false;

/**
 * "Simular cobro interno (sin Stripe)": solo en Preview y en local; en produccion siempre 403. No pasa por Stripe ni por
 * el webhook. El cobro queda con provider = 'simulated' y simulated = 1 (sin referencia stripe_test:): desbloquea la
 * entrega de un pedido de prueba para probar el flujo, pero nunca cuenta como ingreso real. Cancela antes el enlace
 * de Stripe activo, si lo hay.
 * Un pedido real lo rechaza (409), y la base de datos tambien (trigger, D9).
 */
export const POST: APIRoute = async ({ locals, request }) => {
  const owner = requireOwner(locals);
  if (!owner.ok) return owner.response;
  if (!isSimulationAllowed()) return fail(SIMULATION_DISABLED_MESSAGE, 403);
  const body = await readBody(request);
  if (!body || !isUuid(body.id)) return fail("Falta el identificador (UUID) del pago simulado.", 400);
  if (!isUuid(body.orderId)) return fail("Indica el pedido.", 400);
  try {
    const [order] = await loadOrders({ allAgents: true }, { id: body.orderId });
    if (!order) return ownerNotFound("El pedido");
    if (order.workStatus === "cancelled") return failCode("Este pedido está cancelado.", 409, "invalid_state");
    if (order.amountCents === 0) return failCode("Un pedido de 0 € no necesita cobro.", 409, "invalid_state");
    const testOrder = checkSimulatedPayment(order);
    if (!testOrder.ok) return failCode(testOrder.error, 409, testOrder.code);
    const released = await releaseLinksForManualPayment(order.id, owner.userId);
    if (!released.ok) return failCode(released.error, released.status, released.code);
    const result = await recordPayment(getPaymentProvider("simulated"), {
      paymentId: body.id, order: { id: order.id, agentId: order.agentId, code: order.code }, kind: "payment",
      amountCents: order.amountCents, commissionCents: 0, note: "Simulación interna (sin Stripe)", ownerUserId: owner.userId,
    });
    return paymentResponse(result, order.id);
  } catch (error) {
    if (error instanceof PaymentProviderUnavailable) return fail(error.message, 403);
    return databaseFailure(error);
  }
};
