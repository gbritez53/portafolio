import { describe, expect, it } from "vitest";
import { activityActorLabel, activityAmount, activityHeadline, activityKind, filterActivity, isRelevantActivity, presentActivity } from "@/lib/agents-admin/activity-presenter";
import type { AgentActivity } from "@/types/agents";

const entry = (overrides: Partial<AgentActivity>): AgentActivity => ({
  id: "a1", agentId: "agent-1", actor: "agent", source: "agent", action: "quote.created", entityType: "quote", entityId: "q1",
  result: "", summary: "", evidenceText: "", evidenceUrl: "", createdAt: "2026-12-20T12:27:00.000Z", clientName: "Nova Market", ...overrides,
});
const names = { "agent-1": "Vera" };

describe("activity presenter", () => {
  it("labels payment links in Spanish instead of the technical id", () => {
    expect(activityHeadline(entry({ action: "payment_link.created", actor: "system", source: "server", entityType: "order" }))).toBe("Enlace de pago creado");
    expect(activityHeadline(entry({ action: "payment_link.shared", entityType: "order" }))).toBe("Enlace de pago compartido con el cliente");
    expect(activityHeadline(entry({ action: "payment_link.canceled", actor: "owner", source: "server", entityType: "order" }))).toBe("Enlace de pago anulado");
  });

  it("tells a Stripe Sandbox payment from an internal simulation, both stored as payment.simulated", () => {
    const sandbox = entry({ action: "payment.simulated", actor: "system", source: "server", entityType: "order", summary: "ORD-1 · 15,00 €" });
    const internal = entry({ action: "payment.simulated", actor: "owner", source: "server", entityType: "order", summary: "ORD-1 · 89,00 €" });
    expect(activityHeadline(sandbox)).toBe("Cobro de prueba en Stripe Sandbox");
    expect(activityActorLabel(sandbox, names)).toBe("Stripe Sandbox");
    expect(activityHeadline(internal)).toBe("Cobro simulado (sin Stripe)");
    expect(activityActorLabel(internal, names)).toBe("Gabriel");
    expect(activityKind(sandbox).tone).toBe("simulated");
    expect(activityKind(internal).tone).toBe("simulated");
  });

  it("labels real Stripe and manual payments apart", () => {
    expect(activityHeadline(entry({ action: "payment.confirmed", actor: "system", source: "server" }))).toBe("Cobro real con Stripe");
    expect(activityActorLabel(entry({ action: "payment.confirmed", actor: "system", source: "server" }), names)).toBe("Stripe");
    expect(activityHeadline(entry({ action: "payment.confirmed", actor: "owner", source: "server" }))).toBe("Cobro manual registrado");
  });

  it("uses the agent commercial name and falls back to the technical id for unknown actions", () => {
    expect(activityActorLabel(entry({}), names)).toBe("Vera");
    expect(activityHeadline(entry({ action: "something.new" }))).toBe("something.new");
  });

  it("reads the amount only from the stored summary, never inventing one", () => {
    expect(activityAmount(entry({ summary: "ORD-7 · 1.234,50 €" }))).toBe("1.234,50 €");
    expect(activityAmount(entry({ summary: "Sin importe" }))).toBe("");
  });

  it("builds a one-line row: time · actor · client · headline · amount, keeping declared vs verified", () => {
    const row = presentActivity(entry({ action: "quote.created", summary: "PRE-3 · 15,00 €" }), names);
    expect(row.parts).toEqual(["Vera", "Nova Market", "Presupuesto creado", "15,00 €"]);
    expect(row.verified).toBe(false);
    expect(presentActivity(entry({ source: "server", actor: "owner", action: "quote.approved" }), names).verified).toBe(true);
  });

  it("hides session noise from the relevant summary", () => {
    expect(isRelevantActivity(entry({ action: "session.login", entityType: "session" }))).toBe(false);
    expect(isRelevantActivity(entry({ action: "quote.sent" }))).toBe(true);
  });

  it("filters by client, agent, kind, source and period", () => {
    const list = [
      entry({ id: "1", action: "quote.created", clientName: "Nova Market", createdAt: "2026-12-20T10:00:00.000Z" }),
      entry({ id: "2", action: "payment.simulated", actor: "system", source: "server", entityType: "order", clientName: "Café Oliva", createdAt: "2026-12-01T10:00:00.000Z" }),
      entry({ id: "3", action: "order.progress", entityType: "order", agentId: "agent-2", clientName: "Nova Market", createdAt: "2026-12-19T10:00:00.000Z" }),
    ];
    const now = new Date("2026-12-20T12:00:00.000Z");
    expect(filterActivity(list, { client: "Nova Market" }, now).map((item) => item.id)).toEqual(["1", "3"]);
    expect(filterActivity(list, { agentId: "agent-2" }, now).map((item) => item.id)).toEqual(["3"]);
    expect(filterActivity(list, { kind: "payments" }, now).map((item) => item.id)).toEqual(["2"]);
    expect(filterActivity(list, { source: "server" }, now).map((item) => item.id)).toEqual(["2"]);
    expect(filterActivity(list, { period: "7d" }, now).map((item) => item.id)).toEqual(["1", "3"]);
    expect(filterActivity(list, { period: "today" }, now).map((item) => item.id)).toEqual(["1"]);
  });
});
