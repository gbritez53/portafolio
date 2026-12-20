import { describe, expect, it } from "vitest";
import {
  buildSalesRows,
  filterSalesRows,
  groupTotals,
  salesClientOptions,
  salesAgentOptions,
  saleGroup,
  SALES_GROUP_LABELS,
  isTestGroup,
  type PendingOrder,
  type SalesFilters,
} from "@/lib/agents-admin/sales-view";
import type { AgentSale, SalesReport, SalesTotals } from "@/types/agents";

const sale = (orderId: string, extra: Partial<AgentSale> = {}): AgentSale => ({
  orderId, sandbox: false, orderCode: `P-${orderId}`, agentId: "agent-1", agentName: "Dot", quoteId: `q-${orderId}`, quoteNumber: `PRE-${orderId}`,
  clientName: "Nova Market", service: "Landing", amountCents: 8900, paymentStatus: "paid", simulated: false, paymentOrigin: "manual",
  paidAt: "2026-12-10T10:00:00.000Z", collectedCents: 8900, taxBaseCents: null, vatCents: null, commissionsCents: 0, expensesCents: 0,
  marginCents: 8900, paymentRef: "manual:1", stripeFeeCents: null, billingStatus: "ready_for_draft", draftId: null, ...extra,
});
const totals: SalesTotals = { collectedCents: 0, taxBaseCents: null, vatCents: null, commissionsCents: 0, expensesCents: 0, marginCents: 0, stripeFeesCents: 0 };
const report = (real: AgentSale[], simulated: AgentSale[]): SalesReport => ({
  real: { totals, sales: real }, simulated: { label: "Prueba", totals, sales: simulated }, note: "",
});
const pending = (id: string, extra: Partial<PendingOrder> = {}): PendingOrder => ({
  id, agentId: "agent-1", code: `P-${id}`, clientName: "Estudio Sur", service: "Logo", amountCents: 1500, paymentStatus: "unpaid",
  workStatus: "in_progress", sandbox: false, createdAt: "2026-12-15T09:00:00.000Z", ...extra,
});
const all: SalesFilters = { period: "all", client: "", agentId: "", status: "all", group: "all" };
const NOW = new Date("2026-12-20T12:00:00.000Z");

describe("sales groups", () => {
  it("classifies each sale by real/test and origin, refunds apart", () => {
    expect(saleGroup(sale("1"))).toBe("real");
    expect(saleGroup(sale("2", { paymentStatus: "refunded", collectedCents: 4000, billingStatus: "not_collected" }))).toBe("refunds");
    expect(saleGroup(sale("3", { simulated: true, sandbox: true, paymentOrigin: "stripe_test" }))).toBe("stripe_test");
    expect(saleGroup(sale("4", { simulated: true, sandbox: true, paymentOrigin: "internal_simulation" }))).toBe("internal_simulation");
    expect(saleGroup(sale("5", { simulated: true, sandbox: true, paymentOrigin: "manual" }))).toBe("other_test");
    expect(SALES_GROUP_LABELS).toMatchObject({ real: "Cobros reales", stripe_test: "Stripe Sandbox", internal_simulation: "Simulaciones internas", refunds: "Devoluciones", pending: "Pendientes de cobro" });
    expect(isTestGroup("stripe_test")).toBe(true);
    expect(isTestGroup("pending_test")).toBe(true);
    expect(isTestGroup("refunds")).toBe(false);
  });

  it("adds unpaid, open orders as pending collections, real and test apart, without duplicating sales", () => {
    const rows = buildSalesRows(report([sale("1")], []), [
      pending("1"), // already a sale
      pending("2"),
      pending("3", { sandbox: true }),
      pending("4", { workStatus: "cancelled" }),
      pending("5", { paymentStatus: "paid" }),
      pending("6", { amountCents: 0 }),
    ]);
    expect(rows.map((row) => [row.orderId, row.group])).toEqual([["1", "real"], ["2", "pending"], ["3", "pending_test"]]);
    const row2 = rows.find((row) => row.orderId === "2")!;
    expect(row2).toMatchObject({ amountCents: 1500, billingStatus: "not_collected", date: "2026-12-15T09:00:00.000Z", sale: null });
  });

  it("never sums test money with real money", () => {
    const rows = buildSalesRows(
      report([sale("1"), sale("2", { collectedCents: 1000, amountCents: 1000 })], [sale("3", { simulated: true, sandbox: true, paymentOrigin: "stripe_test", collectedCents: 1500 })]),
      [pending("4", { sandbox: true, amountCents: 700 })],
    );
    const sums = groupTotals(rows);
    expect(sums.real).toEqual({ count: 2, amountCents: 9900 });
    expect(sums.stripe_test).toEqual({ count: 1, amountCents: 1500 });
    expect(sums.pending_test).toEqual({ count: 1, amountCents: 700 });
    expect(sums.internal_simulation).toEqual({ count: 0, amountCents: 0 });
  });
});

describe("sales filters", () => {
  const rows = buildSalesRows(
    report(
      [
        sale("1", { paidAt: "2026-12-10T10:00:00.000Z" }),
        sale("2", { paidAt: "2026-11-05T10:00:00.000Z", clientName: "Ácido Studio", agentId: "agent-2", billingStatus: "draft_prepared" }),
        sale("3", { paidAt: "2025-12-31T22:30:00.000Z" }), // 2025-12-31 23:30 Madrid
        sale("4", { paidAt: null, paymentStatus: "refunded", billingStatus: "not_collected" }),
      ],
      [sale("5", { simulated: true, sandbox: true, paymentOrigin: "internal_simulation", paidAt: "2026-12-01T10:00:00.000Z" })],
    ),
    [pending("6", { createdAt: "2026-12-18T10:00:00.000Z" })],
  );
  const ids = (filters: Partial<SalesFilters>) => filterSalesRows(rows, { ...all, ...filters }, NOW).map((row) => row.orderId);

  it("keeps everything with no filter", () => {
    expect(ids({})).toEqual(["1", "2", "3", "4", "5", "6"]);
  });

  it("filters by period on the Madrid calendar; rows without a date only appear in «Todo»", () => {
    expect(ids({ period: "this_month" })).toEqual(["1", "5", "6"]);
    expect(ids({ period: "last_month" })).toEqual(["2"]);
    expect(ids({ period: "this_year" })).toEqual(["1", "2", "5", "6"]);
  });

  it("treats January's previous month as December of the year before", () => {
    const january = new Date("2027-01-10T12:00:00.000Z");
    expect(filterSalesRows(rows, { ...all, period: "last_month" }, january).map((row) => row.orderId)).toEqual(["1", "5", "6"]);
  });

  it("filters by client, agent, billing status and operation type", () => {
    expect(ids({ client: "Ácido Studio" })).toEqual(["2"]);
    expect(ids({ agentId: "agent-2" })).toEqual(["2"]);
    expect(ids({ status: "not_collected" })).toEqual(["4", "6"]);
    expect(ids({ group: "refunds" })).toEqual(["4"]);
    expect(ids({ group: "internal_simulation" })).toEqual(["5"]);
    expect(ids({ group: "pending", client: "Estudio Sur" })).toEqual(["6"]);
  });

  it("lists clients alphabetically (Spanish) and agents once, with the commercial name", () => {
    expect(salesClientOptions(rows)).toEqual(["Ácido Studio", "Estudio Sur", "Nova Market"]);
    expect(salesAgentOptions(rows, { "agent-1": "Vera" })).toEqual([{ id: "agent-1", label: "Vera" }, { id: "agent-2", label: "Dot" }]);
  });
});
