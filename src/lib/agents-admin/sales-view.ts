// Grouping and filters of the Ventas view (pure, no React). Rows only carry amounts the server already returned:
// sales from the sales report and unpaid orders from the orders list. Real and test money are never summed together.
import { madridDayKey } from "@/lib/agents-admin/format";
import type { AgentSale, BillingStatus, Order, SalesReport } from "@/types/agents";

export type SalesGroup = "real" | "refunds" | "pending" | "stripe_test" | "internal_simulation" | "other_test" | "pending_test";

export const REAL_GROUPS: readonly SalesGroup[] = ["real", "refunds", "pending"];
export const TEST_GROUPS: readonly SalesGroup[] = ["stripe_test", "internal_simulation", "other_test", "pending_test"];
export const SALES_GROUPS: readonly SalesGroup[] = [...REAL_GROUPS, ...TEST_GROUPS];

export const SALES_GROUP_LABELS: Record<SalesGroup, string> = {
  real: "Cobros reales",
  refunds: "Devoluciones",
  pending: "Pendientes de cobro",
  stripe_test: "Stripe Sandbox",
  internal_simulation: "Simulaciones internas",
  other_test: "Otros pedidos de prueba",
  pending_test: "Pendientes de cobro (prueba)",
};

export const isTestGroup = (group: SalesGroup) => TEST_GROUPS.includes(group);

/** Group of a sale: real sales split by refund; test sales by where their charge came from. */
export function saleGroup(sale: AgentSale): SalesGroup {
  if (!sale.simulated) return sale.paymentStatus === "refunded" ? "refunds" : "real";
  if (sale.paymentOrigin === "stripe_test") return "stripe_test";
  if (sale.paymentOrigin === "internal_simulation") return "internal_simulation";
  return "other_test";
}

export type PendingOrder = Pick<Order, "id" | "agentId" | "code" | "clientName" | "service" | "amountCents" | "paymentStatus" | "workStatus" | "sandbox" | "createdAt">;

export interface SalesRow {
  key: string;
  group: SalesGroup;
  orderId: string;
  orderCode: string;
  clientName: string;
  service: string;
  agentId: string;
  /** Internal name sent by the server; only a fallback when the commercial name is unknown. */
  agentName: string;
  /** Payment date for a sale; creation date of the order for a pending collection. */
  date: string | null;
  /** Net collected (sales) or the order amount still to collect (pending). */
  amountCents: number;
  billingStatus: BillingStatus;
  sale: AgentSale | null;
}

const isPending = (order: PendingOrder) => order.paymentStatus === "unpaid" && order.workStatus !== "cancelled" && order.amountCents > 0;

export function buildSalesRows(report: SalesReport, orders: PendingOrder[]): SalesRow[] {
  const sales = [...report.real.sales, ...report.simulated.sales];
  const sold = new Set(sales.map((sale) => sale.orderId));
  const saleRows = sales.map((sale): SalesRow => ({
    key: `sale:${sale.orderId}`,
    group: saleGroup(sale),
    orderId: sale.orderId,
    orderCode: sale.orderCode,
    clientName: sale.clientName,
    service: sale.service,
    agentId: sale.agentId,
    agentName: sale.agentName,
    date: sale.paidAt,
    amountCents: sale.collectedCents,
    billingStatus: sale.billingStatus,
    sale,
  }));
  const pendingRows = orders.filter((order) => isPending(order) && !sold.has(order.id)).map((order): SalesRow => ({
    key: `pending:${order.id}`,
    group: order.sandbox ? "pending_test" : "pending",
    orderId: order.id,
    orderCode: order.code,
    clientName: order.clientName,
    service: order.service,
    agentId: order.agentId,
    agentName: "",
    date: order.createdAt,
    amountCents: order.amountCents,
    billingStatus: "not_collected",
    sale: null,
  }));
  return [...saleRows, ...pendingRows];
}

export type SalesPeriod = "all" | "this_month" | "last_month" | "this_year";
export const SALES_PERIOD_LABELS: Record<SalesPeriod, string> = { all: "Todo", this_month: "Este mes", last_month: "Mes anterior", this_year: "Este año" };

export interface SalesFilters {
  period: SalesPeriod;
  /** Exact client name; '' = every client. */
  client: string;
  /** '' = every agent. */
  agentId: string;
  status: BillingStatus | "all";
  group: SalesGroup | "all";
}

export const EMPTY_SALES_FILTERS: SalesFilters = { period: "all", client: "", agentId: "", status: "all", group: "all" };

/** "YYYY-MM" (or "YYYY") prefix a row's Madrid day must start with; null = no period restriction. */
function periodPrefix(period: SalesPeriod, now: Date): string | null {
  if (period === "all") return null;
  const today = madridDayKey(now.toISOString());
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  if (period === "this_year") return String(year);
  if (period === "this_month") return today.slice(0, 7);
  const previous = month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
  return `${previous.year}-${String(previous.month).padStart(2, "0")}`;
}

export function filterSalesRows(rows: SalesRow[], filters: SalesFilters, now: Date = new Date()): SalesRow[] {
  const prefix = periodPrefix(filters.period, now);
  return rows.filter((row) => {
    if (prefix !== null && !(row.date && madridDayKey(row.date).startsWith(prefix))) return false;
    if (filters.client && row.clientName !== filters.client) return false;
    if (filters.agentId && row.agentId !== filters.agentId) return false;
    if (filters.status !== "all" && row.billingStatus !== filters.status) return false;
    if (filters.group !== "all" && row.group !== filters.group) return false;
    return true;
  });
}

/** Count and amount per group. Each group is its own sum: real and test rows never share a total. */
export function groupTotals(rows: SalesRow[]): Record<SalesGroup, { count: number; amountCents: number }> {
  const totals = Object.fromEntries(SALES_GROUPS.map((group) => [group, { count: 0, amountCents: 0 }])) as Record<SalesGroup, { count: number; amountCents: number }>;
  for (const row of rows) {
    totals[row.group].count += 1;
    totals[row.group].amountCents += row.amountCents;
  }
  return totals;
}

const collator = new Intl.Collator("es", { sensitivity: "base" });

export const salesClientOptions = (rows: SalesRow[]) => [...new Set(rows.map((row) => row.clientName).filter(Boolean))].sort(collator.compare);

/** Agents present in the rows, labelled with the commercial name the panel already resolved. */
export function salesAgentOptions(rows: SalesRow[], agentNames: Record<string, string>): Array<{ id: string; label: string }> {
  const seen = new Map<string, string>();
  for (const row of rows) {
    if (!seen.has(row.agentId)) seen.set(row.agentId, agentNames[row.agentId] || row.agentName || "Agente");
  }
  return [...seen].map(([id, label]) => ({ id, label }));
}
