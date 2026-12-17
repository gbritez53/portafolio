// Registro idempotente de un cobro o devolucion: una sola fila por id, por (proveedor, referencia) y como mucho un
// cobro confirmado por pedido (indice parcial). Un intento duplicado devuelve el cobro existente, nunca otra fila.
import { getTurso } from "@/lib/turso";
import { formatEuros } from "@/lib/agents/format";
import { activityStatement } from "@/lib/server/agents/activity";
import { nowIso } from "@/lib/server/agents/api";
import { rowToPayment } from "@/lib/server/agents/rows";
import type { PaymentProvider } from "@/lib/server/agents/payments/types";
import type { AgentPayment, PaymentKind } from "@/types/agents";

export interface RecordPaymentInput {
  paymentId: string;
  order: { id: string; agentId: string; code: string };
  kind: PaymentKind;
  amountCents: number;
  commissionCents: number;
  note: string;
  ownerUserId: string;
}

export type RecordPaymentResult =
  | { outcome: "created" | "existing" | "already_paid"; payment: AgentPayment }
  | { outcome: "id_conflict" | "refund_exceeds" };

const NET_CONFIRMED = `(SELECT COALESCE(SUM(CASE WHEN kind = 'refund' THEN -amount_cents ELSE amount_cents END), 0)
  FROM agent_payments WHERE order_id = ? AND status = 'confirmed' AND simulated = ?)`;

async function findPayment(sql: string, args: string[]): Promise<AgentPayment | null> {
  const database = await getTurso();
  const result = await database.execute({ sql, args });
  return result.rows[0] ? rowToPayment(result.rows[0]) : null;
}

function activityFor(provider: PaymentProvider, input: RecordPaymentInput) {
  const action = input.kind === "refund" ? "payment.refunded" : provider.simulated ? "payment.simulated" : "payment.confirmed";
  const result = input.kind === "refund" ? "Devolución registrada" : provider.simulated ? "Cobro simulado" : "Cobrado";
  return activityStatement({
    agentId: input.order.agentId, actor: "owner", actorId: input.ownerUserId, source: "server", action,
    entityType: "order", entityId: input.order.id, result,
    // La nota del propietario queda solo en el pago: el resumen de actividad tambien lo lee el agente.
    summary: `${input.order.code} · ${formatEuros(input.amountCents)}`,
    evidenceText: provider.simulated ? "Pago simulado (solo pruebas locales): no cuenta como ingreso real." : provider.label,
  }, { onlyIfChanged: true });
}

export async function recordPayment(provider: PaymentProvider, input: RecordPaymentInput): Promise<RecordPaymentResult> {
  const receipt = await provider.register({ paymentId: input.paymentId, kind: input.kind, amountCents: input.amountCents, commissionCents: input.commissionCents });
  const simulated = provider.simulated ? 1 : 0;
  // Una devolucion no puede superar lo cobrado (de su misma clase); se comprueba dentro del INSERT por concurrencia.
  const guard = input.kind === "refund" ? `AND ${NET_CONFIRMED} >= ?` : "";
  const guardArgs = input.kind === "refund" ? [input.order.id, simulated, input.amountCents] : [];
  const activity = activityFor(provider, input);
  const database = await getTurso();
  const results = await database.batch([
    {
      sql: `INSERT INTO agent_payments (id, order_id, agent_id, provider, provider_ref, kind, amount_cents, commission_cents, status, simulated,
          note, confirmed_by, confirmed_at, created_at)
        SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE 1 = 1 ${guard}
        ON CONFLICT DO NOTHING`,
      args: [
        input.paymentId, input.order.id, input.order.agentId, provider.id, receipt.providerRef, input.kind, input.amountCents, input.commissionCents,
        receipt.status, simulated, input.note, input.ownerUserId, receipt.confirmedAt, nowIso(), ...guardArgs,
      ],
    },
    activity.statement,
  ], "write");

  if (results[0].rowsAffected === 1) {
    return { outcome: "created", payment: (await findPayment("SELECT * FROM agent_payments WHERE id = ?", [input.paymentId]))! };
  }
  const sameId = await findPayment("SELECT * FROM agent_payments WHERE id = ?", [input.paymentId]);
  if (sameId) {
    return sameId.orderId === input.order.id && sameId.kind === input.kind && sameId.provider === provider.id
      ? { outcome: "existing", payment: sameId }
      : { outcome: "id_conflict" };
  }
  if (input.kind === "payment") {
    const confirmed = await findPayment("SELECT * FROM agent_payments WHERE order_id = ? AND kind = 'payment' AND status = 'confirmed'", [input.order.id]);
    if (confirmed) return { outcome: "already_paid", payment: confirmed };
    return { outcome: "id_conflict" };
  }
  return { outcome: "refund_exceeds" };
}
