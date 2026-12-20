// Compact presentation of activity rows: a human headline, who did it, for which client and the stored amount.
// Pure and read-only: it never changes the history, only how a row is read. Payment origin comes from
// `activityPaymentOrigin` (actor of the stored row), so a Stripe Sandbox payment and an internal simulation — both
// stored as `payment.simulated` — are always told apart.
import { madridDayKey } from "@/lib/agents-admin/format";
import { activityPaymentOrigin } from "@/lib/agents/payment-origin";
import { ACTIVITY_ACTION_LABELS, ACTIVITY_ACTOR_LABELS, type ActivitySource, type AgentActivity, type PaymentOrigin } from "@/types/agents";

export type ActivityKindId = "quotes" | "orders" | "payments" | "links" | "opportunities" | "access" | "other";
export type ActivityTone = "neutral" | "success" | "warning" | "danger" | "info" | "simulated";

/** Labels that only exist in this compact view (technical ids the stored rows already use). */
const EXTRA_LABELS: Record<string, string> = {
  "payment_link.created": "Enlace de pago creado",
  "payment_link.shared": "Enlace de pago compartido con el cliente",
  "payment_link.canceled": "Enlace de pago anulado",
  "payment_link.expired": "Enlace de pago caducado",
  "payment.failed": "Pago fallido",
  "payment.processing": "Pago en procesamiento",
  "payment.duplicate": "Pago duplicado detectado",
  "payment.review_required": "Cobro pendiente de revisión",
};

const PAYMENT_HEADLINES: Record<PaymentOrigin, string> = {
  stripe_live: "Cobro real con Stripe",
  stripe_test: "Cobro de prueba en Stripe Sandbox",
  internal_simulation: "Cobro simulado (sin Stripe)",
  manual: "Cobro manual registrado",
};

export function activityHeadline(entry: Pick<AgentActivity, "action" | "actor">): string {
  const origin = activityPaymentOrigin(entry);
  if (origin) return PAYMENT_HEADLINES[origin];
  return EXTRA_LABELS[entry.action] ?? ACTIVITY_ACTION_LABELS[entry.action] ?? entry.action;
}

export function activityKind(entry: Pick<AgentActivity, "action" | "actor" | "entityType">): { id: ActivityKindId; tone: ActivityTone } {
  const origin = activityPaymentOrigin(entry);
  if (origin) return { id: "payments", tone: origin === "stripe_test" || origin === "internal_simulation" ? "simulated" : "success" };
  const [domain, verb = ""] = entry.action.split(".");
  if (domain === "payment_link") return { id: "links", tone: verb === "canceled" || verb === "expired" ? "neutral" : "info" };
  if (domain === "payment") return { id: "payments", tone: verb === "refunded" || verb === "failed" ? "danger" : "warning" };
  if (domain === "quote") {
    const tone: ActivityTone = verb === "approved" || verb === "accepted" ? "success" : verb === "rejected" || verb === "cancelled" ? "danger" : verb === "approval_requested" || verb === "changes_requested" ? "warning" : "info";
    return { id: "quotes", tone };
  }
  if (domain === "order" || domain === "deliverable") return { id: "orders", tone: verb === "delivered" ? "success" : "info" };
  if (domain === "opportunity") return { id: "opportunities", tone: "neutral" };
  if (domain === "session" || domain === "invitation" || domain === "agent") return { id: "access", tone: "neutral" };
  return { id: "other", tone: "neutral" };
}

export const ACTIVITY_KIND_LABELS: Record<ActivityKindId, string> = {
  quotes: "Presupuestos",
  orders: "Pedidos",
  payments: "Cobros",
  links: "Enlaces de pago",
  opportunities: "Oportunidades",
  access: "Accesos",
  other: "Otros",
};

/** Who did it, in human terms: the agent's commercial name, Gabriel, or Stripe / Stripe Sandbox for webhook rows. */
export function activityActorLabel(entry: Pick<AgentActivity, "action" | "actor" | "agentId">, agentNames: Record<string, string>): string {
  if (entry.actor === "agent") return agentNames[entry.agentId] || "Agente";
  if (entry.actor === "owner") return "Gabriel";
  const origin = activityPaymentOrigin(entry);
  if (origin === "stripe_test") return "Stripe Sandbox";
  if (origin === "stripe_live" || entry.action.startsWith("payment")) return "Stripe";
  return ACTIVITY_ACTOR_LABELS[entry.actor];
}

/** Amount as the server wrote it in the summary ("ORD-7 · 15,00 €"); '' when the row stores none. */
export function activityAmount(entry: Pick<AgentActivity, "summary">): string {
  return entry.summary.match(/-?\d{1,3}(?:\.\d{3})*,\d{2}\s?€/)?.[0] ?? "";
}

export interface ActivityRow {
  entry: AgentActivity;
  /** Actor, client (when known), headline and stored amount, in that order: joined with " · ". */
  parts: string[];
  verified: boolean;
  kind: ActivityKindId;
  tone: ActivityTone;
}

export function presentActivity(entry: AgentActivity, agentNames: Record<string, string>): ActivityRow {
  const kind = activityKind(entry);
  const parts = [activityActorLabel(entry, agentNames), entry.clientName ?? "", activityHeadline(entry), activityAmount(entry)].filter(Boolean);
  return { entry, parts, verified: entry.source === "server", kind: kind.id, tone: kind.tone };
}

/** Session and invitation rows are history, not news: they stay in the full log, not in the summary. */
export const isRelevantActivity = (entry: Pick<AgentActivity, "action">) => !/^(session|invitation)\./.test(entry.action);

export type ActivityPeriod = "today" | "7d" | "30d" | "all";
export interface ActivityFilter {
  client?: string;
  agentId?: string;
  kind?: ActivityKindId | "";
  source?: ActivitySource | "";
  period?: ActivityPeriod;
}

const DAY_MS = 86_400_000;

export function filterActivity(entries: AgentActivity[], filter: ActivityFilter, now: Date = new Date()): AgentActivity[] {
  const today = madridDayKey(now.toISOString());
  const since = filter.period === "7d" ? now.getTime() - 7 * DAY_MS : filter.period === "30d" ? now.getTime() - 30 * DAY_MS : null;
  return entries.filter((entry) => {
    if (filter.client && entry.clientName !== filter.client) return false;
    if (filter.agentId && entry.agentId !== filter.agentId) return false;
    if (filter.kind && activityKind(entry).id !== filter.kind) return false;
    if (filter.source && entry.source !== filter.source) return false;
    if (filter.period === "today" && madridDayKey(entry.createdAt) !== today) return false;
    if (since !== null && Date.parse(entry.createdAt) < since) return false;
    return true;
  });
}

/** Distinct client names of the loaded rows, sorted, for the client filter. */
export const activityClients = (entries: AgentActivity[]) =>
  [...new Set(entries.map((entry) => entry.clientName ?? "").filter(Boolean))].sort((first, second) => first.localeCompare(second, "es"));
