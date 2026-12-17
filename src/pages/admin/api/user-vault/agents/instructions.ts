import type { APIRoute } from "astro";
import { fail, ok, readBody } from "@/lib/server/http";
import { getTurso } from "@/lib/turso";
import { databaseFailure, idInUse, isUuid, isVersion, nowIso, requiredText, versionConflict } from "@/lib/server/agents/api";
import { activityStatement } from "@/lib/server/agents/activity";
import { ownerNotFound, requireOwner, scopeFromUrl } from "@/lib/server/agents/owner";
import { loadInstructions } from "@/lib/server/agents/queries";
import { rowToInstruction } from "@/lib/server/agents/rows";
import type { AgentInstruction } from "@/types/agents";

export const prerender = false;

async function findInstruction(id: string): Promise<AgentInstruction | null> {
  const database = await getTurso();
  const result = await database.execute({ sql: "SELECT * FROM agent_instructions WHERE id = ?", args: [id] });
  return result.rows[0] ? rowToInstruction(result.rows[0]) : null;
}

/** Instrucciones operativas (activas e inactivas). Filtros: agentId, active=true|false. */
export const GET: APIRoute = async ({ locals, url }) => {
  const owner = requireOwner(locals);
  if (!owner.ok) return owner.response;
  const scope = scopeFromUrl(url);
  if (scope instanceof Response) return scope;
  const active = url.searchParams.get("active");
  if (active !== null && active !== "true" && active !== "false") return fail("El filtro active debe ser true o false.", 400);
  try {
    const instructions = await loadInstructions(scope);
    return ok({ instructions: active === null ? instructions : instructions.filter((row) => row.active === (active === "true")) });
  } catch (error) {
    return databaseFailure(error);
  }
};

/** Crea una instruccion (id generado por el cliente: reintentar devuelve la misma, 200). */
export const POST: APIRoute = async ({ locals, request }) => {
  const owner = requireOwner(locals);
  if (!owner.ok) return owner.response;
  const body = await readBody(request);
  if (!body || !isUuid(body.id)) return fail("Falta el identificador (UUID) de la instrucción.", 400);
  if (!isUuid(body.agentId)) return fail("Indica el agente.", 400);
  const text = requiredText(body.body, 2000);
  if (text === null) return fail("Escribe la instrucción (máximo 2000 caracteres).", 400);
  const { id, agentId } = body as { id: string; agentId: string };
  try {
    const database = await getTurso();
    const agent = await database.execute({ sql: "SELECT 1 FROM agents WHERE id = ?", args: [agentId] });
    if (!agent.rows[0]) return ownerNotFound("El agente");
    const now = nowIso();
    const results = await database.batch([
      {
        sql: "INSERT INTO agent_instructions (id, agent_id, body, active, created_by, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?, ?) ON CONFLICT(id) DO NOTHING",
        args: [id, agentId, text, owner.userId, now, now],
      },
      activityStatement({
        agentId, actor: "owner", actorId: owner.userId, source: "server", action: "instruction.created",
        entityType: "instruction", entityId: id, result: "Activa", summary: text.slice(0, 200),
      }, { onlyIfChanged: true }).statement,
    ], "write");
    const instruction = await findInstruction(id);
    if (results[0].rowsAffected === 1) return ok({ instruction }, 201);
    return instruction && instruction.agentId === agentId ? ok({ instruction }) : idInUse();
  } catch (error) {
    return databaseFailure(error);
  }
};

/** Edita el texto o activa/desactiva (borrado logico: el historial nunca se elimina). No existe DELETE. */
export const PATCH: APIRoute = async ({ locals, request }) => {
  const owner = requireOwner(locals);
  if (!owner.ok) return owner.response;
  const body = await readBody(request);
  if (!body || !isUuid(body.id)) return fail("Indica la instrucción.", 400);
  if (!isVersion(body.expectedVersion)) return fail("Falta expectedVersion (la versión que estás editando).", 400);
  const text = body.body === undefined ? undefined : requiredText(body.body, 2000);
  if (text === null) return fail("Escribe la instrucción (máximo 2000 caracteres).", 400);
  if (body.active !== undefined && typeof body.active !== "boolean") return fail("active debe ser true o false.", 400);
  if (text === undefined && body.active === undefined) return fail("No hay cambios que guardar.", 400);
  try {
    const current = await findInstruction(body.id);
    if (!current) return ownerNotFound("La instrucción");
    if (current.version !== body.expectedVersion) return versionConflict();
    const next = { body: text ?? current.body, active: (body.active as boolean | undefined) ?? current.active };
    if (next.body === current.body && next.active === current.active) return ok({ instruction: current });
    const action = next.active !== current.active ? (next.active ? "instruction.activated" : "instruction.deactivated") : "instruction.updated";
    const now = nowIso();
    const database = await getTurso();
    const results = await database.batch([
      {
        sql: "UPDATE agent_instructions SET body = ?, active = ?, updated_at = ?, version = version + 1 WHERE id = ? AND version = ?",
        args: [next.body, next.active ? 1 : 0, now, current.id, current.version],
      },
      activityStatement({
        agentId: current.agentId, actor: "owner", actorId: owner.userId, source: "server", action,
        entityType: "instruction", entityId: current.id, result: next.active ? "Activa" : "Inactiva", summary: next.body.slice(0, 200),
      }, { onlyIfChanged: true }).statement,
    ], "write");
    if (results[0].rowsAffected !== 1) return versionConflict();
    return ok({ instruction: await findInstruction(current.id) });
  } catch (error) {
    return databaseFailure(error);
  }
};
