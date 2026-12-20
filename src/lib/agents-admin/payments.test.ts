import { describe, expect, it } from "vitest";
import { refundableCents } from "@/lib/agents-admin/payments";
import type { AgentPayment } from "@/types/agents";

const payment = (kind: AgentPayment["kind"], amountCents: number, extra: Partial<AgentPayment> = {}): AgentPayment => ({
  id: `${kind}-${amountCents}`,
  orderId: "o1",
  agentId: "a1",
  confirmation: "owner",
  provider: "manual",
  providerRef: "ref",
  kind,
  amountCents,
  commissionCents: 0,
  status: "confirmed",
  simulated: false,
  note: "",
  confirmedAt: "2026-12-17T10:00:00.000Z",
  createdAt: "2026-12-17T10:00:00.000Z",
  ...extra,
});

describe("refundableCents", () => {
  it("is the confirmed amount minus confirmed refunds", () => {
    expect(refundableCents([payment("payment", 2500), payment("refund", 500)])).toBe(2000);
  });

  it("ignores payments that are not confirmed", () => {
    expect(refundableCents([payment("payment", 2500, { status: "pending" }), payment("payment", 1000, { status: "failed" })])).toBe(0);
  });

  it("never goes below zero", () => {
    expect(refundableCents([payment("refund", 500)])).toBe(0);
  });

  it("only counts the class of the original payment (real or simulated)", () => {
    const list = [payment("payment", 2500, { simulated: true, provider: "simulated" }), payment("refund", 500, { simulated: true, provider: "simulated" })];
    expect(refundableCents(list)).toBe(2000);
  });
});
