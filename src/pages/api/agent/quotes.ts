import type { APIRoute } from "astro";
import { fail, ok, readBody } from "@/lib/server/http";
import { tokenHash } from "@/lib/site-session";
import { getTurso } from "@/lib/turso";
import { formatEuros } from "@/lib/agents/format";
import { engagementQuotes } from "@/lib/agents/engagements";
import { quoteFingerprint, quoteTotals, requiresApproval, reviseQuote, validateQuoteContent } from "@/lib/agents/quotes";
import { databaseFailure, failCode, idInUse, isEnum, isUuid, isVersion, noAgent, notFound, nowIso, readableCode, versionConflict } from "@/lib/server/agents/api";
import { activityStatement } from "@/lib/server/agents/activity";
import { loadOpportunities, loadQuotes, loadSettings } from "@/lib/server/agents/queries";
import { QUOTE_STATUSES, type QuoteStatus } from "@/types/agents";

export const prerender = false;

export const GET: APIRoute = async ({ locals, url }) => {
  const agentId = locals.agentId;
  if (!agentId) return noAgent();
  const status = url.searchParams.get("status");
  const opportunityId = url.searchParams.get("opportunityId");
  if (status && !isEnum(status, QUOTE_STATUSES)) return fail("Filtro de estado no válido.", 400);
  if (opportunityId && !isUuid(opportunityId)) return fail("Filtro de oportunidad no válido.", 400);
  try {
    return ok({ quotes: await loadQuotes({ agentId }, { status: (status as QuoteStatus) || undefined, opportunityId: opportunityId || undefined }) });
  } catch (error) {
    return databaseFailure(error);
  }
};

/** Crea un presupuesto en borrador. El total se recalcula siempre desde los conceptos (nunca se acepta del cliente). */
export const POST: APIRoute = async ({ locals, request }) => {
  const agentId = locals.agentId;
  if (!agentId) return noAgent();
  const body = await readBody(request);
  if (!body || !isUuid(body.id)) return fail("Falta el identificador (UUID) del presupuesto.", 400);
  if (!isUuid(body.opportunityId)) return fail("Indica la oportunidad del presupuesto.", 400);
  const parsed = validateQuoteContent(body);
  if (!parsed.ok) return fail(parsed.error, 400);
  const { content } = parsed;
  const id = body.id;
  try {
    const [opportunity] = await loadOpportunities({ agentId }, { id: body.opportunityId });
    if (!opportunity) return notFound("La oportunidad");
    const totals = quoteTotals(content);
    // Same engagement: the root order and its extensions (S12). The send/accept guard recomputes it atomically.
    const links = [opportunity, ...(await loadOpportunities({ agentId }))];
    const siblings = engagementQuotes({ opportunityId: opportunity.id, agentId }, await loadQuotes({ agentId }), links);
    const settings = await loadSettings(agentId);
    const needsApproval = requiresApproval({ id, totalCents: totals.totalCents }, siblings, settings.approvalThresholdCents);
    const number = readableCode("P");
    const now = nowIso();
    const database = await getTurso();
    const activity = activityStatement({
      agentId, actor: "agent", source: "agent", action: "quote.created", entityType: "quote", entityId: id,
      result: needsApproval ? "Borrador · necesitará aprobación de Gabriel" : "Borrador",
      summary: `${number} · ${opportunity.clientAlias} · ${formatEuros(totals.totalCents)}`,
    }, { onlyIfChanged: true });
    const results = await database.batch([
      {
        sql: `INSERT INTO agent_quotes (id, agent_id, opportunity_id, number, client_name, items, subtotal_cents, discount_cents, total_cents,
            scope, delivery_days, revisions_included, status, revision, content_hash, created_at, updated_at)
          SELECT ?, agent_id, id, ?, client_alias, ?, ?, ?, ?, ?, ?, ?, 'draft', 1, ?, ?, ?
          FROM agent_opportunities WHERE id = ? AND agent_id = ?
          ON CONFLICT(id) DO NOTHING`,
        args: [id, number, JSON.stringify(content.items), totals.subtotalCents, content.discountCents, totals.totalCents, content.scope,
          content.deliveryDays, content.revisionsIncluded, tokenHash(quoteFingerprint(content)), now, now, opportunity.id, agentId],
      },
      activity.statement,
    ], "write");
    const [quote] = await loadQuotes({ agentId }, { id });
    if (!quote) return idInUse();
    return ok({ quote }, results[0].rowsAffected === 1 ? 201 : 200);
  } catch (error) {
    return databaseFailure(error);
  }
};

/**
 * Modifica el contenido. Cualquier cambio relevante (conceptos, descuento, total, alcance, plazo o revisiones)
 * sube la revision, devuelve el presupuesto a borrador e invalida la aprobacion anterior.
 */
export const PATCH: APIRoute = async ({ locals, request }) => {
  const agentId = locals.agentId;
  if (!agentId) return noAgent();
  const body = await readBody(request);
  if (!body || !isUuid(body.id)) return fail("Falta el identificador del presupuesto.", 400);
  if (!isVersion(body.expectedVersion)) return fail("Falta expectedVersion (la versión que estás editando).", 400);
  const parsed = validateQuoteContent(body);
  if (!parsed.ok) return fail(parsed.error, 400);
  try {
    const [current] = await loadQuotes({ agentId }, { id: body.id });
    if (!current) return notFound("El presupuesto");
    if (current.version !== body.expectedVersion) return versionConflict();
    const revised = reviseQuote({ content: current, revision: current.revision, status: current.status }, parsed.content);
    if (!revised.ok) return failCode(revised.error, 409, revised.code);
    if (!revised.changed) return ok({ quote: current });

    const { content } = parsed;
    const totals = quoteTotals(content);
    const voided = current.approvalState === "approved";
    const database = await getTurso();
    const activity = activityStatement({
      agentId, actor: "agent", source: "agent", action: "quote.updated", entityType: "quote", entityId: current.id,
      result: voided ? "Vuelve a borrador · la aprobación anterior deja de valer" : "Vuelve a borrador",
      summary: `${current.number} · revisión ${revised.revision} · ${formatEuros(current.totalCents)} → ${formatEuros(totals.totalCents)}`,
    }, { onlyIfChanged: true });
    const results = await database.batch([
      {
        sql: `UPDATE agent_quotes SET items = ?, subtotal_cents = ?, discount_cents = ?, total_cents = ?, scope = ?, delivery_days = ?,
            revisions_included = ?, status = ?, revision = ?, content_hash = ?, updated_at = ?, version = version + 1
          WHERE id = ? AND agent_id = ? AND version = ?`,
        args: [JSON.stringify(content.items), totals.subtotalCents, content.discountCents, totals.totalCents, content.scope, content.deliveryDays,
          content.revisionsIncluded, revised.status, revised.revision, tokenHash(quoteFingerprint(content)), nowIso(), current.id, agentId, current.version],
      },
      activity.statement,
    ], "write");
    if (results[0].rowsAffected !== 1) return versionConflict();
    const [quote] = await loadQuotes({ agentId }, { id: current.id });
    return ok({ quote });
  } catch (error) {
    return databaseFailure(error);
  }
};
