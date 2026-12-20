// Quote PDFs: one frozen printable document per quote revision (agent_quote_documents) rendered with pdf-lib.
// A document is frozen the first time its current revision is viewed or when the agent records the send; a past
// revision without a document is never rebuilt from the current row (that would rewrite history). Rendering is
// deterministic: the same document always gives the same bytes. Outside verified production every page carries
// the test watermark.
import { createHash, randomUUID } from "node:crypto";
import type { InStatement } from "@libsql/client";
import { degrees, PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage, type RGB } from "pdf-lib";
import logoSvg from "../../../../public/logo-negro.svg?raw";
import { site } from "@/config/site";
import { formatEuros } from "@/lib/agents/format";
import { buildQuoteDocument, businessFromSite, daysLabel, type QuoteDocumentContent, type QuoteDocumentSource } from "@/lib/agents/quote-document";
import { fail } from "@/lib/server/http";
import { databaseFailure, failCode, isUuid } from "@/lib/server/agents/api";
import { currentEnvironment } from "@/lib/server/environment";
import { rowToQuoteBase } from "@/lib/server/agents/rows";
import type { AgentScope } from "@/lib/server/agents/queries";
import { getTurso } from "@/lib/turso";
import { agentLabel } from "@/types/agents";

export const TEST_WATERMARK = "DOCUMENTO DE PRUEBA — SIN VALIDEZ COMERCIAL";

export interface QuoteDocumentSnapshot {
  id: string;
  quoteId: string;
  agentId: string;
  revision: number;
  number: string;
  content: QuoteDocumentContent;
  contentHash: string;
  environment: string;
  createdAt: string;
}

export type FreezeResult = { ok: true; document: QuoteDocumentSnapshot } | { ok: false; reason: "quote_not_found" | "revision_not_found" };

// ---------------------------------------------------------------------------------------------------------------
// Snapshots

/** Printable content of a quote at its current revision, with the business data and the agent's commercial name. */
export function quoteDocumentContent(quote: QuoteDocumentSource, agent: { displayName: string; commercialName: string }, issuedAt: string): QuoteDocumentContent {
  return buildQuoteDocument({ quote, business: businessFromSite(site), preparedBy: agentLabel(agent), issuedAt });
}

/** Display and commercial name of an agent, to print who prepared the quote. */
export async function agentNames(agentId: string): Promise<{ displayName: string; commercialName: string }> {
  const result = await (await getTurso()).execute({ sql: "SELECT display_name, commercial_name FROM agents WHERE id = ?", args: [agentId] });
  const row = result.rows[0];
  return { displayName: String(row?.display_name ?? ""), commercialName: String(row?.commercial_name ?? "") };
}

/**
 * INSERT of a frozen document, race-safe: a second freeze of the same revision does nothing. `condition` (SQL plus
 * args) lets a command freeze only if its main statement applied (e.g. ACTIVITY_EXISTS in the send batch).
 */
export function quoteDocumentStatement(
  input: { quoteId: string; agentId: string; content: QuoteDocumentContent; environment: string },
  condition?: { sql: string; args: Array<string | number> },
): InStatement {
  const json = JSON.stringify(input.content);
  const values = [randomUUID(), input.quoteId, input.agentId, input.content.revision, input.content.number, json,
    createHash("sha256").update(json).digest("hex"), input.environment, input.content.issuedAt];
  const columns = "id, quote_id, agent_id, revision, number, content, content_hash, environment, created_at";
  return condition
    ? { sql: `INSERT INTO agent_quote_documents (${columns}) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${condition.sql} ON CONFLICT (quote_id, revision) DO NOTHING`, args: [...values, ...condition.args] }
    : { sql: `INSERT INTO agent_quote_documents (${columns}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (quote_id, revision) DO NOTHING`, args: values };
}

function rowToSnapshot(row: Record<string, unknown>): QuoteDocumentSnapshot {
  return {
    id: String(row.id),
    quoteId: String(row.quote_id),
    agentId: String(row.agent_id),
    revision: Number(row.revision),
    number: String(row.number),
    content: JSON.parse(String(row.content)) as QuoteDocumentContent,
    contentHash: String(row.content_hash),
    environment: String(row.environment),
    createdAt: String(row.created_at),
  };
}

/**
 * The frozen document of a revision (default: the current one). The current revision is frozen on demand from the
 * row; a past revision is served only if it was frozen at the time. `scope` limits an agent to its own quotes.
 */
export async function freezeQuoteDocument(
  scope: AgentScope, quoteId: string, revision?: number, condition?: Parameters<typeof quoteDocumentStatement>[1],
): Promise<FreezeResult> {
  const database = await getTurso();
  const owned = "agentId" in scope ? { sql: " AND q.agent_id = ?", args: [scope.agentId] } : { sql: "", args: [] };
  const quoteRows = await database.execute({
    sql: `SELECT q.*, a.display_name, a.commercial_name FROM agent_quotes q JOIN agents a ON a.id = q.agent_id WHERE q.id = ?${owned.sql}`,
    args: [quoteId, ...owned.args],
  });
  const row = quoteRows.rows[0];
  if (!row) return { ok: false, reason: "quote_not_found" };
  const quote = rowToQuoteBase(row);
  const wanted = revision ?? quote.revision;
  if (wanted > quote.revision) return { ok: false, reason: "revision_not_found" };

  const read = async () => {
    const result = await database.execute({ sql: "SELECT * FROM agent_quote_documents WHERE quote_id = ? AND revision = ?", args: [quote.id, wanted] });
    return result.rows[0] ? rowToSnapshot(result.rows[0]) : null;
  };
  const existing = await read();
  if (existing) return { ok: true, document: existing };
  if (wanted !== quote.revision) return { ok: false, reason: "revision_not_found" };

  const content = quoteDocumentContent(quote, { displayName: String(row.display_name ?? ""), commercialName: String(row.commercial_name ?? "") }, new Date().toISOString());
  await database.execute(quoteDocumentStatement({ quoteId: quote.id, agentId: quote.agentId, content, environment: currentEnvironment().name }, condition));
  const frozen = await read();
  return frozen ? { ok: true, document: frozen } : { ok: false, reason: "revision_not_found" };
}

// ---------------------------------------------------------------------------------------------------------------
// Rendering

const color = (hex: string): RGB => rgb(parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255);
const INK = color("#171917");
const LIME = color("#c9f568");
const LILAC = color("#cdbbff");
const MUTED = color("#5f635f");
const RULE = color("#e2e3df");
const WHITE = rgb(1, 1, 1);
const WATERMARK_RED = color("#c62828");

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const MARGIN = 48;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;
const CONTENT_TOP = PAGE_HEIGHT - 48;
const CONTENT_BOTTOM = 66;

/** Logo glyph box inside the SVG viewBox (no transforms, all paths filled in black). */
const LOGO_BOX = { x: 210.19, y: 359.57, width: 720.03, height: 421.22 };
const LOGO_PATHS = [...logoSvg.matchAll(/\sd="([^"]+)"/g)].map((match) => match[1]);

/** Replacement for common characters WinAnsi (standard Helvetica) cannot encode. */
const REPLACEMENTS: Record<string, string> = { "→": "->", "←": "<-", "⇒": "=>", "≤": "<=", "≥": ">=", "−": "-", "‐": "-", "‑": "-", "\u202f": " ", "\u2009": " ", "\t": " " };
const DROPPED = /[\p{Extended_Pictographic}\p{M}\u200d\ufe0e\ufe0f]/u;

/** Text the standard fonts can draw: unsupported characters are replaced, decomposed or dropped, never thrown. */
function winAnsi(text: string, charset: Set<number>): string {
  let out = "";
  for (const char of text.normalize("NFC")) {
    const code = char.codePointAt(0)!;
    if (char === "\n" || charset.has(code)) out += char;
    else if (REPLACEMENTS[char] !== undefined) out += REPLACEMENTS[char];
    else {
      const base = [...char.normalize("NFD")].filter((part) => charset.has(part.codePointAt(0)!)).join("");
      if (base) out += base;
      else if (!DROPPED.test(char)) out += "?";
    }
  }
  return out.replace(/[^\S\n]{2,}/g, " ");
}

/** Wraps text to a width; explicit line breaks are kept and words longer than the width are split. */
function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.trim().split(" ").filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= width) { line = candidate; continue; }
      if (line) lines.push(line);
      line = "";
      let rest = word;
      while (font.widthOfTextAtSize(rest, size) > width) {
        let cut = rest.length - 1;
        while (cut > 1 && font.widthOfTextAtSize(rest.slice(0, cut), size) > width) cut--;
        lines.push(rest.slice(0, cut));
        rest = rest.slice(cut);
      }
      line = rest;
    }
    lines.push(line);
  }
  return lines;
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/**
 * A4 PDF of a frozen document. `watermark` defaults to true (the safe side): callers pass false only for a
 * production document served by verified production.
 */
export async function renderQuotePdf(content: QuoteDocumentContent, options: { watermark?: boolean } = {}): Promise<Uint8Array> {
  const watermark = options.watermark ?? true;
  const pdf = await PDFDocument.create({ updateMetadata: false });
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const charset = new Set(regular.getCharacterSet());
  const safe = (text: string) => winAnsi(text, charset);

  const issued = new Date(content.issuedAt);
  pdf.setTitle(safe(`Presupuesto ${content.number} · Revisión ${content.revision}`));
  pdf.setAuthor(safe(content.business.name));
  pdf.setSubject(watermark ? TEST_WATERMARK : `Presupuesto para ${content.client}`);
  pdf.setCreator(`${site.name} · Agentes`);
  pdf.setProducer(site.name);
  pdf.setLanguage("es-ES");
  pdf.setCreationDate(issued);
  pdf.setModificationDate(issued);

  const docLabel = safe(`Presupuesto ${content.number} · Revisión ${content.revision}`);
  let page: PDFPage = pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  let y = CONTENT_TOP;

  const text = (value: string, x: number, at: number, size: number, font = regular, fill = INK) => page.drawText(value, { x, y: at, size, font, color: fill });
  const textRight = (value: string, right: number, at: number, size: number, font = regular, fill = INK) =>
    text(value, right - font.widthOfTextAtSize(value, size), at, size, font, fill);
  const rule = (at: number, fill = RULE, thickness = 0.75) =>
    page.drawLine({ start: { x: MARGIN, y: at }, end: { x: MARGIN + CONTENT_WIDTH, y: at }, thickness, color: fill });

  /** Continuation pages repeat a small heading (and the table header when a table is open). */
  let onNewPage: (() => void) | null = null;
  const newPage = () => {
    page = pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    y = CONTENT_TOP;
    text(docLabel, MARGIN, y - 8, 8.5, bold, MUTED);
    y -= 26;
    onNewPage?.();
  };
  const ensure = (height: number) => { if (y - height < CONTENT_BOTTOM) newPage(); };

  // Header: logo, title, number, revision and date.
  const logoWidth = 96;
  const scale = logoWidth / LOGO_BOX.width;
  for (const path of LOGO_PATHS) page.drawSvgPath(path, { x: MARGIN - LOGO_BOX.x * scale, y: y + LOGO_BOX.y * scale, scale, color: INK });
  const right = MARGIN + CONTENT_WIDTH;
  textRight("Presupuesto", right, y - 22, 26, bold);
  textRight(safe(`Nº ${content.number}  ·  Revisión ${content.revision}`), right, y - 40, 9.5, regular, MUTED);
  textRight(safe(`Fecha: ${content.issuedLabel}`), right, y - 54, 9.5, regular, MUTED);
  y -= LOGO_BOX.height * scale + 22;
  rule(y, INK, 1.25);
  y -= 22;

  // Parties and highlighted total.
  const label = (value: string, x: number, at: number) => text(value.toUpperCase(), x, at, 7.5, bold, MUTED);
  const blockTop = y;
  label("Cliente", MARGIN, blockTop);
  let clientY = blockTop - 16;
  for (const line of wrap(safe(content.client), bold, 12.5, 170)) { text(line, MARGIN, clientY, 12.5, bold); clientY -= 15; }

  const issuerX = MARGIN + 190;
  label("Emitido por", issuerX, blockTop);
  let issuerY = blockTop - 15;
  const issuerLines: Array<[string, PDFFont, number, RGB]> = [
    [content.business.name, bold, 10.5, INK],
    [content.business.email, regular, 9, INK],
    [`WhatsApp ${content.business.phone}`, regular, 9, INK],
    ...(content.business.website ? [[content.business.website, regular, 9, INK] as [string, PDFFont, number, RGB]] : []),
    [`Preparado por ${content.preparedBy}`, regular, 9, MUTED],
  ];
  for (const [value, font, size, fill] of issuerLines) {
    for (const line of wrap(safe(value), font, size, 150)) { text(line, issuerX, issuerY, size, font, fill); issuerY -= size + 4; }
  }

  const cardWidth = 150;
  const cardX = right - cardWidth;
  page.drawRectangle({ x: cardX, y: blockTop - 52, width: cardWidth, height: 64, color: LIME });
  text("IMPORTE TOTAL", cardX + 12, blockTop - 4, 7.5, bold);
  const totalLabel = safe(formatEuros(content.totalCents));
  const totalSize = Math.min(22, (cardWidth - 24) / (bold.widthOfTextAtSize(totalLabel, 1) || 1));
  text(totalLabel, cardX + 12, blockTop - 36, totalSize, bold);
  y = Math.min(clientY, issuerY, blockTop - 52) - 26;

  // Lines table with a header repeated on every page it spans.
  const qtyRight = right - 178;
  const unitRight = right - 90;
  const descWidth = qtyRight - 46 - (MARGIN + 8);
  const tableHeader = () => {
    page.drawRectangle({ x: MARGIN, y: y - 20, width: CONTENT_WIDTH, height: 20, color: INK });
    text("Concepto", MARGIN + 8, y - 13.5, 8.5, bold, WHITE);
    textRight("Cant.", qtyRight, y - 13.5, 8.5, bold, WHITE);
    textRight("Precio unit.", unitRight, y - 13.5, 8.5, bold, WHITE);
    textRight("Importe", right - 8, y - 13.5, 8.5, bold, WHITE);
    y -= 20;
  };
  ensure(60);
  tableHeader();
  onNewPage = tableHeader;
  for (const line of content.lines) {
    const description = wrap(safe(line.description), regular, 9.5, descWidth);
    const height = description.length * 12.5 + 12;
    ensure(height);
    let lineY = y - 15;
    for (const part of description) { text(part, MARGIN + 8, lineY, 9.5); lineY -= 12.5; }
    textRight(String(line.quantity), qtyRight, y - 15, 9.5);
    textRight(safe(formatEuros(line.unitCents)), unitRight, y - 15, 9.5);
    textRight(safe(formatEuros(line.totalCents)), right - 8, y - 15, 9.5, bold);
    y -= height;
    rule(y);
  }
  onNewPage = null;

  // Totals: subtotal and discount only when there is a discount; the total always, highlighted.
  const totalsX = right - 230;
  const totalsHeight = (content.discountCents > 0 ? 40 : 0) + 46;
  ensure(totalsHeight + 10);
  y -= 10;
  if (content.discountCents > 0) {
    text("Subtotal", totalsX + 12, y - 12, 9.5, regular, MUTED);
    textRight(safe(formatEuros(content.subtotalCents)), right - 12, y - 12, 9.5);
    text("Descuento", totalsX + 12, y - 30, 9.5, regular, MUTED);
    textRight(safe(`– ${formatEuros(content.discountCents)}`), right - 12, y - 30, 9.5);
    y -= 40;
  }
  page.drawRectangle({ x: totalsX, y: y - 36, width: 230, height: 36, color: LIME });
  text("Total", totalsX + 12, y - 23, 11, bold);
  textRight(totalLabel, right - 12, y - 24, 16, bold);
  y -= 36 + 30;

  // Sections: scope, terms, conditions and contact.
  const heading = (value: string) => {
    ensure(40);
    page.drawRectangle({ x: MARGIN, y: y - 12, width: 3, height: 13, color: LILAC });
    text(value, MARGIN + 10, y - 10.5, 11, bold);
    y -= 26;
  };
  const paragraph = (value: string, options: { size?: number; indent?: number; fill?: RGB; bullet?: boolean } = {}) => {
    const size = options.size ?? 9.5;
    const indent = options.indent ?? 0;
    const lines = wrap(safe(value), regular, size, CONTENT_WIDTH - indent);
    lines.forEach((line, index) => {
      ensure(size + 5);
      if (options.bullet && index === 0) page.drawCircle({ x: MARGIN + 3, y: y - size * 0.68, size: 1.6, color: INK });
      text(line, MARGIN + indent, y - size, size, regular, options.fill ?? INK);
      y -= size + 4.5;
    });
  };

  heading("Alcance del trabajo");
  paragraph(content.scope);
  y -= 16;

  heading("Plazo y revisiones");
  paragraph(`Plazo de entrega: ${daysLabel(content.deliveryDays)}.`);
  paragraph(`Revisiones incluidas: ${plural(content.revisionsIncluded, "revisión", "revisiones")}.`);
  y -= 16;

  heading("Condiciones de aceptación");
  for (const condition of content.conditions) { paragraph(condition, { indent: 12, bullet: true }); y -= 3; }
  y -= 13;

  heading("Contacto");
  const contact = [content.business.email, `WhatsApp ${content.business.phone}`, content.business.website].filter(Boolean).join("  ·  ");
  paragraph(`Para cualquier consulta sobre este presupuesto: ${contact}.`);

  // Footer, page numbers and the test watermark on every page.
  const pages = pdf.getPages();
  pages.forEach((current, index) => {
    page = current;
    rule(46);
    text(safe(`${content.business.name}  ·  ${content.number}  ·  Revisión ${content.revision}`), MARGIN, 32, 7.5, regular, MUTED);
    textRight(`Página ${index + 1} de ${pages.length}`, right, 32, 7.5, regular, MUTED);
    if (!watermark) return;
    current.drawRectangle({ x: 0, y: PAGE_HEIGHT - 20, width: PAGE_WIDTH, height: 20, color: LILAC });
    const bannerWidth = bold.widthOfTextAtSize(TEST_WATERMARK, 8);
    text(TEST_WATERMARK, (PAGE_WIDTH - bannerWidth) / 2, PAGE_HEIGHT - 13.5, 8, bold);
    // Diagonal mark sized to stay inside the page, centred on it.
    const angle = (35 * Math.PI) / 180;
    const size = 540 / bold.widthOfTextAtSize(TEST_WATERMARK, 1);
    const width = bold.widthOfTextAtSize(TEST_WATERMARK, size);
    current.drawText(TEST_WATERMARK, {
      x: PAGE_WIDTH / 2 - (width / 2) * Math.cos(angle) + (size / 3) * Math.sin(angle),
      y: PAGE_HEIGHT / 2 - (width / 2) * Math.sin(angle) - (size / 3) * Math.cos(angle),
      size, font: bold, color: WATERMARK_RED, opacity: 0.16, rotate: degrees((angle * 180) / Math.PI),
    });
  });

  return pdf.save({ useObjectStreams: false });
}

// ---------------------------------------------------------------------------------------------------------------
// HTTP

/** Watermark unless both the document was frozen in production and this server is verified production. */
export const needsWatermark = (document: Pick<QuoteDocumentSnapshot, "environment">) =>
  document.environment !== "production" || currentEnvironment().name !== "production";

const fileName = (number: string, revision: number) => `presupuesto-${number.replace(/[^A-Za-z0-9_-]/g, "") || "documento"}-r${revision}.pdf`;

/**
 * Shared GET of both endpoints: `?id=` (UUID), optional `?revision=` (positive integer, default current) and
 * `?download=1` (attachment instead of inline). `notFound` is the caller's 404 for a missing or foreign quote (agent
 * and owner word it differently); a revision that was never frozen is its own 404.
 */
export async function quotePdfResponse(scope: AgentScope, url: URL, notFound: () => Response): Promise<Response> {
  const id = url.searchParams.get("id");
  if (!isUuid(id)) return fail("Falta el identificador del presupuesto.", 400);
  const rawRevision = url.searchParams.get("revision");
  let revision: number | undefined;
  if (rawRevision !== null && rawRevision !== "") {
    if (!/^[1-9]\d{0,5}$/.test(rawRevision)) return fail("La revisión debe ser un número entero positivo.", 400);
    revision = Number(rawRevision);
  }
  try {
    const frozen = await freezeQuoteDocument(scope, id, revision);
    if (!frozen.ok && frozen.reason === "quote_not_found") return notFound();
    if (!frozen.ok) return failCode("Esa revisión del presupuesto no tiene un documento guardado.", 404, "revision_not_found");
    const { document } = frozen;
    const bytes = await renderQuotePdf(document.content, { watermark: needsWatermark(document) });
    const disposition = url.searchParams.get("download") === "1" ? "attachment" : "inline";
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${disposition}; filename="${fileName(document.number, document.revision)}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return databaseFailure(error);
  }
}
