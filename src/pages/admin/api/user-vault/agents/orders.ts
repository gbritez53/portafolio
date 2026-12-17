import type { APIRoute } from "astro";
import { fail, ok } from "@/lib/server/http";
import { databaseFailure } from "@/lib/server/agents/api";
import { enumParam, requireOwner, scopeFromUrl } from "@/lib/server/agents/owner";
import { loadOwnerOrders } from "@/lib/server/agents/queries";
import type { OrderPaymentStatus, OrderWorkStatus } from "@/types/agents";

export const prerender = false;

const WORK: OrderWorkStatus[] = ["pending", "in_progress", "ready", "delivered", "cancelled"];
const PAYMENT: OrderPaymentStatus[] = ["unpaid", "paid", "refunded"];

/** Pedidos con entregables, cobros/devoluciones e historial. Filtros: agentId, workStatus, paymentStatus. */
export const GET: APIRoute = async ({ locals, url }) => {
  const owner = requireOwner(locals);
  if (!owner.ok) return owner.response;
  const scope = scopeFromUrl(url);
  if (scope instanceof Response) return scope;
  const workStatus = enumParam(url, "workStatus", WORK);
  const paymentStatus = enumParam(url, "paymentStatus", PAYMENT);
  if (workStatus === null || paymentStatus === null) return fail("Filtro de pedidos no válido.", 400);
  try {
    const orders = await loadOwnerOrders(scope);
    return ok({
      orders: orders.filter((order) => (!workStatus || order.workStatus === workStatus) && (!paymentStatus || order.paymentStatus === paymentStatus)),
    });
  } catch (error) {
    return databaseFailure(error);
  }
};
