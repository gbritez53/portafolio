import type { APIRoute } from "astro";
import { fail, ok, readBody } from "@/lib/server/http";
import { getTurso } from "@/lib/turso";
import {
  databaseFailure, failCode, idInUse, isCents, isDateOnly, isEnum, isUuid, isVersion, noAgent, notFound, nowIso, optionalText,
  optionalUrl, requiredText, versionConflict,
} from "@/lib/server/agents/api";
import { activityStatement } from "@/lib/server/agents/activity";
import { engagementLabel, resolveParentLink } from "@/lib/agents/engagements";
import { loadLinkCandidates, loadOpportunities, PARENT_LINK_GUARD } from "@/lib/server/agents/queries";
import { deleteOpportunity } from "@/lib/server/agents/opportunity-delete";
import { OPPORTUNITY_STATUS_LABELS, OPPORTUNITY_STATUSES, type Level, type Opportunity, type OpportunityOrigin, type OpportunityStatus } from "@/types/agents";

export const prerender = false;

const LEVELS: Level[] = ["low", "medium", "high"];
const ORIGINS: OpportunityOrigin[] = ["found", "inbound"];
/** "Convertida" solo la fija el servidor al registrar una aceptacion. */
const AGENT_STATUSES = OPPORTUNITY_STATUSES.filter((status) => status !== "converted");

type Fields = Pick<Opportunity, "origin" | "clientAlias" | "channel" | "url" | "description" | "service" | "estimatedCents" | "difficulty" | "priority" | "status" | "notes" | "nextFollowUp">;

/** Valida los campos presentes en el cuerpo y los combina con los actuales (o con los valores por defecto). */
function parseFields(body: Record<string, unknown>, base: Fields): Fields | string {
  const has = (key: string) => key in body && body[key] !== undefined;
  const next = { ...base };
  if (has("clientAlias")) {
    const value = requiredText(body.clientAlias, 200);
    if (value === null) return "Escribe el nombre o alias del posible cliente (máximo 200 caracteres).";
    next.clientAlias = value;
  }
  if (has("origin")) {
    if (!isEnum(body.origin, ORIGINS)) return "El origen debe ser «found» o «inbound».";
    next.origin = body.origin;
  }
  const texts: Array<[keyof Fields & ("channel" | "description" | "service" | "notes"), number, string]> = [
    ["channel", 100, "El canal no puede superar 100 caracteres."],
    ["description", 4000, "La descripción no puede superar 4000 caracteres."],
    ["service", 300, "El servicio no puede superar 300 caracteres."],
    ["notes", 4000, "Las notas no pueden superar 4000 caracteres."],
  ];
  for (const [key, max, message] of texts) {
    if (!has(key)) continue;
    const value = optionalText(body[key], max);
    if (value === null) return message;
    next[key] = value;
  }
  if (has("url")) {
    const value = optionalUrl(body.url);
    if (value === null) return "La URL de la oportunidad debe empezar por http:// o https://.";
    next.url = value;
  }
  if ("estimatedCents" in body) {
    if (body.estimatedCents !== null && !isCents(body.estimatedCents)) return "El presupuesto estimado debe expresarse en céntimos enteros.";
    next.estimatedCents = (body.estimatedCents as number | null) ?? null;
  }
  for (const key of ["difficulty", "priority"] as const) {
    if (!has(key)) continue;
    if (!isEnum(body[key], LEVELS)) return `${key === "difficulty" ? "La dificultad" : "La prioridad"} debe ser low, medium o high.`;
    next[key] = body[key] as Level;
  }
  if (has("status")) {
    if (!isEnum(body.status, AGENT_STATUSES)) return "Estado no válido. «Convertida» se asigna al registrar la aceptación de un presupuesto.";
    next.status = body.status;
  }
  if ("nextFollowUp" in body) {
    if (body.nextFollowUp !== null && !isDateOnly(body.nextFollowUp)) return "El próximo seguimiento debe ser una fecha AAAA-MM-DD.";
    next.nextFollowUp = (body.nextFollowUp as string | null) ?? null;
  }
  return next;
}

type LinkResult = { ok: true; parentId: string | null; label: string } | { ok: false; response: Response };

/**
 * `parentOpportunityId` requested for `childId` (null or a UUID of the same agent): the root to store, flattened, and
 * how to name it in the activity. Errors follow this file (400 invalid value, 404 unknown/other agent's, 409 chain).
 */
async function resolveLink(agentId: string, childId: string, requested: unknown): Promise<LinkResult> {
  if (requested !== null && !isUuid(requested)) return { ok: false, response: fail("La oportunidad principal no es válida (UUID o null).", 400) };
  if (requested === null) return { ok: true, parentId: null, label: "" };
  const candidates = await loadLinkCandidates(agentId, childId, requested);
  const link = resolveParentLink({ childId, requestedParentId: requested, opportunities: candidates });
  if (!link.ok) return { ok: false, response: link.status === 404 ? notFound("La oportunidad principal") : failCode(link.error, link.status, link.code) };
  const root = candidates.find((row) => row.id === link.parentId) ?? (await loadOpportunities({ agentId }, { id: link.parentId ?? "" }))[0];
  return { ok: true, parentId: link.parentId, label: root ? engagementLabel(root) : "otro encargo" };
}

export const GET: APIRoute = async ({ locals, url }) => {
  const agentId = locals.agentId;
  if (!agentId) return noAgent();
  const status = url.searchParams.get("status");
  if (status && !isEnum(status, OPPORTUNITY_STATUSES)) return fail("Filtro de estado no válido.", 400);
  try {
    return ok({ opportunities: await loadOpportunities({ agentId }, { status: (status as OpportunityStatus) || undefined }) });
  } catch (error) {
    return databaseFailure(error);
  }
};

export const POST: APIRoute = async ({ locals, request }) => {
  const agentId = locals.agentId;
  if (!agentId) return noAgent();
  const body = await readBody(request);
  if (!body || !isUuid(body.id)) return fail("Falta el identificador (UUID) de la oportunidad.", 400);
  if (body.clientAlias === undefined) return fail("Escribe el nombre o alias del posible cliente (máximo 200 caracteres).", 400);
  const defaults: Fields = {
    origin: "found", clientAlias: "", channel: "", url: "", description: "", service: "", estimatedCents: null,
    difficulty: "medium", priority: "medium", status: "detected", notes: "", nextFollowUp: null,
  };
  const fields = parseFields(body, defaults);
  if (typeof fields === "string") return fail(fields, 400);
  const id = body.id;
  const now = nowIso();
  try {
    // Optional explicit extension of an existing order of this agent (never inferred from the client name).
    const link = body.parentOpportunityId === undefined ? { ok: true as const, parentId: null, label: "" } : await resolveLink(agentId, id, body.parentOpportunityId);
    if (!link.ok) return link.response;
    const database = await getTurso();
    const activity = activityStatement({
      agentId, actor: "agent", source: "agent", action: "opportunity.created", entityType: "opportunity", entityId: id,
      result: OPPORTUNITY_STATUS_LABELS[fields.status],
      summary: `${fields.clientAlias}${fields.service ? ` · ${fields.service}` : ""}${link.parentId ? ` · Registrada como ampliación de ${link.label}` : ""}`,
      evidenceUrl: fields.url,
    }, { onlyIfChanged: true });
    const results = await database.batch([
      {
        sql: `INSERT INTO agent_opportunities (id, agent_id, origin, detected_at, client_alias, channel, url, description, service,
            estimated_cents, difficulty, priority, status, notes, next_follow_up, parent_opportunity_id, created_at, updated_at)
          SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${PARENT_LINK_GUARD} ON CONFLICT(id) DO NOTHING`,
        args: [id, agentId, fields.origin, now, fields.clientAlias, fields.channel, fields.url, fields.description, fields.service,
          fields.estimatedCents, fields.difficulty, fields.priority, fields.status, fields.notes, fields.nextFollowUp, link.parentId, now, now,
          link.parentId, link.parentId, agentId, id],
      },
      activity.statement,
    ], "write");
    const [opportunity] = await loadOpportunities({ agentId }, { id });
    if (!opportunity) {
      // The parent changed between the check and the insert (it became an extension): nothing was written.
      const taken = await database.execute({ sql: "SELECT 1 FROM agent_opportunities WHERE id = ?", args: [id] });
      return taken.rows.length || !link.parentId ? idInUse() : versionConflict();
    }
    return ok({ opportunity }, results[0].rowsAffected === 1 ? 201 : 200);
  } catch (error) {
    return databaseFailure(error);
  }
};

export const PATCH: APIRoute = async ({ locals, request }) => {
  const agentId = locals.agentId;
  if (!agentId) return noAgent();
  const body = await readBody(request);
  if (!body || !isUuid(body.id)) return fail("Falta el identificador de la oportunidad.", 400);
  if (!isVersion(body.expectedVersion)) return fail("Falta expectedVersion (la versión que estás editando).", 400);
  try {
    const [current] = await loadOpportunities({ agentId }, { id: body.id });
    if (!current) return notFound("La oportunidad");
    if (current.version !== body.expectedVersion) return versionConflict();
    const fields = parseFields(body, current);
    if (typeof fields === "string") return fail(fields, 400);
    if (current.status === "converted" && fields.status !== "converted") {
      return failCode("Una oportunidad convertida no puede cambiar de estado.", 409, "invalid_state");
    }
    // The agent may link an independent order once; changing or clearing a link is Gabriel's decision (it lowers the
    // accumulated amount of an engagement and could skip his approval).
    const previousParent = current.parentOpportunityId ?? null;
    let parentId = previousParent;
    let linkSummary = "";
    if (body.parentOpportunityId !== undefined) {
      const link = await resolveLink(agentId, current.id, body.parentOpportunityId);
      if (!link.ok) return link.response;
      if (link.parentId !== previousParent) {
        if (previousParent !== null) return failCode("Solo Gabriel puede cambiar o quitar la relación de ampliación de un encargo.", 403, "owner_only");
        parentId = link.parentId;
        linkSummary = `Registrada como ampliación de ${link.label}`;
      }
    }
    const newLink = parentId !== previousParent ? parentId : null;
    const database = await getTurso();
    const statusChanged = fields.status !== current.status;
    const statusSummary = statusChanged ? `${OPPORTUNITY_STATUS_LABELS[current.status]} → ${OPPORTUNITY_STATUS_LABELS[fields.status]}` : "";
    const activity = activityStatement({
      agentId, actor: "agent", source: "agent", action: "opportunity.updated", entityType: "opportunity", entityId: current.id,
      result: OPPORTUNITY_STATUS_LABELS[fields.status],
      summary: [statusSummary, linkSummary].filter(Boolean).join(" · ") || "Datos actualizados",
    }, { onlyIfChanged: true });
    const results = await database.batch([
      {
        sql: `UPDATE agent_opportunities SET origin = ?, client_alias = ?, channel = ?, url = ?, description = ?, service = ?,
            estimated_cents = ?, difficulty = ?, priority = ?, status = ?, notes = ?, next_follow_up = ?, parent_opportunity_id = ?,
            updated_at = ?, version = version + 1
          WHERE id = ? AND agent_id = ? AND version = ? AND ${PARENT_LINK_GUARD}`,
        args: [fields.origin, fields.clientAlias, fields.channel, fields.url, fields.description, fields.service, fields.estimatedCents,
          fields.difficulty, fields.priority, fields.status, fields.notes, fields.nextFollowUp, parentId, nowIso(), current.id, agentId, current.version,
          newLink, newLink, agentId, current.id],
      },
      activity.statement,
    ], "write");
    if (results[0].rowsAffected !== 1) return versionConflict();
    const [opportunity] = await loadOpportunities({ agentId }, { id: current.id });
    return ok({ opportunity });
  } catch (error) {
    return databaseFailure(error);
  }
};

/**
 * Permanently deletes one of the agent's opportunities that she no longer wants. Only without quotes, orders or
 * extensions (409 has_quotes / has_extensions: discard it instead); expectedVersion guards concurrent edits.
 */
export const DELETE: APIRoute = async ({ locals, request }) => {
  const agentId = locals.agentId;
  if (!agentId) return noAgent();
  const body = await readBody(request);
  if (!body || !isUuid(body.id)) return fail("Falta el identificador de la oportunidad.", 400);
  if (!isVersion(body.expectedVersion)) return fail("Falta expectedVersion (la versión que estás viendo).", 400);
  try {
    const [current] = await loadOpportunities({ agentId }, { id: body.id });
    if (!current) return notFound("La oportunidad");
    return (await deleteOpportunity(current, body.expectedVersion, { actor: "agent" })) ?? ok({ deleted: current.id });
  } catch (error) {
    return databaseFailure(error);
  }
};
