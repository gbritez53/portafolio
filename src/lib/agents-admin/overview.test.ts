import { describe, expect, it } from "vitest";
import { agentWorkload, openOpportunities } from "@/lib/agents-admin/overview";
import type { Opportunity, Order } from "@/types/agents";

const order = (overrides: Partial<Order>) => ({ id: "o", agentId: "a1", clientName: "Nova Market", service: "Catálogo", workStatus: "pending", progressPercent: 0, sandbox: false, updatedAt: "2026-12-20T10:00:00.000Z", ...overrides }) as Order;

describe("overview helpers", () => {
  it("counts pending work per agent and picks the most recently updated job in progress", () => {
    const load = agentWorkload([
      order({ id: "1", workStatus: "in_progress", progressPercent: 40, updatedAt: "2026-12-20T09:00:00.000Z" }),
      order({ id: "2", workStatus: "in_progress", progressPercent: 70, clientName: "Café Oliva", updatedAt: "2026-12-20T11:00:00.000Z" }),
      order({ id: "3", workStatus: "ready" }),
      order({ id: "4", workStatus: "delivered" }),
      order({ id: "5", workStatus: "cancelled" }),
      order({ id: "6", agentId: "a2", workStatus: "pending" }),
    ]);
    expect(load.a1.pending).toBe(3);
    expect(load.a1.current).toMatchObject({ id: "2", clientName: "Café Oliva", progressPercent: 70 });
    expect(load.a2).toMatchObject({ pending: 1, current: null });
  });

  it("counts open opportunities only (not converted or discarded)", () => {
    const opp = (status: Opportunity["status"]) => ({ status }) as Opportunity;
    expect(openOpportunities([opp("detected"), opp("negotiating"), opp("converted"), opp("discarded")])).toBe(2);
  });
});
