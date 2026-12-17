import type { APIRoute } from "astro";
import { fail, ok, readBody } from "@/lib/server/http";
import { getTurso } from "@/lib/turso";
import {
  databaseFailure, failCode, idInUse, isCents, isDateOnly, isEnum, isUuid, isVersion, noAgent, notFound, nowIso, optionalText,
  optionalUrl, requiredText, versionConflict,
} from "@/lib/server/agents/api";
import { activityStatement } from "@/lib/server/agents/activity";
import { loadOpportunities } from "@/lib/server/agents/queries";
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
    const database = await getTurso();
    const activity = activityStatement({
      agentId, actor: "agent", source: "agent", action: "opportunity.created", entityType: "opportunity", entityId: id,
      result: OPPORTUNITY_STATUS_LABELS[fields.status], summary: `${fields.clientAlias}${fields.service ? ` · ${fields.service}` : ""}`, evidenceUrl: fields.url,
    }, { onlyIfChanged: true });
    const results = await database.batch([
      {
        sql: `INSERT INTO agent_opportunities (id, agent_id, origin, detected_at, client_alias, channel, url, description, service,
            estimated_cents, difficulty, priority, status, notes, next_follow_up, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
        args: [id, agentId, fields.origin, now, fields.clientAlias, fields.channel, fields.url, fields.description, fields.service,
          fields.estimatedCents, fields.difficulty, fields.priority, fields.status, fields.notes, fields.nextFollowUp, now, now],
      },
      activity.statement,
    ], "write");
    const [opportunity] = await loadOpportunities({ agentId }, { id });
    if (!opportunity) return idInUse();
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
    const database = await getTurso();
    const statusChanged = fields.status !== current.status;
    const activity = activityStatement({
      agentId, actor: "agent", source: "agent", action: "opportunity.updated", entityType: "opportunity", entityId: current.id,
      result: OPPORTUNITY_STATUS_LABELS[fields.status],
      summary: statusChanged ? `${OPPORTUNITY_STATUS_LABELS[current.status]} → ${OPPORTUNITY_STATUS_LABELS[fields.status]}` : "Datos actualizados",
    }, { onlyIfChanged: true });
    const results = await database.batch([
      {
        sql: `UPDATE agent_opportunities SET origin = ?, client_alias = ?, channel = ?, url = ?, description = ?, service = ?,
            estimated_cents = ?, difficulty = ?, priority = ?, status = ?, notes = ?, next_follow_up = ?, updated_at = ?, version = version + 1
          WHERE id = ? AND agent_id = ? AND version = ?`,
        args: [fields.origin, fields.clientAlias, fields.channel, fields.url, fields.description, fields.service, fields.estimatedCents,
          fields.difficulty, fields.priority, fields.status, fields.notes, fields.nextFollowUp, nowIso(), current.id, agentId, current.version],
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
