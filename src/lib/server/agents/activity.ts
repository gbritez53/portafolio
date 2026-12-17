// Historial de auditoria: lo genera siempre el servidor dentro del mismo batch que el cambio que describe.
import { randomUUID } from "node:crypto";
import type { InStatement } from "@libsql/client";
import type { ActivityActor, ActivityEntity, ActivitySource } from "@/types/agents";

export interface ActivityInput {
  agentId: string;
  actor: ActivityActor;
  /** Id del agente o del usuario propietario que actuo; no se expone al agente. */
  actorId?: string;
  source: ActivitySource;
  action: string;
  entityType: ActivityEntity;
  entityId: string | null;
  result: string;
  summary?: string;
  evidenceText?: string;
  evidenceUrl?: string;
}

const COLUMNS = "id, agent_id, actor, actor_id, source, action, entity_type, entity_id, result, summary, evidence_text, evidence_url, created_at";

function values(id: string, input: ActivityInput) {
  return [
    id, input.agentId, input.actor, input.actorId ?? (input.actor === "agent" ? input.agentId : ""), input.source, input.action, input.entityType, input.entityId,
    input.result, input.summary ?? "", input.evidenceText ?? "", input.evidenceUrl ?? "", new Date().toISOString(),
  ];
}

/**
 * Fila de actividad. Con `onlyIfChanged` se inserta solo si la sentencia anterior del batch cambio exactamente
 * una fila (changes() = 1): un comando rechazado por version, estado o propiedad no deja rastro ni efectos.
 * Los efectos secundarios del comando se condicionan con `ACTIVITY_EXISTS` (argumento: el id devuelto).
 */
export function activityStatement(input: ActivityInput, options: { onlyIfChanged?: boolean } = {}): { id: string; statement: InStatement } {
  const id = randomUUID();
  const placeholders = COLUMNS.split(",").map(() => "?").join(", ");
  const sql = options.onlyIfChanged
    ? `INSERT INTO agent_activity (${COLUMNS}) SELECT ${placeholders} WHERE changes() = 1`
    : `INSERT INTO agent_activity (${COLUMNS}) VALUES (${placeholders})`;
  return { id, statement: { sql, args: values(id, input) } };
}

/** Condicion SQL para efectos secundarios: solo se aplican si el comando principal dejo su fila de actividad. */
export const ACTIVITY_EXISTS = "EXISTS (SELECT 1 FROM agent_activity WHERE id = ?)";
