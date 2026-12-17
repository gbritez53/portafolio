import type { APIRoute } from "astro";
import { json, noStore } from "@/lib/api-response";
import { parseSealed } from "@/lib/server/credential-input";
import { fail, isUuid, ok, readBody } from "@/lib/server/http";
import { getTurso } from "@/lib/turso";
import { databaseFailure, failCode, idInUse, isEnum, nowIso } from "@/lib/server/agents/api";
import { activityStatement } from "@/lib/server/agents/activity";
import { ownerNotFound, requireOwner } from "@/lib/server/agents/owner";
import { loadOrders } from "@/lib/server/agents/queries";
import { AUTONOMO_DRAFT_SOURCE_KINDS, type AutonomoInvoiceDraftRecord } from "@/types/agents";

export const prerender = false;

// Borradores privados de factura (Autonomo): blobs cifrados en el navegador con la DEK de la boveda.
// El servidor nunca los descifra. Van en su propia tabla: no son facturas emitidas ni entran en los impuestos.

type Row = Record<string, unknown>;
const toDraft = (row: Row): AutonomoInvoiceDraftRecord => ({
  id: String(row.id),
  sourceKind: String(row.source_kind) as AutonomoInvoiceDraftRecord["sourceKind"],
  sourceId: String(row.source_id),
  payload: String(row.payload),
  payloadIv: String(row.payload_iv),
  payloadVersion: Number(row.payload_version),
  createdAt: String(row.created_at),
  updatedAt: String(row.updated_at),
});

const COLUMNS = "id, user_id, source_kind, source_id, payload, payload_iv, payload_version, created_at, updated_at";

async function findDraft(sql: string, args: string[]): Promise<(AutonomoInvoiceDraftRecord & { userId: string }) | null> {
  const database = await getTurso();
  const result = await database.execute({ sql: `SELECT ${COLUMNS} FROM autonomo_invoice_drafts WHERE ${sql}`, args });
  const row = result.rows[0];
  return row ? { ...toDraft(row), userId: String(row.user_id) } : null;
}

const publicDraft = ({ userId: _userId, ...draft }: AutonomoInvoiceDraftRecord & { userId: string }) => draft;

const draftExists = (draftId: string) =>
  json({ error: "Esta venta ya tiene un borrador preparado. Ábrelo en lugar de crear otro.", code: "draft_exists", draftId }, { status: 409, headers: noStore });

/** Borradores del usuario de la boveda (cifrados). */
export const GET: APIRoute = async ({ locals }) => {
  try {
    const database = await getTurso();
    const result = await database.execute({
      sql: `SELECT ${COLUMNS} FROM autonomo_invoice_drafts WHERE user_id = ? ORDER BY created_at DESC, rowid DESC`,
      args: [locals.userId!],
    });
    return ok({ drafts: result.rows.map(toDraft) });
  } catch (error) {
    return databaseFailure(error);
  }
};

/**
 * Crea un borrador `{ id, sourceKind: "agent_order", sourceId, payload, payloadIv }`. Solo el propietario de Agentes,
 * y solo de un pedido cobrado. Una venta se importa una vez: otro id para la misma venta es 409 `draft_exists`;
 * reintentar con el mismo id devuelve el borrador guardado (200) sin cambiarlo.
 */
export const POST: APIRoute = async ({ locals, request }) => {
  const body = await readBody(request);
  if (!body || !isEnum(body.sourceKind, AUTONOMO_DRAFT_SOURCE_KINDS)) return fail("Origen del borrador no válido.", 400);
  // agent_order: los pedidos de agentes son del propietario configurado en el servidor, no de cualquier usuario.
  const owner = requireOwner(locals);
  if (!owner.ok) return owner.response;
  const sealed = parseSealed(body);
  if (!isUuid(body.id) || !isUuid(body.sourceId) || !sealed) return fail("Datos del borrador no válidos.", 400);
  const { id, sourceKind, sourceId } = body as { id: string; sourceKind: string; sourceId: string };
  const userId = owner.userId;
  try {
    const [order] = await loadOrders({ allAgents: true }, { id: sourceId });
    if (!order) return ownerNotFound("El pedido");
    const existing = await findDraft("user_id = ? AND source_kind = ? AND source_id = ?", [userId, sourceKind, sourceId]);
    if (existing) return existing.id === id ? ok({ draft: publicDraft(existing) }) : draftExists(existing.id);
    if (order.paymentStatus !== "paid") {
      return failCode("Solo se puede preparar el borrador de una venta con cobro confirmado.", 409, "payment_required");
    }
    const now = nowIso();
    const database = await getTurso();
    const results = await database.batch([
      {
        sql: `INSERT INTO autonomo_invoice_drafts (id, user_id, source_kind, source_id, payload, payload_iv, payload_version, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?) ON CONFLICT DO NOTHING`,
        args: [id, userId, sourceKind, sourceId, sealed.payload, sealed.payloadIv, now, now],
      },
      // El agente ve que la venta tiene borrador, nunca su contenido (cifrado y en otra frontera).
      activityStatement({
        agentId: order.agentId, actor: "owner", actorId: userId, source: "server", action: "autonomo.draft_prepared",
        entityType: "order", entityId: order.id, result: "Borrador preparado", summary: `${order.code} · borrador privado (no es una factura emitida)`,
      }, { onlyIfChanged: true }).statement,
    ], "write");
    const saved = await findDraft("id = ?", [id]);
    if (results[0].rowsAffected === 1 && saved) return ok({ draft: publicDraft(saved) }, 201);
    // Carrera o id repetido: se decide con lo que hay guardado.
    if (saved && saved.userId === userId && saved.sourceKind === sourceKind && saved.sourceId === sourceId) return ok({ draft: publicDraft(saved) });
    const winner = await findDraft("user_id = ? AND source_kind = ? AND source_id = ?", [userId, sourceKind, sourceId]);
    return winner ? draftExists(winner.id) : idInUse();
  } catch (error) {
    return databaseFailure(error);
  }
};

/** Elimina un borrador propio `{ id }`. Uno ajeno o inexistente responde igual: 404. */
export const DELETE: APIRoute = async ({ locals, request }) => {
  const body = await readBody(request);
  if (!isUuid(body?.id)) return ownerNotFound("El borrador");
  const userId = locals.userId!;
  try {
    const draft = await findDraft("id = ? AND user_id = ?", [body.id, userId]);
    if (!draft) return ownerNotFound("El borrador");
    const database = await getTurso();
    const orders = draft.sourceKind === "agent_order" ? await loadOrders({ allAgents: true }, { id: draft.sourceId }) : [];
    await database.batch([
      { sql: "DELETE FROM autonomo_invoice_drafts WHERE id = ? AND user_id = ?", args: [draft.id, userId] },
      ...(orders[0] ? [activityStatement({
        agentId: orders[0].agentId, actor: "owner", actorId: userId, source: "server", action: "autonomo.draft_deleted",
        entityType: "order", entityId: orders[0].id, result: "Borrador eliminado", summary: orders[0].code,
      }, { onlyIfChanged: true }).statement] : []),
    ], "write");
    return ok({ ok: true });
  } catch (error) {
    return databaseFailure(error);
  }
};
