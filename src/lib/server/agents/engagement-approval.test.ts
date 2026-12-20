// Approval limit per engagement (order + its explicit extensions) and commercial preferences, on the real handlers
// and in-memory libsql. Fictitious data only. The Nova Market case: 89 € order + 15 € extension = 104 € ≥ 100 €.
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { call, type Handler } from "@/lib/server/agents/test-helpers";

const OWNER = "owner-user";

vi.stubEnv("TURSO_DATABASE_URL", ":memory:");
vi.stubEnv("TURSO_AUTH_TOKEN", "test");
vi.stubEnv("AGENTS_OWNER_USER_ID", OWNER);

// Lets one test skip the TypeScript pre-check so only the atomic SQL guard decides (as in a race).
const flags = vi.hoisted(() => ({ bypassPrecheck: false }));
vi.mock("@/lib/agents/quotes", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/agents/quotes")>();
  return {
    ...original,
    checkQuoteAction: (...args: Parameters<typeof original.checkQuoteAction>) => (flags.bypassPrecheck
      ? { ok: true, next: args[0] === "accept" ? "accepted" : "sent" }
      : original.checkQuoteAction(...args)),
  };
});

const { getTurso } = await import("@/lib/turso");
const { ensureAgent } = await import("@/lib/server/agents/auth");
const { formatEuros } = await import("@/lib/agents/format");
const opportunities = await import("@/pages/api/agent/opportunities");
const quotes = await import("@/pages/api/agent/quotes");
const quoteAction = await import("@/pages/api/agent/quote-action");
const me = await import("@/pages/api/agent/me");
const ownerOpportunities = await import("@/pages/admin/api/user-vault/agents/opportunities");
const approvals = await import("@/pages/admin/api/user-vault/agents/approvals");
const settings = await import("@/pages/admin/api/user-vault/agents/settings");

let dot = "";
let other = "";

const asOwner = (handler: Handler | undefined, method = "GET", body?: unknown, query = "") =>
  call(handler, { method, body, userId: OWNER, url: `http://localhost/admin/api/user-vault/agents/x${query}` });

async function rows(sql: string, args: Array<string | number> = []) {
  return (await (await getTurso()).execute({ sql, args })).rows;
}

async function opportunity(agentId: string, fields: Record<string, unknown> = {}) {
  const id = randomUUID();
  const result = await call(opportunities.POST as never, { method: "POST", agentId, body: { id, clientAlias: "Nova Market", ...fields } });
  return { id, result };
}

async function quote(agentId: string, opportunityId: string, cents: number) {
  const id = randomUUID();
  const result = await call(quotes.POST as never, {
    method: "POST", agentId,
    body: { id, opportunityId, items: [{ description: "Trabajo", quantity: 1, unitCents: cents }], scope: "Alcance", deliveryDays: 2, revisionsIncluded: 1 },
  });
  expect(result.status).toBe(201);
  return result.body.quote as { id: string; version: number; revision: number; approvalRequired: boolean };
}

const act = (agentId: string, id: string, expectedVersion: number, action: string) =>
  call(quoteAction.POST as never, { method: "POST", agentId, body: { id, expectedVersion, action } });

beforeAll(async () => {
  dot = await ensureAgent("dot", "Dot");
  other = await ensureAgent("otro", "Otro");
});

describe("approval limit per engagement (order + extensions)", () => {
  it("Nova Market: an extension of 15 € on top of 89 € needs Gabriel's approval before sending", async () => {
    const root = await opportunity(dot, { service: "Tienda online" });
    const original = await quote(dot, root.id, 8900);
    expect(original.approvalRequired).toBe(false);
    expect((await act(dot, original.id, original.version, "send")).status).toBe(200);

    const extension = await opportunity(dot, { service: "Ampliación: banners", parentOpportunityId: root.id });
    expect(extension.result).toMatchObject({ status: 201, body: { opportunity: { parentOpportunityId: root.id } } });
    const [created] = await rows("SELECT summary FROM agent_activity WHERE entity_id = ? AND action = 'opportunity.created'", [extension.id]);
    expect(String(created.summary)).toContain("Registrada como ampliación de Nova Market · Tienda online");

    const extra = await quote(dot, extension.id, 1500);
    expect(extra.approvalRequired).toBe(true);
    expect(await act(dot, extra.id, extra.version, "send")).toMatchObject({ status: 409, body: { code: "approval_required" } });
    expect((await rows("SELECT status FROM agent_quotes WHERE id = ?", [extra.id]))[0]).toMatchObject({ status: "draft" });

    const requested = await act(dot, extra.id, extra.version, "request_approval");
    expect(requested.status).toBe(200);
    const approved = await asOwner(approvals.POST, "POST", { quoteId: extra.id, expectedVersion: requested.body.quote.version, revision: 1, decision: "approved" });
    expect(approved.status).toBe(200);
    expect(await act(dot, extra.id, approved.body.quote.version, "send")).toMatchObject({ status: 200, body: { quote: { status: "sent" } } });
  });

  it("does not group independent orders of the same client", async () => {
    const first = await opportunity(dot);
    const second = await opportunity(dot);
    const a = await quote(dot, first.id, 8900);
    const b = await quote(dot, second.id, 1500);
    expect([a.approvalRequired, b.approvalRequired]).toEqual([false, false]);
    expect((await act(dot, a.id, a.version, "send")).status).toBe(200);
    expect((await act(dot, b.id, b.version, "send")).status).toBe(200);
  });

  it("the atomic SQL guard also sums the engagement when the pre-check is skipped", async () => {
    const root = await opportunity(dot);
    const sent = await quote(dot, root.id, 8900);
    expect((await act(dot, sent.id, sent.version, "send")).status).toBe(200);
    const extension = await opportunity(dot, { parentOpportunityId: root.id });
    const extra = await quote(dot, extension.id, 1500);
    flags.bypassPrecheck = true;
    try {
      expect(await act(dot, extra.id, extra.version, "send")).toMatchObject({ status: 409, body: { code: "version_conflict" } });
      expect((await rows("SELECT status FROM agent_quotes WHERE id = ?", [extra.id]))[0]).toMatchObject({ status: "draft" });
      // An independent order of the same amount passes the same guard.
      const alone = await opportunity(dot);
      const small = await quote(dot, alone.id, 1500);
      expect((await act(dot, small.id, small.version, "send")).status).toBe(200);
    } finally {
      flags.bypassPrecheck = false;
    }
  });

  it("flattens extensions of extensions and rejects itself, other agents' orders and chains", async () => {
    const root = await opportunity(dot);
    const extension = await opportunity(dot, { parentOpportunityId: root.id });
    const nested = await opportunity(dot, { parentOpportunityId: extension.id });
    expect(nested.result.body.opportunity.parentOpportunityId).toBe(root.id);
    expect((await rows("SELECT parent_opportunity_id FROM agent_opportunities WHERE id = ?", [nested.id]))[0]).toMatchObject({ parent_opportunity_id: root.id });

    const self = await call(opportunities.PATCH as never, { method: "PATCH", agentId: dot, body: { id: root.id, expectedVersion: 1, parentOpportunityId: root.id } });
    expect(self.status).toBe(400);
    const foreign = await opportunity(other);
    expect((await opportunity(dot, { parentOpportunityId: foreign.id })).result).toMatchObject({ status: 404, body: { code: "not_found" } });
    expect((await opportunity(dot, { parentOpportunityId: "no-es-uuid" })).result.status).toBe(400);
    // The root already has extensions: it cannot become an extension itself.
    const elsewhere = await opportunity(dot);
    const chain = await call(opportunities.PATCH as never, { method: "PATCH", agentId: dot, body: { id: root.id, expectedVersion: 1, parentOpportunityId: elsewhere.id } });
    expect(chain).toMatchObject({ status: 409, body: { code: "invalid_state" } });
    expect((await rows("SELECT parent_opportunity_id, version FROM agent_opportunities WHERE id = ?", [root.id]))[0]).toMatchObject({ parent_opportunity_id: null, version: 1 });
  });

  it("the agent can link an independent order once; only Gabriel can change or clear the link", async () => {
    const root = await opportunity(dot, { service: "Logo" });
    const later = await opportunity(dot);
    const linked = await call(opportunities.PATCH as never, { method: "PATCH", agentId: dot, body: { id: later.id, expectedVersion: 1, parentOpportunityId: root.id } });
    expect(linked).toMatchObject({ status: 200, body: { opportunity: { parentOpportunityId: root.id, version: 2 } } });
    const [updated] = await rows("SELECT summary FROM agent_activity WHERE entity_id = ? AND action = 'opportunity.updated'", [later.id]);
    expect(String(updated.summary)).toContain("Registrada como ampliación de Nova Market · Logo");

    const cleared = await call(opportunities.PATCH as never, { method: "PATCH", agentId: dot, body: { id: later.id, expectedVersion: 2, parentOpportunityId: null } });
    expect(cleared.status).toBe(403);
    expect((await rows("SELECT parent_opportunity_id FROM agent_opportunities WHERE id = ?", [later.id]))[0]).toMatchObject({ parent_opportunity_id: root.id });
    // Other fields still update without touching the link.
    expect((await call(opportunities.PATCH as never, { method: "PATCH", agentId: dot, body: { id: later.id, expectedVersion: 2, notes: "Seguimiento" } })).body.opportunity)
      .toMatchObject({ parentOpportunityId: root.id, notes: "Seguimiento", version: 3 });

    expect((await call(ownerOpportunities.PATCH as never, { method: "PATCH", body: { id: later.id, expectedVersion: 3, parentOpportunityId: null } })).status).toBe(403);
    const byOwner = await asOwner(ownerOpportunities.PATCH, "PATCH", { id: later.id, expectedVersion: 3, parentOpportunityId: null });
    expect(byOwner).toMatchObject({ status: 200, body: { opportunity: { parentOpportunityId: null, version: 4 } } });
    const [ownerRow] = await rows("SELECT actor, actor_id, source, summary FROM agent_activity WHERE entity_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1", [later.id]);
    expect(ownerRow).toMatchObject({ actor: "owner", actor_id: OWNER, source: "server" });
    expect(String(ownerRow.summary)).toContain("Encargo independiente");
    expect((await asOwner(ownerOpportunities.PATCH, "PATCH", { id: later.id, expectedVersion: 3, parentOpportunityId: root.id })).body.code).toBe("version_conflict");
    expect((await asOwner(ownerOpportunities.PATCH, "PATCH", { id: later.id, expectedVersion: 4, parentOpportunityId: root.id })).body.opportunity)
      .toMatchObject({ parentOpportunityId: root.id });
    const foreign = await opportunity(other);
    expect((await asOwner(ownerOpportunities.PATCH, "PATCH", { id: later.id, expectedVersion: 5, parentOpportunityId: foreign.id })).status).toBe(404);
  });
});

describe("previous behavior preserved", () => {
  it("one order with two quotes reaching the limit still needs approval; rejected/cancelled quotes do not count", async () => {
    const job = await opportunity(dot);
    const first = await quote(dot, job.id, 6000);
    const second = await quote(dot, job.id, 5000);
    expect(second.approvalRequired).toBe(true);
    expect(await act(dot, second.id, second.version, "send")).toMatchObject({ status: 409, body: { code: "approval_required" } });
    expect((await act(dot, first.id, first.version, "cancel")).status).toBe(200);
    const [now] = (await call(quotes.GET as never, { agentId: dot })).body.quotes.filter((row: { id: string }) => row.id === second.id);
    expect(now.approvalRequired).toBe(false);
    expect((await act(dot, second.id, now.version, "send")).status).toBe(200);
  });

  it("an opportunity stored before the column existed (NULL parent) is an independent order", async () => {
    const id = randomUUID();
    const now = new Date().toISOString();
    await (await getTurso()).execute({
      sql: `INSERT INTO agent_opportunities (id, agent_id, detected_at, client_alias, parent_opportunity_id, created_at, updated_at)
        VALUES (?, ?, ?, 'Nova Market', NULL, ?, ?)`,
      args: [id, dot, now, now, now],
    });
    const listed = (await call(opportunities.GET as never, { agentId: dot })).body.opportunities.find((row: { id: string }) => row.id === id);
    expect(listed.parentOpportunityId).toBeNull();
    const a = await quote(dot, id, 8900);
    expect(a.approvalRequired).toBe(false);
    expect((await act(dot, a.id, a.version, "send")).status).toBe(200);
  });
});

describe("commercial preferences", () => {
  it("returns the defaults, merges partial changes with version control and logs only a short summary", async () => {
    const current = (await asOwner(settings.GET, "GET", undefined, `?agentId=${dot}`)).body.settings;
    expect(current.commercialPrefs).toEqual({ launchStrategy: "", pricingGuidelines: "", preferSmallQuickJobs: true, freePricingNoMinimum: true });

    const strategy = "Empezar con trabajos pequeños para conseguir reseñas.\nPrecio libre.";
    const saved = await asOwner(settings.PATCH, "PATCH", { agentId: dot, expectedVersion: current.version, commercialPrefs: { launchStrategy: `  ${strategy}  ` } });
    expect(saved).toMatchObject({
      status: 200,
      body: { settings: { version: current.version + 1, commercialPrefs: { launchStrategy: strategy, pricingGuidelines: "", preferSmallQuickJobs: true, freePricingNoMinimum: true } } },
    });
    const merged = await asOwner(settings.PATCH, "PATCH", { agentId: dot, expectedVersion: current.version + 1, commercialPrefs: { preferSmallQuickJobs: false } });
    expect(merged.body.settings.commercialPrefs).toMatchObject({ launchStrategy: strategy, preferSmallQuickJobs: false });
    expect((await asOwner(settings.PATCH, "PATCH", { agentId: dot, expectedVersion: current.version, commercialPrefs: { pricingGuidelines: "x" } })).body.code).toBe("version_conflict");

    const logged = await rows("SELECT summary FROM agent_activity WHERE agent_id = ? AND action = 'settings.updated' ORDER BY created_at, rowid", [dot]);
    expect(logged.map((row) => String(row.summary))).toEqual(["preferencias comerciales actualizadas", "preferencias comerciales actualizadas"]);
    expect(logged.some((row) => String(row.summary).includes("reseñas"))).toBe(false);
  });

  it("rejects invalid values without saving", async () => {
    const current = (await asOwner(settings.GET, "GET", undefined, `?agentId=${dot}`)).body.settings;
    for (const bad of [
      { launchStrategy: "x".repeat(2001) },
      { pricingGuidelines: "con\u0007control" },
      { preferSmallQuickJobs: "true" },
      { freePricingNoMinimum: 1 },
      { otherKey: true },
      "texto",
      null,
    ]) {
      expect((await asOwner(settings.PATCH, "PATCH", { agentId: dot, expectedVersion: current.version, commercialPrefs: bad })).status, JSON.stringify(bad)).toBe(400);
    }
    expect((await asOwner(settings.GET, "GET", undefined, `?agentId=${dot}`)).body.settings.version).toBe(current.version);
  });

  it("/api/agent/me exposes the agent's own preferences and the autonomy rule", async () => {
    const own = await call(me.GET as never, { agentId: dot });
    expect(own.status).toBe(200);
    expect(own.body.mission).toMatchObject({ approvalThresholdCents: 10000, commercial: { preferSmallQuickJobs: false } });
    expect(own.body.mission.commercial.launchStrategy).toContain("reseñas");
    expect(own.body.mission.autonomy).toContain(`por debajo de ${formatEuros(10000)} acumulados por encargo`);
    expect(own.body.mission.autonomy).toContain("incluidas sus ampliaciones");

    const theirs = await call(me.GET as never, { agentId: other });
    expect(theirs.body.mission.commercial).toEqual({ launchStrategy: "", pricingGuidelines: "", preferSmallQuickJobs: true, freePricingNoMinimum: true });
  });
});
