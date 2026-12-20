// T6 independent verifier probes: owner payments, refunds, simulated isolation, approvals and drafts.
// Invariant: every rejected command leaves agent_payments, agent_activity, approvals and drafts unchanged.
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { call, inProduction, type Handler } from "@/lib/server/agents/test-helpers";

const OWNER = "owner-user";
vi.stubEnv("TURSO_DATABASE_URL", ":memory:");
vi.stubEnv("TURSO_AUTH_TOKEN", "test");
vi.stubEnv("AGENTS_OWNER_USER_ID", OWNER);
vi.mock("astro:middleware", () => ({ defineMiddleware: (handler: unknown) => handler }));

const { getTurso } = await import("@/lib/turso");
const vaultCrypto = await import("@/lib/vault/crypto");
const dot = {
  opportunities: await import("@/pages/api/agent/opportunities"),
  quotes: await import("@/pages/api/agent/quotes"),
  quoteAction: await import("@/pages/api/agent/quote-action"),
  orders: await import("@/pages/api/agent/orders"),
  activity: await import("@/pages/api/agent/activity"),
};
const owner = {
  access: await import("@/pages/admin/api/user-vault/agents/access"),
  approvals: await import("@/pages/admin/api/user-vault/agents/approvals"),
  payments: await import("@/pages/admin/api/user-vault/agents/payments"),
  simulated: await import("@/pages/admin/api/user-vault/agents/simulated-payment"),
  sales: await import("@/pages/admin/api/user-vault/agents/sales"),
  overview: await import("@/pages/admin/api/user-vault/agents/overview"),
};
const drafts = await import("@/pages/admin/api/user-vault/autonomo-drafts");

const asOwner = (handler: Handler | undefined, method = "GET", body?: unknown) =>
  call(handler, { method, body, userId: OWNER, url: "http://localhost/admin/api/user-vault/agents/x" });
let dotId = "";
const asDot = (handler: Handler | undefined, method = "GET", body?: unknown) => call(handler, { method, body, agentId: dotId });

async function snapshot() {
  const database = await getTurso();
  const n = async (table: string) => Number((await database.execute(`SELECT COUNT(*) AS n FROM ${table}`)).rows[0].n);
  return [await n("agent_payments"), await n("agent_activity"), await n("agent_quote_approvals"), await n("autonomo_invoice_drafts"), await n("agent_instructions")];
}

async function acceptedOrder(unitCents: number) {
  const opportunityId = randomUUID();
  expect((await asDot(dot.opportunities.POST, "POST", { id: opportunityId, clientAlias: "Cliente ficticio" })).status).toBe(201);
  let quote = (await asDot(dot.quotes.POST, "POST", {
    id: randomUUID(), opportunityId, items: [{ description: "Trabajo ficticio", quantity: 1, unitCents }],
    discountCents: 0, scope: "Alcance ficticio", deliveryDays: 2, revisionsIncluded: 1,
  })).body.quote;
  quote = (await asDot(dot.quoteAction.POST, "POST", { id: quote.id, expectedVersion: quote.version, action: "send" })).body.quote;
  quote = (await asDot(dot.quoteAction.POST, "POST", { id: quote.id, expectedVersion: quote.version, action: "accept", evidence: "Aceptado por correo (ficticio)" })).body.quote;
  const orderId = randomUUID();
  expect((await asDot(dot.orders.POST, "POST", { id: orderId, quoteId: quote.id })).status).toBe(201);
  return orderId;
}

async function sealed(draftId: string) {
  const dek = await vaultCrypto.importDek(vaultCrypto.generateDek());
  const s = await vaultCrypto.encryptJson({ x: 1 }, dek, `aut-draft:v1:${OWNER}:${draftId}`);
  return { payload: s.data, payloadIv: s.iv };
}

beforeAll(async () => {
  const database = await getTurso();
  await database.execute(`INSERT INTO vault_users (id, name, status) VALUES ('${OWNER}', 'Gabriel', 'active')`);
  dotId = (await asOwner(owner.access.POST, "POST", { action: "ensure" })).body.agent.id;
});

describe("owner payments, refunds and drafts (final verifier probes)", () => {
  // Manual (real) payments need real orders (D9).
  it("payment input validation rejects bad commission and ignores a client amount; rejections write nothing", async () => {
    const orderId = await inProduction(() => acceptedOrder(2500));
    const before = await snapshot();
    expect((await asOwner(owner.payments.POST, "POST", { action: "confirm", id: randomUUID(), orderId, commissionCents: "100" })).status).toBe(400);
    expect((await asOwner(owner.payments.POST, "POST", { action: "confirm", id: randomUUID(), orderId, commissionCents: 2501 })).status).toBe(400);
    expect((await asOwner(owner.payments.POST, "POST", { action: "refund", id: randomUUID(), orderId, amountCents: 100 })).body.code).toBe("invalid_state");
    expect(await snapshot()).toEqual(before);
    const paid = await asOwner(owner.payments.POST, "POST", { action: "confirm", id: randomUUID(), orderId, amountCents: 1 });
    expect(paid).toMatchObject({ status: 201, body: { payment: { amountCents: 2500, simulated: false } } });
  });

  it("refunds: retry is idempotent, an id of another row is id_conflict, over-refund is refused, full refund blocks drafts", async () => {
    const orderId = await inProduction(() => acceptedOrder(2500));
    const paymentId = randomUUID();
    expect((await asOwner(owner.payments.POST, "POST", { action: "confirm", id: paymentId, orderId })).status).toBe(201);
    const refundId = randomUUID();
    expect((await asOwner(owner.payments.POST, "POST", { action: "refund", id: refundId, orderId, amountCents: 1000 })).status).toBe(201);
    let before = await snapshot();
    expect((await asOwner(owner.payments.POST, "POST", { action: "refund", id: refundId, orderId, amountCents: 1000 })).body.outcome).toBe("existing");
    expect((await asOwner(owner.payments.POST, "POST", { action: "refund", id: paymentId, orderId, amountCents: 100 })).body.code).toBe("id_conflict");
    expect((await asOwner(owner.payments.POST, "POST", { action: "refund", id: randomUUID(), orderId, amountCents: 1501 })).body.code).toBe("refund_exceeds");
    expect(await snapshot()).toEqual(before);
    expect((await asOwner(owner.payments.POST, "POST", { action: "refund", id: randomUUID(), orderId, amountCents: 1500 })).status).toBe(201);
    before = await snapshot();
    const draftId = randomUUID();
    const draft = await call(drafts.POST, { method: "POST", userId: OWNER, body: { id: draftId, sourceKind: "agent_order", sourceId: orderId, ...(await sealed(draftId)) } });
    expect(draft).toMatchObject({ status: 409, body: { code: "payment_required" } });
    expect(await snapshot()).toEqual(before);
    const sale = (await asOwner(owner.sales.GET)).body.real.sales.find((row: { orderId: string }) => row.orderId === orderId);
    expect(sale === undefined || sale.billingStatus === "not_collected").toBe(true);
  });

  it("a simulated refund is refused in production and writes nothing; simulated money never reaches real totals", async () => {
    const orderId = await acceptedOrder(4000);
    const realBefore = (await asOwner(owner.overview.GET)).body.totals.collectedCents;
    expect((await asOwner(owner.simulated.POST, "POST", { id: randomUUID(), orderId })).status).toBe(201);
    expect((await asOwner(owner.overview.GET)).body.totals.collectedCents).toBe(realBefore);
    const before = await snapshot();
    vi.stubEnv("PROD", true);
    try {
      expect((await asOwner(owner.payments.POST, "POST", { action: "refund", id: randomUUID(), orderId, amountCents: 100 })).status).toBe(403);
    } finally {
      vi.stubEnv("PROD", false);
    }
    expect(await snapshot()).toEqual(before);
    const sales = (await asOwner(owner.sales.GET)).body;
    expect(sales.real.sales.map((row: { orderId: string }) => row.orderId)).not.toContain(orderId);
    expect(sales.simulated.sales.map((row: { orderId: string }) => row.orderId)).toContain(orderId);
  });

  it("an owner decision on a quote that is not pending is invalid_state and writes nothing", async () => {
    const opportunityId = randomUUID();
    await asDot(dot.opportunities.POST, "POST", { id: opportunityId, clientAlias: "Cliente ficticio" });
    const quote = (await asDot(dot.quotes.POST, "POST", {
      id: randomUUID(), opportunityId, items: [{ description: "Grande", quantity: 1, unitCents: 15000 }],
      discountCents: 0, scope: "x", deliveryDays: 2, revisionsIncluded: 1,
    })).body.quote;
    const before = await snapshot();
    const decided = await asOwner(owner.approvals.POST, "POST", { quoteId: quote.id, expectedVersion: quote.version, revision: quote.revision, decision: "approved", instruction: "Adelante" });
    expect(decided).toMatchObject({ status: 409, body: { code: "invalid_state" } });
    expect(await snapshot()).toEqual(before);
  });

  it("a draft id already used for another sale is id_conflict and writes nothing", async () => {
    const a = await inProduction(() => acceptedOrder(1200));
    const b = await inProduction(() => acceptedOrder(1300));
    for (const orderId of [a, b]) expect((await asOwner(owner.payments.POST, "POST", { action: "confirm", id: randomUUID(), orderId })).status).toBe(201);
    const draftId = randomUUID();
    const seal = await sealed(draftId);
    expect((await call(drafts.POST, { method: "POST", userId: OWNER, body: { id: draftId, sourceKind: "agent_order", sourceId: a, ...seal } })).status).toBe(201);
    const before = await snapshot();
    const reused = await call(drafts.POST, { method: "POST", userId: OWNER, body: { id: draftId, sourceKind: "agent_order", sourceId: b, ...seal } });
    expect(reused).toMatchObject({ status: 409, body: { code: "id_conflict" } });
    expect(await snapshot()).toEqual(before);
  });

  it("Dot never sees the owner's private payment note or owner id in its activity", async () => {
    const orderId = await acceptedOrder(900);
    await asOwner(owner.payments.POST, "POST", { action: "confirm", id: randomUUID(), orderId, note: "NOTA-PRIVADA-DEL-PROPIETARIO" });
    const seen = JSON.stringify((await asDot(dot.activity.GET)).body.activity);
    expect(seen.includes("NOTA-PRIVADA-DEL-PROPIETARIO")).toBe(false);
    expect(seen.includes(OWNER)).toBe(false);
    expect(seen.includes(OWNER)).toBe(false);
  });

});
