import { describe, expect, it } from "vitest";
import { computeMetrics, type MetricsInput } from "@/lib/agents/metrics";

const base = (extra: Partial<MetricsInput> = {}): MetricsInput => ({
  goalCents: 6000,
  vatRateBps: null,
  payments: [],
  expenses: [],
  quotes: [],
  orders: [],
  ...extra,
});

describe("agent metrics", () => {
  it("counts only confirmed real payments minus refunds toward the goal", () => {
    const metrics = computeMetrics(base({
      payments: [
        { orderId: "o1", kind: "payment", status: "confirmed", simulated: false, amountCents: 2500, commissionCents: 100 },
        { orderId: "o2", kind: "payment", status: "confirmed", simulated: false, amountCents: 3000, commissionCents: 50 },
        { orderId: "o2", kind: "refund", status: "confirmed", simulated: false, amountCents: 1000, commissionCents: 0 },
        { orderId: "o3", kind: "payment", status: "pending", simulated: false, amountCents: 9000, commissionCents: 0 },
      ],
      expenses: [{ amountCents: 200, simulated: false }],
    }));
    expect(metrics.collectedCents).toBe(4500);
    expect(metrics.progressPercent).toBe(75);
    expect(metrics.commissionsCents).toBe(150);
    expect(metrics.expensesCents).toBe(200);
    expect(metrics.marginCents).toBe(4150);
  });

  it("never lets a simulated payment raise real income and reports it apart", () => {
    const metrics = computeMetrics(base({
      payments: [{ orderId: "o1", kind: "payment", status: "confirmed", simulated: true, amountCents: 2500, commissionCents: 0 }],
      expenses: [{ amountCents: 300, simulated: true }],
      orders: [{ id: "o1", amountCents: 2500, workStatus: "delivered" }],
    }));
    expect(metrics.collectedCents).toBe(0);
    expect(metrics.progressPercent).toBe(0);
    expect(metrics.expensesCents).toBe(0);
    expect(metrics.pendingIncomeCents).toBe(2500);
    expect(metrics.simulated).toEqual({ collectedCents: 2500, payments: 1 });
  });

  it("caps progress at 100 and has no progress without a goal", () => {
    const paid = [{ orderId: "o1", kind: "payment" as const, status: "confirmed" as const, simulated: false, amountCents: 9000, commissionCents: 0 }];
    expect(computeMetrics(base({ payments: paid })).progressPercent).toBe(100);
    expect(computeMetrics(base({ payments: paid, goalCents: 0 })).progressPercent).toBeNull();
  });

  it("never invents tax amounts: base and VAT only with a known VAT rate", () => {
    const paid = [{ orderId: "o1", kind: "payment" as const, status: "confirmed" as const, simulated: false, amountCents: 12100, commissionCents: 0 }];
    expect(computeMetrics(base({ payments: paid }))).toMatchObject({ taxBaseCents: null, vatCents: null });
    expect(computeMetrics(base({ payments: paid, vatRateBps: 2100 }))).toMatchObject({ taxBaseCents: 10000, vatCents: 2100 });
  });

  it("counts quotes sent, sales closed, jobs and conversion", () => {
    const metrics = computeMetrics(base({
      quotes: [
        { status: "accepted", sentAt: "2026-12-01T10:00:00Z" },
        { status: "sent", sentAt: "2026-12-02T10:00:00Z" },
        { status: "cancelled", sentAt: "2026-12-03T10:00:00Z" },
        { status: "draft", sentAt: null },
      ],
      orders: [
        { id: "o1", amountCents: 2500, workStatus: "in_progress" },
        { id: "o2", amountCents: 1000, workStatus: "delivered" },
        { id: "o3", amountCents: 1000, workStatus: "cancelled" },
      ],
      payments: [{ orderId: "o2", kind: "payment", status: "confirmed", simulated: false, amountCents: 1000, commissionCents: 0 }],
    }));
    expect(metrics.quotesSent).toBe(3);
    expect(metrics.salesClosed).toBe(1);
    expect(metrics.conversionRate).toBeCloseTo(1 / 3);
    expect(metrics.jobsInProgress).toBe(1);
    expect(metrics.jobsDelivered).toBe(1);
    expect(metrics.pendingIncomeCents).toBe(2500);
  });

  it("does not count a refunded order as pending income", () => {
    const metrics = computeMetrics(base({
      orders: [{ id: "o1", amountCents: 2500, workStatus: "delivered" }],
      payments: [
        { orderId: "o1", kind: "payment", status: "confirmed", simulated: false, amountCents: 2500, commissionCents: 0 },
        { orderId: "o1", kind: "refund", status: "confirmed", simulated: false, amountCents: 2500, commissionCents: 0 },
      ],
    }));
    expect(metrics.collectedCents).toBe(0);
    expect(metrics.pendingIncomeCents).toBe(0);
  });

  it("subtracts the real Stripe fee of real payments from the margin, never the fee of a test payment", () => {
    const metrics = computeMetrics(base({
      payments: [
        { id: "p-live", orderId: "o1", kind: "payment", status: "confirmed", simulated: false, amountCents: 5000, commissionCents: 0 },
        { id: "p-test", orderId: "o2", kind: "payment", status: "confirmed", simulated: true, amountCents: 4000, commissionCents: 0 },
      ],
      stripeFees: [{ paymentId: "p-live", feeCents: 100 }, { paymentId: "p-test", feeCents: 85 }],
    }));
    expect(metrics.collectedCents).toBe(5000);
    expect(metrics.marginCents).toBe(4900);
  });

  it("has no conversion rate before the first quote is sent", () => {
    expect(computeMetrics(base()).conversionRate).toBeNull();
  });
});
