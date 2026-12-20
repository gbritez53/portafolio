// Stripe in the owner panel (T5): the real integration status, the owner-only connection check, and the payment
// reference and Stripe fee in the sales report. Stripe is an in-memory fake; no network, no real database.
import { randomUUID } from "node:crypto";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { call, inProduction, type Handler } from "@/lib/server/agents/test-helpers";
import { createFakeStripe, type FakeStripe } from "@/lib/server/agents/payments/stripe-fake";

const OWNER = "owner-user";
vi.stubEnv("TURSO_DATABASE_URL", ":memory:");
vi.stubEnv("TURSO_AUTH_TOKEN", "test");
vi.stubEnv("AGENTS_OWNER_USER_ID", OWNER);
const TEST_KEY = "sk_test_fakeKey123";
const WEBHOOK_SECRET = "whsec_testSecret123";
const STRIPE_ENV = { STRIPE_SECRET_KEY: TEST_KEY, STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET, STRIPE_MODE: "test", PUBLIC_SITE_URL: "http://localhost:4321" };
const LIVE_ENV = { STRIPE_SECRET_KEY: "sk_live_fakeKey123", STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET, STRIPE_MODE: "live", PUBLIC_SITE_URL: "https://disenocreativo.example" };
const useEnv = (env: Record<string, string>) => {
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
};
useEnv(STRIPE_ENV);

const { getTurso } = await import("@/lib/turso");
const { setStripeGatewayFactory, StripeGatewayError } = await import("@/lib/server/agents/payments/stripe-gateway");
const { keyFingerprint } = await import("@/lib/server/agents/payments/stripe-config");
const dot = {
  opportunities: await import("@/pages/api/agent/opportunities"),
  quotes: await import("@/pages/api/agent/quotes"),
  quoteAction: await import("@/pages/api/agent/quote-action"),
  orders: await import("@/pages/api/agent/orders"),
  links: await import("@/pages/api/agent/payment-links"),
};
const owner = {
  access: await import("@/pages/admin/api/user-vault/agents/access"),
  integrations: await import("@/pages/admin/api/user-vault/agents/integrations"),
  payments: await import("@/pages/admin/api/user-vault/agents/payments"),
  sales: await import("@/pages/admin/api/user-vault/agents/sales"),
  overview: await import("@/pages/admin/api/user-vault/agents/overview"),
};

interface Item { id: string; status: string; statusLabel: string; description: string; canVerify?: boolean }

let dotId = "";
let fake: FakeStripe | undefined;
let verifyCalls = 0;
let verifyFailure: InstanceType<typeof StripeGatewayError> | null = null;
const asOwner = (handler: Handler | undefined, method = "GET", body?: unknown, userId = OWNER) =>
  call(handler, { method, body, userId, url: "http://localhost/admin/api/user-vault/agents/x" });
const asDot = (handler: Handler | undefined, method = "GET", body?: unknown) => call(handler, { method, body, agentId: dotId });

const stripeItem = async (): Promise<Item> => {
  const response = await asOwner(owner.integrations.GET);
  expect(response.status).toBe(200);
  return response.body.integrations.find((item: Item) => item.id === "stripe");
};
const verify = () => asOwner(owner.integrations.POST, "POST", { action: "verify", id: "stripe" });

/** Nothing secret may appear in a response: no key, no webhook secret, no fingerprint of either key. */
function expectNoSecrets(body: unknown) {
  const text = JSON.stringify(body);
  for (const secret of [TEST_KEY, "sk_live_fakeKey123", "sk_test_otherKey456", WEBHOOK_SECRET, keyFingerprint(TEST_KEY), keyFingerprint("sk_live_fakeKey123"), keyFingerprint("sk_test_otherKey456")]) {
    expect(text).not.toContain(secret);
  }
}

async function acceptedOrder(unitCents: number) {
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

beforeAll(async () => {
  await (await getTurso()).execute(`INSERT INTO vault_users (id, name, status) VALUES ('${OWNER}', 'Gabriel', 'active')`);
  dotId = (await asOwner(owner.access.POST, "POST", { action: "ensure" })).body.agent.id;
});

beforeEach(async () => {
  verifyCalls = 0;
  verifyFailure = null;
  setStripeGatewayFactory((config) => {
    fake ??= createFakeStripe(config);
    fake.verifyConnection = async () => {
      verifyCalls += 1;
      if (verifyFailure) throw verifyFailure;
    };
    return fake;
  });
  await (await getTurso()).execute("DELETE FROM agent_integration_checks");
});

afterEach(() => {
  setStripeGatewayFactory(null);
  fake = undefined;
  useEnv(STRIPE_ENV);
  vi.stubEnv("PROD", false);
  vi.stubEnv("VERCEL_ENV", "");
});

describe("Stripe integration status", () => {
  it("reads «Sin configurar» when there is no STRIPE_SECRET_KEY, and offers no check", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    const item = await stripeItem();
    expect(item).toMatchObject({ status: "not_configured", statusLabel: "Sin configurar", canVerify: false });
  });

  it("reads «Configurado en pruebas» with the mode, the webhook URL and no check yet", async () => {
    const item = await stripeItem();
    expect(item).toMatchObject({ status: "test_configured", statusLabel: "Configurado en pruebas", canVerify: true });
    expect(item.description).toContain("pruebas");
    expect(item.description).toContain("http://localhost:4321/api/webhooks/stripe");
    expect(item.description).toMatch(/sin verificar|no se ha verificado/i);
    expectNoSecrets(item);
  });

  it("reads «Conexión verificada en pruebas» after a successful check, with its date", async () => {
    expect((await verify()).status).toBe(200);
    const item = await stripeItem();
    expect(item).toMatchObject({ status: "test_verified", statusLabel: "Conexión verificada en pruebas" });
    expect(item.description).toMatch(/Última comprobación/);
    const [row] = (await (await getTurso()).execute("SELECT integration, mode, key_fingerprint, ok, error_code FROM agent_integration_checks")).rows;
    expect(row).toMatchObject({ integration: "stripe", mode: "test", key_fingerprint: keyFingerprint(TEST_KEY), ok: 1, error_code: "" });
  });

  it("drops a past verification when the key changes", async () => {
    await verify();
    expect((await stripeItem()).status).toBe("test_verified");
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_otherKey456");
    const item = await stripeItem();
    expect(item).toMatchObject({ status: "test_configured", statusLabel: "Configurado en pruebas" });
    expectNoSecrets(item);
  });

  it("reads «Configurado en producción» in live mode, and says so once the connection is verified", async () => {
    useEnv(LIVE_ENV);
    vi.stubEnv("PROD", true);
    vi.stubEnv("VERCEL_ENV", "production");
    let item = await stripeItem();
    expect(item).toMatchObject({ status: "live_configured", statusLabel: "Configurado en producción", canVerify: true });
    expect(item.description).toContain("https://disenocreativo.example/api/webhooks/stripe");
    expect(item.description).not.toMatch(/verificada/i);
    await verify();
    item = await stripeItem();
    expect(item.status).toBe("live_configured");
    expect(item.description).toMatch(/Conexión verificada/);
    expectNoSecrets(item);
  });

  it("reads «Error de configuración» with the variable named, never its value", async () => {
    vi.stubEnv("STRIPE_MODE", "live");
    const item = await stripeItem();
    expect(item).toMatchObject({ status: "config_error", statusLabel: "Error de configuración", canVerify: false });
    expect(item.description).toContain("STRIPE_SECRET_KEY");
    expectNoSecrets(item);
  });

  it("reads «Error de configuración» when the last check of the current key failed", async () => {
    verifyFailure = new StripeGatewayError("authentication", "Stripe ha rechazado la clave configurada o le faltan permisos.");
    await verify();
    const item = await stripeItem();
    expect(item).toMatchObject({ status: "config_error", statusLabel: "Error de configuración", canVerify: true });
    expect(item.description).toContain("Stripe ha rechazado la clave");
  });

  it("keeps the other integrations as they were", async () => {
    const response = await asOwner(owner.integrations.GET);
    const byId = Object.fromEntries(response.body.integrations.map((item: Item) => [item.id, item]));
    expect(Object.keys(byId)).toEqual(["simulated_payments", "stripe", "email", "contact_form", "file_storage"]);
    expect(byId.email).toMatchObject({ status: "local_only", statusLabel: "Simulado (Preview)" });
    expect(byId.contact_form).toMatchObject({ status: "not_connected", statusLabel: "No conectado" });
    expect(byId.simulated_payments.status).toBe("local_only");
    expect(byId.file_storage).toMatchObject({ status: "not_configured", statusLabel: "No configurado" });
  });
});

describe("verifying the Stripe connection", () => {
  it("records a successful check and returns the refreshed list", async () => {
    const response = await verify();
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ verified: true });
    expect(response.body.integrations.find((item: Item) => item.id === "stripe").status).toBe("test_verified");
    expect(verifyCalls).toBe(1);
    expectNoSecrets(response.body);
  });

  it("records an authentication failure with its code and a safe message", async () => {
    verifyFailure = new StripeGatewayError("authentication", "Stripe ha rechazado la clave configurada o le faltan permisos.");
    const response = await verify();
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ verified: false, error: "Stripe ha rechazado la clave configurada o le faltan permisos." });
    expect(response.body.integrations.find((item: Item) => item.id === "stripe").status).toBe("config_error");
    const [row] = (await (await getTurso()).execute("SELECT ok, error_code FROM agent_integration_checks WHERE integration = 'stripe'")).rows;
    expect(row).toMatchObject({ ok: 0, error_code: "authentication" });
    expectNoSecrets(response.body);
  });

  it("never passes on an unexpected error's raw message", async () => {
    verifyFailure = new Error(`raw failure with ${TEST_KEY}`) as InstanceType<typeof StripeGatewayError>;
    const response = await verify();
    expect(response.status).toBe(200);
    expect(response.body.verified).toBe(false);
    expect(JSON.stringify(response.body)).not.toContain("raw failure");
    expectNoSecrets(response.body);
  });

  it("answers 409 with the configuration message and never calls Stripe when the config is not ready", async () => {
    vi.stubEnv("STRIPE_MODE", "live");
    const broken = await verify();
    expect(broken.status).toBe(409);
    expect(broken.body.error).toContain("STRIPE_SECRET_KEY");
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    vi.stubEnv("STRIPE_MODE", "test");
    expect((await verify()).status).toBe(409);
    expect(verifyCalls).toBe(0);
    expect((await (await getTurso()).execute("SELECT COUNT(*) AS n FROM agent_integration_checks")).rows[0].n).toBe(0);
    expectNoSecrets(broken.body);
  });

  it("is owner-only: anyone else gets 403 before the body is read, and Stripe is never called", async () => {
    const intruder = await asOwner(owner.integrations.POST, "POST", { action: "verify", id: "stripe" }, "someone-else");
    expect(intruder.status).toBe(403);
    expect((await asOwner(owner.integrations.POST, "POST", "not an object", "someone-else")).status).toBe(403);
    expect(verifyCalls).toBe(0);
  });

  it("rejects an unknown action or integration with 400", async () => {
    expect((await asOwner(owner.integrations.POST, "POST", { action: "connect", id: "stripe" })).status).toBe(400);
    expect((await asOwner(owner.integrations.POST, "POST", { action: "verify", id: "email" })).status).toBe(400);
    expect(verifyCalls).toBe(0);
  });
});

describe("sales report with Stripe", () => {
  it("shows the payment reference and the Stripe fee of a live sale, and subtracts the fee from its margin", async () => {
    useEnv(LIVE_ENV);
    vi.stubEnv("PROD", true);
    vi.stubEnv("VERCEL_ENV", "production");
    const orderId = await acceptedOrder(4000);
    expect((await asDot(dot.links.POST, "POST", { orderId, action: "generate" })).status).toBe(201);
    const [session] = (await (await getTurso()).execute({ sql: "SELECT stripe_session_id FROM agent_checkout_sessions WHERE order_id = ?", args: [orderId] })).rows;
    fake!.pay(String(session.stripe_session_id));
    expect((await asDot(dot.links.POST, "POST", { orderId, action: "refresh" })).body.checkout.state).toBe("paid");

    const report = (await asOwner(owner.sales.GET)).body;
    const sale = report.real.sales.find((row: { orderId: string }) => row.orderId === orderId);
    const fee = Math.round(4000 * 0.015) + 25;
    expect(sale).toMatchObject({ simulated: false, collectedCents: 4000, stripeFeeCents: fee, marginCents: 4000 - fee });
    expect(sale.paymentRef).toMatch(/^pi_fake_cs_live_/);
    expect(report.real.totals.stripeFeesCents).toBe(report.real.sales.reduce((sum: number, row: { stripeFeeCents: number | null }) => sum + (row.stripeFeeCents ?? 0), 0));
    expect(report.real.totals.stripeFeesCents).toBeGreaterThanOrEqual(fee);
    expect(report.real.totals.marginCents).toBe(report.real.sales.reduce((sum: number, row: { marginCents: number }) => sum + row.marginCents, 0));
    expectNoSecrets(report);
    // The overview (metrics) and Ventas subtract the same real Stripe fees: both margins agree.
    expect((await asOwner(owner.overview.GET)).body.totals.marginCents).toBe(report.real.totals.marginCents);
  });

  it("leaves a manual sale as it was: its own reference, no Stripe fee, the usual margin", async () => {
    const orderId = await inProduction(() => acceptedOrder(2500)); // a manual payment needs a real order (D9)
    const confirmed = await asOwner(owner.payments.POST, "POST", { action: "confirm", id: randomUUID(), orderId, commissionCents: 100 });
    expect(confirmed.status).toBe(201);
    const report = (await asOwner(owner.sales.GET)).body;
    const sale = report.real.sales.find((row: { orderId: string }) => row.orderId === orderId);
    expect(sale).toMatchObject({ simulated: false, collectedCents: 2500, commissionsCents: 100, expensesCents: 0, stripeFeeCents: null, marginCents: 2400 });
    expect(sale.paymentRef).toBe(confirmed.body.payment.providerRef);
  });

  it("keeps a test-mode Stripe sale in the simulated bucket, with its reference and fee", async () => {
    const orderId = await acceptedOrder(3000);
    expect((await asDot(dot.links.POST, "POST", { orderId, action: "generate" })).status).toBe(201);
    const [session] = (await (await getTurso()).execute({ sql: "SELECT stripe_session_id FROM agent_checkout_sessions WHERE order_id = ?", args: [orderId] })).rows;
    fake!.pay(String(session.stripe_session_id));
    await asDot(dot.links.POST, "POST", { orderId, action: "refresh" });
    const report = (await asOwner(owner.sales.GET)).body;
    expect(report.real.sales.some((row: { orderId: string }) => row.orderId === orderId)).toBe(false);
    const sale = report.simulated.sales.find((row: { orderId: string }) => row.orderId === orderId);
    expect(sale.paymentRef).toMatch(/^stripe_test:pi_fake_cs_test_/);
    expect(sale.stripeFeeCents).toBe(Math.round(3000 * 0.015) + 25);
    expect(sale.marginCents).toBe(3000 - sale.stripeFeeCents);
    expect(report.simulated.totals.stripeFeesCents).toBe(sale.stripeFeeCents);
  });
});
