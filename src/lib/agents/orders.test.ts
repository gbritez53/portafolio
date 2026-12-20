import { describe, expect, it } from "vitest";
import { checkDelivery, checkOrderCreation, checkProgress, dueDate, orderPaymentStatus } from "@/lib/agents/orders";

const payment = (amountCents: number, extra: Partial<{ kind: "payment" | "refund"; status: "pending" | "confirmed" | "failed"; simulated: boolean }> = {}) => ({
  kind: "payment" as const, status: "confirmed" as const, simulated: false, amountCents, ...extra,
});

describe("order payment status (computed by the server)", () => {
  it("is unpaid without confirmed payments", () => {
    expect(orderPaymentStatus(2500, [payment(2500, { status: "pending" })], false)).toEqual({ status: "unpaid", simulated: false });
  });

  it("is paid with a confirmed real payment", () => {
    expect(orderPaymentStatus(2500, [payment(2500)], false)).toEqual({ status: "paid", simulated: false });
  });

  it("flags a test order unlocked only by a simulated payment", () => {
    expect(orderPaymentStatus(2500, [payment(2500, { simulated: true })], true)).toEqual({ status: "paid", simulated: true });
  });

  it("never counts a simulated payment on a real order: it stays unpaid (D9)", () => {
    expect(orderPaymentStatus(2500, [payment(2500, { simulated: true })], false)).toEqual({ status: "unpaid", simulated: false });
    expect(orderPaymentStatus(2500, [payment(2500, { simulated: true }), payment(2500)], false)).toEqual({ status: "paid", simulated: false });
  });

  it("is refunded after a confirmed refund", () => {
    expect(orderPaymentStatus(2500, [payment(2500), payment(2500, { kind: "refund" })], false)).toEqual({ status: "refunded", simulated: false });
  });
});

describe("order rules", () => {
  it("creates one order per accepted quote", () => {
    expect(checkOrderCreation("accepted", false)).toEqual({ ok: true });
    expect(checkOrderCreation("accepted", true)).toMatchObject({ ok: false, code: "order_exists" });
    expect(checkOrderCreation("sent", false)).toMatchObject({ ok: false, code: "quote_not_accepted" });
  });

  it("blocks delivery until the order is paid", () => {
    expect(checkDelivery("ready", "unpaid")).toMatchObject({ ok: false, code: "payment_required" });
    expect(checkDelivery("ready", "refunded")).toMatchObject({ ok: false, code: "payment_required" });
    expect(checkDelivery("in_progress", "paid")).toEqual({ ok: true });
    expect(checkDelivery("delivered", "paid")).toMatchObject({ ok: false, code: "invalid_state" });
  });

  it("progress moves between pending, in progress and ready only", () => {
    expect(checkProgress("pending", "in_progress")).toEqual({ ok: true });
    expect(checkProgress("in_progress", "ready")).toEqual({ ok: true });
    expect(checkProgress("in_progress", "delivered")).toMatchObject({ ok: false });
    expect(checkProgress("delivered", "in_progress")).toMatchObject({ ok: false, code: "invalid_state" });
  });

  it("computes the deadline as a Madrid calendar date", () => {
    // 23:30 UTC on 31 Dec is already 1 Jan in Madrid.
    expect(dueDate("2026-12-31T23:30:00.000Z", 3)).toBe("2027-01-04");
    expect(dueDate("2026-06-10T10:00:00.000Z", 0)).toBe("2026-06-10");
  });
});
