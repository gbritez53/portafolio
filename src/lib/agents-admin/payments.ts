import type { AgentPayment } from "@/types/agents";

/**
 * Lo que aun se puede devolver de un pedido, solo como ayuda en el formulario: el servidor vuelve a
 * comprobarlo (409 refund_exceeds). Un pedido solo tiene cobros de una clase (reales o simulados).
 */
export function refundableCents(payments: AgentPayment[]): number {
  const net = payments
    .filter((payment) => payment.status === "confirmed")
    .reduce((sum, payment) => sum + (payment.kind === "refund" ? -payment.amountCents : payment.amountCents), 0);
  return Math.max(0, net);
}
