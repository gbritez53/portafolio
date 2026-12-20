// Reglas de presentacion de /dot. El servidor decide siempre; esto solo anticipa mensajes y vistas previas.
import { engagementQuotes, type EngagementNode } from "@/lib/agents/engagements";
import { cumulativeLiveTotalCents, quoteTotals } from "@/lib/agents/quotes";
import { centsToEurosInput, parseEurosToCents } from "@/lib/dot/format";
import type { AgentActivity, Order, Quote, QuoteItem, QuoteStatus } from "@/types/agents";

export interface ItemDraft {
  description: string;
  quantity: string;
  unitPrice: string;
}

export const emptyItemDraft = (): ItemDraft => ({ description: "", quantity: "1", unitPrice: "" });

export const itemToDraft = (item: QuoteItem): ItemDraft => ({
  description: item.description,
  quantity: String(item.quantity),
  unitPrice: centsToEurosInput(item.unitCents),
});

/** Convierte las lineas del formulario. Las lineas totalmente vacias se ignoran; los errores citan la linea. */
export function parseItemDrafts(drafts: ItemDraft[]): { items: QuoteItem[]; errors: string[] } {
  const items: QuoteItem[] = [];
  const errors: string[] = [];
  drafts.forEach((draft, index) => {
    const description = draft.description.trim();
    const quantityText = draft.quantity.trim();
    const priceText = draft.unitPrice.trim();
    if (!description && (!quantityText || quantityText === "1") && !priceText) return;
    const line = `Línea ${index + 1}`;
    const rowErrors: string[] = [];
    if (!description) rowErrors.push(`${line}: escribe la descripción.`);
    const quantity = Number(quantityText);
    if (!/^\d+$/.test(quantityText) || quantity < 1 || quantity > 10000) {
      rowErrors.push(`${line}: la cantidad debe ser un número entero entre 1 y 10000.`);
    }
    const unitCents = parseEurosToCents(priceText);
    if (unitCents === null) rowErrors.push(`${line}: el precio unitario no es un importe válido.`);
    if (rowErrors.length) errors.push(...rowErrors);
    else items.push({ description, quantity, unitCents: unitCents! });
  });
  return { items, errors };
}

/** Vista previa local (el servidor recalcula el total definitivo). */
export function previewTotals(items: QuoteItem[], discountCents: number) {
  const { subtotalCents, totalCents } = quoteTotals({ items, discountCents });
  return { subtotalCents, totalCents, discountTooHigh: discountCents > subtotalCents };
}

/**
 * Suma acumulada de los presupuestos vivos del mismo encargo (oportunidad principal + ampliaciones), con el candidato
 * contado una vez. Sin `opportunities` cada oportunidad cuenta como un encargo independiente.
 */
export function approvalPreview(input: {
  quoteId: string;
  opportunityId: string;
  totalCents: number;
  quotes: Array<Pick<Quote, "id" | "opportunityId" | "totalCents" | "status">>;
  thresholdCents: number;
  opportunities?: EngagementNode[];
}): { cumulativeCents: number; required: boolean } {
  const siblings = engagementQuotes({ opportunityId: input.opportunityId }, input.quotes, input.opportunities ?? []);
  const cumulativeCents = cumulativeLiveTotalCents({ id: input.quoteId, totalCents: input.totalCents }, siblings);
  return { cumulativeCents, required: cumulativeCents >= input.thresholdCents };
}

/** Si el envio y la aceptacion estan bloqueados por la aprobacion de Gabriel (segun los datos del servidor). */
export function sendBlock(quote: Pick<Quote, "approvalRequired" | "approvalState">): { blocked: boolean; reason: string } {
  if (!quote.approvalRequired || quote.approvalState === "approved") return { blocked: false, reason: "" };
  const reasons: Record<string, string> = {
    pending: "Esperando la aprobación de Gabriel. No podrás registrar el envío ni la aceptación hasta que la apruebe.",
    changes_requested: "Gabriel pidió cambios: modifica el presupuesto y vuelve a solicitar la aprobación.",
    rejected: "Gabriel rechazó este presupuesto: no se puede enviar.",
  };
  return {
    blocked: true,
    reason: reasons[quote.approvalState]
      ?? "Alcanza el límite de aprobación: solicita la aprobación de Gabriel. No podrás registrar el envío ni la aceptación hasta que la apruebe.",
  };
}

export type QuoteUiAction = "edit" | "request_approval" | "send" | "client_response" | "accept" | "cancel";

const ACTIONS_BY_STATUS: Record<QuoteStatus, QuoteUiAction[]> = {
  draft: ["edit", "request_approval", "send", "cancel"],
  pending_approval: ["edit", "cancel"],
  approved: ["edit", "send", "cancel"],
  changes_requested: ["edit", "request_approval", "cancel"],
  sent: ["edit", "request_approval", "client_response", "accept", "cancel"],
  accepted: [],
  rejected: [],
  cancelled: [],
};

export const availableQuoteActions = (status: QuoteStatus): QuoteUiAction[] => ACTIONS_BY_STATUS[status];

/** La entrega exige un cobro confirmado por el servidor; el agente no puede confirmarlo. */
export function deliveryBlock(order: Pick<Order, "paymentStatus" | "workStatus">): { blocked: boolean; reason: string } {
  if (order.workStatus === "delivered") return { blocked: true, reason: "El pedido ya está entregado." };
  if (order.workStatus === "cancelled") return { blocked: true, reason: "El pedido está cancelado." };
  if (order.paymentStatus !== "paid") {
    return { blocked: true, reason: "Entrega bloqueada: el servidor todavía no ha confirmado el cobro. Solo Gabriel o el servidor pueden confirmarlo." };
  }
  return { blocked: false, reason: "" };
}

/** Origen de una entrada del historial: lo que declara el agente frente a lo que comprueba el servidor. */
export function activitySourceLabel(source: AgentActivity["source"], agentName: string): string {
  return source === "agent" ? `Registrado por ${agentName}` : "Verificado por el servidor";
}

/** Quien hizo la accion, con el nombre del agente en lugar de "Agente". */
export function activityActorLabel(actor: AgentActivity["actor"], agentName: string): string {
  return actor === "agent" ? agentName : actor === "owner" ? "Gabriel" : "Sistema";
}

/** Entero dentro de [min, max] escrito en un campo de texto. Vacio o en blanco es null: nunca se lee como 0. */
export function parseWholeNumber(text: string, min: number, max: number): number | null {
  const trimmed = text.trim();
  if (!/^-?\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isSafeInteger(value) && value >= min && value <= max ? value : null;
}
