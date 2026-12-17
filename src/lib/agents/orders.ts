// Reglas puras de pedidos: un pedido por presupuesto aceptado, estado de cobro calculado y entrega solo con cobro.
import { AGENT_TIMEZONE, type OrderPaymentStatus, type OrderWorkStatus, type PaymentKind, type PaymentStatus, type QuoteStatus } from "@/types/agents";
import type { RuleResult } from "@/lib/agents/quotes";

export interface PaymentLike {
  kind: PaymentKind;
  status: PaymentStatus;
  simulated: boolean;
  amountCents: number;
}

const net = (payments: PaymentLike[]) =>
  payments
    .filter((payment) => payment.status === "confirmed")
    .reduce((sum, payment) => sum + (payment.kind === "refund" ? -payment.amountCents : payment.amountCents), 0);

/** paid si los cobros confirmados (menos devoluciones) cubren el importe. simulated: solo lo cubre un cobro simulado. */
export function orderPaymentStatus(amountCents: number, payments: PaymentLike[]): { status: OrderPaymentStatus; simulated: boolean } {
  const confirmed = payments.filter((payment) => payment.status === "confirmed");
  const total = net(confirmed);
  if (total >= amountCents && (amountCents === 0 || confirmed.some((payment) => payment.kind === "payment"))) {
    return { status: "paid", simulated: net(confirmed.filter((payment) => !payment.simulated)) < amountCents };
  }
  if (confirmed.some((payment) => payment.kind === "refund")) return { status: "refunded", simulated: false };
  return { status: "unpaid", simulated: false };
}

export function checkOrderCreation(quoteStatus: QuoteStatus, orderExists: boolean): RuleResult {
  if (quoteStatus !== "accepted") return { ok: false, code: "quote_not_accepted", error: "Solo se puede crear un pedido desde un presupuesto aceptado." };
  if (orderExists) return { ok: false, code: "order_exists", error: "Este presupuesto ya tiene un pedido." };
  return { ok: true };
}

const OPEN: OrderWorkStatus[] = ["pending", "in_progress", "ready"];

export function checkProgress(current: OrderWorkStatus, next: OrderWorkStatus): RuleResult {
  if (!OPEN.includes(current)) return { ok: false, code: "invalid_state", error: "Este pedido ya está cerrado." };
  if (next !== "in_progress" && next !== "ready") return { ok: false, code: "invalid_input", error: "El progreso solo puede marcarse como «En curso» o «Listo para entregar»." };
  return { ok: true };
}

export function checkDelivery(current: OrderWorkStatus, payment: OrderPaymentStatus): RuleResult {
  if (!OPEN.includes(current)) return { ok: false, code: "invalid_state", error: "Este pedido ya está cerrado." };
  if (payment !== "paid") return { ok: false, code: "payment_required", error: "No se puede registrar la entrega hasta que el pedido esté cobrado." };
  return { ok: true };
}

const madridDate = new Intl.DateTimeFormat("en-CA", { timeZone: AGENT_TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" });

/** Fecha limite (YYYY-MM-DD en Madrid): el dia de calendario de `fromIso` en Madrid mas `days` dias. */
export function dueDate(fromIso: string, days: number): string {
  const [year, month, day] = madridDate.format(new Date(fromIso)).split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}
