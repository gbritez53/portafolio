// Cliente de la API de Agentes del propietario (/admin/api/user-vault/agents/*).
// El servidor decide propietario, permisos, totales y estado de los cobros; aqui solo se piden y se muestran.
import { ownerForbiddenFrom, isConflict, type OwnerForbidden } from "@/lib/agents-admin/errors";
import { withBase } from "@/lib/base-path";
import { ApiError } from "@/lib/user-vault-api";
import type {
  AgentActivity,
  AgentExpense,
  AgentInstruction,
  AgentIntervention,
  AgentOverview,
  AgentPayment,
  AgentSettings,
  ApprovalDecision,
  CommercialPrefs,
  IntegrationStatus,
  Opportunity,
  OpportunityStatus,
  OrderPaymentStatus,
  OrderWorkStatus,
  OwnerOrder,
  OwnerOverview,
  OwnerQuote,
  QuoteStatus,
  SalesReport,
} from "@/types/agents";

/** ApiError con el `code` y el cuerpo del servidor. Sigue siendo ApiError: un 401 bloquea la boveda igual. */
export class AgentsApiError extends ApiError {
  readonly code: string | undefined;
  readonly body: unknown;
  constructor(message: string, status: number, code: string | undefined, body: unknown) {
    super(message, status);
    this.name = "AgentsApiError";
    this.code = code;
    this.body = body;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(withBase(`/api/user-vault/agents/${path}`), {
    cache: "no-store",
    ...init,
    headers: init?.body ? { "Content-Type": "application/json" } : undefined,
  });
  if (!response.ok) {
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      // Sin JSON: mensaje generico.
    }
    const { error, code } = (body ?? {}) as { error?: unknown; code?: unknown };
    throw new AgentsApiError(
      typeof error === "string" ? error : "No se pudo completar la operación.",
      response.status,
      typeof code === "string" ? code : undefined,
      body,
    );
  }
  return (await response.json()) as T;
}

const send = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

const query = (params: Record<string, string | number | undefined | null>) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== null && value !== "") search.set(key, String(value));
  const text = search.toString();
  return text ? `?${text}` : "";
};

/** 403 de propiedad (owner_not_configured / not_owner), o null. */
export const ownerForbidden = (reason: unknown): OwnerForbidden | null =>
  reason instanceof AgentsApiError ? ownerForbiddenFrom(reason.status, reason.body) : null;

/** 409 por datos desactualizados (version, revision o estado): recargar y avisar. */
export const isStaleConflict = (reason: unknown) => reason instanceof AgentsApiError && isConflict(reason.status, reason.code);

export const errorMessage = (reason: unknown, fallback = "No se pudo completar la operación.") =>
  reason instanceof Error && reason.message ? reason.message : fallback;

// Lecturas

export const getOverview = (signal?: AbortSignal) => request<OwnerOverview>("overview", { signal });

export const listOpportunities = (filters: { agentId?: string; status?: OpportunityStatus }, signal?: AbortSignal) =>
  request<{ opportunities: Opportunity[] }>(`opportunities${query(filters)}`, { signal }).then((r) => r.opportunities);

export const listQuotes = (filters: { agentId?: string; status?: QuoteStatus; opportunityId?: string }, signal?: AbortSignal) =>
  request<{ quotes: OwnerQuote[] }>(`quotes${query(filters)}`, { signal }).then((r) => r.quotes);

export const listApprovals = (signal?: AbortSignal) => request<{ quotes: OwnerQuote[] }>("approvals", { signal }).then((r) => r.quotes);

export const listOrders = (filters: { agentId?: string; workStatus?: OrderWorkStatus; paymentStatus?: OrderPaymentStatus }, signal?: AbortSignal) =>
  request<{ orders: OwnerOrder[] }>(`orders${query(filters)}`, { signal }).then((r) => r.orders);

export const listActivity = (filters: { agentId?: string; entityType?: string; entityId?: string; limit?: number }, signal?: AbortSignal) =>
  request<{ activity: AgentActivity[] }>(`activity${query(filters)}`, { signal }).then((r) => r.activity);

export const getSales = (signal?: AbortSignal) => request<SalesReport>("sales", { signal });

export const getSettings = (agentId: string, signal?: AbortSignal) =>
  request<{ settings: AgentSettings }>(`settings${query({ agentId })}`, { signal }).then((r) => r.settings);

export type AccessAgent = Omit<AgentOverview, "settings" | "metrics">;
export interface AccessReport {
  agents: AccessAgent[];
  permissions: { allowed: string[]; denied: string[] };
  note: string;
}
export const getAccess = (signal?: AbortSignal) => request<AccessReport>("access", { signal });

export const listInstructions = (agentId: string, signal?: AbortSignal) =>
  request<{ instructions: AgentInstruction[] }>(`instructions${query({ agentId })}`, { signal }).then((r) => r.instructions);

export const listInterventions = (filters: { agentId?: string; status?: "open" | "resolved" }, signal?: AbortSignal) =>
  request<{ interventions: AgentIntervention[] }>(`interventions${query(filters)}`, { signal }).then((r) => r.interventions);

export const listExpenses = (filters: { agentId?: string; orderId?: string }, signal?: AbortSignal) =>
  request<{ expenses: AgentExpense[] }>(`expenses${query(filters)}`, { signal }).then((r) => r.expenses);

export const listIntegrations = (signal?: AbortSignal) =>
  request<{ integrations: IntegrationStatus[] }>("integrations", { signal }).then((r) => r.integrations);

export interface IntegrationCheckResult {
  verified: boolean;
  /** Safe message from the server when Stripe rejected the check; never a key or a raw Stripe payload. */
  error?: string;
  integrations: IntegrationStatus[];
}

/** Owner-only: one authenticated call to Stripe with the server key. A 409 means the configuration is incomplete. */
export const verifyIntegration = (id: "stripe") => request<IntegrationCheckResult>("integrations", send("POST", { action: "verify", id }));

// Escrituras (ids generados en el cliente para reintentos idempotentes; expectedVersion donde la API lo pide)

export const decideApproval = (body: {
  quoteId: string;
  expectedVersion: number;
  revision: number;
  decision: ApprovalDecision;
  note?: string;
  instruction?: string;
}) => request<{ quote: OwnerQuote; instruction?: AgentInstruction }>("approvals", send("POST", body));

export type AccessAction = "ensure" | "invite" | "suspend" | "activate" | "revoke_sessions" | "reset";
export interface AccessResult {
  agent: AccessAgent | null;
  /** Solo en invite/reset: se muestra una vez y no se guarda en ningun sitio del navegador. */
  invitation?: { code: string; expiresAt: string };
  revoked?: number;
}
export const accessAction = (action: AccessAction, agentId?: string) => request<AccessResult>("access", send("POST", { action, agentId }));

export const updateSettings = (body: {
  agentId: string;
  expectedVersion: number;
  goalCents?: number;
  approvalThresholdCents?: number;
  vatRateBps?: number | null;
  commercialName?: string;
  /** Partial change: only the fields sent are updated. */
  commercialPrefs?: Partial<CommercialPrefs>;
}) => request<{ settings: AgentSettings }>("settings", send("PATCH", body)).then((r) => r.settings);

/** Marks an opportunity as an extension of another order of the same agent (the root is stored), or null for an independent order. */
export const setOpportunityParent = (body: { id: string; expectedVersion: number; parentOpportunityId: string | null }) =>
  request<{ opportunity: Opportunity }>("opportunities", send("PATCH", body)).then((r) => r.opportunity);

/** Permanently deletes an opportunity without quotes, orders or extensions (409 has_quotes / has_extensions otherwise). */
export const deleteOpportunity = (body: { id: string; expectedVersion: number }) =>
  request<{ deleted: string }>("opportunities", send("DELETE", body)).then((r) => r.deleted);

export const createInstruction = (agentId: string, body: string) =>
  request<{ instruction: AgentInstruction }>("instructions", send("POST", { id: window.crypto.randomUUID(), agentId, body })).then((r) => r.instruction);

export const updateInstruction = (body: { id: string; expectedVersion: number; body?: string; active?: boolean }) =>
  request<{ instruction: AgentInstruction }>("instructions", send("PATCH", body)).then((r) => r.instruction);

export const resolveIntervention = (body: { id: string; expectedVersion: number; resolution: string }) =>
  request<{ intervention: AgentIntervention }>("interventions", send("PATCH", body)).then((r) => r.intervention);

export const createExpense = (body: { agentId: string; orderId?: string; description: string; amountCents: number; incurredOn?: string }) =>
  request<{ expense: AgentExpense }>("expenses", send("POST", { id: window.crypto.randomUUID(), ...body })).then((r) => r.expense);

export interface PaymentResult {
  outcome: "created" | "existing";
  payment: AgentPayment;
  order: OwnerOrder;
}

/** Cobro real confirmado por Gabriel. El importe lo pone el servidor desde el pedido. `id` lo genera quien llama (reintentos). */
export const confirmPayment = (body: { id: string; orderId: string; commissionCents?: number; note?: string }) =>
  request<PaymentResult>("payments", send("POST", { action: "confirm", ...body }));

export const refundPayment = (body: { id: string; orderId: string; amountCents: number; note?: string }) =>
  request<PaymentResult>("payments", send("POST", { action: "refund", ...body }));

/** Simulación interna (sin Stripe), solo en Preview y en local: el servidor lo rechaza en produccion y nunca cuenta como ingreso real. */
export const simulatePayment = (body: { id: string; orderId: string }) => request<PaymentResult>("simulated-payment", send("POST", body));
