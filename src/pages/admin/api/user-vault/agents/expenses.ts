import type { APIRoute } from "astro";
import { fail, ok, readBody } from "@/lib/server/http";
import { getTurso } from "@/lib/turso";
import { formatEuros } from "@/lib/agents/format";
import { dueDate } from "@/lib/agents/orders";
import { databaseFailure, idInUse, isCents, isDateOnly, isUuid, nowIso, requiredText } from "@/lib/server/agents/api";
import { activityStatement } from "@/lib/server/agents/activity";
import { ownerNotFound, requireOwner, scopeFromUrl } from "@/lib/server/agents/owner";
import { loadExpenses } from "@/lib/server/agents/queries";
import { rowToExpense } from "@/lib/server/agents/rows";

export const prerender = false;

/** Gastos reales asociados a un agente (y opcionalmente a un pedido). Filtros: agentId, orderId. */
export const GET: APIRoute = async ({ locals, url }) => {
  const owner = requireOwner(locals);
  if (!owner.ok) return owner.response;
  const scope = scopeFromUrl(url);
  if (scope instanceof Response) return scope;
  const orderId = url.searchParams.get("orderId") || undefined;
  if (orderId !== undefined && !isUuid(orderId)) return fail("El pedido indicado no es válido.", 400);
  try {
    return ok({ expenses: await loadExpenses(scope, { orderId }) });
  } catch (error) {
    return databaseFailure(error);
  }
};

/** Registra un gasto real (id generado por el cliente; reintentar devuelve el mismo). Fecha por defecto: hoy en Madrid. */
export const POST: APIRoute = async ({ locals, request }) => {
  const owner = requireOwner(locals);
  if (!owner.ok) return owner.response;
  const body = await readBody(request);
  if (!body || !isUuid(body.id)) return fail("Falta el identificador (UUID) del gasto.", 400);
  if (!isUuid(body.agentId)) return fail("Indica el agente.", 400);
  const orderId = body.orderId ?? null;
  if (orderId !== null && !isUuid(orderId)) return fail("El pedido indicado no es válido.", 400);
  const description = requiredText(body.description, 300);
  if (description === null) return fail("Describe el gasto (máximo 300 caracteres).", 400);
  if (!isCents(body.amountCents) || body.amountCents === 0) return fail("El importe del gasto debe expresarse en céntimos enteros mayores que 0.", 400);
  const incurredOn = body.incurredOn ?? dueDate(nowIso(), 0);
  if (!isDateOnly(incurredOn)) return fail("La fecha del gasto debe tener el formato AAAA-MM-DD.", 400);
  const { id, agentId, amountCents } = body as { id: string; agentId: string; amountCents: number };
  try {
    const database = await getTurso();
    const [agent, order] = await database.batch([
      { sql: "SELECT 1 FROM agents WHERE id = ?", args: [agentId] },
      { sql: "SELECT code FROM agent_orders WHERE id = ? AND agent_id = ?", args: [orderId, agentId] },
    ], "read");
    if (!agent.rows[0]) return ownerNotFound("El agente");
    if (orderId !== null && !order.rows[0]) return ownerNotFound("El pedido de ese agente");
    const now = nowIso();
    const results = await database.batch([
      {
        sql: `INSERT INTO agent_expenses (id, agent_id, order_id, description, amount_cents, simulated, incurred_on, created_by, created_at)
          VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
        args: [id, agentId, orderId, description, amountCents, incurredOn, owner.userId, now],
      },
      activityStatement({
        agentId, actor: "owner", actorId: owner.userId, source: "server", action: "expense.recorded",
        entityType: "expense", entityId: id, result: formatEuros(amountCents),
        summary: `${description}${order.rows[0] ? ` · ${String(order.rows[0].code)}` : ""}`,
      }, { onlyIfChanged: true }).statement,
    ], "write");
    const saved = await database.execute({ sql: "SELECT * FROM agent_expenses WHERE id = ?", args: [id] });
    const expense = saved.rows[0] ? rowToExpense(saved.rows[0]) : null;
    if (results[0].rowsAffected === 1) return ok({ expense }, 201);
    return expense && expense.agentId === agentId ? ok({ expense }) : idInUse();
  } catch (error) {
    return databaseFailure(error);
  }
};
