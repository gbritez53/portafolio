// Stripe links in /admin: the owner reads the payable link of an order without changing anything, sees closed links
// as history only, and every payment says where it came from and how it was confirmed. Stripe is an in-memory fake.
import { randomUUID } from "node:crypto";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { call, type Handler } from "@/lib/server/agents/test-helpers";
import { createFakeStripe, signedEvent, type FakeStripe } from "@/lib/server/agents/payments/stripe-fake";
import type { OwnerOrder, SalesReport } from "@/types/agents";

const OWNER = "owner-user";
vi.stubEnv("TURSO_DATABASE_URL", ":memory:");
vi.stubEnv("TURSO_AUTH_TOKEN", "test");
vi.stubEnv("AGENTS_OWNER_USER_ID", OWNER);
const WEBHOOK_SECRET = "whsec_testSecret123";
const STRIPE_ENV = { STRIPE_SECRET_KEY: "sk_test_fakeKey123", STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET, STRIPE_MODE: "test", PUBLIC_SITE_URL: "http://localhost:4321" };
for (const [key, value] of Object.entries(STRIPE_ENV)) vi.stubEnv(key, value);

const { getTurso } = await import("@/lib/turso");
const { setStripeGatewayFactory } = await import("@/lib/server/agents/payments/stripe-gateway");
const dot = {
  opportunities: await import("@/pages/api/agent/opportunities"),
  quotes: await import("@/pages/api/agent/quotes"),
  quoteAction: await import("@/pages/api/agent/quote-action"),
  orders: await import("@/pages/api/agent/orders"),
  links: await import("@/pages/api/agent/payment-links"),
};
const owner = {
  access: await import("@/pages/admin/api/user-vault/agents/access"),
  orders: await import("@/pages/admin/api/user-vault/agents/orders"),
  sales: await import("@/pages/admin/api/user-vault/agents/sales"),
  simulate: await import("@/pages/admin/api/user-vault/agents/simulated-payment"),
};
const webhook = await import("@/pages/api/webhooks/stripe");

let dotId = "";
let fake: FakeStripe | undefined;
const asOwner = (handler: Handler | undefined, method = "GET", body?: unknown) =>
  call(handler, { method, body, userId: OWNER, url: "http://localhost/admin/api/user-vault/agents/x" });
const asDot = (handler: Handler | undefined, method = "GET", body?: unknown) => call(handler, { method, body, agentId: dotId });
const link = (orderId: string, action = "generate") => asDot(dot.links.POST, "POST", { orderId, action });
const rows = async (sql: string, args: string[] = []) => (await (await getTurso()).execute({ sql, args })).rows;

async function ownerOrder(orderId: string): Promise<OwnerOrder> {
  const response = await asOwner(owner.orders.GET);
  expect(response.status).toBe(200);
  return (response.body.orders as OwnerOrder[]).find((order) => order.id === orderId)!;
}

async function sessionOf(orderId: string) {
  return String((await rows("SELECT stripe_session_id FROM agent_checkout_sessions WHERE order_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1", [orderId]))[0].stripe_session_id);
}

/** Everything a read must leave untouched: orders, links (with their shared mark), payments, activity and Stripe calls. */
async function snapshot() {
  return JSON.stringify({
    orders: await rows("SELECT id, work_status, version, updated_at FROM agent_orders ORDER BY id"),
    links: await rows("SELECT id, status, url, shared_at, updated_at FROM agent_checkout_sessions ORDER BY id"),
    payments: await rows("SELECT id, status FROM agent_payments ORDER BY id"),
    activity: await rows("SELECT COUNT(*) AS n FROM agent_activity"),
    created: fake?.created ?? 0,
  });
}

async function acceptedOrder(unitCents = 4000) {
  const opportunityId = randomUUID();
  expect((await asDot(dot.opportunities.POST, "POST", { id: opportunityId, clientAlias: "Cliente ficticio", service: "Cartel para evento" })).status).toBe(201);
  let quote = (await asDot(dot.quotes.POST, "POST", {
    id: randomUUID(), opportunityId, items: [{ description: "Diseño de cartel", quantity: 1, unitCents }],
    discountCents: 0, scope: "Cartel A3", deliveryDays: 3, revisionsIncluded: 1,
  })).body.quote;
  quote = (await asDot(dot.quoteAction.POST, "POST", { id: quote.id, expectedVersion: quote.version, action: "send" })).body.quote;
  quote = (await asDot(dot.quoteAction.POST, "POST", { id: quote.id, expectedVersion: quote.version, action: "accept", evidence: "Aceptado por correo (ficticio)" })).body.quote;
  const orderId = randomUUID();
  expect((await asDot(dot.orders.POST, "POST", { id: orderId, quoteId: quote.id })).status).toBe(201);
  return orderId;
}

async function sendWebhook(type: string, objectId: string) {
  const signed = signedEvent(WEBHOOK_SECRET, { id: `evt_${randomUUID().replaceAll("-", "")}`, type, livemode: false, object: { id: objectId, object: "checkout.session" } });
  const request = new Request("http://localhost:4321/api/webhooks/stripe", { method: "POST", headers: { "Content-Type": "application/json", "Stripe-Signature": signed.signature }, body: signed.body });
  return (webhook.POST as unknown as (context: { request: Request }) => Promise<Response>)({ request });
}

beforeAll(async () => {
  await (await getTurso()).execute(`INSERT INTO vault_users (id, name, status) VALUES ('${OWNER}', 'Gabriel', 'active')`);
  dotId = (await asOwner(owner.access.POST, "POST", { action: "ensure" })).body.agent.id;
});

beforeEach(() => {
  setStripeGatewayFactory((config) => (fake ??= createFakeStripe(config)));
});

afterEach(() => {
  setStripeGatewayFactory(null);
  fake = undefined;
});

describe("the payable link in /admin", () => {
  it("gives the owner the hosted Stripe URL of a payable link, and reading it changes nothing", async () => {
    const orderId = await acceptedOrder();
    expect((await link(orderId)).status).toBe(201);
    const before = await snapshot();

    const [checkout] = (await ownerOrder(orderId)).checkouts;
    expect(checkout.state).toBe("generated");
    expect(checkout.url).toMatch(/^https:\/\/checkout\.stripe\.com\/c\/pay\//);
    await ownerOrder(orderId);

    // No new order, link, payment, activity row or Stripe session; the link is not marked as shared.
    expect(await snapshot()).toBe(before);
    expect((await ownerOrder(orderId)).checkouts[0].state).toBe("generated");
  });

  it("keeps an expired link as history, without a URL that could start another payment", async () => {
    const orderId = await acceptedOrder();
    await link(orderId);
    fake!.expireNow(await sessionOf(orderId));
    await link(orderId, "refresh");
    const [checkout] = (await ownerOrder(orderId)).checkouts;
    expect(checkout).toMatchObject({ state: "expired", url: null, stripeSessionId: expect.stringMatching(/^cs_/) });
  });

  it("drops the URL of a link that is still open in the database but already past its expiry", async () => {
    const orderId = await acceptedOrder();
    await link(orderId);
    await (await getTurso()).execute({ sql: "UPDATE agent_checkout_sessions SET expires_at = ? WHERE order_id = ?", args: [new Date(Date.now() - 60_000).toISOString(), orderId] });
    const [checkout] = (await ownerOrder(orderId)).checkouts;
    expect(checkout).toMatchObject({ status: "open", state: "expired", url: null });
  });

  it("shows a link canceled by an internal simulation as «canceled», keeps its references and drops its URL", async () => {
    const orderId = await acceptedOrder();
    await link(orderId);
    const response = await asOwner(owner.simulate.POST, "POST", { id: randomUUID(), orderId });
    expect(response.status).toBe(201);
    const order = await ownerOrder(orderId);
    expect(order.paymentStatus).toBe("paid");
    expect(order.checkouts[0]).toMatchObject({ status: "canceled", url: null, stripeSessionId: expect.stringMatching(/^cs_/) });
    // The internal simulation is never mistaken for Stripe Sandbox.
    const [payment] = order.payments;
    expect(payment).toMatchObject({ provider: "simulated", confirmation: "owner", note: "Simulación interna (sin Stripe)" });
    expect(payment.providerRef.startsWith("stripe_test:")).toBe(false);
    const [activity] = await rows("SELECT actor, evidence_text FROM agent_activity WHERE entity_id = ? AND action = 'payment.simulated'", [orderId]);
    expect(activity).toMatchObject({ actor: "owner", evidence_text: "Simulación interna (sin Stripe): no cuenta como ingreso real." });
  });
});

describe("how a Stripe payment was confirmed", () => {
  it("records a webhook confirmation as such", async () => {
    const orderId = await acceptedOrder();
    await link(orderId);
    const session = await sessionOf(orderId);
    fake!.pay(session);
    expect((await sendWebhook("checkout.session.completed", session)).status).toBe(200);
    const [row] = await rows("SELECT confirmed_by FROM agent_payments WHERE order_id = ?", [orderId]);
    expect(row.confirmed_by).toBe("stripe:webhook");
    expect((await ownerOrder(orderId)).payments[0]).toMatchObject({ confirmation: "webhook", providerRef: expect.stringMatching(/^stripe_test:/) });
    const [activity] = await rows("SELECT evidence_text FROM agent_activity WHERE entity_id = ? AND action = 'payment.simulated'", [orderId]);
    expect(String(activity.evidence_text)).toContain("Confirmado por el webhook de Stripe");
  });

  it("records a confirmation found by querying Stripe as a sync", async () => {
    const orderId = await acceptedOrder();
    await link(orderId);
    fake!.pay(await sessionOf(orderId));
    await link(orderId, "refresh");
    const [row] = await rows("SELECT confirmed_by FROM agent_payments WHERE order_id = ?", [orderId]);
    expect(row.confirmed_by).toBe("stripe:sync");
    expect((await ownerOrder(orderId)).payments[0].confirmation).toBe("sync");
  });

  it("does not invent the channel of a historical Stripe payment", async () => {
    const orderId = await acceptedOrder();
    await link(orderId);
    fake!.pay(await sessionOf(orderId));
    await link(orderId, "refresh");
    // Rows written before this change say only 'stripe'.
    await (await getTurso()).execute({ sql: "UPDATE agent_payments SET confirmed_by = 'stripe' WHERE order_id = ?", args: [orderId] });
    expect((await ownerOrder(orderId)).payments[0].confirmation).toBe("unknown");
  });
});

describe("origin of a sale", () => {
  it("tells a Stripe Sandbox sale from an internal simulation", async () => {
    const sandboxOrder = await acceptedOrder();
    await link(sandboxOrder);
    fake!.pay(await sessionOf(sandboxOrder));
    await link(sandboxOrder, "refresh");
    const simulatedOrder = await acceptedOrder();
    expect((await asOwner(owner.simulate.POST, "POST", { id: randomUUID(), orderId: simulatedOrder })).status).toBe(201);

    const report = (await asOwner(owner.sales.GET)).body as SalesReport;
    const all = [...report.real.sales, ...report.simulated.sales];
    expect(all.find((sale) => sale.orderId === sandboxOrder)?.paymentOrigin).toBe("stripe_test");
    expect(all.find((sale) => sale.orderId === simulatedOrder)?.paymentOrigin).toBe("internal_simulation");
  });
});
