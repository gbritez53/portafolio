import { describe, expect, it } from "vitest";
import { dotPriorities } from "@/lib/dot/priorities";
import type { AgentIntervention, Order, Quote } from "@/types/agents";

const quote = (id: string, status: Quote["status"]) => ({ id, status }) as Quote;
const order = (id: string, workStatus: Order["workStatus"]) => ({ id, workStatus }) as Order;
const intervention = (id: string, status: AgentIntervention["status"]) => ({ id, status }) as AgentIntervention;

describe("dotPriorities (S9)", () => {
  it("counts approvals, approved quotes ready to send, changes requested, active orders and open interventions", () => {
    const items = dotPriorities({
      quotes: [
        quote("q1", "pending_approval"), quote("q2", "pending_approval"), quote("q3", "approved"),
        quote("q4", "changes_requested"), quote("q5", "sent"), quote("q6", "draft"),
      ],
      orders: [order("o1", "pending"), order("o2", "in_progress"), order("o3", "ready"), order("o4", "delivered"), order("o5", "cancelled")],
      interventions: [intervention("i1", "open"), intervention("i2", "resolved")],
    });
    expect(items.map(({ id, count }) => [id, count])).toEqual([
      ["approvals", 2], ["ready_to_send", 1], ["changes_requested", 1], ["active_orders", 3], ["open_interventions", 1],
    ]);
  });

  it("links each count to where the work is", () => {
    const items = dotPriorities({
      quotes: [quote("q1", "pending_approval"), quote("q3", "approved"), quote("q4", "changes_requested")],
      orders: [order("o1", "in_progress")],
      interventions: [intervention("i1", "open")],
    });
    expect(Object.fromEntries(items.map((item) => [item.id, item.href]))).toEqual({
      approvals: "#aprobaciones",
      ready_to_send: "#presupuesto-q3",
      changes_requested: "#presupuesto-q4",
      active_orders: "#pedidos",
      open_interventions: "#intervenciones-lista",
    });
    expect(items.every((item) => item.label.length > 0)).toBe(true);
  });

  it("links to the quote list when more than one quote shares the state", () => {
    const items = dotPriorities({ quotes: [quote("q1", "approved"), quote("q2", "approved")], orders: [], interventions: [] });
    expect(items).toEqual([expect.objectContaining({ id: "ready_to_send", count: 2, href: "#presupuestos-lista" })]);
  });

  it("hides zero counts and returns nothing when there is no pending work", () => {
    expect(dotPriorities({ quotes: [quote("q5", "sent")], orders: [order("o4", "delivered")], interventions: [intervention("i2", "resolved")] })).toEqual([]);
    expect(dotPriorities({ quotes: [], orders: [], interventions: [] })).toEqual([]);
  });
});
