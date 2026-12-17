import type { APIRoute } from "astro";
import { randomUUID } from "node:crypto";
import type { InStatement } from "@libsql/client";
import { fail, ok, readBody } from "@/lib/server/http";
import { getTurso } from "@/lib/turso";
import { formatEuros } from "@/lib/agents/format";
import { checkOwnerDecision } from "@/lib/agents/quotes";
import { databaseFailure, failCode, isEnum, isUuid, isVersion, nowIso, optionalText, versionConflict } from "@/lib/server/agents/api";
import { ACTIVITY_EXISTS, activityStatement } from "@/lib/server/agents/activity";
import { ownerNotFound, requireOwner, scopeFromUrl } from "@/lib/server/agents/owner";
import { loadInstructions, loadOwnerQuotes } from "@/lib/server/agents/queries";
import { APPROVAL_DECISION_LABELS, type ApprovalDecision } from "@/types/agents";

export const prerender = false;

const DECISIONS: ApprovalDecision[] = ["approved", "rejected", "changes_requested"];

const revisionConflict = (current: number) => failCode(
  `El presupuesto cambió (ahora va por la revisión ${current}) desde que lo abriste. Revisa la versión actual antes de decidir.`,
  409,
  "revision_conflict",
);

/** Bandeja de aprobaciones: presupuestos pendientes de la decision de Gabriel. */
export const GET: APIRoute = async ({ locals, url }) => {
  const owner = requireOwner(locals);
  if (!owner.ok) return owner.response;
  const scope = scopeFromUrl(url);
  if (scope instanceof Response) return scope;
  try {
    return ok({ quotes: await loadOwnerQuotes(scope, { status: "pending_approval" }) });
  } catch (error) {
    return databaseFailure(error);
  }
};

/**
 * Aprobar, rechazar o pedir modificaciones sobre la revision que Gabriel esta viendo. Si el contenido cambio
 * (otra revision) o la fila cambio (otra version), 409 y no se escribe nada. Opcionalmente anade una instruccion.
 */
export const POST: APIRoute = async ({ locals, request }) => {
  const owner = requireOwner(locals);
  if (!owner.ok) return owner.response;
  const body = await readBody(request);
  if (!body || !isUuid(body.quoteId)) return fail("Indica el presupuesto.", 400);
  if (!isVersion(body.expectedVersion)) return fail("Falta expectedVersion (la versión que estás revisando).", 400);
  if (!isVersion(body.revision)) return fail("Falta la revisión del presupuesto que estás revisando.", 400);
  if (!isEnum(body.decision, DECISIONS)) return fail("Decisión no válida. Usa approved, rejected o changes_requested.", 400);
  const note = optionalText(body.note, 2000);
  if (note === null) return fail("La nota no puede superar 2000 caracteres.", 400);
  const instruction = optionalText(body.instruction, 2000);
  if (instruction === null) return fail("La instrucción no puede superar 2000 caracteres.", 400);
  const decision = body.decision;

  try {
    const [quote] = await loadOwnerQuotes({ allAgents: true }, { id: body.quoteId });
    if (!quote) return ownerNotFound("El presupuesto");
    if (quote.revision !== body.revision) return revisionConflict(quote.revision);
    if (quote.version !== body.expectedVersion) return versionConflict();
    const check = checkOwnerDecision(quote.status, decision);
    if (!check.ok) return failCode(check.error, 409, check.code);

    const now = nowIso();
    const activity = activityStatement({
      agentId: quote.agentId, actor: "owner", actorId: owner.userId, source: "server", action: `quote.${decision}`,
      entityType: "quote", entityId: quote.id, result: APPROVAL_DECISION_LABELS[decision],
      summary: `${quote.number} · revisión ${quote.revision} · ${formatEuros(quote.totalCents)}${note ? ` · ${note}` : ""}`,
    }, { onlyIfChanged: true });
    const statements: InStatement[] = [
      {
        sql: `UPDATE agent_quotes SET status = ?, updated_at = ?, version = version + 1
          WHERE id = ? AND version = ? AND revision = ? AND status = 'pending_approval'`,
        args: [check.next, now, quote.id, quote.version, quote.revision],
      },
      activity.statement,
      {
        sql: `INSERT INTO agent_quote_approvals (id, quote_id, agent_id, revision, decision, note, decided_by, created_at)
          SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE ${ACTIVITY_EXISTS}`,
        args: [randomUUID(), quote.id, quote.agentId, quote.revision, decision, note, owner.userId, now, activity.id],
      },
    ];
    const instructionId = instruction ? randomUUID() : null;
    if (instruction && instructionId) {
      statements.push(
        {
          sql: `INSERT INTO agent_instructions (id, agent_id, body, active, created_by, created_at, updated_at)
            SELECT ?, ?, ?, 1, ?, ?, ? WHERE ${ACTIVITY_EXISTS}`,
          args: [instructionId, quote.agentId, instruction, owner.userId, now, now, activity.id],
        },
        activityStatement({
          agentId: quote.agentId, actor: "owner", actorId: owner.userId, source: "server", action: "instruction.created",
          entityType: "instruction", entityId: instructionId, result: "Activa", summary: `Sobre ${quote.number}: ${instruction.slice(0, 200)}`,
        }, { onlyIfChanged: true }).statement,
      );
    }
    const database = await getTurso();
    const results = await database.batch(statements, "write");
    if (results[0].rowsAffected !== 1) {
      const [current] = await loadOwnerQuotes({ allAgents: true }, { id: quote.id });
      return current && current.revision !== quote.revision ? revisionConflict(current.revision) : versionConflict();
    }
    const [updated] = await loadOwnerQuotes({ allAgents: true }, { id: quote.id });
    const created = instructionId ? (await loadInstructions({ agentId: quote.agentId })).find((row) => row.id === instructionId) : undefined;
    return ok({ quote: updated, ...(created ? { instruction: created } : {}) });
  } catch (error) {
    return databaseFailure(error);
  }
};
