// Verifier probe: the SQL approval guard blocks a send when a sibling quote appears between the JS check and the UPDATE.
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { call } from "@/lib/server/agents/test-helpers";

vi.stubEnv("TURSO_DATABASE_URL", ":memory:");
vi.stubEnv("TURSO_AUTH_TOKEN", "test");

const hook: { afterLoad?: () => Promise<void> } = {};
vi.mock("@/lib/server/agents/queries", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/server/agents/queries")>();
  return {
    ...original,
    loadQuotes: async (...args: Parameters<typeof original.loadQuotes>) => {
      const result = await original.loadQuotes(...args);
      const run = hook.afterLoad;
      hook.afterLoad = undefined;
      if (run) await run();
      return result;
    },
  };
});

const { getTurso } = await import("@/lib/turso");
const { ensureAgent } = await import("@/lib/server/agents/auth");
const opportunities = await import("@/pages/api/agent/opportunities");
const quotes = await import("@/pages/api/agent/quotes");
const quoteAction = await import("@/pages/api/agent/quote-action");

let dot = "";
beforeAll(async () => { dot = await ensureAgent("dot", "Dot"); });

const content = (unitCents: number) => ({ items: [{ description: "Trabajo", quantity: 1, unitCents }], discountCents: 0, scope: "Alcance", deliveryDays: 1, revisionsIncluded: 0 });

describe("approval guard under a concurrent sibling", () => {
  it("send is refused when a sibling lands after the JS check", async () => {
    const opportunityId = randomUUID();
    await call(opportunities.POST as never, { method: "POST", agentId: dot, body: { id: opportunityId, clientAlias: "Clara" } });
    const quote = (await call(quotes.POST as never, { method: "POST", agentId: dot, body: { id: randomUUID(), opportunityId, ...content(6000) } })).body.quote;
    hook.afterLoad = async () => {
      const response = await call(quotes.POST as never, { method: "POST", agentId: dot, body: { id: randomUUID(), opportunityId, ...content(6000) } });
      expect(response.status).toBe(201);
    };
    const sent = await call(quoteAction.POST as never, { method: "POST", agentId: dot, body: { id: quote.id, expectedVersion: quote.version, action: "send" } });
    expect(sent.status).toBe(409);
    const [row] = (await (await getTurso()).execute({ sql: "SELECT status FROM agent_quotes WHERE id = ?", args: [quote.id] })).rows;
    expect(row.status).toBe("draft");
    const activity = (await (await getTurso()).execute({ sql: "SELECT COUNT(*) AS n FROM agent_activity WHERE entity_id = ? AND action = 'quote.sent'", args: [quote.id] })).rows[0];
    expect(Number(activity.n)).toBe(0);
  });
});
