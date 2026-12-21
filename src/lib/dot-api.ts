// Cliente del espacio /dot (API /api/agent/*). La sesion es solo la cookie HttpOnly del agente:
// aqui no se guarda ningun token, codigo de invitacion ni frase de acceso.
import type {
  AgentActivity, AgentCheckout, AgentEnvironment, AgentInstruction, AgentIntervention, AgentMetrics, AgentStatus, CommercialPrefs, Deliverable, InterventionUrgency, Level,
  Opportunity, OpportunityOrigin, OpportunityStatus, Order, Quote, QuoteItem, QuoteSendRecord,
} from "@/types/agents";

const PREFIX = "/api/agent";

/** Error de la API con su estado HTTP y el codigo estable (`version_conflict`, `approval_required`...). */
export class DotApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null = null,
    readonly retryAfterSeconds: number | null = null,
  ) {
    super(message);
    this.name = "DotApiError";
  }
}

async function request<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${PREFIX}${path}`, {
      method: init?.method ?? "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: init?.body === undefined ? undefined : { "Content-Type": "application/json" },
      body: init?.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    throw new DotApiError("No se pudo conectar con el servidor. Revisa la conexión e inténtalo de nuevo.", 0);
  }
  if (!response.ok) {
    let message = "No se pudo completar la operación.";
    let code: string | null = null;
    try {
      const data = (await response.json()) as { error?: string; code?: string };
      message = data.error ?? message;
      code = data.code ?? null;
    } catch {
      // Respuesta sin JSON: mensaje generico.
    }
    const retry = Number(response.headers.get("Retry-After"));
    throw new DotApiError(message, response.status, code, Number.isFinite(retry) && retry > 0 ? retry : null);
  }
  return (await response.json()) as T;
}

const query = (params: Record<string, string | number | undefined>) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== "") search.set(key, String(value));
  const text = search.toString();
  return text ? `?${text}` : "";
};

export const newId = () => crypto.randomUUID();

// Acceso

export const getSessionStatus = () => request<{ authenticated: boolean }>("/session").then((r) => r.authenticated);
export const login = (handle: string, passphrase: string) => request<{ ok: true }>("/session", { method: "POST", body: { handle, passphrase } });
export const logout = () => request<{ ok: true }>("/session", { method: "DELETE" });
export const redeemInvitation = (code: string, passphrase: string) =>
  request<{ ok: true; handle: string }>("/invitation", { method: "POST", body: { code, passphrase } });

// Mision

export interface DotMe {
  agent: { id: string; handle: string; displayName: string; commercialName: string; label: string; status: AgentStatus };
  mission: {
    goalCents: number;
    approvalThresholdCents: number;
    currency: "EUR";
    timezone: "Europe/Madrid";
    /** Gabriel's commercial preferences (S12). The server always sends them; optional only for older fixtures. */
    commercial?: CommercialPrefs;
    /** Short fixed explanation of the approval limit per order (extensions included). Always sent by the server. */
    autonomy?: string;
  };
  instructions: AgentInstruction[];
  metrics: AgentMetrics;
  pending: { approvals: number; interventions: number };
  permissions: { allowed: string[]; denied: string[] };
  /** Decided by the server for this deployment (S4). */
  environment: AgentEnvironment;
}

export const getMe = () => request<DotMe>("/me");

// Oportunidades

export interface OpportunityFields {
  clientAlias: string;
  origin?: OpportunityOrigin;
  channel?: string;
  url?: string;
  description?: string;
  service?: string;
  estimatedCents?: number | null;
  difficulty?: Level;
  priority?: Level;
  status?: Exclude<OpportunityStatus, "converted">;
  notes?: string;
  nextFollowUp?: string | null;
  /** Explicit extension of an existing order of this agent (the server stores its root). Only Gabriel can change or clear it later. */
  parentOpportunityId?: string | null;
}

export const listOpportunities = () => request<{ opportunities: Opportunity[] }>("/opportunities").then((r) => r.opportunities);
export const createOpportunity = (input: OpportunityFields & { id: string }) =>
  request<{ opportunity: Opportunity }>("/opportunities", { method: "POST", body: input }).then((r) => r.opportunity);
export const updateOpportunity = (input: Partial<OpportunityFields> & { id: string; expectedVersion: number }) =>
  request<{ opportunity: Opportunity }>("/opportunities", { method: "PATCH", body: input }).then((r) => r.opportunity);
/** Permanently deletes one of your opportunities without quotes or extensions; otherwise mark it «Descartada». */
export const deleteOpportunity = (input: { id: string; expectedVersion: number }) =>
  request<{ deleted: string }>("/opportunities", { method: "DELETE", body: input }).then((r) => r.deleted);

// Presupuestos

export interface QuoteFields {
  items: QuoteItem[];
  discountCents: number;
  scope: string;
  deliveryDays: number;
  revisionsIncluded: number;
}

export type QuoteActionInput =
  | { action: "request_approval"; note?: string }
  | { action: "send"; channel?: string; note?: string }
  | { action: "client_response"; response: string; outcome: "negotiating" | "declined" }
  | { action: "accept"; evidence: string; evidenceUrl?: string }
  | { action: "cancel"; note?: string };

export const listQuotes = () => request<{ quotes: Quote[] }>("/quotes").then((r) => r.quotes);
export const createQuote = (input: QuoteFields & { id: string; opportunityId: string }) =>
  request<{ quote: Quote }>("/quotes", { method: "POST", body: input }).then((r) => r.quote);
export const updateQuote = (input: QuoteFields & { id: string; expectedVersion: number }) =>
  request<{ quote: Quote }>("/quotes", { method: "PATCH", body: input }).then((r) => r.quote);
export const quoteAction = (id: string, expectedVersion: number, input: QuoteActionInput) =>
  request<{ quote: Quote }>("/quote-action", { method: "POST", body: { id, expectedVersion, ...input } }).then((r) => r.quote);

/** E-mail send of a quote (simulated in Preview; disabled in production until configured). One new UUID per attempt. */
export interface QuoteEmailInput {
  expectedVersion: number;
  to: string;
  message: string;
  idempotencyKey: string;
}
export const sendQuoteEmail = (quoteId: string, input: QuoteEmailInput) =>
  request<{ quote: Quote; send: QuoteSendRecord; replayed?: boolean }>("/quote-email", { method: "POST", body: { quoteId, ...input } });
export const listQuoteSends = (quoteId?: string) =>
  request<{ sends: QuoteSendRecord[] }>(`/quote-email${quoteId ? `?quoteId=${encodeURIComponent(quoteId)}` : ""}`).then((r) => r.sends);

// Pedidos

export interface ProgressFields {
  workStatus: "in_progress" | "ready";
  progressPercent?: number;
  progressNote?: string;
  revisionsUsed?: number;
}

export const listOrders = () => request<{ orders: Order[] }>("/orders").then((r) => r.orders);
export const createOrder = (id: string, quoteId: string) =>
  request<{ order: Order }>("/orders", { method: "POST", body: { id, quoteId } }).then((r) => r.order);
export const updateOrderProgress = (input: ProgressFields & { id: string; expectedVersion: number }) =>
  request<{ order: Order }>("/orders", { method: "PATCH", body: input }).then((r) => r.order);
export const addDeliverable = (input: { id: string; orderId: string; name: string; reference: string }) =>
  request<{ deliverable: Deliverable }>("/deliverables", { method: "POST", body: input }).then((r) => r.deliverable);
export const registerDelivery = (orderId: string, expectedVersion: number, note?: string) =>
  request<{ order: Order }>("/deliveries", { method: "POST", body: { orderId, expectedVersion, note } }).then((r) => r.order);

// Enlaces de pago (Stripe Checkout). El importe lo decide el servidor; aqui solo se pide generar, consultar o avisar de la copia.

export type PaymentLinkAction = "generate" | "refresh" | "shared";

export const paymentLinkAction = (orderId: string, action: PaymentLinkAction) =>
  request<{ order: Order; checkout: AgentCheckout | null }>("/payment-links", { method: "POST", body: { orderId, action } });

// Intervenciones y actividad

export const listInterventions = () => request<{ interventions: AgentIntervention[] }>("/interventions").then((r) => r.interventions);
export const createIntervention = (input: {
  id: string;
  message: string;
  urgency?: InterventionUrgency;
  entityType?: "opportunity" | "quote" | "order";
  entityId?: string;
}) => request<{ intervention: AgentIntervention }>("/interventions", { method: "POST", body: input }).then((r) => r.intervention);

export const listActivity = (limit = 200) => request<{ activity: AgentActivity[] }>(`/activity${query({ limit })}`).then((r) => r.activity);
