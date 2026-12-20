import type { APIRoute } from "astro";
import { randomUUID } from "node:crypto";
import { json, noStore } from "@/lib/api-response";
import { fail, ok, readBody } from "@/lib/server/http";
import { getTurso } from "@/lib/turso";
import { formatEuros } from "@/lib/agents/format";
import { checkQuoteAction } from "@/lib/agents/quotes";
import { isStaleSending, QUOTE_SEND_STATE_LABELS } from "@/lib/agents/quote-send-state";
import { databaseFailure, failCode, isUuid, isVersion, noAgent, notFound, nowIso, requiredText, versionConflict } from "@/lib/server/agents/api";
import { ACTIVITY_EXISTS, activityStatement, type ActivityInput } from "@/lib/server/agents/activity";
import { loadQuotes, loadQuoteSends, rowToQuoteSend } from "@/lib/server/agents/queries";
import { freezeQuoteDocument, needsWatermark, renderQuotePdf } from "@/lib/server/agents/quote-pdf";
import { prepareQuoteSend, quoteSendableCondition, quoteUpdateStatement } from "@/lib/server/agents/quote-send";
import {
  EMAIL_DISABLED_MESSAGE, QUOTE_EMAIL_FROM, quoteEmailContent, selectQuoteEmailProvider, type QuoteEmailResult,
} from "@/lib/server/agents/quote-email";
import { ENVIRONMENT_UNVERIFIED_MESSAGE } from "@/lib/server/environment";
import type { QuoteSendRecord } from "@/types/agents";

export const prerender = false;

const MAX_MESSAGE = 1200;
/** Simple RFC-ish address check: local@domain.tld, no spaces, brackets, quotes or separators (no header injection). */
const EMAIL = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:".]+(\.[^\s@<>()[\]\\,;:".]+)*\.[A-Za-z]{2,}$/;
const isEmail = (value: string) => value.length <= 254 && EMAIL.test(value);

const SIMULATED_NOTE = "Envío simulado: no se ha enviado ningún correo";
const INTERRUPTED = "El envío se interrumpió sin confirmación. Puedes reintentarlo con un nuevo intento.";
const UNREACHABLE = "No se pudo contactar con el proveedor de correo. Inténtalo de nuevo en unos minutos.";
const CHANGED_SIMULATED = "El presupuesto cambió durante el envío simulado. Recarga los datos y vuelve a intentarlo.";
const CHANGED_PROVIDER = "El correo se entregó al proveedor, pero el presupuesto cambió antes de registrarlo. Revisa el estado antes de volver a enviarlo.";

const alreadySent = () => failCode("Esta revisión del presupuesto ya se envió. Para enviarlo de nuevo, modifícalo (nueva revisión).", 409, "already_sent");
const inProgress = () => failCode("Ya hay un envío en curso para esta revisión. Espera unos minutos y recarga.", 409, "send_in_progress");
const keyConflict = () => failCode("Esa clave de envío ya se usó para otro presupuesto. Genera una nueva.", 409, "idempotency_conflict");

const fileName = (number: string, revision: number) => `presupuesto-${number.replace(/[^A-Za-z0-9_-]/g, "") || "documento"}-r${revision}.pdf`;

async function sendById(id: string): Promise<QuoteSendRecord | null> {
  const result = await (await getTurso()).execute({ sql: "SELECT * FROM agent_quote_sends WHERE id = ?", args: [id] });
  return result.rows[0] ? rowToQuoteSend(result.rows[0]) : null;
}

/** Replay of an idempotency key: the original attempt as recorded, never a second send. */
async function replay(agentId: string, quoteId: string, key: string): Promise<Response | null> {
  const result = await (await getTurso()).execute({ sql: "SELECT * FROM agent_quote_sends WHERE idempotency_key = ?", args: [key] });
  const row = result.rows[0];
  if (!row) return null;
  if (String(row.agent_id) !== agentId || String(row.quote_id) !== quoteId) return keyConflict();
  const [quote] = await loadQuotes({ agentId }, { id: quoteId });
  return ok({ quote, send: rowToQuoteSend(row), replayed: true });
}

/**
 * Sends one of the agent's own quotes by e-mail with the PDF of its current revision attached. Same eligibility as
 * the manual record (action `send`, approval guard included) and the same "sent" transition. Preview and local:
 * simulated, nothing leaves the server. Production: disabled until Gabriel configures a provider.
 *
 * Every attempt is recorded as `sending` before calling the provider and finalized afterwards. A `sending` row older
 * than SENDING_STALE_MS (crash or timeout in between) is retired as failed and retryable by the next attempt.
 */
export const POST: APIRoute = async ({ locals, request }) => {
  const agentId = locals.agentId;
  if (!agentId) return noAgent();
  const body = await readBody(request);
  if (!body || !isUuid(body.quoteId)) return fail("Falta el identificador del presupuesto.", 400);
  const quoteId = body.quoteId;
  if (!isVersion(body.expectedVersion)) return fail("Falta la versión del presupuesto.", 400);
  const to = typeof body.to === "string" ? body.to.trim() : "";
  if (!isEmail(to)) return fail("Indica un correo electrónico válido para el cliente.", 400);
  const message = requiredText(body.message, MAX_MESSAGE);
  if (message === null) return fail(`Escribe un mensaje breve y personalizado (máximo ${MAX_MESSAGE} caracteres).`, 400);
  if (!isUuid(body.idempotencyKey)) return fail("Falta idempotencyKey: un UUID nuevo por cada intento de envío.", 400);
  const key = body.idempotencyKey;

  try {
    const replayed = await replay(agentId, quoteId, key);
    if (replayed) return replayed;

    const [quote] = await loadQuotes({ agentId }, { id: quoteId });
    if (!quote) return notFound("El presupuesto");
    const selection = selectQuoteEmailProvider();
    if (selection.mode === "disabled") {
      return selection.reason === "environment_unverified"
        ? failCode(ENVIRONMENT_UNVERIFIED_MESSAGE, 503, "environment_unverified")
        : failCode(EMAIL_DISABLED_MESSAGE, 409, "email_disabled");
    }

    const database = await getTurso();
    const previous = (await database.execute({
      sql: "SELECT * FROM agent_quote_sends WHERE quote_id = ? AND revision = ? ORDER BY created_at, rowid", args: [quote.id, quote.revision],
    })).rows.map(rowToQuoteSend);
    if (previous.some((send) => send.status === "simulated" || send.status === "sent")) return alreadySent();
    const check = checkQuoteAction("send", { status: quote.status, required: quote.approvalRequired, approved: quote.approvalState === "approved" });
    if (!check.ok) return failCode(check.error, 409, check.code);
    if (quote.version !== body.expectedVersion) return versionConflict();
    if (previous.some((send) => send.status === "failed" && !send.retryable)) {
      return failCode("Gabriel debe revisar el intento anterior antes de volver a enviar.", 409, "email_review_required");
    }
    const startedAt = nowIso();
    const stale = previous.filter((send) => isStaleSending(send, Date.parse(startedAt)));
    if (previous.some((send) => send.status === "sending" && !stale.includes(send))) return inProgress();
    const condition = quoteSendableCondition(quote, agentId);
    for (const send of stale) {
      await database.execute({
        sql: `UPDATE agent_quote_sends SET status = 'failed', error = ?, retryable = 1, updated_at = ? WHERE id = ? AND status = 'sending' AND ${condition.sql}`,
        args: [INTERRUPTED, startedAt, send.id, ...condition.args],
      });
    }

    // The exact revision that passed the checks; if it changed meanwhile there is no document for it.
    const frozen = await freezeQuoteDocument({ agentId }, quote.id, quote.revision, condition);
    if (!frozen.ok) return versionConflict();
    const { document } = frozen;
    const pdf = await renderQuotePdf(document.content, { watermark: needsWatermark(document) });
    const { subject, text } = quoteEmailContent({ number: quote.number, message });

    const sendId = randomUUID();
    try {
      const inserted = await database.execute({
        sql: `INSERT INTO agent_quote_sends (id, quote_id, agent_id, revision, document_id, mode, status, recipient, subject, message, provider,
            provider_message_id, error, retryable, idempotency_key, created_at, updated_at)
          SELECT ?, ?, ?, ?, ?, ?, 'sending', ?, ?, ?, ?, '', '', 0, ?, ?, ? WHERE ${condition.sql}`,
        args: [sendId, quote.id, agentId, quote.revision, document.id, selection.mode, to, subject, message, selection.name, key, startedAt, startedAt, ...condition.args],
      });
      // The quote changed or the atomic approval guard refused: nothing was recorded or sent.
      if (inserted.rowsAffected !== 1) return versionConflict();
    } catch (error) {
      if (!(error instanceof Error) || !/UNIQUE/i.test(error.message)) throw error;
      // A concurrent attempt won: the same key (replay) or another attempt of this revision.
      return (await replay(agentId, quote.id, key)) ?? alreadySent();
    }

    let result: QuoteEmailResult;
    try {
      result = await selection.provider.send({
        from: QUOTE_EMAIL_FROM, to, subject, text, idempotencyKey: key,
        attachment: { filename: fileName(document.number, document.revision), content: pdf, contentType: "application/pdf" },
      });
    } catch {
      result = { ok: false, error: UNREACHABLE, retryable: true };
    }

    const finishedAt = nowIso();
    const summary = `${quote.number} · ${formatEuros(quote.totalCents)}`;
    if (!result.ok) {
      const error = (result.error || UNREACHABLE).slice(0, 500);
      const failure = activityStatement({
        agentId, actor: "agent", source: "server", action: "quote.email_failed", entityType: "quote", entityId: quote.id,
        result: QUOTE_SEND_STATE_LABELS.failed, summary: `${summary} · ${error}`,
      }, { onlyIfChanged: true });
      await database.batch([
        { sql: "UPDATE agent_quote_sends SET status = 'failed', error = ?, retryable = ?, updated_at = ? WHERE id = ? AND status = 'sending'", args: [error, result.retryable ? 1 : 0, finishedAt, sendId] },
        failure.statement,
      ], "write");
      return json({ error, code: "email_failed", send: await sendById(sendId) }, { status: 502, headers: noStore });
    }

    // Same "sent" transition as the manual record, with the e-mail activity instead of `quote.sent`.
    const simulated = selection.mode === "simulated";
    const entry: ActivityInput = {
      agentId, actor: "agent", source: "server", action: simulated ? "quote.email_simulated" : "quote.email_sent", entityType: "quote", entityId: quote.id,
      result: QUOTE_SEND_STATE_LABELS[simulated ? "simulated" : "provider_sent"],
      summary: `${summary} · ${simulated ? SIMULATED_NOTE : `Enviado por correo mediante ${selection.name}`}`,
    };
    const pieces = await prepareQuoteSend(quote, agentId, finishedAt);
    const activity = activityStatement(entry, { onlyIfChanged: true });
    const results = await database.batch([
      quoteUpdateStatement(quote, agentId, ["status = ?", "updated_at = ?", "version = version + 1", ...pieces.sets], [check.next, finishedAt, ...pieces.args], pieces.guard),
      activity.statement,
      ...pieces.sideEffects.map((effect) => effect(activity.id)),
      {
        sql: `UPDATE agent_quote_sends SET status = ?, provider_message_id = ?, updated_at = ? WHERE id = ? AND status = 'sending' AND ${ACTIVITY_EXISTS}`,
        args: [simulated ? "simulated" : "sent", result.messageId, finishedAt, sendId, activity.id],
      },
    ], "write");
    if (results[0].rowsAffected !== 1) {
      await database.execute({
        sql: "UPDATE agent_quote_sends SET status = 'failed', error = ?, retryable = ?, updated_at = ? WHERE id = ? AND status = 'sending'",
        args: [simulated ? CHANGED_SIMULATED : CHANGED_PROVIDER, simulated ? 1 : 0, nowIso(), sendId],
      });
      return versionConflict();
    }
    const [updated] = await loadQuotes({ agentId }, { id: quote.id });
    return ok({ quote: updated, send: await sendById(sendId) });
  } catch (error) {
    return databaseFailure(error);
  }
};

/** The agent's own send attempts (oldest first); `?quoteId=` limits them to one of its quotes (another agent's: 404). */
export const GET: APIRoute = async ({ locals, url }) => {
  const agentId = locals.agentId;
  if (!agentId) return noAgent();
  const quoteId = url.searchParams.get("quoteId");
  if (quoteId !== null && !isUuid(quoteId)) return fail("El presupuesto indicado no es válido.", 400);
  try {
    if (quoteId) {
      const owned = await (await getTurso()).execute({ sql: "SELECT 1 FROM agent_quotes WHERE id = ? AND agent_id = ?", args: [quoteId, agentId] });
      if (!owned.rows.length) return notFound("El presupuesto");
    }
    return ok({ sends: await loadQuoteSends({ agentId }, { quoteId: quoteId ?? undefined }) });
  } catch (error) {
    return databaseFailure(error);
  }
};
