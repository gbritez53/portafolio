import type { APIRoute } from "astro";
import type { InStatement } from "@libsql/client";
import { fail, ok, readBody } from "@/lib/server/http";
import { getTurso } from "@/lib/turso";
import { formatEuros } from "@/lib/agents/format";
import { checkQuoteAction, type ClientOutcome, type QuoteAction } from "@/lib/agents/quotes";
import {
  databaseFailure, failCode, isEnum, isUuid, isVersion, noAgent, notFound, nowIso, optionalText, optionalUrl, requiredText, versionConflict,
} from "@/lib/server/agents/api";
import { ACTIVITY_EXISTS, activityStatement, type ActivityInput } from "@/lib/server/agents/activity";
import { loadQuotes } from "@/lib/server/agents/queries";
import { agentNames, quoteDocumentContent, quoteDocumentStatement } from "@/lib/server/agents/quote-pdf";
import { currentEnvironment } from "@/lib/server/environment";
import { DEFAULT_APPROVAL_THRESHOLD_CENTS, QUOTE_STATUS_LABELS } from "@/types/agents";

export const prerender = false;

const ACTIONS: QuoteAction[] = ["request_approval", "send", "client_response", "accept", "cancel"];
const OUTCOMES: ClientOutcome[] = ["negotiating", "declined"];

/** Encargo (oportunidad principal) de una oportunidad: su padre si es una ampliacion; si no, ella misma (como engagementRootId). */
const ROOT_OF = (quote: string) =>
  `COALESCE((SELECT COALESCE(o.parent_opportunity_id, o.id) FROM agent_opportunities o WHERE o.id = ${quote}.opportunity_id), ${quote}.opportunity_id)`;

/**
 * Regla de aprobacion repetida en SQL para que el envio y la aceptacion sean atomicos: aunque otro presupuesto
 * del mismo encargo (principal + ampliaciones) se cree o se vincule a la vez, el UPDATE no se aplica si el acumulado
 * alcanza el limite sin aprobacion vigente. Los vinculos se leen en el mismo UPDATE (los actuales).
 */
const APPROVAL_GUARD = `AND (
    agent_quotes.total_cents + (SELECT COALESCE(SUM(s.total_cents), 0) FROM agent_quotes s
      WHERE ${ROOT_OF("s")} = ${ROOT_OF("agent_quotes")} AND s.agent_id = agent_quotes.agent_id
        AND s.id != agent_quotes.id AND s.status NOT IN ('rejected', 'cancelled'))
      < COALESCE((SELECT approval_threshold_cents FROM agent_settings WHERE agent_id = agent_quotes.agent_id), ${DEFAULT_APPROVAL_THRESHOLD_CENTS})
    OR (SELECT a.decision FROM agent_quote_approvals a WHERE a.quote_id = agent_quotes.id AND a.revision = agent_quotes.revision
      ORDER BY a.created_at DESC, a.rowid DESC LIMIT 1) = 'approved'
  )`;

/**
 * Acciones del agente sobre un presupuesto: solicitar aprobacion, registrar envio (contacto), registrar la respuesta
 * del cliente, registrar la aceptacion con evidencia o cancelarlo. No existe ninguna accion para aprobar.
 */
export const POST: APIRoute = async ({ locals, request }) => {
  const agentId = locals.agentId;
  if (!agentId) return noAgent();
  const body = await readBody(request);
  if (!body || !isUuid(body.id)) return fail("Falta el identificador del presupuesto.", 400);
  if (!isVersion(body.expectedVersion)) return fail("Falta expectedVersion (la versión que estás editando).", 400);
  if (!isEnum(body.action, ACTIONS)) return fail("Acción no válida. Usa request_approval, send, client_response, accept o cancel.", 400);
  const action = body.action;

  const note = optionalText(body.note, 2000);
  if (note === null) return fail("La nota no puede superar 2000 caracteres.", 400);
  const channel = optionalText(body.channel, 100);
  if (channel === null) return fail("El canal no puede superar 100 caracteres.", 400);
  let response = "";
  let outcome: ClientOutcome | undefined;
  let evidence = "";
  let evidenceUrl = "";
  if (action === "client_response") {
    const text = requiredText(body.response, 2000);
    if (text === null) return fail("Resume la respuesta del cliente (máximo 2000 caracteres).", 400);
    if (!isEnum(body.outcome, OUTCOMES)) return fail("Indica si el cliente sigue negociando (negotiating) o lo rechaza (declined).", 400);
    response = text;
    outcome = body.outcome;
  }
  if (action === "accept") {
    const text = requiredText(body.evidence, 2000);
    if (text === null) return fail("Describe la evidencia de la aceptación (máximo 2000 caracteres).", 400);
    const link = optionalUrl(body.evidenceUrl);
    if (link === null) return fail("El enlace de la evidencia debe empezar por http:// o https://.", 400);
    evidence = text;
    evidenceUrl = link;
  }

  try {
    const [quote] = await loadQuotes({ agentId }, { id: body.id });
    if (!quote) return notFound("El presupuesto");
    if (quote.version !== body.expectedVersion) return versionConflict();
    const check = checkQuoteAction(action, { status: quote.status, required: quote.approvalRequired, approved: quote.approvalState === "approved" }, outcome);
    if (!check.ok) return failCode(check.error, 409, check.code);

    const now = nowIso();
    const sets: string[] = ["status = ?", "updated_at = ?", "version = version + 1"];
    const args: Array<string | number> = [check.next, now];
    const entry: ActivityInput = {
      agentId, actor: "agent", source: "agent", action: "", entityType: "quote", entityId: quote.id,
      result: QUOTE_STATUS_LABELS[check.next], summary: `${quote.number} · ${formatEuros(quote.totalCents)}`,
    };
    let guard = "";
    // Efecto en la oportunidad: solo si el comando principal se aplico (dejo su fila de actividad).
    const sideEffects: Array<(activityId: string) => InStatement> = [];
    const moveOpportunity = (status: string, from: string[]) => sideEffects.push((activityId) => ({
      sql: `UPDATE agent_opportunities SET status = ?, updated_at = ?, version = version + 1
        WHERE id = ? AND agent_id = ? AND status IN (${from.map(() => "?").join(", ")}) AND ${ACTIVITY_EXISTS}`,
      args: [status, now, quote.opportunityId, agentId, ...from, activityId],
    }));

    switch (action) {
      case "request_approval":
        entry.action = "quote.approval_requested";
        entry.summary += note ? ` · ${note}` : "";
        break;
      case "send":
        entry.action = "quote.sent";
        entry.summary += `${channel ? ` · canal: ${channel}` : ""}${note ? ` · ${note}` : ""}`;
        sets.push("sent_at = ?");
        args.push(now);
        guard = APPROVAL_GUARD;
        moveOpportunity("contacted", ["detected", "analyzed"]);
        {
          // Freeze the printable document of the sent revision (kept if it was already frozen): only if the send applied.
          const content = quoteDocumentContent(quote, await agentNames(agentId), now);
          const environment = currentEnvironment().name;
          sideEffects.push((activityId) => quoteDocumentStatement({ quoteId: quote.id, agentId, content, environment }, { sql: ACTIVITY_EXISTS, args: [activityId] }));
        }
        break;
      case "client_response":
        entry.action = "quote.client_response";
        entry.summary += ` · ${outcome === "declined" ? "El cliente lo rechaza" : "Sigue en negociación"}`;
        entry.evidenceText = response;
        sets.push("client_response = ?");
        args.push(response);
        if (outcome === "negotiating") {
          moveOpportunity("negotiating", ["detected", "analyzed", "contacted"]);
        }
        break;
      case "accept":
        entry.action = "quote.accepted";
        entry.evidenceText = evidence;
        entry.evidenceUrl = evidenceUrl;
        sets.push("accepted_at = ?", "acceptance_evidence = ?", "acceptance_evidence_url = ?");
        args.push(now, evidence, evidenceUrl);
        guard = APPROVAL_GUARD;
        moveOpportunity("converted", ["detected", "analyzed", "contacted", "negotiating", "discarded"]);
        break;
      case "cancel":
        entry.action = "quote.cancelled";
        entry.summary += note ? ` · ${note}` : "";
        break;
    }

    const activity = activityStatement(entry, { onlyIfChanged: true });
    const database = await getTurso();
    const results = await database.batch([
      { sql: `UPDATE agent_quotes SET ${sets.join(", ")} WHERE id = ? AND agent_id = ? AND version = ? ${guard}`, args: [...args, quote.id, agentId, quote.version] },
      activity.statement,
      ...sideEffects.map((effect) => effect(activity.id)),
    ], "write");
    if (results[0].rowsAffected !== 1) return versionConflict();
    const [updated] = await loadQuotes({ agentId }, { id: quote.id });
    return ok({ quote: updated });
  } catch (error) {
    return databaseFailure(error);
  }
};
