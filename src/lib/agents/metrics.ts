// Metricas calculadas desde filas: solo cuenta lo real (simulated = 0 y pedido real); lo de prueba se informa aparte.
// Un pedido de prueba (sandbox, D9) queda fuera de todo indicador real: ingresos, pendientes, encargos, ventas, margen y objetivo.
import { orderPaymentStatus, type PaymentLike } from "@/lib/agents/orders";
import type { AgentMetrics, OrderWorkStatus, QuoteStatus } from "@/types/agents";

export interface MetricsInput {
  goalCents: number;
  vatRateBps: number | null;
  payments: Array<PaymentLike & { id?: string; orderId: string; commissionCents: number }>;
  /** Real Stripe fees of paid links (agent_checkout_sessions), by payment id. Only those of real payments count. */
  stripeFees?: Array<{ paymentId: string; feeCents: number }>;
  expenses: Array<{ amountCents: number; simulated: boolean; orderId?: string | null }>;
  quotes: Array<{ id?: string; status: QuoteStatus; sentAt: string | null }>;
  orders: Array<{ id: string; amountCents: number; workStatus: OrderWorkStatus; sandbox?: boolean; quoteId?: string }>;
}

const signed = (payment: PaymentLike) => (payment.kind === "refund" ? -payment.amountCents : payment.amountCents);

export function computeMetrics(input: MetricsInput): AgentMetrics {
  const testOrders = new Set(input.orders.filter((order) => order.sandbox).map((order) => order.id));
  const testQuotes = new Set(input.orders.filter((order) => order.sandbox && order.quoteId).map((order) => order.quoteId));
  const realOrders = input.orders.filter((order) => !order.sandbox);
  const quotes = input.quotes.filter((quote) => !(quote.id && testQuotes.has(quote.id)));
  // Test money: simulated payments, and any payment of a test order (including a historical manual one).
  const isTest = (payment: { simulated: boolean; orderId: string }) => payment.simulated || testOrders.has(payment.orderId);
  const confirmed = input.payments.filter((payment) => payment.status === "confirmed");
  const real = confirmed.filter((payment) => !isTest(payment));
  const simulated = confirmed.filter(isTest);

  const collectedCents = real.reduce((sum, payment) => sum + signed(payment), 0);
  const commissionsCents = real.reduce((sum, payment) => sum + payment.commissionCents, 0);
  const realPaymentIds = new Set(real.filter((payment) => payment.kind === "payment" && payment.id).map((payment) => payment.id));
  const stripeFeesCents = (input.stripeFees ?? []).filter((fee) => realPaymentIds.has(fee.paymentId)).reduce((sum, fee) => sum + fee.feeCents, 0);
  const expensesCents = input.expenses.filter((expense) => !expense.simulated && !(expense.orderId && testOrders.has(expense.orderId))).reduce((sum, expense) => sum + expense.amountCents, 0);

  // Ingresos pendientes: lo que falta cobrar de verdad en pedidos no cancelados (un cobro simulado no lo reduce).
  // Un pedido devuelto ya no se espera cobrar: no cuenta como pendiente.
  const pendingIncomeCents = realOrders
    .filter((order) => order.workStatus !== "cancelled")
    .reduce((sum, order) => {
      const paid = orderPaymentStatus(order.amountCents, real.filter((payment) => payment.orderId === order.id), false);
      if (paid.status === "paid" || paid.status === "refunded") return sum;
      const realNet = real.filter((payment) => payment.orderId === order.id).reduce((total, payment) => total + signed(payment), 0);
      return sum + Math.max(0, order.amountCents - realNet);
    }, 0);

  const quotesSent = quotes.filter((quote) => quote.sentAt !== null).length;
  const salesClosed = quotes.filter((quote) => quote.status === "accepted").length;

  // Base e IVA solo si se conoce el tipo; se asume que los importes cobrados incluyen el IVA.
  const taxBaseCents = input.vatRateBps === null ? null : Math.round((collectedCents * 10000) / (10000 + input.vatRateBps));

  return {
    goalCents: input.goalCents,
    collectedCents,
    progressPercent: input.goalCents > 0 ? Math.max(0, Math.min(100, Math.floor((collectedCents * 100) / input.goalCents))) : null,
    taxBaseCents,
    vatCents: taxBaseCents === null ? null : collectedCents - taxBaseCents,
    commissionsCents,
    expensesCents,
    marginCents: collectedCents - commissionsCents - expensesCents - stripeFeesCents,
    pendingIncomeCents,
    quotesSent,
    salesClosed,
    jobsInProgress: realOrders.filter((order) => ["pending", "in_progress", "ready"].includes(order.workStatus)).length,
    jobsDelivered: realOrders.filter((order) => order.workStatus === "delivered").length,
    conversionRate: quotesSent > 0 ? salesClosed / quotesSent : null,
    simulated: { collectedCents: simulated.reduce((sum, payment) => sum + signed(payment), 0), payments: simulated.filter((payment) => payment.kind === "payment").length },
  };
}
