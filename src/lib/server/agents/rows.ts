// Filas de Turso -> objetos de la API (camelCase). Nunca exponen hashes ni ids de usuarios propietarios.
import { paymentConfirmation } from "@/lib/agents/payment-origin";
import {
  DEFAULT_COMMERCIAL_PREFS, type CommercialPrefs,
} from "@/types/agents";
import type {
  ActivityActor, ActivityEntity, ActivitySource, Agent, AgentActivity, AgentExpense, AgentInstruction, AgentIntervention,
  AgentPayment, AgentSettings, CheckoutSessionStatus, AgentStatus, ApprovalDecision, Deliverable, InterventionStatus, InterventionUrgency, Level,
  Opportunity, OpportunityOrigin, OpportunityStatus, OrderWorkStatus, PaymentKind, PaymentProviderId, PaymentStatus,
  QuoteApproval, QuoteItem, QuoteStatus,
} from "@/types/agents";

type Row = Record<string, unknown>;

const text = (value: unknown) => (value === null || value === undefined ? "" : String(value));
const nullableText = (value: unknown) => (value === null || value === undefined ? null : String(value));
const int = (value: unknown) => Number(value ?? 0);
const nullableInt = (value: unknown) => (value === null || value === undefined ? null : Number(value));

export function rowToAgent(row: Row): Agent {
  return {
    id: text(row.id),
    handle: text(row.handle),
    displayName: text(row.display_name),
    commercialName: text(row.commercial_name),
    status: text(row.status) as AgentStatus,
    hasCredential: typeof row.passphrase_hash === "string" && row.passphrase_hash.length > 0,
    createdAt: text(row.created_at),
    updatedAt: text(row.updated_at),
    version: int(row.version),
  };
}

export function rowToSettings(row: Row): AgentSettings {
  return {
    agentId: text(row.agent_id),
    goalCents: int(row.goal_cents),
    approvalThresholdCents: int(row.approval_threshold_cents),
    currency: "EUR",
    timezone: "Europe/Madrid",
    vatRateBps: nullableInt(row.vat_rate_bps),
    commercialPrefs: parseCommercialPrefs(row.commercial_prefs),
    version: int(row.version),
    updatedAt: text(row.updated_at),
  };
}

/** Stored commercial preferences over the defaults: a missing, malformed or mistyped field falls back to its default. */
export function parseCommercialPrefs(value: unknown): CommercialPrefs {
  let stored: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(text(value) || "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) stored = parsed;
  } catch {
    stored = {};
  }
  const pick = <K extends keyof CommercialPrefs>(key: K): CommercialPrefs[K] =>
    (typeof stored[key] === typeof DEFAULT_COMMERCIAL_PREFS[key] ? stored[key] : DEFAULT_COMMERCIAL_PREFS[key]) as CommercialPrefs[K];
  return {
    launchStrategy: pick("launchStrategy"),
    pricingGuidelines: pick("pricingGuidelines"),
    preferSmallQuickJobs: pick("preferSmallQuickJobs"),
    freePricingNoMinimum: pick("freePricingNoMinimum"),
  };
}

export function rowToOpportunity(row: Row): Opportunity {
  return {
    id: text(row.id),
    agentId: text(row.agent_id),
    origin: text(row.origin) as OpportunityOrigin,
    detectedAt: text(row.detected_at),
    clientAlias: text(row.client_alias),
    channel: text(row.channel),
    url: text(row.url),
    description: text(row.description),
    service: text(row.service),
    estimatedCents: nullableInt(row.estimated_cents),
    difficulty: text(row.difficulty) as Level,
    priority: text(row.priority) as Level,
    status: text(row.status) as OpportunityStatus,
    notes: text(row.notes),
    nextFollowUp: nullableText(row.next_follow_up),
    parentOpportunityId: nullableText(row.parent_opportunity_id) || null,
    createdAt: text(row.created_at),
    updatedAt: text(row.updated_at),
    version: int(row.version),
  };
}

export function parseItems(value: unknown): QuoteItem[] {
  try {
    const items = JSON.parse(text(value));
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}

/** Presupuesto sin los campos derivados (approvalState, lastDecision): los calcula queries.ts. */
export function rowToQuoteBase(row: Row) {
  return {
    id: text(row.id),
    agentId: text(row.agent_id),
    opportunityId: text(row.opportunity_id),
    number: text(row.number),
    clientName: text(row.client_name),
    items: parseItems(row.items),
    discountCents: int(row.discount_cents),
    scope: text(row.scope),
    deliveryDays: int(row.delivery_days),
    revisionsIncluded: int(row.revisions_included),
    subtotalCents: int(row.subtotal_cents),
    totalCents: int(row.total_cents),
    status: text(row.status) as QuoteStatus,
    revision: int(row.revision),
    clientResponse: text(row.client_response),
    acceptanceEvidence: text(row.acceptance_evidence),
    acceptanceEvidenceUrl: text(row.acceptance_evidence_url),
    sentAt: nullableText(row.sent_at),
    acceptedAt: nullableText(row.accepted_at),
    createdAt: text(row.created_at),
    updatedAt: text(row.updated_at),
    version: int(row.version),
  };
}

export function rowToApproval(row: Row): QuoteApproval {
  return {
    id: text(row.id),
    quoteId: text(row.quote_id),
    revision: int(row.revision),
    decision: text(row.decision) as ApprovalDecision,
    note: text(row.note),
    createdAt: text(row.created_at),
  };
}

export function rowToDeliverable(row: Row): Deliverable {
  return { id: text(row.id), orderId: text(row.order_id), name: text(row.name), reference: text(row.reference), createdAt: text(row.created_at) };
}

/** Pedido sin los campos derivados (cobro y entregables). */
export function rowToOrderBase(row: Row) {
  return {
    id: text(row.id),
    agentId: text(row.agent_id),
    quoteId: text(row.quote_id),
    opportunityId: text(row.opportunity_id),
    code: text(row.code),
    clientName: text(row.client_name),
    service: text(row.service),
    amountCents: int(row.amount_cents),
    workStatus: text(row.work_status) as OrderWorkStatus,
    progressPercent: int(row.progress_percent),
    progressNote: text(row.progress_note),
    dueOn: nullableText(row.due_on),
    revisionsIncluded: int(row.revisions_included),
    revisionsUsed: int(row.revisions_used),
    deliveryNote: text(row.delivery_note),
    deliveredAt: nullableText(row.delivered_at),
    sandbox: int(row.sandbox) === 1,
    createdAt: text(row.created_at),
    updatedAt: text(row.updated_at),
    version: int(row.version),
  };
}

export function rowToPayment(row: Row): AgentPayment {
  return {
    id: text(row.id),
    orderId: text(row.order_id),
    agentId: text(row.agent_id),
    provider: text(row.provider) as PaymentProviderId,
    providerRef: text(row.provider_ref),
    kind: text(row.kind) as PaymentKind,
    amountCents: int(row.amount_cents),
    commissionCents: int(row.commission_cents),
    status: text(row.status) as PaymentStatus,
    simulated: int(row.simulated) === 1,
    note: text(row.note),
    confirmedAt: nullableText(row.confirmed_at),
    createdAt: text(row.created_at),
    confirmation: paymentConfirmation({ provider: text(row.provider) as PaymentProviderId, providerRef: text(row.provider_ref), confirmedBy: text(row.confirmed_by) }),
  };
}

export function rowToExpense(row: Row): AgentExpense {
  return {
    id: text(row.id),
    agentId: text(row.agent_id),
    orderId: nullableText(row.order_id),
    description: text(row.description),
    amountCents: int(row.amount_cents),
    simulated: int(row.simulated) === 1,
    incurredOn: text(row.incurred_on),
    createdAt: text(row.created_at),
  };
}

export function rowToActivity(row: Row): AgentActivity {
  return {
    id: text(row.id),
    agentId: text(row.agent_id),
    actor: text(row.actor) as ActivityActor,
    source: text(row.source) as ActivitySource,
    action: text(row.action),
    entityType: text(row.entity_type) as ActivityEntity,
    entityId: nullableText(row.entity_id),
    result: text(row.result),
    summary: text(row.summary),
    evidenceText: text(row.evidence_text),
    evidenceUrl: text(row.evidence_url),
    createdAt: text(row.created_at),
    ...(row.client_name !== undefined ? { clientName: text(row.client_name) } : {}),
  };
}

export function rowToInstruction(row: Row): AgentInstruction {
  return {
    id: text(row.id),
    agentId: text(row.agent_id),
    body: text(row.body),
    active: int(row.active) === 1,
    createdAt: text(row.created_at),
    updatedAt: text(row.updated_at),
    version: int(row.version),
  };
}

export function rowToIntervention(row: Row): AgentIntervention {
  return {
    id: text(row.id),
    agentId: text(row.agent_id),
    entityType: nullableText(row.entity_type) as ActivityEntity | null,
    entityId: nullableText(row.entity_id),
    message: text(row.message),
    urgency: text(row.urgency) as InterventionUrgency,
    status: text(row.status) as InterventionStatus,
    resolution: text(row.resolution),
    resolvedAt: nullableText(row.resolved_at),
    createdAt: text(row.created_at),
    version: int(row.version),
  };
}

/** Stored Stripe link (all columns). Views for the agent and the owner are built in queries.ts. */
export interface CheckoutRecord {
  id: string;
  orderId: string;
  agentId: string;
  livemode: boolean;
  amountCents: number;
  status: CheckoutSessionStatus;
  stripeSessionId: string | null;
  paymentIntentId: string | null;
  url: string;
  paymentId: string | null;
  feeCents: number | null;
  netCents: number | null;
  reviewReason: string;
  sharedAt: string | null;
  expiresAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export function rowToCheckout(row: Row): CheckoutRecord {
  return {
    id: text(row.id),
    orderId: text(row.order_id),
    agentId: text(row.agent_id),
    livemode: int(row.livemode) === 1,
    amountCents: int(row.amount_cents),
    status: text(row.status) as CheckoutSessionStatus,
    stripeSessionId: nullableText(row.stripe_session_id),
    paymentIntentId: nullableText(row.payment_intent_id),
    url: text(row.url),
    paymentId: nullableText(row.payment_id),
    feeCents: nullableInt(row.fee_cents),
    netCents: nullableInt(row.net_cents),
    reviewReason: text(row.review_reason),
    sharedAt: nullableText(row.shared_at),
    expiresAt: nullableText(row.expires_at),
    completedAt: nullableText(row.completed_at),
    createdAt: text(row.created_at),
    updatedAt: text(row.updated_at),
  };
}
