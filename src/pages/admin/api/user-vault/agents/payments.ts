import type { APIRoute } from "astro";
import { fail, ok, readBody } from "@/lib/server/http";
import { databaseFailure, failCode, isCents, isEnum, isUuid, optionalText } from "@/lib/server/agents/api";
import { ownerNotFound, requireOwner, scopeFromUrl } from "@/lib/server/agents/owner";
import { getPaymentProvider, PaymentProviderUnavailable, recordPayment } from "@/lib/server/agents/payments";
import { releaseLinksForManualPayment } from "@/lib/server/agents/payments/checkout";
import { paymentResponse } from "@/lib/server/agents/payments/respond";
import { loadOwnerOrders, loadPayments } from "@/lib/server/agents/queries";
import { checkRealPayment } from "@/lib/agents/orders";

export const prerender = false;

const ACTIONS = ["confirm", "refund"] as const;

/** Cobros y devoluciones (reales y simulados, cada fila con `simulated`). Filtros: agentId, orderId. */
export const GET: APIRoute = async ({ locals, url }) => {
  const owner = requireOwner(locals);
  if (!owner.ok) return owner.response;
  const scope = scopeFromUrl(url);
  if (scope instanceof Response) return scope;
  const orderId = url.searchParams.get("orderId") || undefined;
  if (orderId !== undefined && !isUuid(orderId)) return fail("El pedido indicado no es válido.", 400);
  try {
    const payments = await loadPayments(scope);
    return ok({ payments: orderId ? payments.filter((row) => row.orderId === orderId) : payments });
  } catch (error) {
    return databaseFailure(error);
  }
};

/**
 * `confirm`: Gabriel confirma un cobro real recibido (proveedor manual). El importe sale siempre del pedido. Un pedido de
 * prueba lo rechaza (409 test_order) y la base de datos tambien (trigger, D9).
 * `refund`: registra una devolucion (amountCents) con el proveedor del cobro original, sin superar lo cobrado.
 * El id lo genera el cliente: reintentar devuelve el mismo registro; un segundo cobro del pedido es un 409.
 */
export const POST: APIRoute = async ({ locals, request }) => {
  const owner = requireOwner(locals);
  if (!owner.ok) return owner.response;
  const body = await readBody(request);
  if (!body || !isEnum(body.action, ACTIONS)) return fail("Acción no válida. Usa confirm o refund.", 400);
  if (!isUuid(body.id)) return fail("Falta el identificador (UUID) del movimiento.", 400);
  if (!isUuid(body.orderId)) return fail("Indica el pedido.", 400);
  const note = optionalText(body.note, 500);
  if (note === null) return fail("La nota no puede superar 500 caracteres.", 400);
  const commissionCents = body.commissionCents ?? 0;
  if (!isCents(commissionCents)) return fail("La comisión debe expresarse en céntimos enteros.", 400);
  if (body.action === "refund" && (!isCents(body.amountCents) || body.amountCents === 0)) {
    return fail("Indica el importe devuelto en céntimos enteros mayores que 0.", 400);
  }
  try {
    const [order] = await loadOwnerOrders({ allAgents: true }, { id: body.orderId });
    if (!order) return ownerNotFound("El pedido");
    const reference = { id: order.id, agentId: order.agentId, code: order.code };
    if (body.action === "confirm") {
      if (order.workStatus === "cancelled") return failCode("Este pedido está cancelado.", 409, "invalid_state");
      if (order.amountCents === 0) return failCode("Un pedido de 0 € no necesita cobro.", 409, "invalid_state");
      const realOrder = checkRealPayment(order);
      if (!realOrder.ok) return failCode(realOrder.error, 409, realOrder.code);
      if (commissionCents > order.amountCents) return fail("La comisión no puede superar el importe cobrado.", 400);
      // An open Stripe link is closed first, so the customer cannot also pay it; one in process blocks this payment.
      const released = await releaseLinksForManualPayment(order.id, owner.userId);
      if (!released.ok) return failCode(released.error, released.status, released.code);
      const result = await recordPayment(getPaymentProvider("manual"), {
        paymentId: body.id, order: reference, kind: "payment", amountCents: order.amountCents, commissionCents, note, ownerUserId: owner.userId,
      });
      return paymentResponse(result, order.id);
    }
    const original = order.payments.find((row) => row.kind === "payment" && row.status === "confirmed");
    const retry = order.payments.find((row) => row.id === body.id);
    if (!original && !retry) return failCode("Este pedido no tiene ningún cobro confirmado que devolver.", 409, "invalid_state");
    const charged = (retry ?? original)!;
    if (charged.provider === "stripe" || charged.providerRef.startsWith("stripe_test:")) {
      return failCode("Este cobro se hizo con Stripe: haz la devolución desde Stripe y se registrará sola.", 409, "refund_in_stripe");
    }
    const provider = getPaymentProvider(charged.provider);
    const result = await recordPayment(provider, {
      paymentId: body.id, order: reference, kind: "refund", amountCents: body.amountCents as number, commissionCents: 0, note, ownerUserId: owner.userId,
    });
    return paymentResponse(result, order.id);
  } catch (error) {
    if (error instanceof PaymentProviderUnavailable) return fail(error.message, 403);
    return databaseFailure(error);
  }
};
