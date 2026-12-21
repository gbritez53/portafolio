// Permanent deletion of opportunities from /dot (Vera, own only) and /admin (owner), on the real handlers and
// in-memory libsql. Fictitious data only.
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { call, type Handler } from "@/lib/server/agents/test-helpers";

const OWNER = "owner-user";

vi.stubEnv("TURSO_DATABASE_URL", ":memory:");
vi.stubEnv("TURSO_AUTH_TOKEN", "test");
vi.stubEnv("AGENTS_OWNER_USER_ID", OWNER);

const { getTurso } = await import("@/lib/turso");
const { ensureAgent } = await import("@/lib/server/agents/auth");
const opportunities = await import("@/pages/api/agent/opportunities");
const quotes = await import("@/pages/api/agent/quotes");
const ownerOpportunities = await import("@/pages/admin/api/user-vault/agents/opportunities");
const { ACTIVITY_ACTION_LABELS } = await import("@/types/agents");

let dot = "";
let other = "";

const asAgent = (handler: unknown, agentId: string, method: string, body?: unknown) => call(handler as never, { method, agentId, body });
const asOwner = (handler: Handler | undefined, method: string, body?: unknown) =>
  call(handler, { method, body, userId: OWNER, url: "http://localhost/admin/api/user-vault/agents/opportunities" });

async function rows(sql: string, args: Array<string | number> = []) {
  return (await (await getTurso()).execute({ sql, args })).rows;
}
const exists = async (id: string) => (await rows("SELECT 1 FROM agent_opportunities WHERE id = ?", [id])).length === 1;
const deletions = (id: string) => rows("SELECT * FROM agent_activity WHERE entity_id = ? AND action = 'opportunity.deleted'", [id]);
const snapshot = async () => JSON.stringify([
  await rows("SELECT * FROM agent_opportunities ORDER BY id"),
  await rows("SELECT id FROM agent_activity ORDER BY id"),
]);

async function opportunity(agentId: string, fields: Record<string, unknown> = {}) {
  const id = randomUUID();
  const result = await asAgent(opportunities.POST, agentId, "POST", { id, clientAlias: "Luz Norte", service: "Logo para cafetería", ...fields });
  expect(result.status).toBe(201);
  return id;
}

async function quote(agentId: string, opportunityId: string) {
  const result = await asAgent(quotes.POST, agentId, "POST", {
    id: randomUUID(), opportunityId, items: [{ description: "Logo", quantity: 1, unitCents: 5000 }], scope: "Logo", deliveryDays: 2, revisionsIncluded: 1,
  });
  expect(result.status).toBe(201);
}

beforeAll(async () => {
  dot = await ensureAgent("dot", "Dot");
  other = await ensureAgent("otro", "Otro");
});

describe("Vera deletes an opportunity she does not want (DELETE /api/agent/opportunities)", () => {
  it("deletes it permanently and leaves one «Oportunidad eliminada» row in the activity", async () => {
    const id = await opportunity(dot);
    const result = await asAgent(opportunities.DELETE, dot, "DELETE", { id, expectedVersion: 1 });
    expect(result.status).toBe(200);
    expect(result.body).toEqual({ deleted: id });
    expect(await exists(id)).toBe(false);
    const [row] = await deletions(id);
    expect(row).toMatchObject({ agent_id: dot, actor: "agent", actor_id: dot, source: "agent", entity_type: "opportunity", summary: "Luz Norte · Logo para cafetería" });
    expect(ACTIVITY_ACTION_LABELS["opportunity.deleted"]).toBe("Oportunidad eliminada");
    // It disappears from her list.
    const list = await asAgent(opportunities.GET, dot, "GET");
    expect((list.body.opportunities as Array<{ id: string }>).some((item) => item.id === id)).toBe(false);
  });

  it("cannot delete another agent's opportunity (404, nothing changes)", async () => {
    const id = await opportunity(other);
    const before = await snapshot();
    const result = await asAgent(opportunities.DELETE, dot, "DELETE", { id, expectedVersion: 1 });
    expect(result.status).toBe(404);
    expect(await snapshot()).toBe(before);
  });

  it("refuses an opportunity with quotes: it can only be discarded (409 has_quotes, nothing changes)", async () => {
    const id = await opportunity(dot);
    await quote(dot, id);
    const before = await snapshot();
    const result = await asAgent(opportunities.DELETE, dot, "DELETE", { id, expectedVersion: 1 });
    expect(result.status).toBe(409);
    expect(result.body).toMatchObject({ code: "has_quotes", error: "Tiene presupuestos o pedidos y no se puede eliminar. Márcala como «Descartada»." });
    expect(await snapshot()).toBe(before);
  });

  it("refuses a main order that has extensions (409 has_extensions); the extension itself can be deleted", async () => {
    const root = await opportunity(dot, { service: "Tienda online" });
    const extension = await opportunity(dot, { service: "Banner extra", parentOpportunityId: root });
    const before = await snapshot();
    const refused = await asAgent(opportunities.DELETE, dot, "DELETE", { id: root, expectedVersion: 1 });
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe("has_extensions");
    expect(await snapshot()).toBe(before);
    expect((await asAgent(opportunities.DELETE, dot, "DELETE", { id: extension, expectedVersion: 1 })).status).toBe(200);
    expect((await asAgent(opportunities.DELETE, dot, "DELETE", { id: root, expectedVersion: 1 })).status).toBe(200);
  });

  it("refuses a stale version (409 version_conflict) and invalid input (400), without changes", async () => {
    const id = await opportunity(dot);
    const before = await snapshot();
    expect((await asAgent(opportunities.DELETE, dot, "DELETE", { id, expectedVersion: 2 })).body.code).toBe("version_conflict");
    expect((await asAgent(opportunities.DELETE, dot, "DELETE", { id: "nope", expectedVersion: 1 })).status).toBe(400);
    expect((await asAgent(opportunities.DELETE, dot, "DELETE", { id })).status).toBe(400);
    expect((await asAgent(opportunities.DELETE, "", "DELETE", { id, expectedVersion: 1 })).status).toBe(401);
    expect(await snapshot()).toBe(before);
  });
});

describe("Gabriel deletes an opportunity from /admin (DELETE /admin/api/user-vault/agents/opportunities)", () => {
  it("deletes any agent's opportunity and records it as the owner", async () => {
    const id = await opportunity(other);
    const result = await asOwner(ownerOpportunities.DELETE, "DELETE", { id, expectedVersion: 1 });
    expect(result.status).toBe(200);
    expect(await exists(id)).toBe(false);
    const [row] = await deletions(id);
    expect(row).toMatchObject({ agent_id: other, actor: "owner", actor_id: OWNER, source: "server" });
  });

  it("applies the same protections (quotes, version, not found) and requires the owner", async () => {
    const id = await opportunity(dot);
    await quote(dot, id);
    const before = await snapshot();
    expect((await asOwner(ownerOpportunities.DELETE, "DELETE", { id, expectedVersion: 1 })).body.code).toBe("has_quotes");
    expect((await asOwner(ownerOpportunities.DELETE, "DELETE", { id: randomUUID(), expectedVersion: 1 })).status).toBe(404);
    expect((await call(ownerOpportunities.DELETE as never, { method: "DELETE", body: { id, expectedVersion: 1 } })).status).toBe(403);
    expect(await snapshot()).toBe(before);
  });
});
