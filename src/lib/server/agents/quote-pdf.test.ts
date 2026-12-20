// Quote PDFs end to end on in-memory libsql: owner and agent endpoints, per-revision frozen documents, the test
// watermark outside verified production, pagination and determinism. Fictitious data only.
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { decodePDFRawStream, PDFDocument, PDFRawStream } from "pdf-lib";
import { call, fakeCookies, inProduction, type Handler } from "@/lib/server/agents/test-helpers";
import type { QuoteDocumentContent } from "@/lib/agents/quote-document";

const OWNER = "owner-user";
vi.stubEnv("TURSO_DATABASE_URL", ":memory:");
vi.stubEnv("TURSO_AUTH_TOKEN", "test");
vi.stubEnv("AGENTS_OWNER_USER_ID", OWNER);

const { getTurso } = await import("@/lib/turso");
const { ensureAgent } = await import("@/lib/server/agents/auth");
const opportunities = await import("@/pages/api/agent/opportunities");
const quotes = await import("@/pages/api/agent/quotes");
const quoteAction = await import("@/pages/api/agent/quote-action");
const agentPdf = await import("@/pages/api/agent/quote-pdf");
const ownerPdf = await import("@/pages/admin/api/user-vault/agents/quote-pdf");
const { freezeQuoteDocument, renderQuotePdf } = await import("@/lib/server/agents/quote-pdf");

const WATERMARK = "DOCUMENTO DE PRUEBA";

let dot = "";
let other = "";

const post = (handler: unknown, agentId: string, body: unknown, method = "POST") => call(handler as Handler, { method, agentId, body });
const rows = async (sql: string, args: Array<string | number> = []) => (await (await getTurso()).execute({ sql, args })).rows;

const content = (unitCents: number, extra: Record<string, unknown> = {}) => ({
  items: [{ description: "Diseño de la página de inicio (más 3 fichas)", quantity: 1, unitCents }],
  discountCents: 0, scope: "Página de inicio con tres fichas de producto.", deliveryDays: 5, revisionsIncluded: 2, ...extra,
});

async function newQuote(unitCents = 4500, agentId = dot) {
  const opportunityId = randomUUID();
  expect((await post(opportunities.POST, agentId, { id: opportunityId, clientAlias: "Nova Market", service: "Web" })).status).toBe(201);
  const response = await post(quotes.POST, agentId, { id: randomUUID(), opportunityId, ...content(unitCents) });
  expect(response.status).toBe(201);
  return response.body.quote as { id: string; version: number; revision: number; number: string; opportunityId: string; totalCents: number };
}

/** PDF responses are binary: the shared `call` helper parses JSON, so this one reads bytes. */
async function getPdf(handler: Handler | undefined, auth: { agentId?: string; userId?: string }, query: Record<string, string>) {
  const url = `http://localhost/pdf?${new URLSearchParams(query).toString()}`;
  const response = await handler!({
    request: new Request(url), url: new URL(url), cookies: fakeCookies(), clientAddress: "203.0.113.1",
    locals: { ...(auth.agentId ? { agentId: auth.agentId } : {}), ...(auth.userId ? { userId: auth.userId } : {}) },
  } as never);
  return { status: response.status, headers: response.headers, bytes: new Uint8Array(await response.arrayBuffer()) };
}
const asOwner = (query: Record<string, string>) => getPdf(ownerPdf.GET as Handler, { userId: OWNER }, query);
const asAgent = (query: Record<string, string>, agentId = dot) => getPdf(agentPdf.GET as Handler, { agentId }, query);

const isPdf = (bytes: Uint8Array) => Buffer.from(bytes.subarray(0, 5)).toString("latin1") === "%PDF-";

/** Every decoded content stream of the PDF as latin1 text (text operators carry hex-encoded WinAnsi strings). */
async function pdfText(bytes: Uint8Array): Promise<string> {
  const document = await PDFDocument.load(bytes);
  const parts: string[] = [];
  for (const [, object] of document.context.enumerateIndirectObjects()) {
    if (object instanceof PDFRawStream) parts.push(Buffer.from(decodePDFRawStream(object).decode()).toString("latin1"));
  }
  return parts.join("\n").toUpperCase();
}
const hex = (text: string) => Buffer.from(text, "latin1").toString("hex").toUpperCase();
const hasWatermark = async (bytes: Uint8Array) => (await pdfText(bytes)).includes(hex(WATERMARK));
const pageCount = async (bytes: Uint8Array) => (await PDFDocument.load(bytes)).getPageCount();

const snapshotRows = (quoteId: string) => rows("SELECT * FROM agent_quote_documents WHERE quote_id = ? ORDER BY revision", [quoteId]);

beforeAll(async () => {
  dot = await ensureAgent("dot", "Dot");
  other = await ensureAgent("otro", "Otro agente");
});

describe("owner endpoint", () => {
  it("returns the PDF of the current revision inline, private and not cached", async () => {
    const quote = await newQuote();
    const response = await asOwner({ id: quote.id });
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/pdf");
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(response.headers.get("Content-Disposition")).toBe(`inline; filename="presupuesto-${quote.number}-r1.pdf"`);
    expect(isPdf(response.bytes)).toBe(true);
  });

  it("download=1 serves it as an attachment", async () => {
    const quote = await newQuote();
    const response = await asOwner({ id: quote.id, download: "1" });
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Disposition")).toBe(`attachment; filename="presupuesto-${quote.number}-r1.pdf"`);
  });

  it("denies anyone who is not the configured owner", async () => {
    const quote = await newQuote();
    expect((await getPdf(ownerPdf.GET as Handler, {}, { id: quote.id })).status).toBe(403);
    expect((await getPdf(ownerPdf.GET as Handler, { userId: "someone-else" }, { id: quote.id })).status).toBe(403);
    expect((await getPdf(ownerPdf.GET as Handler, { agentId: dot }, { id: quote.id })).status).toBe(403);
    expect(await snapshotRows(quote.id)).toHaveLength(0);
  });

  it("validates the id and the revision", async () => {
    const quote = await newQuote();
    expect((await asOwner({ id: "not-a-uuid" })).status).toBe(400);
    for (const revision of ["0", "-1", "1.5", "abc"]) expect((await asOwner({ id: quote.id, revision })).status).toBe(400);
    expect((await asOwner({ id: randomUUID() })).status).toBe(404);
    expect((await asOwner({ id: quote.id, revision: "2" })).status).toBe(404);
  });
});

describe("agent endpoint", () => {
  it("serves the agent its own quote", async () => {
    const quote = await newQuote();
    const response = await asAgent({ id: quote.id, download: "1" });
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/pdf");
    expect(response.headers.get("Content-Disposition")).toBe(`attachment; filename="presupuesto-${quote.number}-r1.pdf"`);
    expect(isPdf(response.bytes)).toBe(true);
  });

  it("another agent's quote is a 404 (not a 403) and freezes nothing", async () => {
    const quote = await newQuote(4500, dot);
    expect((await asAgent({ id: quote.id }, other)).status).toBe(404);
    expect(await snapshotRows(quote.id)).toHaveLength(0);
  });

  it("without an agent session it is a 401", async () => {
    const quote = await newQuote();
    expect((await getPdf(agentPdf.GET as Handler, {}, { id: quote.id })).status).toBe(401);
  });
});

describe("frozen documents per revision", () => {
  it("editing the quote after freezing keeps the old revision's document and PDF unchanged", async () => {
    const quote = await newQuote(4500);
    const first = await asOwner({ id: quote.id });
    expect(first.status).toBe(200);

    const edited = await post(quotes.PATCH, dot, { id: quote.id, expectedVersion: quote.version, ...content(7000) }, "PATCH");
    expect(edited.status).toBe(200);
    expect(edited.body.quote).toMatchObject({ revision: 2, totalCents: 7000 });

    const old = await asOwner({ id: quote.id, revision: "1" });
    expect(old.status).toBe(200);
    expect(Buffer.from(old.bytes).equals(Buffer.from(first.bytes))).toBe(true);
    const frozenOld = await freezeQuoteDocument({ allAgents: true }, quote.id, 1);
    expect(frozenOld.ok && frozenOld.document.content.totalCents).toBe(4500);

    const current = await asOwner({ id: quote.id });
    expect(current.headers.get("Content-Disposition")).toContain(`-r2.pdf`);
    const frozenNew = await freezeQuoteDocument({ allAgents: true }, quote.id);
    expect(frozenNew.ok && frozenNew.document.content).toMatchObject({ revision: 2, totalCents: 7000 });

    const stored = await snapshotRows(quote.id);
    expect(stored.map((row) => [Number(row.revision), (JSON.parse(String(row.content)) as QuoteDocumentContent).totalCents])).toEqual([[1, 4500], [2, 7000]]);
  });

  it("a past revision that was never frozen is a 404: history is never rebuilt from current data", async () => {
    const quote = await newQuote(4500);
    expect((await post(quotes.PATCH, dot, { id: quote.id, expectedVersion: quote.version, ...content(5000) }, "PATCH")).status).toBe(200);
    expect((await asOwner({ id: quote.id, revision: "1" })).status).toBe(404);
    expect((await asAgent({ id: quote.id, revision: "1" })).status).toBe(404);
    expect(await snapshotRows(quote.id)).toHaveLength(0);
  });

  it("freezing twice keeps a single document per revision", async () => {
    const quote = await newQuote();
    const [a, b] = await Promise.all([freezeQuoteDocument({ agentId: dot }, quote.id), freezeQuoteDocument({ agentId: dot }, quote.id)]);
    expect(a.ok && b.ok && a.document.id === b.document.id).toBe(true);
    expect(await snapshotRows(quote.id)).toHaveLength(1);
  });

  it("documents are append-only", async () => {
    const quote = await newQuote();
    expect((await asOwner({ id: quote.id })).status).toBe(200);
    const database = await getTurso();
    await expect(database.execute({ sql: "UPDATE agent_quote_documents SET content = '{}' WHERE quote_id = ?", args: [quote.id] })).rejects.toThrow(/append-only/);
    await expect(database.execute({ sql: "DELETE FROM agent_quote_documents WHERE quote_id = ?", args: [quote.id] })).rejects.toThrow(/append-only/);
  });

  it("the printable content excludes ids, evidence and every other internal field", async () => {
    const quote = await newQuote();
    expect((await asAgent({ id: quote.id })).status).toBe(200);
    const [row] = await snapshotRows(quote.id);
    const json = String(row.content);
    for (const secret of [quote.id, quote.opportunityId, dot, "evidence", "Evidence", "opportunity", "status"]) expect(json).not.toContain(secret);
    expect(JSON.parse(json)).toMatchObject({ number: quote.number, revision: 1, client: "Nova Market", preparedBy: "Dot", totalCents: 4500 });
  });
});

describe("freeze on send", () => {
  it("a successful send freezes the sent revision and answers exactly as before", async () => {
    const quote = await newQuote(4500);
    const sent = await post(quoteAction.POST, dot, { id: quote.id, expectedVersion: quote.version, action: "send", channel: "WhatsApp" });
    expect(sent.status).toBe(200);
    expect(Object.keys(sent.body)).toEqual(["quote"]);
    expect(sent.body.quote).toMatchObject({ id: quote.id, status: "sent", revision: 1 });
    const stored = await snapshotRows(quote.id);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ revision: 1, number: quote.number, agent_id: dot });
    expect((JSON.parse(String(stored[0].content)) as QuoteDocumentContent).totalCents).toBe(4500);
  });

  it("a send blocked by the approval guard freezes nothing", async () => {
    const quote = await newQuote(15000);
    const blocked = await post(quoteAction.POST, dot, { id: quote.id, expectedVersion: quote.version, action: "send" });
    expect(blocked.status).toBe(409);
    expect(await snapshotRows(quote.id)).toHaveLength(0);
  });

  it("a stale send (version conflict) freezes nothing", async () => {
    const quote = await newQuote(4500);
    const stale = await post(quoteAction.POST, dot, { id: quote.id, expectedVersion: quote.version + 5, action: "send" });
    expect(stale.status).toBe(409);
    expect(await snapshotRows(quote.id)).toHaveLength(0);
  });
});

describe("environment watermark", () => {
  it("outside verified production every page carries the test watermark", async () => {
    const quote = await newQuote();
    const response = await asOwner({ id: quote.id });
    expect(await hasWatermark(response.bytes)).toBe(true);
    expect((await snapshotRows(quote.id))[0].environment).toBe("development");
  });

  it("in Vercel Preview the document is frozen as preview and watermarked", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    try {
      const quote = await newQuote();
      const response = await asAgent({ id: quote.id });
      expect(await hasWatermark(response.bytes)).toBe(true);
      expect((await snapshotRows(quote.id))[0].environment).toBe("preview");
    } finally {
      vi.stubEnv("VERCEL_ENV", "");
    }
  });

  it("in verified production a production document has no watermark", async () => {
    const quote = await newQuote();
    const response = await inProduction(() => asOwner({ id: quote.id }));
    expect(response.status).toBe(200);
    expect(await hasWatermark(response.bytes)).toBe(false);
    expect((await snapshotRows(quote.id))[0].environment).toBe("production");
  });

  it("a document frozen outside production stays watermarked even when production serves it", async () => {
    const quote = await newQuote();
    expect((await asOwner({ id: quote.id })).status).toBe(200);
    const response = await inProduction(() => asOwner({ id: quote.id }));
    expect(await hasWatermark(response.bytes)).toBe(true);
  });
});

describe("renderQuotePdf", () => {
  const base = (lines: number, extra: Partial<QuoteDocumentContent> = {}): QuoteDocumentContent => ({
    number: "PRE-2026-TESTPDF", revision: 1, issuedAt: "2026-12-20T10:00:00.000Z", issuedLabel: "20 de diciembre de 2026",
    business: { name: "Diseño Creativo", email: "hola@example.com", phone: "+34 600 000 000", website: "" },
    preparedBy: "Vera", client: "Nova Market",
    lines: Array.from({ length: lines }, (_, index) => ({ description: `Concepto ${index + 1}: diseño de pieza «especial» — añadir ñ`, quantity: 2, unitCents: 1500, totalCents: 3000 })),
    subtotalCents: 3000 * lines, discountCents: 0, totalCents: 3000 * lines,
    scope: "Alcance del trabajo.", deliveryDays: 5, revisionsIncluded: 2, conditions: ["Condición de aceptación."], ...extra,
  });

  it("a simple quote fits one page and a 60-line quote paginates", async () => {
    expect(await pageCount(await renderQuotePdf(base(2)))).toBe(1);
    const long = await renderQuotePdf(base(60));
    expect(await pageCount(long)).toBeGreaterThan(1);
    const text = await pdfText(long);
    expect(text).toContain(hex("Página 1 de"));
  });

  it("is deterministic: the same document renders to the same bytes", async () => {
    const document = base(3, { discountCents: 500, totalCents: 8500 });
    const a = await renderQuotePdf(document);
    const b = await renderQuotePdf(document);
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
  });

  it("characters WinAnsi cannot encode (emoji, arrows) are replaced instead of crashing", async () => {
    const document = base(1, { client: "Café 🚀 Ñandú", scope: "Entrega → revisión ✅ «final»\n\tSegunda línea 中文" });
    const bytes = await renderQuotePdf(document);
    expect(isPdf(bytes)).toBe(true);
    expect(await pdfText(bytes)).toContain(hex("Café"));
  });

  it("prints the watermark only when asked", async () => {
    expect(await hasWatermark(await renderQuotePdf(base(1), { watermark: true }))).toBe(true);
    expect(await hasWatermark(await renderQuotePdf(base(1), { watermark: false }))).toBe(false);
  });
});
