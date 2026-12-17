// Respuesta HTTP comun de las rutas de cobro del propietario (manual y simulado).
import { json, noStore } from "@/lib/api-response";
import { ok } from "@/lib/server/http";
import { failCode, idInUse } from "@/lib/server/agents/api";
import { loadOwnerOrders } from "@/lib/server/agents/queries";
import type { RecordPaymentResult } from "@/lib/server/agents/payments/record";

/** created → 201, existing (mismo id) → 200, already_paid → 409 con el cobro existente; nunca una segunda fila. */
export async function paymentResponse(result: RecordPaymentResult, orderId: string): Promise<Response> {
  switch (result.outcome) {
    case "created":
    case "existing": {
      const [order] = await loadOwnerOrders({ allAgents: true }, { id: orderId });
      return ok({ outcome: result.outcome, payment: result.payment, order }, result.outcome === "created" ? 201 : 200);
    }
    case "already_paid":
      return json({ error: "Este pedido ya tiene un cobro confirmado. No se ha registrado otro.", code: "already_paid", payment: result.payment }, { status: 409, headers: noStore });
    case "refund_exceeds":
      return failCode("La devolución supera lo cobrado en este pedido.", 409, "refund_exceeds");
    case "id_conflict":
      return idInUse();
  }
}
