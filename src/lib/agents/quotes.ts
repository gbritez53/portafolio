// Reglas puras de presupuestos: totales en centimos, revision por contenido, umbral de aprobacion y transiciones.
// El servidor las aplica siempre; la UI puede usarlas solo para anticipar mensajes.
import { DEFAULT_APPROVAL_THRESHOLD_CENTS, type ApprovalDecision, type QuoteApprovalState, type QuoteContent, type QuoteItem, type QuoteStatus } from "@/types/agents";

export type RuleResult<T extends object = object> = ({ ok: true } & T) | { ok: false; code: string; error: string };

const MAX_ITEMS = 50;
const MAX_UNIT_CENTS = 10_000_000;
const MAX_QUANTITY = 10_000;

const isInt = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;

const isString = (value: unknown, min: number, max: number): value is string =>
  typeof value === "string" && value.trim().length >= min && value.length <= max;

export function quoteTotals(content: Pick<QuoteContent, "items" | "discountCents">): { subtotalCents: number; totalCents: number } {
  const subtotalCents = content.items.reduce((sum, item) => sum + item.quantity * item.unitCents, 0);
  return { subtotalCents, totalCents: subtotalCents - content.discountCents };
}

/** Valida y normaliza el contenido. Descarta cualquier campo extra (totales incluidos): el total se recalcula siempre. */
export function validateQuoteContent(input: unknown): { ok: true; content: QuoteContent } | { ok: false; error: string } {
  if (!input || typeof input !== "object") return { ok: false, error: "Datos del presupuesto no válidos." };
  const value = input as Record<string, unknown>;
  if (!Array.isArray(value.items) || value.items.length === 0 || value.items.length > MAX_ITEMS) {
    return { ok: false, error: `Añade entre 1 y ${MAX_ITEMS} conceptos.` };
  }
  const items: QuoteItem[] = [];
  for (const raw of value.items) {
    const item = (raw ?? {}) as Record<string, unknown>;
    if (!isString(item.description, 1, 300)) return { ok: false, error: "Cada concepto necesita una descripción (máximo 300 caracteres)." };
    if (!isInt(item.quantity, 1, MAX_QUANTITY)) return { ok: false, error: "La cantidad de cada concepto debe ser un número entero mayor que 0." };
    if (!isInt(item.unitCents, 0, MAX_UNIT_CENTS)) return { ok: false, error: "El precio de cada concepto debe expresarse en céntimos enteros." };
    items.push({ description: item.description.trim(), quantity: item.quantity, unitCents: item.unitCents });
  }
  const discountCents = value.discountCents ?? 0;
  if (!isInt(discountCents, 0, MAX_UNIT_CENTS * MAX_ITEMS)) return { ok: false, error: "El descuento debe expresarse en céntimos enteros." };
  if (discountCents > quoteTotals({ items, discountCents: 0 }).subtotalCents) return { ok: false, error: "El descuento no puede superar el subtotal." };
  if (!isString(value.scope, 1, 4000)) return { ok: false, error: "Describe el alcance del trabajo (máximo 4000 caracteres)." };
  if (!isInt(value.deliveryDays, 0, 365)) return { ok: false, error: "El plazo de entrega debe ser un número de días entre 0 y 365." };
  if (!isInt(value.revisionsIncluded, 0, 20)) return { ok: false, error: "Las revisiones incluidas deben ser un número entre 0 y 20." };
  return {
    ok: true,
    content: { items, discountCents, scope: value.scope.trim(), deliveryDays: value.deliveryDays, revisionsIncluded: value.revisionsIncluded },
  };
}

/** Representacion canonica del contenido relevante: dos contenidos iguales dan la misma cadena. */
export function quoteFingerprint(content: QuoteContent): string {
  return JSON.stringify([
    content.items.map((item) => [item.description, item.quantity, item.unitCents]),
    content.discountCents,
    quoteTotals(content).totalCents,
    content.scope,
    content.deliveryDays,
    content.revisionsIncluded,
  ]);
}

const EDITABLE: QuoteStatus[] = ["draft", "pending_approval", "approved", "changes_requested", "sent"];

/** Un cambio de contenido sube la revision y devuelve el presupuesto a borrador (la aprobacion anterior deja de valer). */
export function reviseQuote(
  current: { content: QuoteContent; revision: number; status: QuoteStatus },
  next: QuoteContent,
): RuleResult<{ changed: boolean; revision: number; status: QuoteStatus }> {
  if (!EDITABLE.includes(current.status)) {
    return { ok: false, code: "invalid_state", error: "Este presupuesto ya no se puede modificar." };
  }
  if (quoteFingerprint(current.content) === quoteFingerprint(next)) {
    return { ok: true, changed: false, revision: current.revision, status: current.status };
  }
  return { ok: true, changed: true, revision: current.revision + 1, status: "draft" };
}

const NOT_LIVE: QuoteStatus[] = ["rejected", "cancelled"];

/** Suma de los presupuestos vivos del mismo trabajo (oportunidad), incluido el candidato una sola vez. */
export function cumulativeLiveTotalCents(
  candidate: { id: string; totalCents: number },
  siblings: Array<{ id: string; totalCents: number; status: QuoteStatus }>,
): number {
  return siblings
    .filter((quote) => quote.id !== candidate.id && !NOT_LIVE.includes(quote.status))
    .reduce((sum, quote) => sum + quote.totalCents, candidate.totalCents);
}

export function requiresApproval(
  candidate: { id: string; totalCents: number },
  siblings: Array<{ id: string; totalCents: number; status: QuoteStatus }>,
  thresholdCents = DEFAULT_APPROVAL_THRESHOLD_CENTS,
): boolean {
  return cumulativeLiveTotalCents(candidate, siblings) >= thresholdCents;
}

type DecisionRow = { revision: number; decision: ApprovalDecision };

/** La ultima decision tomada sobre la revision indicada (las decisiones llegan en orden cronologico). */
function latestDecision(revision: number, approvals: DecisionRow[]): ApprovalDecision | null {
  const forRevision = approvals.filter((approval) => approval.revision === revision);
  return forRevision.length ? forRevision[forRevision.length - 1].decision : null;
}

export function hasValidApproval(revision: number, approvals: DecisionRow[]): boolean {
  return latestDecision(revision, approvals) === "approved";
}

export function approvalState(input: { status: QuoteStatus; revision: number; required: boolean; approvals: DecisionRow[] }): QuoteApprovalState {
  if (input.status === "rejected") return "rejected";
  // Una solicitud abierta manda sobre una decision anterior de la misma revision (p. ej. tras pedir modificaciones).
  if (input.status === "pending_approval") return "pending";
  const decision = latestDecision(input.revision, input.approvals);
  if (decision) return decision;
  return input.required ? "required" : "not_required";
}

export type QuoteAction = "request_approval" | "send" | "client_response" | "accept" | "cancel";
export type ClientOutcome = "negotiating" | "declined";

const invalidState = (): RuleResult<never> => ({ ok: false, code: "invalid_state", error: "Esta acción no está disponible en el estado actual del presupuesto." });
const approvalMissing = (verb: string): RuleResult<never> => ({
  ok: false,
  code: "approval_required",
  error: `Este presupuesto alcanza el límite de aprobación: necesita la aprobación de Gabriel antes de ${verb}.`,
});

export function checkQuoteAction(
  action: QuoteAction,
  ctx: { status: QuoteStatus; required: boolean; approved: boolean },
  outcome?: ClientOutcome,
): RuleResult<{ next: QuoteStatus }> {
  const blocked = ctx.required && !ctx.approved;
  switch (action) {
    case "request_approval":
      return ["draft", "changes_requested", "sent"].includes(ctx.status) ? { ok: true, next: "pending_approval" } : invalidState();
    case "send":
      if (!["draft", "approved"].includes(ctx.status)) return invalidState();
      return blocked ? approvalMissing("enviarse") : { ok: true, next: "sent" };
    case "client_response":
      if (ctx.status !== "sent") return invalidState();
      if (outcome !== "negotiating" && outcome !== "declined") return { ok: false, code: "invalid_input", error: "Indica si el cliente sigue negociando o lo rechaza." };
      return { ok: true, next: outcome === "declined" ? "cancelled" : "sent" };
    case "accept":
      if (ctx.status !== "sent") return invalidState();
      return blocked ? approvalMissing("registrar la aceptación") : { ok: true, next: "accepted" };
    case "cancel":
      return EDITABLE.includes(ctx.status) ? { ok: true, next: "cancelled" } : invalidState();
  }
}

/** Decision de Gabriel: solo sobre presupuestos pendientes de aprobacion. */
export function checkOwnerDecision(status: QuoteStatus, decision: ApprovalDecision): RuleResult<{ next: QuoteStatus }> {
  if (status !== "pending_approval") return { ok: false, code: "invalid_state", error: "Este presupuesto no está pendiente de aprobación." };
  return { ok: true, next: decision };
}
