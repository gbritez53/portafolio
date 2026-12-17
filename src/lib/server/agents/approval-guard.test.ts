// La regla de aprobacion esta repetida en SQL: aunque la comprobacion previa se saltara (p. ej. una carrera
// con otro presupuesto del mismo trabajo), el UPDATE de envio/aceptacion no se aplica sin aprobacion vigente.
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { call } from "@/lib/server/agents/test-helpers";

vi.stubEnv("TURSO_DATABASE_URL", ":memory:");
vi.stubEnv("TURSO_AUTH_TOKEN", "test");
vi.mock("@/lib/agents/quotes", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/agents/quotes")>();
  // Simula una comprobacion previa que no ve el bloqueo.
  return { ...original, checkQuoteAction: (action: string) => ({ ok: true, next: action === "accept" ? "accepted" : "sent" }) };
});

const { getTurso } = await import("@/lib/turso");
const { ensureAgent } = await import("@/lib/server/agents/auth");
const opportunities = await import("@/pages/api/agent/opportunities");
const quotes = await import("@/pages/api/agent/quotes");
const quoteAction = await import("@/pages/api/agent/quote-action");

let dot = "";
beforeAll(async () => {
  dot = await ensureAgent("dot", "Dot");
});

describe("SQL approval guard", () => {
  it("refuses to send a 100 € quote without approval and leaves no trace", async () => {
    const opportunityId = randomUUID();
    await call(opportunities.POST as never, { method: "POST", agentId: dot, body: { id: opportunityId, clientAlias: "Clara" } });
    const id = randomUUID();
    const created = await call(quotes.POST as never, {
      method: "POST", agentId: dot,
      body: { id, opportunityId, items: [{ description: "Trabajo", quantity: 1, unitCents: 10000 }], scope: "Alcance", deliveryDays: 1, revisionsIncluded: 0 },
    });
    expect(created.status).toBe(201);

    const sent = await call(quoteAction.POST as never, { method: "POST", agentId: dot, body: { id, expectedVersion: 1, action: "send" } });
    expect(sent).toMatchObject({ status: 409, body: { code: "version_conflict" } });
    const database = await getTurso();
    expect((await database.execute({ sql: "SELECT status, version FROM agent_quotes WHERE id = ?", args: [id] })).rows[0]).toMatchObject({ status: "draft", version: 1 });
    expect((await database.execute({ sql: "SELECT COUNT(*) AS n FROM agent_activity WHERE entity_id = ? AND action = 'quote.sent'", args: [id] })).rows[0]).toMatchObject({ n: 0 });
    expect((await database.execute({ sql: "SELECT status FROM agent_opportunities WHERE id = ?", args: [opportunityId] })).rows[0]).toMatchObject({ status: "detected" });

    await database.execute({
      sql: "INSERT INTO agent_quote_approvals (id, quote_id, agent_id, revision, decision, decided_by, created_at) VALUES (?, ?, ?, 1, 'approved', 'owner-user', ?)",
      args: [randomUUID(), id, dot, new Date().toISOString()],
    });
    expect((await call(quoteAction.POST as never, { method: "POST", agentId: dot, body: { id, expectedVersion: 1, action: "send" } })).status).toBe(200);
  });
});
