// Ventas de agentes para el propietario: lo real y lo simulado por separado, base e IVA solo si se conoce el tipo
// y estado de facturacion derivado de los borradores privados del propietario (sin tocar autonomo_invoices).
import { orderPaymentStatus } from "@/lib/agents/orders";
import { getTurso } from "@/lib/turso";
import { listAgents, loadAllSettings, loadExpenses, loadOrders, loadPayments, loadScopedMetrics } from "@/lib/server/agents/queries";
import { paymentOrigin } from "@/lib/agents/payment-origin";
import { SIMULATED_LABEL, type AgentPayment, type AgentSale, type SalesReport, type SalesTotals } from "@/types/agents";

/** A payment that came through Stripe: live (`stripe`) or test mode (stored as simulated, see D1). */
const viaStripe = (payment: AgentPayment) => payment.provider === "stripe" || payment.providerRef.startsWith("stripe_test:");

const signed = (payment: AgentPayment) => (payment.kind === "refund" ? -payment.amountCents : payment.amountCents);

function taxSplit(collectedCents: number, vatRateBps: number | null): { taxBaseCents: number | null; vatCents: number | null } {
  if (vatRateBps === null) return { taxBaseCents: null, vatCents: null };
  // Mismo criterio que las metricas: los importes cobrados incluyen el IVA.
  const taxBaseCents = Math.round((collectedCents * 10000) / (10000 + vatRateBps));
  return { taxBaseCents, vatCents: collectedCents - taxBaseCents };
}

function sumTotals(sales: AgentSale[]): SalesTotals {
  const collectedCents = sales.reduce((sum, sale) => sum + sale.collectedCents, 0);
  const commissionsCents = sales.reduce((sum, sale) => sum + sale.commissionsCents, 0);
  const expensesCents = sales.reduce((sum, sale) => sum + sale.expensesCents, 0);
  const stripeFeesCents = stripeFees(sales);
  return { collectedCents, taxBaseCents: null, vatCents: null, commissionsCents, expensesCents, marginCents: collectedCents - commissionsCents - expensesCents - stripeFeesCents, stripeFeesCents };
}

const stripeFees = (sales: AgentSale[]) => sales.reduce((sum, sale) => sum + (sale.stripeFeeCents ?? 0), 0);

export async function loadSalesReport(ownerUserId: string): Promise<SalesReport> {
  const database = await getTurso();
  const [agents, settings, orders, payments, expenses, quoteRows, draftRows, feeRows] = await Promise.all([
    listAgents(),
    loadAllSettings(),
    loadOrders({ allAgents: true }),
    loadPayments({ allAgents: true }),
    loadExpenses({ allAgents: true }),
    database.execute("SELECT id, number FROM agent_quotes"),
    database.execute({ sql: "SELECT id, source_id FROM autonomo_invoice_drafts WHERE user_id = ? AND source_kind = 'agent_order'", args: [ownerUserId] }),
    // Fee of each Stripe link that produced a payment, keyed by that payment.
    database.execute("SELECT payment_id, fee_cents FROM agent_checkout_sessions WHERE payment_id IS NOT NULL AND fee_cents IS NOT NULL"),
  ]);
  const agentNames = new Map(agents.map((agent) => [agent.id, agent.displayName]));
  const quoteNumbers = new Map(quoteRows.rows.map((row) => [String(row.id), String(row.number)]));
  const drafts = new Map(draftRows.rows.map((row) => [String(row.source_id), String(row.id)]));
  const feeByPayment = new Map(feeRows.rows.map((row) => [String(row.payment_id), Number(row.fee_cents)]));

  const sales: AgentSale[] = [];
  for (const order of orders) {
    const confirmed = payments.filter((payment) => payment.orderId === order.id && payment.status === "confirmed");
    if (!confirmed.some((payment) => payment.kind === "payment")) continue;
    const real = confirmed.filter((payment) => !payment.simulated);
    // A test order (D9) is always test data, even with a historical real manual payment.
    const simulated = order.sandbox || real.length === 0;
    const own = simulated ? confirmed : real;
    const collectedCents = own.reduce((sum, payment) => sum + signed(payment), 0);
    const commissionsCents = own.reduce((sum, payment) => sum + payment.commissionCents, 0);
    const expensesCents = expenses.filter((expense) => expense.orderId === order.id && !expense.simulated).reduce((sum, expense) => sum + expense.amountCents, 0);
    const draftId = drafts.get(order.id) ?? null;
    const paid = orderPaymentStatus(order.amountCents, confirmed, order.sandbox).status === "paid";
    const charge = own.find((payment) => payment.kind === "payment");
    // D8: the Stripe fee lowers the margin of Stripe sales only; manual sales keep their own commission as before.
    const stripeFeeCents = charge && viaStripe(charge) ? feeByPayment.get(charge.id) ?? null : null;
    sales.push({
      orderId: order.id,
      orderCode: order.code,
      agentId: order.agentId,
      agentName: agentNames.get(order.agentId) ?? "",
      quoteId: order.quoteId,
      quoteNumber: quoteNumbers.get(order.quoteId) ?? "",
      clientName: order.clientName,
      service: order.service,
      amountCents: order.amountCents,
      paymentStatus: order.paymentStatus,
      simulated,
      paymentOrigin: charge ? paymentOrigin(charge) : null,
      sandbox: order.sandbox,
      paidAt: charge?.confirmedAt ?? null,
      collectedCents,
      // Lo simulado nunca tiene importes fiscales.
      ...taxSplit(collectedCents, simulated ? null : settings.get(order.agentId)?.vatRateBps ?? null),
      commissionsCents,
      expensesCents,
      marginCents: collectedCents - commissionsCents - expensesCents - (stripeFeeCents ?? 0),
      paymentRef: charge?.providerRef ?? null,
      stripeFeeCents,
      billingStatus: draftId ? "draft_prepared" : paid ? "ready_for_draft" : "not_collected",
      draftId,
    });
  }

  const goalCents = [...settings.values()].reduce((sum, row) => sum + row.goalCents, 0);
  const rates = new Set([...settings.values()].map((row) => row.vatRateBps));
  const metrics = await loadScopedMetrics({ allAgents: true }, goalCents, rates.size === 1 ? [...rates][0] : null);
  const realSales = sales.filter((sale) => !sale.simulated);
  const realStripeFees = stripeFees(realSales);
  return {
    real: {
      totals: {
        collectedCents: metrics.collectedCents, taxBaseCents: metrics.taxBaseCents, vatCents: metrics.vatCents,
        commissionsCents: metrics.commissionsCents, expensesCents: metrics.expensesCents,
        // metrics.marginCents already subtracts the real Stripe fees (computeMetrics), so overview and Ventas agree.
        marginCents: metrics.marginCents, stripeFeesCents: realStripeFees,
      },
      sales: realSales,
    },
    simulated: { label: SIMULATED_LABEL, totals: sumTotals(sales.filter((sale) => sale.simulated)), sales: sales.filter((sale) => sale.simulated) },
    note: "La base imponible y el IVA solo se muestran cuando el tipo de IVA está configurado; no se inventan importes fiscales. Un borrador preparado no es una factura emitida.",
  };
}
