// Escenario completo del §11 sobre los handlers reales y libsql en memoria, con datos exclusivamente ficticios:
// Gabriel habilita a Dot, Dot vende a Clara un trabajo de 25 €, pago simulado, entrega, Gabriel revisa la operacion
// y prepara un borrador privado (cifrado como en el navegador) sin duplicarlo. Despues, cada "Comprueba tambien".
import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { call, fakeCookies, runMiddleware, type Handler, inProduction } from "@/lib/server/agents/test-helpers";

const OWNER = "owner-user";
const OTHER_USER = "kevs-user";
const PASSPHRASE = "frase-de-acceso-de-dot-para-pruebas";

vi.stubEnv("TURSO_DATABASE_URL", ":memory:");
vi.stubEnv("TURSO_AUTH_TOKEN", "test");
vi.stubEnv("AGENTS_OWNER_USER_ID", OWNER);
vi.mock("astro:middleware", () => ({ defineMiddleware: (handler: unknown) => handler }));

const { getTurso } = await import("@/lib/turso");
const auth = await import("@/lib/server/agents/auth");
const { createSiteSession, SESSION_COOKIE } = await import("@/lib/site-session");
const { createVaultSession, VAULT_COOKIE } = await import("@/lib/server/vault-session");
const vaultCrypto = await import("@/lib/vault/crypto");
const payments = await import("@/lib/server/agents/payments");

const dotApi = {
  session: await import("@/pages/api/agent/session"),
  invitation: await import("@/pages/api/agent/invitation"),
  me: await import("@/pages/api/agent/me"),
  opportunities: await import("@/pages/api/agent/opportunities"),
  quotes: await import("@/pages/api/agent/quotes"),
  quoteAction: await import("@/pages/api/agent/quote-action"),
  orders: await import("@/pages/api/agent/orders"),
  deliverables: await import("@/pages/api/agent/deliverables"),
  deliveries: await import("@/pages/api/agent/deliveries"),
  interventions: await import("@/pages/api/agent/interventions"),
  activity: await import("@/pages/api/agent/activity"),
};

const ownerApi = {
  overview: await import("@/pages/admin/api/user-vault/agents/overview"),
  opportunities: await import("@/pages/admin/api/user-vault/agents/opportunities"),
  quotes: await import("@/pages/admin/api/user-vault/agents/quotes"),
  approvals: await import("@/pages/admin/api/user-vault/agents/approvals"),
  orders: await import("@/pages/admin/api/user-vault/agents/orders"),
  sales: await import("@/pages/admin/api/user-vault/agents/sales"),
  activity: await import("@/pages/admin/api/user-vault/agents/activity"),
  settings: await import("@/pages/admin/api/user-vault/agents/settings"),
  access: await import("@/pages/admin/api/user-vault/agents/access"),
  instructions: await import("@/pages/admin/api/user-vault/agents/instructions"),
  interventions: await import("@/pages/admin/api/user-vault/agents/interventions"),
  expenses: await import("@/pages/admin/api/user-vault/agents/expenses"),
  payments: await import("@/pages/admin/api/user-vault/agents/payments"),
  simulatedPayment: await import("@/pages/admin/api/user-vault/agents/simulated-payment"),
  integrations: await import("@/pages/admin/api/user-vault/agents/integrations"),
};
const autonomo = await import("@/pages/admin/api/user-vault/autonomo");
const drafts = await import("@/pages/admin/api/user-vault/autonomo-drafts");

type Module = Partial<Record<"GET" | "POST" | "PATCH" | "DELETE", Handler>>;

const asOwner = (handler: Handler | undefined, method = "GET", body?: unknown, query = "", userId = OWNER) =>
  call(handler, { method, body, userId, url: `http://localhost/admin/api/user-vault/agents/x${query}` });
const asDot = (handler: Handler | undefined, method = "GET", body?: unknown, agentId = state.dot) => call(handler, { method, body, agentId });

async function rows(sql: string, args: Array<string | number> = []) {
  const database = await getTurso();
  return (await database.execute({ sql, args })).rows;
}
const one = async (sql: string, args: Array<string | number> = []) => (await rows(sql, args))[0];
const count = async (sql: string, args: Array<string | number> = []) => Number((await one(sql, args))?.n ?? 0);
const draftAad = (userId: string, draftId: string) => `aut-draft:v1:${userId}:${draftId}`;

const state = {
  dot: "",
  other: "",
  code: "",
  token: "",
  opportunityId: "",
  quote: { id: "", version: 0 },
  orderId: "",
  orderVersion: 0,
  paymentId: "",
  draftId: "",
};

const quoteContent = (unitCents: number) => ({
  items: [{ description: "Conversión de catálogo PDF (80 productos) a Excel", quantity: 1, unitCents }],
  discountCents: 0, scope: "Extraer los 80 productos del catálogo PDF a una hoja Excel", deliveryDays: 2, revisionsIncluded: 1,
});

async function dotQuote(unitCents: number, agentId = state.dot) {
  const opportunityId = randomUUID();
  expect((await asDot(dotApi.opportunities.POST, "POST", { id: opportunityId, clientAlias: "Cliente ficticio" }, agentId)).status).toBe(201);
  const created = await asDot(dotApi.quotes.POST, "POST", { id: randomUUID(), opportunityId, ...quoteContent(unitCents) }, agentId);
  expect(created.status).toBe(201);
  return created.body.quote as { id: string; version: number; revision: number; status: string };
}

/** Pedido aceptado y listo para cobrar (cualquier agente). */
async function acceptedOrder(unitCents: number, agentId = state.dot) {
  let quote = await dotQuote(unitCents, agentId);
  quote = (await asDot(dotApi.quoteAction.POST, "POST", { id: quote.id, expectedVersion: quote.version, action: "send" }, agentId)).body.quote;
  quote = (await asDot(dotApi.quoteAction.POST, "POST", { id: quote.id, expectedVersion: quote.version, action: "accept", evidence: "Correo del cliente aceptando" }, agentId)).body.quote;
  expect(quote.status).toBe("accepted");
  const orderId = randomUUID();
  expect((await asDot(dotApi.orders.POST, "POST", { id: orderId, quoteId: quote.id }, agentId)).status).toBe(201);
  return orderId;
}

async function sealDraft(userId: string, draftId: string, value: unknown) {
  const dek = await vaultCrypto.importDek(vaultCrypto.generateDek());
  const sealed = await vaultCrypto.encryptJson(value, dek, draftAad(userId, draftId));
  return { dek, payload: sealed.data, payloadIv: sealed.iv };
}

beforeAll(async () => {
  const database = await getTurso();
  await database.batch([
    `INSERT INTO vault_users (id, name, status) VALUES ('${OWNER}', 'Gabriel', 'active'), ('${OTHER_USER}', 'Kevs', 'active')`,
    // Una factura ya registrada: guardar un borrador no debe tocarla ni sumar otra.
    `INSERT INTO autonomo_invoices (id, user_id, payload, payload_iv) VALUES ('${randomUUID()}', '${OWNER}', 'QUJD', 'AAAAAAAAAAAAAAAA')`,
  ], "write");
});

describe("§11 scenario with Clara", () => {
  it("1. Gabriel enables Dot: pending agent, and the one-time invitation code appears only in that response", async () => {
    const ensured = await asOwner(ownerApi.access.POST, "POST", { action: "ensure" });
    expect(ensured.status).toBe(200);
    expect(ensured.body.agent).toMatchObject({ handle: "dot", displayName: "Dot", status: "pending", hasCredential: false });
    state.dot = ensured.body.agent.id;
    // Idempotente: volver a habilitar no crea otro agente.
    expect((await asOwner(ownerApi.access.POST, "POST", { action: "ensure" })).body.agent.id).toBe(state.dot);
    expect(await count("SELECT COUNT(*) AS n FROM agents WHERE handle = 'dot'")).toBe(1);

    const invited = await asOwner(ownerApi.access.POST, "POST", { action: "invite", agentId: state.dot });
    expect(invited.status).toBe(200);
    expect(invited.body.invitation.code).toMatch(/^[A-Za-z0-9_-]{43}$/);
    state.code = invited.body.invitation.code;

    const listed = await asOwner(ownerApi.access.GET);
    expect(listed.status).toBe(200);
    expect(JSON.stringify(listed.body)).not.toContain(state.code);
    expect(listed.body.note).toMatch(/no controlan directamente el agente de ChatGPT/);
    expect(listed.body.permissions.denied).toContain("Confirmar pagos.");
    expect(await count("SELECT COUNT(*) AS n FROM agent_invitations WHERE code_hash = ?", [state.code])).toBe(0);
    expect(await one("SELECT actor, actor_id FROM agent_activity WHERE agent_id = ? AND action = 'invitation.created'", [state.dot])).toMatchObject({ actor: "owner", actor_id: OWNER });
  });

  it("2. Dot redeems the invitation and logs in from /dot with its own session", async () => {
    expect((await call(dotApi.invitation.POST, { method: "POST", body: { code: state.code, passphrase: PASSPHRASE } })).status).toBe(200);
    const cookies = fakeCookies();
    expect((await call(dotApi.session.POST, { method: "POST", body: { handle: "dot", passphrase: PASSPHRASE }, cookies })).status).toBe(200);
    state.token = cookies.jar.get(auth.AGENT_COOKIE)!;
    const reached = await runMiddleware("/api/agent/me", { cookies: { [auth.AGENT_COOKIE]: state.token } });
    expect(reached).toMatchObject({ reached: true, locals: { agentId: state.dot } });
    const agent = (await asOwner(ownerApi.access.GET)).body.agents.find((row: { id: string }) => row.id === state.dot);
    expect(agent).toMatchObject({ status: "active", hasCredential: true, activeSessions: 1 });
  });

  it("3-4. Dot registers the opportunity: Clara, catalog PDF of 80 products to Excel", async () => {
    state.opportunityId = randomUUID();
    const created = await asDot(dotApi.opportunities.POST, "POST", {
      id: state.opportunityId, clientAlias: "Clara", channel: "Formulario web", estimatedCents: 2500,
      service: "Convertir un catálogo PDF de 80 productos en un archivo Excel",
    });
    expect(created).toMatchObject({ status: 201, body: { opportunity: { status: "detected", clientAlias: "Clara" } } });
    const seen = await asOwner(ownerApi.opportunities.GET, "GET", undefined, `?agentId=${state.dot}`);
    expect(seen.body.opportunities.map((row: { id: string }) => row.id)).toEqual([state.opportunityId]);
  });

  it("5. a 25 € quote proceeds without approval", async () => {
    const created = await asDot(dotApi.quotes.POST, "POST", { id: randomUUID(), opportunityId: state.opportunityId, ...quoteContent(2500) });
    expect(created.body.quote).toMatchObject({ totalCents: 2500, approvalRequired: false, approvalState: "not_required" });
    const sent = await asDot(dotApi.quoteAction.POST, "POST", { id: created.body.quote.id, expectedVersion: created.body.quote.version, action: "send", channel: "Correo" });
    expect(sent).toMatchObject({ status: 200, body: { quote: { status: "sent" } } });
    state.quote = sent.body.quote;
  });

  it("6. the acceptance is registered with evidence and delivery before payment is refused", async () => {
    const accepted = await asDot(dotApi.quoteAction.POST, "POST", {
      id: state.quote.id, expectedVersion: state.quote.version, action: "accept", evidence: "Clara acepta por correo (ficticio)", evidenceUrl: "https://example.com/aceptacion",
    });
    expect(accepted).toMatchObject({ status: 200, body: { quote: { status: "accepted", acceptanceEvidence: "Clara acepta por correo (ficticio)" } } });
    state.orderId = randomUUID();
    const order = await asDot(dotApi.orders.POST, "POST", { id: state.orderId, quoteId: state.quote.id });
    expect(order).toMatchObject({ status: 201, body: { order: { amountCents: 2500, paymentStatus: "unpaid" } } });
    expect((await asOwner(ownerApi.overview.GET)).body.tabCounts).toMatchObject({ opportunities: 1, quotes: 1, orders: 1, sales: 0, testSales: 0 });
    const early = await asDot(dotApi.deliveries.POST, "POST", { orderId: state.orderId, expectedVersion: order.body.order.version });
    expect(early).toMatchObject({ status: 409, body: { code: "payment_required" } });
    expect(await one("SELECT work_status, delivered_at FROM agent_orders WHERE id = ?", [state.orderId])).toMatchObject({ work_status: "pending", delivered_at: null });
    expect(await count("SELECT COUNT(*) AS n FROM agent_activity WHERE entity_id = ? AND action = 'order.delivered'", [state.orderId])).toBe(0);
  });

  it("7. the simulated payment unlocks the order, never counts as real income and is never duplicated", async () => {
    state.paymentId = randomUUID();
    const paid = await asOwner(ownerApi.simulatedPayment.POST, "POST", { id: state.paymentId, orderId: state.orderId, amountCents: 1 });
    expect(paid.status).toBe(201);
    expect(paid.body.payment).toMatchObject({ id: state.paymentId, provider: "simulated", simulated: true, status: "confirmed", amountCents: 2500, kind: "payment" });
    expect(paid.body.order).toMatchObject({ paymentStatus: "paid", paymentSimulated: true });

    // Reintento con el mismo id: misma fila, sin otra actividad.
    const retry = await asOwner(ownerApi.simulatedPayment.POST, "POST", { id: state.paymentId, orderId: state.orderId });
    expect(retry).toMatchObject({ status: 200, body: { outcome: "existing", payment: { id: state.paymentId } } });
    // Otro simulado (id nuevo): el pedido ya esta cobrado, se devuelve el cobro existente.
    const duplicate = await asOwner(ownerApi.simulatedPayment.POST, "POST", { id: randomUUID(), orderId: state.orderId });
    expect(duplicate).toMatchObject({ status: 409, body: { code: "already_paid", payment: { id: state.paymentId } } });
    // Un cobro manual real nunca se admite en un pedido de prueba (D9).
    expect(await asOwner(ownerApi.payments.POST, "POST", { action: "confirm", id: randomUUID(), orderId: state.orderId })).toMatchObject({ status: 409, body: { code: "test_order" } });
    expect(await count("SELECT COUNT(*) AS n FROM agent_payments WHERE order_id = ?", [state.orderId])).toBe(1);
    expect(await count("SELECT COUNT(*) AS n FROM agent_activity WHERE entity_id = ? AND action = 'payment.simulated'", [state.orderId])).toBe(1);

    const metrics = (await asDot(dotApi.me.GET)).body.metrics;
    expect(metrics).toMatchObject({ collectedCents: 0, progressPercent: 0, simulated: { collectedCents: 2500, payments: 1 } });
  });

  it("8-9. Dot records progress, a deliverable and the delivery", async () => {
    let order = (await asDot(dotApi.orders.GET)).body.orders.find((row: { id: string }) => row.id === state.orderId);
    order = (await asDot(dotApi.orders.PATCH, "PATCH", { id: state.orderId, expectedVersion: order.version, workStatus: "in_progress", progressPercent: 50, progressNote: "40 de 80 productos" })).body.order;
    expect(order).toMatchObject({ workStatus: "in_progress", progressPercent: 50 });
    expect((await asDot(dotApi.deliverables.POST, "POST", { id: randomUUID(), orderId: state.orderId, name: "catalogo.xlsx", reference: "Hoja Excel con 80 productos" })).status).toBe(201);
    const delivered = await asDot(dotApi.deliveries.POST, "POST", { orderId: state.orderId, expectedVersion: order.version, note: "Entregado a Clara" });
    expect(delivered).toMatchObject({ status: 200, body: { order: { workStatus: "delivered", progressPercent: 100 } } });
  });

  it("10. Gabriel reads the whole operation: real figures apart from the clearly labelled simulated block", async () => {
    const overview = await asOwner(ownerApi.overview.GET);
    expect(overview.status).toBe(200);
    // Clara's order is a test order (D9): it stays out of every real indicator.
    expect(overview.body.totals).toMatchObject({ goalCents: 6000, collectedCents: 0, progressPercent: 0, salesClosed: 0, quotesSent: 0, jobsDelivered: 0, conversionRate: null, pendingIncomeCents: 0 });
    expect(overview.body.simulated).toMatchObject({ collectedCents: 2500, payments: 1 });
    expect(overview.body.tabCounts).toEqual({ opportunities: 1, quotes: 1, orders: 1, sales: 0, testSales: 1, activity: (await one("SELECT COUNT(*) AS n FROM agent_activity")).n });
    expect(overview.body.simulated.label).toMatch(/simulad/i);
    const agent = overview.body.agents.find((row: { id: string }) => row.id === state.dot);
    expect(agent).toMatchObject({ status: "active", settings: { goalCents: 6000, approvalThresholdCents: 10000 }, metrics: { collectedCents: 0 } });
    expect(agent.lastActivityAt).toEqual(expect.any(String));
    expect(overview.body.recentActivity.length).toBeGreaterThan(0);

    const quotes = await asOwner(ownerApi.quotes.GET, "GET", undefined, `?opportunityId=${state.opportunityId}`);
    expect(quotes.body.quotes).toHaveLength(1);
    expect(quotes.body.quotes[0]).toMatchObject({ status: "accepted", approvals: [] });
    expect(quotes.body.quotes[0].history.map((row: { action: string }) => row.action)).toEqual(expect.arrayContaining(["quote.created", "quote.sent", "quote.accepted"]));

    const orders = await asOwner(ownerApi.orders.GET, "GET", undefined, `?agentId=${state.dot}`);
    const order = orders.body.orders.find((row: { id: string }) => row.id === state.orderId);
    expect(order).toMatchObject({ workStatus: "delivered", paymentStatus: "paid", paymentSimulated: true, deliverables: [{ name: "catalogo.xlsx" }], payments: [{ id: state.paymentId }] });
    expect(order.history.map((row: { action: string }) => row.action)).toEqual(expect.arrayContaining(["order.created", "payment.simulated", "order.delivered"]));

    const sales = await asOwner(ownerApi.sales.GET);
    expect(sales.body.real).toMatchObject({ totals: { collectedCents: 0, taxBaseCents: null, vatCents: null }, sales: [] });
    expect(sales.body.simulated.sales).toEqual([expect.objectContaining({ orderId: state.orderId, clientName: "Clara", collectedCents: 2500, simulated: true, billingStatus: "ready_for_draft", draftId: null })]);

    const activity = await asOwner(ownerApi.activity.GET, "GET", undefined, `?entityType=order&entityId=${state.orderId}`);
    expect(activity.body.activity.some((row: { actor: string; source: string }) => row.actor === "owner" && row.source === "server")).toBe(true);
    expect(JSON.stringify(activity.body)).not.toContain(OWNER);
  });

  it("11. Gabriel prepares a private draft sealed in the browser; taxes and registered invoices stay untouched", async () => {
    const invoicesBefore = await count("SELECT COUNT(*) AS n FROM autonomo_invoices");
    const taxesBefore = await call(autonomo.GET, { userId: OWNER });

    state.draftId = randomUUID();
    const sealed = await sealDraft(OWNER, state.draftId, { orderCode: "PED", client: "Clara", concept: "Catálogo PDF a Excel", totalCents: 2500 });
    const created = await call(drafts.POST, { method: "POST", userId: OWNER, body: { id: state.draftId, sourceKind: "agent_order", sourceId: state.orderId, payload: sealed.payload, payloadIv: sealed.payloadIv } });
    expect(created).toMatchObject({ status: 201, body: { draft: { id: state.draftId, sourceKind: "agent_order", sourceId: state.orderId, payload: sealed.payload, payloadVersion: 1 } } });

    // El servidor solo guarda el blob: sin el texto en claro y descifrable con la AAD de la fila.
    const stored = await one("SELECT payload, payload_iv, user_id FROM autonomo_invoice_drafts WHERE id = ?", [state.draftId]);
    expect(stored).toMatchObject({ user_id: OWNER });
    expect(String(stored!.payload)).not.toContain("Clara");
    expect(await vaultCrypto.decryptJson({ data: String(stored!.payload), iv: String(stored!.payload_iv) }, sealed.dek, draftAad(OWNER, state.draftId))).toMatchObject({ client: "Clara" });

    expect(await count("SELECT COUNT(*) AS n FROM autonomo_invoices")).toBe(invoicesBefore);
    expect(await call(autonomo.GET, { userId: OWNER })).toEqual(taxesBefore);

    const sale = (await asOwner(ownerApi.sales.GET)).body.simulated.sales[0];
    expect(sale).toMatchObject({ orderId: state.orderId, billingStatus: "draft_prepared", draftId: state.draftId });
    expect(await count("SELECT COUNT(*) AS n FROM agent_activity WHERE entity_id = ? AND action = 'autonomo.draft_prepared'", [state.orderId])).toBe(1);
    // Dot ve que existe un borrador, nunca su contenido.
    const dotView = JSON.stringify((await asDot(dotApi.activity.GET)).body);
    expect(dotView).not.toContain(sealed.payload);
  });

  it("12. the sale stays linked once: a retry returns the same draft and a second import is refused", async () => {
    const before = await rows("SELECT * FROM autonomo_invoice_drafts");
    const retry = await call(drafts.POST, { method: "POST", userId: OWNER, body: { id: state.draftId, sourceKind: "agent_order", sourceId: state.orderId, ...await sealDraft(OWNER, state.draftId, { retry: true }).then(({ payload, payloadIv }) => ({ payload, payloadIv })) } });
    expect(retry).toMatchObject({ status: 200, body: { draft: { id: state.draftId } } });
    const second = await sealDraft(OWNER, randomUUID(), { again: true });
    const duplicate = await call(drafts.POST, { method: "POST", userId: OWNER, body: { id: randomUUID(), sourceKind: "agent_order", sourceId: state.orderId, payload: second.payload, payloadIv: second.payloadIv } });
    expect(duplicate).toMatchObject({ status: 409, body: { code: "draft_exists", draftId: state.draftId } });
    expect(await rows("SELECT * FROM autonomo_invoice_drafts")).toEqual(before);
    expect(await count("SELECT COUNT(*) AS n FROM agent_activity WHERE entity_id = ? AND action = 'autonomo.draft_prepared'", [state.orderId])).toBe(1);
    expect((await call(drafts.GET, { userId: OWNER })).body.drafts).toEqual([expect.objectContaining({ id: state.draftId, sourceId: state.orderId })]);
  });
});

describe("Comprueba también", () => {
  beforeAll(async () => {
    state.other = await auth.ensureAgent("otro", "Otro agente");
  });

  it("rejection of a quote: Gabriel rejects the current revision and Dot cannot send it", async () => {
    let quote = await dotQuote(15000);
    quote = (await asDot(dotApi.quoteAction.POST, "POST", { id: quote.id, expectedVersion: quote.version, action: "request_approval", note: "Cliente grande" })).body.quote;
    const inbox = await asOwner(ownerApi.approvals.GET);
    expect(inbox.body.quotes.map((row: { id: string }) => row.id)).toContain(quote.id);

    const rejected = await asOwner(ownerApi.approvals.POST, "POST", { quoteId: quote.id, expectedVersion: quote.version, revision: quote.revision, decision: "rejected", note: "Precio demasiado alto" });
    expect(rejected).toMatchObject({ status: 200, body: { quote: { status: "rejected", approvalState: "rejected", lastDecision: { decision: "rejected", note: "Precio demasiado alto" } } } });
    const send = await asDot(dotApi.quoteAction.POST, "POST", { id: quote.id, expectedVersion: rejected.body.quote.version, action: "send" });
    expect(send).toMatchObject({ status: 409, body: { code: "invalid_state" } });
    expect(await one("SELECT status FROM agent_quotes WHERE id = ?", [quote.id])).toMatchObject({ status: "rejected" });
    expect(await count("SELECT COUNT(*) AS n FROM agent_quote_approvals WHERE quote_id = ?", [quote.id])).toBe(1);
    expect(await one("SELECT actor, actor_id, source FROM agent_activity WHERE entity_id = ? AND action = 'quote.rejected'", [quote.id])).toMatchObject({ actor: "owner", actor_id: OWNER, source: "server" });
    // Decidir otra vez sobre un presupuesto que ya no esta pendiente no escribe nada.
    expect((await asOwner(ownerApi.approvals.POST, "POST", { quoteId: quote.id, expectedVersion: rejected.body.quote.version, revision: quote.revision, decision: "approved" })).body.code).toBe("invalid_state");
    expect(await count("SELECT COUNT(*) AS n FROM agent_quote_approvals WHERE quote_id = ?", [quote.id])).toBe(1);
  });

  it("an amount change after approval voids it; a decision on a stale revision gets 409 and writes nothing", async () => {
    let quote = await dotQuote(12000);
    quote = (await asDot(dotApi.quoteAction.POST, "POST", { id: quote.id, expectedVersion: quote.version, action: "request_approval" })).body.quote;
    const approved = await asOwner(ownerApi.approvals.POST, "POST", { quoteId: quote.id, expectedVersion: quote.version, revision: 1, decision: "approved", instruction: "Confirma el plazo con el cliente antes de enviarlo." });
    expect(approved.body.quote).toMatchObject({ status: "approved", approvalState: "approved", revision: 1 });
    expect(approved.body.instruction).toMatchObject({ active: true, body: "Confirma el plazo con el cliente antes de enviarlo." });

    const changed = (await asDot(dotApi.quotes.PATCH, "PATCH", { id: quote.id, expectedVersion: approved.body.quote.version, ...quoteContent(13000) })).body.quote;
    expect(changed).toMatchObject({ revision: 2, status: "draft", approvalState: "required" });
    expect((await asDot(dotApi.quoteAction.POST, "POST", { id: quote.id, expectedVersion: changed.version, action: "send" })).body.code).toBe("approval_required");

    const pending = (await asDot(dotApi.quoteAction.POST, "POST", { id: quote.id, expectedVersion: changed.version, action: "request_approval" })).body.quote;
    const approvalsBefore = await count("SELECT COUNT(*) AS n FROM agent_quote_approvals WHERE quote_id = ?", [quote.id]);
    const stale = await asOwner(ownerApi.approvals.POST, "POST", { quoteId: quote.id, expectedVersion: pending.version, revision: 1, decision: "approved" });
    expect(stale).toMatchObject({ status: 409, body: { code: "revision_conflict" } });
    const staleVersion = await asOwner(ownerApi.approvals.POST, "POST", { quoteId: quote.id, expectedVersion: pending.version - 1, revision: 2, decision: "approved" });
    expect(staleVersion).toMatchObject({ status: 409, body: { code: "version_conflict" } });
    expect(await count("SELECT COUNT(*) AS n FROM agent_quote_approvals WHERE quote_id = ?", [quote.id])).toBe(approvalsBefore);
    expect(await one("SELECT status, version FROM agent_quotes WHERE id = ?", [quote.id])).toMatchObject({ status: "pending_approval", version: pending.version });

    const current = await asOwner(ownerApi.approvals.POST, "POST", { quoteId: quote.id, expectedVersion: pending.version, revision: 2, decision: "changes_requested", note: "Ajusta el alcance" });
    expect(current.body.quote).toMatchObject({ status: "changes_requested", approvalState: "changes_requested" });
    const history = (await asOwner(ownerApi.quotes.GET, "GET", undefined, `?status=changes_requested`)).body.quotes.find((row: { id: string }) => row.id === quote.id);
    expect(history.approvals.map((row: { revision: number; decision: string }) => [row.revision, row.decision])).toEqual([[1, "approved"], [2, "changes_requested"]]);
    expect(history.history.map((row: { action: string }) => row.action)).toEqual(expect.arrayContaining(["quote.updated", "quote.approved", "quote.changes_requested"]));
  });

  it("self-approval is impossible: Dot has no approval route and its cookie is refused on owner routes", async () => {
    const agentRoutes = readdirSync(fileURLToPath(new URL("../../../pages/api/agent", import.meta.url)));
    // payment-links.ts only creates Stripe links; it has no confirm/refund action (pinned in dot-api.test.ts).
    expect(agentRoutes.some((file) => /approv|payment|setting/i.test(file) && file !== "payment-links.ts")).toBe(false);
    const quote = await dotQuote(20000);
    const approve = await asDot(dotApi.quoteAction.POST, "POST", { id: quote.id, expectedVersion: quote.version, action: "approve" });
    expect(approve.status).toBe(400);
    for (const [path, method] of [["/admin/api/user-vault/agents/approvals", "POST"], ["/admin/api/user-vault/agents/simulated-payment", "POST"], ["/admin/api/user-vault/agents/settings", "PATCH"], ["/admin/api/user-vault/agents/overview", "GET"]] as const) {
      const response = await runMiddleware(path, { method, cookies: { [auth.AGENT_COOKIE]: state.token } });
      expect(response, `${method} ${path}`).toMatchObject({ status: 401, reached: false });
    }
    // Aunque el handler recibiera solo un agentId (sin usuario de boveda), el control de propietario lo rechaza.
    const direct = await call(ownerApi.approvals.POST, { method: "POST", agentId: state.dot, body: { quoteId: quote.id, expectedVersion: quote.version, revision: 1, decision: "approved" } });
    expect(direct.status).toBe(403);
    expect(await count("SELECT COUNT(*) AS n FROM agent_quote_approvals WHERE quote_id = ?", [quote.id])).toBe(0);
  });

  it("access to another agent: Dot never sees or touches the other agent's order; the owner sees both", async () => {
    const otherOrder = await acceptedOrder(3000, state.other);
    expect((await asDot(dotApi.orders.GET)).body.orders.some((row: { id: string }) => row.id === otherOrder)).toBe(false);
    expect((await asDot(dotApi.deliveries.POST, "POST", { orderId: otherOrder, expectedVersion: 1 })).status).toBe(404);
    expect((await asDot(dotApi.deliverables.POST, "POST", { id: randomUUID(), orderId: otherOrder, name: "x", reference: "y" })).status).toBe(404);
    const all = (await asOwner(ownerApi.orders.GET)).body.orders.map((row: { agentId: string }) => row.agentId);
    expect(new Set(all)).toEqual(new Set([state.dot, state.other]));
    const onlyOther = (await asOwner(ownerApi.orders.GET, "GET", undefined, `?agentId=${state.other}`)).body.orders;
    expect(onlyOther.map((row: { id: string }) => row.id)).toEqual([otherOrder]);
  });

  it("access to the vault: the Dot session never reaches /admin/api/user-vault/*, while the owner's sessions do", async () => {
    for (const path of ["/admin/api/user-vault/credentials", "/admin/api/user-vault/autonomo", "/admin/api/user-vault/autonomo-drafts", "/admin/api/user-vault/finances"]) {
      const response = await runMiddleware(path, { cookies: { [auth.AGENT_COOKIE]: state.token } });
      expect(response, path).toMatchObject({ status: 401, reached: false });
    }
    const panelToken = await createSiteSession();
    const vaultToken = await createVaultSession(OWNER, panelToken);
    const owner = await runMiddleware("/admin/api/user-vault/agents/overview", { cookies: { [SESSION_COOKIE]: panelToken, [VAULT_COOKIE]: vaultToken } });
    expect(owner).toMatchObject({ reached: true, locals: { userId: OWNER } });
    // La cookie del panel en la API de Dot no abre nada.
    expect(await runMiddleware("/api/agent/me", { cookies: { [SESSION_COOKIE]: panelToken, [VAULT_COOKIE]: vaultToken } })).toMatchObject({ status: 401, reached: false });
  });

  it("a revoked session stops working at once; suspension blocks login and activation restores it", async () => {
    const revoked = await asOwner(ownerApi.access.POST, "POST", { action: "revoke_sessions", agentId: state.dot });
    expect(revoked).toMatchObject({ status: 200, body: { revoked: 1, agent: { activeSessions: 0 } } });
    expect(await runMiddleware("/api/agent/me", { cookies: { [auth.AGENT_COOKIE]: state.token } })).toMatchObject({ status: 401, reached: false });

    expect((await asOwner(ownerApi.access.POST, "POST", { action: "suspend", agentId: state.dot })).body.agent.status).toBe("suspended");
    expect((await call(dotApi.session.POST, { method: "POST", body: { handle: "dot", passphrase: PASSPHRASE }, ip: "198.51.100.7" })).status).toBe(401);
    expect((await asOwner(ownerApi.access.POST, "POST", { action: "activate", agentId: state.dot })).body.agent.status).toBe("active");
    const cookies = fakeCookies();
    expect((await call(dotApi.session.POST, { method: "POST", body: { handle: "dot", passphrase: PASSPHRASE }, cookies, ip: "198.51.100.8" })).status).toBe(200);
    state.token = cookies.jar.get(auth.AGENT_COOKIE)!;
    expect((await asOwner(ownerApi.access.POST, "POST", { action: "unknown", agentId: state.dot })).status).toBe(400);
    expect((await asOwner(ownerApi.access.POST, "POST", { action: "suspend", agentId: randomUUID() })).status).toBe(404);
  });

  it("reset issues a new single-use code and clears the credential", async () => {
    const extra = await auth.ensureAgent("reseteable", "Agente reseteable");
    const reset = await asOwner(ownerApi.access.POST, "POST", { action: "reset", agentId: extra });
    expect(reset.status).toBe(200);
    expect(reset.body.invitation.code).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(reset.body.agent).toMatchObject({ status: "pending", hasCredential: false });
  });

  it("real payments count, simulated ones never do; refunds and expenses adjust the real margin", async () => {
    const orderId = await inProduction(() => acceptedOrder(2500));
    const paymentId = randomUUID();
    const confirmed = await asOwner(ownerApi.payments.POST, "POST", { action: "confirm", id: paymentId, orderId, commissionCents: 100, note: "Transferencia ficticia" });
    expect(confirmed).toMatchObject({ status: 201, body: { outcome: "created", payment: { provider: "manual", simulated: false, amountCents: 2500, commissionCents: 100 }, order: { paymentStatus: "paid", paymentSimulated: false } } });
    expect((await asOwner(ownerApi.payments.POST, "POST", { action: "confirm", id: paymentId, orderId })).body.outcome).toBe("existing");

    expect((await asOwner(ownerApi.expenses.POST, "POST", { id: randomUUID(), agentId: state.dot, orderId, description: "Herramienta OCR (ficticia)", amountCents: 300, incurredOn: "2026-12-17" })).status).toBe(201);
    const overview = (await asOwner(ownerApi.overview.GET)).body;
    let totals = overview.totals;
    expect(overview.tabCounts).toMatchObject({ sales: 1, testSales: 1 });
    expect(totals).toMatchObject({ collectedCents: 2500, commissionsCents: 100, expensesCents: 300, marginCents: 2100 });
    // Progreso hacia los 60 € de Dot: solo cobros reales confirmados.
    expect(overview.agents.find((row: { id: string }) => row.id === state.dot).metrics).toMatchObject({ goalCents: 6000, collectedCents: 2500, progressPercent: 41 });

    const tooMuch = await asOwner(ownerApi.payments.POST, "POST", { action: "refund", id: randomUUID(), orderId, amountCents: 2600 });
    expect(tooMuch).toMatchObject({ status: 409, body: { code: "refund_exceeds" } });
    const refund = await asOwner(ownerApi.payments.POST, "POST", { action: "refund", id: randomUUID(), orderId, amountCents: 500, note: "Descuento por retraso" });
    expect(refund).toMatchObject({ status: 201, body: { payment: { kind: "refund", amountCents: 500, provider: "manual" } } });
    totals = (await asOwner(ownerApi.overview.GET)).body.totals;
    expect(totals).toMatchObject({ collectedCents: 2000, marginCents: 1600 });
    expect((await asOwner(ownerApi.overview.GET)).body.simulated.collectedCents).toBe(2500);

    const sales = (await asOwner(ownerApi.sales.GET)).body;
    expect(sales.real.sales).toEqual([expect.objectContaining({ orderId, collectedCents: 2000, commissionsCents: 100, expensesCents: 300, marginCents: 1600, simulated: false, taxBaseCents: null, vatCents: null })]);
    expect(sales.real.totals).toMatchObject({ collectedCents: 2000, taxBaseCents: null, vatCents: null });
    expect(sales.simulated.sales.map((row: { orderId: string }) => row.orderId)).not.toContain(orderId);
  });

  it("settings: owner-only goal and threshold in integer cents, with version control", async () => {
    const current = (await asOwner(ownerApi.settings.GET, "GET", undefined, `?agentId=${state.dot}`)).body.settings;
    expect(current).toMatchObject({ goalCents: 6000, approvalThresholdCents: 10000 });
    for (const bad of [{ goalCents: 60.5 }, { approvalThresholdCents: -1 }, { goalCents: "6000" }, { vatRateBps: 20000 }]) {
      expect((await asOwner(ownerApi.settings.PATCH, "PATCH", { agentId: state.dot, expectedVersion: current.version, ...bad })).status, JSON.stringify(bad)).toBe(400);
    }
    const updated = await asOwner(ownerApi.settings.PATCH, "PATCH", { agentId: state.dot, expectedVersion: current.version, goalCents: 8000, approvalThresholdCents: 12000 });
    expect(updated).toMatchObject({ status: 200, body: { settings: { goalCents: 8000, approvalThresholdCents: 12000, version: current.version + 1 } } });
    expect((await asOwner(ownerApi.settings.PATCH, "PATCH", { agentId: state.dot, expectedVersion: current.version, goalCents: 1 })).body.code).toBe("version_conflict");
    expect((await asDot(dotApi.me.GET)).body.mission).toMatchObject({ goalCents: 8000, approvalThresholdCents: 12000 });
    expect(await count("SELECT COUNT(*) AS n FROM agent_activity WHERE agent_id = ? AND action = 'settings.updated'", [state.dot])).toBe(1);
  });

  it("instructions: create idempotently, edit, soft-deactivate; there is no hard delete", async () => {
    const id = randomUUID();
    const created = await asOwner(ownerApi.instructions.POST, "POST", { id, agentId: state.dot, body: "Responde siempre en menos de 24 horas." });
    expect(created).toMatchObject({ status: 201, body: { instruction: { id, active: true } } });
    expect((await asOwner(ownerApi.instructions.POST, "POST", { id, agentId: state.dot, body: "Responde siempre en menos de 24 horas." })).status).toBe(200);
    const edited = await asOwner(ownerApi.instructions.PATCH, "PATCH", { id, expectedVersion: 1, body: "Responde en menos de 12 horas." });
    expect(edited.body.instruction).toMatchObject({ body: "Responde en menos de 12 horas.", version: 2 });
    const off = await asOwner(ownerApi.instructions.PATCH, "PATCH", { id, expectedVersion: 2, active: false });
    expect(off.body.instruction).toMatchObject({ active: false, version: 3 });
    expect((await asDot(dotApi.me.GET)).body.instructions.some((row: { id: string }) => row.id === id)).toBe(false);
    expect((await asOwner(ownerApi.instructions.GET, "GET", undefined, `?agentId=${state.dot}`)).body.instructions.some((row: { id: string }) => row.id === id)).toBe(true);
    expect((ownerApi.instructions as Module).DELETE).toBeUndefined();
    expect(await count("SELECT COUNT(*) AS n FROM agent_activity WHERE entity_id = ? AND entity_type = 'instruction'", [id])).toBe(3);
  });

  it("interventions: Gabriel resolves what Dot asked for", async () => {
    const id = randomUUID();
    expect((await asDot(dotApi.interventions.POST, "POST", { id, message: "¿Puedo ofrecer un 10 % de descuento?" })).status).toBe(201);
    const listed = (await asOwner(ownerApi.interventions.GET, "GET", undefined, "?status=open")).body.interventions;
    expect(listed.map((row: { id: string }) => row.id)).toContain(id);
    const resolved = await asOwner(ownerApi.interventions.PATCH, "PATCH", { id, expectedVersion: 1, resolution: "Sí, como máximo un 10 %." });
    expect(resolved.body.intervention).toMatchObject({ status: "resolved", resolution: "Sí, como máximo un 10 %." });
    expect((await asOwner(ownerApi.interventions.PATCH, "PATCH", { id, expectedVersion: 1, resolution: "otra" })).status).toBe(409);
    expect((await asDot(dotApi.interventions.GET)).body.interventions.find((row: { id: string }) => row.id === id)).toMatchObject({ status: "resolved" });
  });

  it("integrations: static, honest status of every provider", async () => {
    const response = await asOwner(ownerApi.integrations.GET);
    expect(response.status).toBe(200);
    const byId = Object.fromEntries(response.body.integrations.map((row: { id: string; status: string }) => [row.id, row.status]));
    expect(byId).toMatchObject({ simulated_payments: "local_only", stripe: "not_configured", email: "local_only", contact_form: "not_connected", file_storage: "not_configured" });
  });

  it("drafts: non-owners cannot import agent sales, nor without a collected order; DELETE only removes your own", async () => {
    const sealed = await sealDraft(OTHER_USER, randomUUID(), { x: 1 });
    const denied = await call(drafts.POST, { method: "POST", userId: OTHER_USER, body: { id: randomUUID(), sourceKind: "agent_order", sourceId: state.orderId, ...{ payload: sealed.payload, payloadIv: sealed.payloadIv } } });
    expect(denied.status).toBe(403);
    expect((await call(drafts.GET, { userId: OTHER_USER })).body.drafts).toEqual([]);
    const unpaid = await acceptedOrder(1000);
    const owner = await sealDraft(OWNER, randomUUID(), { x: 1 });
    const notCollected = await call(drafts.POST, { method: "POST", userId: OWNER, body: { id: randomUUID(), sourceKind: "agent_order", sourceId: unpaid, payload: owner.payload, payloadIv: owner.payloadIv } });
    expect(notCollected).toMatchObject({ status: 409, body: { code: "payment_required" } });
    expect((await call(drafts.POST, { method: "POST", userId: OWNER, body: { id: randomUUID(), sourceKind: "agent_order", sourceId: randomUUID(), payload: owner.payload, payloadIv: owner.payloadIv } })).status).toBe(404);
    expect((await call(drafts.POST, { method: "POST", userId: OWNER, body: { id: randomUUID(), sourceKind: "invoice", sourceId: unpaid, payload: owner.payload, payloadIv: owner.payloadIv } })).status).toBe(400);
    expect((await call(drafts.POST, { method: "POST", userId: OWNER, body: { id: randomUUID(), sourceKind: "agent_order", sourceId: unpaid, payload: "no es base64!", payloadIv: owner.payloadIv } })).status).toBe(400);

    expect((await call(drafts.DELETE, { method: "DELETE", userId: OTHER_USER, body: { id: state.draftId } })).status).toBe(404);
    expect(await count("SELECT COUNT(*) AS n FROM autonomo_invoice_drafts WHERE id = ?", [state.draftId])).toBe(1);
  });

  it("a non-owner vault user gets 403 on every owner route and nothing changes", async () => {
    const before = [await count("SELECT COUNT(*) AS n FROM agent_activity"), await count("SELECT COUNT(*) AS n FROM agent_payments"), await count("SELECT COUNT(*) AS n FROM agent_quote_approvals")];
    let checked = 0;
    for (const [name, module] of Object.entries(ownerApi) as Array<[string, Module]>) {
      for (const method of ["GET", "POST", "PATCH", "DELETE"] as const) {
        if (!module[method]) continue;
        const response = await asOwner(module[method], method, method === "GET" ? undefined : { action: "ensure", agentId: state.dot, id: randomUUID(), orderId: state.orderId }, "", OTHER_USER);
        expect(response.status, `${method} ${name}`).toBe(403);
        expect(response.body.userId, `${method} ${name}`).toBeUndefined();
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThanOrEqual(20);
    expect([await count("SELECT COUNT(*) AS n FROM agent_activity"), await count("SELECT COUNT(*) AS n FROM agent_payments"), await count("SELECT COUNT(*) AS n FROM agent_quote_approvals")]).toEqual(before);
  });

  it("with AGENTS_OWNER_USER_ID unset, every owner route denies everyone and tells the caller their own id", async () => {
    vi.stubEnv("AGENTS_OWNER_USER_ID", "");
    try {
      for (const [name, module] of Object.entries(ownerApi) as Array<[string, Module]>) {
        for (const method of ["GET", "POST", "PATCH"] as const) {
          if (!module[method]) continue;
          const response = await asOwner(module[method], method, method === "GET" ? undefined : { action: "ensure" });
          expect(response, `${method} ${name}`).toMatchObject({ status: 403, body: { userId: OWNER } });
          expect(response.body.error).toMatch(/AGENTS_OWNER_USER_ID/);
        }
      }
      const draft = await call(drafts.POST, { method: "POST", userId: OWNER, body: { id: randomUUID(), sourceKind: "agent_order", sourceId: state.orderId } });
      expect(draft.status).toBe(403);
    } finally {
      vi.stubEnv("AGENTS_OWNER_USER_ID", OWNER);
    }
  });

  it("the simulated provider is denied in production: route 403, provider throws, nothing written", async () => {
    const orderId = await acceptedOrder(2500);
    const before = await count("SELECT COUNT(*) AS n FROM agent_payments");
    vi.stubEnv("PROD", true);
    try {
      const response = await asOwner(ownerApi.simulatedPayment.POST, "POST", { id: randomUUID(), orderId });
      expect(response.status).toBe(403);
      expect(response.body.error).toBe("El pago simulado solo está disponible en Preview y en desarrollo local; en producción está desactivado.");
      expect(() => payments.getPaymentProvider("simulated")).toThrow(payments.PaymentProviderUnavailable);
      expect(payments.getPaymentProvider("manual").id).toBe("manual");
    } finally {
      vi.stubEnv("PROD", false);
    }
    expect(await count("SELECT COUNT(*) AS n FROM agent_payments")).toBe(before);
    expect(await one("SELECT COUNT(*) AS n FROM agent_payments WHERE order_id = ?", [orderId])).toMatchObject({ n: 0 });
  });
});
