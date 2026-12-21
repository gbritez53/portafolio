// Agentes (Dot y futuros): tipos compartidos por el dominio, la API y las interfaces.
// Identificadores de estado en ingles; las etiquetas en espanol son las que ve la UI.
// Todos los importes van en centimos enteros de euro.

export type AgentStatus = "pending" | "active" | "suspended";
export const AGENT_STATUS_LABELS: Record<AgentStatus, string> = {
  pending: "Pendiente de vincular",
  active: "Activo",
  suspended: "Suspendido",
};

export type OpportunityStatus = "detected" | "analyzed" | "contacted" | "negotiating" | "converted" | "discarded";
export const OPPORTUNITY_STATUSES: OpportunityStatus[] = ["detected", "analyzed", "contacted", "negotiating", "converted", "discarded"];
export const OPPORTUNITY_STATUS_LABELS: Record<OpportunityStatus, string> = {
  detected: "Detectada",
  analyzed: "Analizada",
  contacted: "Contactada",
  negotiating: "En negociación",
  converted: "Convertida",
  discarded: "Descartada",
};

/** Origen: encontrada por el agente o solicitud recibida (formulario, correo...). */
export type OpportunityOrigin = "found" | "inbound";
export const OPPORTUNITY_ORIGIN_LABELS: Record<OpportunityOrigin, string> = {
  found: "Encontrada por el agente",
  inbound: "Solicitud recibida",
};

export type Level = "low" | "medium" | "high";
export const LEVEL_LABELS: Record<Level, string> = { low: "Baja", medium: "Media", high: "Alta" };

export type QuoteStatus =
  | "draft"
  | "pending_approval"
  | "approved"
  | "changes_requested"
  | "rejected"
  | "sent"
  | "accepted"
  | "cancelled";
export const QUOTE_STATUSES: QuoteStatus[] = ["draft", "pending_approval", "approved", "changes_requested", "rejected", "sent", "accepted", "cancelled"];
export const QUOTE_STATUS_LABELS: Record<QuoteStatus, string> = {
  draft: "Borrador",
  pending_approval: "Pendiente de aprobación",
  approved: "Aprobado",
  changes_requested: "Cambios solicitados",
  rejected: "Rechazado",
  sent: "Enviado",
  accepted: "Aceptado",
  cancelled: "Cancelado",
};

/** Estado de aprobacion calculado por el servidor para la revision actual del presupuesto. */
export type QuoteApprovalState = "not_required" | "required" | "pending" | "approved" | "changes_requested" | "rejected";
export const QUOTE_APPROVAL_STATE_LABELS: Record<QuoteApprovalState, string> = {
  not_required: "No necesita aprobación",
  required: "Necesita aprobación de Gabriel",
  pending: "Esperando aprobación",
  approved: "Aprobado por Gabriel",
  changes_requested: "Gabriel pidió cambios",
  rejected: "Rechazado por Gabriel",
};

export type ApprovalDecision = "approved" | "rejected" | "changes_requested";
export const APPROVAL_DECISION_LABELS: Record<ApprovalDecision, string> = {
  approved: "Aprobado",
  rejected: "Rechazado",
  changes_requested: "Modificaciones solicitadas",
};

export type OrderWorkStatus = "pending" | "in_progress" | "ready" | "delivered" | "cancelled";
export const ORDER_WORK_STATUS_LABELS: Record<OrderWorkStatus, string> = {
  pending: "Pendiente de empezar",
  in_progress: "En curso",
  ready: "Listo para entregar",
  delivered: "Entregado",
  cancelled: "Cancelado",
};

/** Estado del cobro: lo calcula el servidor a partir de los pagos confirmados, nunca lo envia el agente. */
export type OrderPaymentStatus = "unpaid" | "paid" | "refunded";
export const ORDER_PAYMENT_STATUS_LABELS: Record<OrderPaymentStatus, string> = {
  unpaid: "Pendiente de cobro",
  paid: "Cobrado",
  refunded: "Devuelto",
};

export type PaymentKind = "payment" | "refund";
export type PaymentStatus = "pending" | "confirmed" | "failed";
export type PaymentProviderId = "manual" | "simulated" | "stripe";
/** Rules and labels: src/lib/agents/payment-origin.ts. */
export type PaymentOrigin = "stripe_live" | "stripe_test" | "internal_simulation" | "manual";
export type PaymentConfirmation = "webhook" | "sync" | "owner" | "unknown";
export const PAYMENT_PROVIDER_LABELS: Record<PaymentProviderId, string> = {
  manual: "Confirmado manualmente",
  simulated: "Simulación interna (sin Stripe)",
  stripe: "Stripe",
};

export type ActivityActor = "agent" | "owner" | "system";
export const ACTIVITY_ACTOR_LABELS: Record<ActivityActor, string> = { agent: "Agente", owner: "Gabriel", system: "Sistema" };

/** agent: lo declara el agente (no verificable por el sistema). server: hecho comprobado por el servidor. */
export type ActivitySource = "agent" | "server";
export const ACTIVITY_SOURCE_LABELS: Record<ActivitySource, string> = {
  agent: "Registrado por el agente",
  server: "Verificado por el servidor",
};

export type ActivityEntity = "agent" | "session" | "opportunity" | "quote" | "order" | "deliverable" | "payment" | "intervention" | "instruction" | "settings" | "expense";

export const ACTIVITY_ACTION_LABELS: Record<string, string> = {
  "invitation.created": "Invitación de acceso creada",
  "invitation.redeemed": "Invitación canjeada",
  "session.login": "Inicio de sesión",
  "session.logout": "Cierre de sesión",
  "agent.created": "Agente registrado",
  "agent.suspended": "Acceso suspendido",
  "agent.activated": "Acceso activado",
  "agent.sessions_revoked": "Sesiones revocadas",
  "agent.access_reset": "Acceso restablecido",
  "opportunity.created": "Oportunidad registrada",
  "opportunity.updated": "Oportunidad actualizada",
  "opportunity.deleted": "Oportunidad eliminada",
  "quote.created": "Presupuesto creado",
  "quote.updated": "Presupuesto modificado",
  "quote.approval_requested": "Aprobación solicitada",
  "quote.sent": "Envío de presupuesto registrado manualmente",
  "quote.client_response": "Respuesta del cliente registrada",
  "quote.accepted": "Aceptación registrada",
  "quote.cancelled": "Presupuesto cancelado",
  "quote.email_simulated": "Envío simulado del presupuesto (sin correo real)",
  "quote.email_sent": "Presupuesto enviado por correo mediante proveedor",
  "quote.email_failed": "Error al enviar el presupuesto por correo",
  "order.created": "Pedido creado",
  "order.progress": "Progreso actualizado",
  "deliverable.added": "Entregable adjuntado",
  "order.delivered": "Entrega registrada",
  "intervention.requested": "Intervención solicitada",
  "quote.approved": "Presupuesto aprobado por Gabriel",
  "quote.rejected": "Presupuesto rechazado por Gabriel",
  "quote.changes_requested": "Gabriel pidió modificaciones",
  "instruction.created": "Instrucción añadida",
  "instruction.updated": "Instrucción modificada",
  "instruction.deactivated": "Instrucción desactivada",
  "instruction.activated": "Instrucción reactivada",
  "settings.updated": "Configuración actualizada",
  "intervention.resolved": "Intervención resuelta",
  "expense.recorded": "Gasto registrado",
  "payment.confirmed": "Cobro confirmado",
  "payment.simulated": "Cobro de prueba",
  "payment.refunded": "Devolución registrada",
  "autonomo.draft_prepared": "Borrador de factura preparado",
  "autonomo.draft_deleted": "Borrador de factura eliminado",
};

export interface Agent {
  id: string;
  handle: string;
  displayName: string;
  /** Commercial alias shown to people (e.g. "Vera"); '' = use displayName. The handle stays the internal identity. */
  commercialName: string;
  status: AgentStatus;
  hasCredential: boolean;
  createdAt: string;
  updatedAt: string;
  version: number;
}

export interface AgentSettings {
  agentId: string;
  goalCents: number;
  approvalThresholdCents: number;
  currency: "EUR";
  timezone: "Europe/Madrid";
  /** IVA en puntos basicos (2100 = 21 %). null: desconocido, no se calculan base ni IVA. */
  vatRateBps: number | null;
  /** Commercial preferences written by Gabriel and read by the agent (S12). */
  commercialPrefs: CommercialPrefs;
  version: number;
  updatedAt: string;
}

/** Commercial policy the agent follows below the approval limit. Texts are plain, up to 2000 characters. */
export interface CommercialPrefs {
  launchStrategy: string;
  pricingGuidelines: string;
  preferSmallQuickJobs: boolean;
  freePricingNoMinimum: boolean;
}

/** Values used while Gabriel has not saved any preference (assumption A6: the policy he described). */
export const DEFAULT_COMMERCIAL_PREFS: CommercialPrefs = {
  launchStrategy: "",
  pricingGuidelines: "",
  preferSmallQuickJobs: true,
  freePricingNoMinimum: true,
};

/** Name shown in the panels and documents: the commercial alias when set, otherwise the internal display name. */
export const agentLabel = (agent: Pick<Agent, "displayName" | "commercialName">) => agent.commercialName.trim() || agent.displayName;

export const DEFAULT_GOAL_CENTS = 6000;
export const DEFAULT_APPROVAL_THRESHOLD_CENTS = 10000;
export const AGENT_CURRENCY = "EUR" as const;
export const AGENT_TIMEZONE = "Europe/Madrid" as const;

export interface Opportunity {
  id: string;
  agentId: string;
  origin: OpportunityOrigin;
  detectedAt: string;
  clientAlias: string;
  channel: string;
  url: string;
  description: string;
  service: string;
  estimatedCents: number | null;
  difficulty: Level;
  priority: Level;
  status: OpportunityStatus;
  notes: string;
  nextFollowUp: string | null;
  /**
   * Root order this opportunity extends («ampliación»), always a root itself; null = independent order. The approval
   * limit sums the live quotes of the root and all its extensions. Optional only for older fixtures: the API always sends it.
   */
  parentOpportunityId?: string | null;
  createdAt: string;
  updatedAt: string;
  version: number;
}

export interface QuoteItem {
  description: string;
  quantity: number;
  unitCents: number;
}

/** Contenido relevante: cualquier cambio sube la revision e invalida la aprobacion anterior. */
export interface QuoteContent {
  items: QuoteItem[];
  discountCents: number;
  scope: string;
  deliveryDays: number;
  revisionsIncluded: number;
}

export interface Quote extends QuoteContent {
  id: string;
  agentId: string;
  opportunityId: string;
  number: string;
  clientName: string;
  subtotalCents: number;
  totalCents: number;
  status: QuoteStatus;
  revision: number;
  /** Lo calcula el servidor: total acumulado del mismo trabajo >= limite de aprobacion. */
  approvalRequired: boolean;
  approvalState: QuoteApprovalState;
  /** Nota de la ultima decision de Gabriel sobre este presupuesto (cualquier revision). */
  lastDecision: QuoteApproval | null;
  clientResponse: string;
  acceptanceEvidence: string;
  acceptanceEvidenceUrl: string;
  sentAt: string | null;
  acceptedAt: string | null;
  createdAt: string;
  updatedAt: string;
  version: number;
}

export interface QuoteApproval {
  id: string;
  quoteId: string;
  revision: number;
  decision: ApprovalDecision;
  note: string;
  createdAt: string;
}

export interface Deliverable {
  id: string;
  orderId: string;
  name: string;
  reference: string;
  createdAt: string;
}

export interface Order {
  id: string;
  agentId: string;
  quoteId: string;
  opportunityId: string;
  code: string;
  clientName: string;
  service: string;
  amountCents: number;
  paymentStatus: OrderPaymentStatus;
  /** true si el cobro que lo desbloquea es simulado (no cuenta como ingreso real). Solo posible en pedidos de prueba. */
  paymentSimulated: boolean;
  /** Pedido de prueba (D9): creado fuera de Production. Solo estos admiten pagos simulados o de Stripe en modo prueba. */
  sandbox: boolean;
  workStatus: OrderWorkStatus;
  progressPercent: number;
  progressNote: string;
  dueOn: string | null;
  revisionsIncluded: number;
  revisionsUsed: number;
  deliveryNote: string;
  deliveredAt: string | null;
  deliverables: Deliverable[];
  /** Latest Stripe payment link, null when none was ever generated. */
  checkout: AgentCheckout | null;
  createdAt: string;
  updatedAt: string;
  version: number;
}

/** Stripe Checkout link of an order, as stored (agent_checkout_sessions.status). */
export type CheckoutSessionStatus = "creating" | "open" | "processing" | "paid" | "failed" | "expired" | "canceled" | "needs_review";

/** What Vera sees for the payment link of an order. */
export type PaymentLinkState =
  | "not_generated"
  | "generated"
  | "awaiting_payment"
  | "processing"
  | "paid"
  | "failed"
  | "expired"
  | "canceled"
  | "partially_refunded"
  | "refunded"
  | "needs_review";
export const PAYMENT_LINK_STATE_LABELS: Record<PaymentLinkState, string> = {
  not_generated: "Pendiente de generar enlace",
  generated: "Enlace generado",
  awaiting_payment: "Esperando pago",
  processing: "Pago en procesamiento",
  paid: "Pago confirmado",
  failed: "Pago fallido",
  expired: "Enlace caducado",
  canceled: "Enlace cancelado",
  partially_refunded: "Reembolso parcial",
  refunded: "Reembolso completo",
  needs_review: "Requiere revisión de Gabriel",
};

/** Latest payment link of an order, without fees or Stripe identifiers: this is what the agent receives. */
export interface AgentCheckout {
  id: string;
  status: CheckoutSessionStatus;
  state: PaymentLinkState;
  /** false: Stripe test mode; its payments never count as real income. */
  livemode: boolean;
  amountCents: number;
  /** Hosted Stripe URL, only while the link can still be paid. */
  url: string | null;
  expiresAt: string | null;
  sharedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  refundedCents: number;
}

/** Owner view of a link: adds the Stripe references and the real fee. */
export interface OwnerCheckout extends AgentCheckout {
  stripeSessionId: string | null;
  paymentIntentId: string | null;
  paymentId: string | null;
  feeCents: number | null;
  netCents: number | null;
  reviewReason: string;
}

export interface AgentPayment {
  id: string;
  orderId: string;
  agentId: string;
  provider: PaymentProviderId;
  providerRef: string;
  kind: PaymentKind;
  amountCents: number;
  commissionCents: number;
  status: PaymentStatus;
  simulated: boolean;
  note: string;
  confirmedAt: string | null;
  createdAt: string;
  /** How it was confirmed; derived on the server, never the raw `confirmed_by` (it may hold the owner id). */
  confirmation: PaymentConfirmation;
}

export interface AgentExpense {
  id: string;
  agentId: string;
  orderId: string | null;
  description: string;
  amountCents: number;
  simulated: boolean;
  incurredOn: string;
  createdAt: string;
}

export interface AgentActivity {
  id: string;
  agentId: string;
  actor: ActivityActor;
  source: ActivitySource;
  action: string;
  entityType: ActivityEntity;
  entityId: string | null;
  result: string;
  summary: string;
  evidenceText: string;
  evidenceUrl: string;
  createdAt: string;
  /** Client of the row's opportunity, quote or order, joined by the server when listing; absent elsewhere. */
  clientName?: string;
}

export interface AgentInstruction {
  id: string;
  agentId: string;
  body: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
  version: number;
}

export type InterventionStatus = "open" | "resolved";
export const INTERVENTION_STATUS_LABELS: Record<InterventionStatus, string> = { open: "Abierta", resolved: "Resuelta" };
export type InterventionUrgency = "normal" | "high";
export const INTERVENTION_URGENCY_LABELS: Record<InterventionUrgency, string> = { normal: "Normal", high: "Urgente" };

export interface AgentIntervention {
  id: string;
  agentId: string;
  entityType: ActivityEntity | null;
  entityId: string | null;
  message: string;
  urgency: InterventionUrgency;
  status: InterventionStatus;
  resolution: string;
  resolvedAt: string | null;
  createdAt: string;
  version: number;
}

export interface AgentMetrics {
  goalCents: number;
  /** Cobros reales confirmados menos devoluciones (simulated = 0). */
  collectedCents: number;
  /** 0..100, null si no hay objetivo. */
  progressPercent: number | null;
  /** null: IVA desconocido, no se inventan importes fiscales. */
  taxBaseCents: number | null;
  vatCents: number | null;
  commissionsCents: number;
  expensesCents: number;
  marginCents: number;
  pendingIncomeCents: number;
  quotesSent: number;
  salesClosed: number;
  jobsInProgress: number;
  jobsDelivered: number;
  /** 0..1, null si todavia no se envio ningun presupuesto. */
  conversionRate: number | null;
  simulated: { collectedCents: number; payments: number };
}

/** Lo que el agente puede y no puede hacer (visible en /dot y en la configuracion del panel). */
export const AGENT_PERMISSIONS: { allowed: string[]; denied: string[] } = {
  allowed: [
    "Registrar y actualizar sus oportunidades, y eliminar las que no interesan si no tienen presupuestos ni ampliaciones.",
    "Crear y modificar sus presupuestos.",
    "Solicitar la aprobación de Gabriel.",
    "Registrar contactos, respuestas de clientes y aceptaciones con evidencia.",
    "Crear pedidos desde presupuestos aceptados y actualizar su progreso.",
    "Adjuntar referencias de entregables y registrar entregas de pedidos cobrados.",
    "Solicitar la intervención de Gabriel.",
    "Consultar su misión, sus métricas, sus instrucciones y su propio historial.",
  ],
  denied: [
    "Entrar en /admin ni usar la bóveda.",
    "Aprobar sus propios presupuestos.",
    "Confirmar pagos.",
    "Cambiar el objetivo, el límite de aprobación ni otras configuraciones.",
    "Emitir facturas oficiales.",
    "Consultar operaciones de otros agentes.",
    "Modificar o borrar el historial de actividad.",
  ],
};

// Panel del propietario (/admin/api/user-vault/agents/*): respuestas calculadas siempre por el servidor.

/** Aviso fijo de todo bloque simulado: nunca se mezcla con los importes reales. */
export const SIMULATED_LABEL = "Datos de prueba (pagos simulados y pedidos de prueba): no cuentan como ingresos reales.";

/** Aviso de la configuracion de acceso. */
export const AGENT_ACCESS_NOTE = "Estos controles afectan al acceso al panel y no controlan directamente el agente de ChatGPT.";

export interface SimulatedSummary {
  label: string;
  collectedCents: number;
  payments: number;
}

export interface AgentOverview extends Agent {
  lastActivityAt: string | null;
  lastSeenAt: string | null;
  activeSessions: number;
  settings: AgentSettings;
  metrics: AgentMetrics;
}

export interface OwnerOverview {
  agents: AgentOverview[];
  /** Unfiltered record counts. A sale is one order with a confirmed payment. */
  tabCounts: { opportunities: number; quotes: number; orders: number; sales: number; testSales: number; activity: number };
  /** Solo datos reales (simulated = 0) de todos los agentes; el objetivo es la suma de sus objetivos. */
  totals: AgentMetrics;
  simulated: SimulatedSummary;
  pending: { approvals: number; interventions: number };
  recentActivity: AgentActivity[];
}

/** Presupuesto con su historial de decisiones (todas las revisiones) y de cambios (actividad). */
export interface OwnerQuote extends Quote {
  approvals: QuoteApproval[];
  history: AgentActivity[];
  /** Every e-mail send attempt of the quote (any revision), oldest first. */
  sends: QuoteSendRecord[];
}

/** simulated: Preview/local, nothing leaves the server. provider: a real e-mail provider (disabled until configured). */
export type QuoteSendMode = "simulated" | "provider";
/** sending: recorded before calling the provider; then simulated, sent (provider confirmed) or failed. */
export type QuoteSendStatus = "sending" | "simulated" | "sent" | "failed";

/** One e-mail send attempt of a quote revision (agent_quote_sends). Never carries provider secrets. */
export interface QuoteSendRecord {
  id: string;
  quoteId: string;
  revision: number;
  /** Frozen document (agent_quote_documents) attached to the e-mail; '' if the attempt stopped before freezing. */
  documentId: string;
  mode: QuoteSendMode;
  status: QuoteSendStatus;
  recipient: string;
  subject: string;
  message: string;
  provider: string;
  providerMessageId: string;
  error: string;
  retryable: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Pedido con sus cobros/devoluciones y su historial. Las entregas son `deliverables` + `deliveredAt`. */
export interface OwnerOrder extends Order {
  payments: AgentPayment[];
  /** Every Stripe link attempt of the order, oldest first, with its references and fee. */
  checkouts: OwnerCheckout[];
  history: AgentActivity[];
}

export type BillingStatus = "not_collected" | "ready_for_draft" | "draft_prepared";
export const BILLING_STATUS_LABELS: Record<BillingStatus, string> = {
  not_collected: "Sin cobro confirmado",
  ready_for_draft: "Pendiente de preparar borrador",
  draft_prepared: "Borrador preparado",
};

export interface AgentSale {
  orderId: string;
  /** Venta de un pedido de prueba (D9): siempre en el apartado de pruebas, nunca en lo real. */
  sandbox: boolean;
  orderCode: string;
  agentId: string;
  agentName: string;
  quoteId: string;
  quoteNumber: string;
  clientName: string;
  service: string;
  amountCents: number;
  paymentStatus: OrderPaymentStatus;
  /** true: solo lo cubren cobros de prueba (Stripe Sandbox o simulación interna). */
  simulated: boolean;
  /** Origen del cobro que cubre la venta; null si no hay ninguno. */
  paymentOrigin: PaymentOrigin | null;
  paidAt: string | null;
  /** Cobros confirmados menos devoluciones de esta venta (de su misma clase: reales o simulados). */
  collectedCents: number;
  /** null salvo que el tipo de IVA del agente este configurado: no se inventan importes fiscales. */
  taxBaseCents: number | null;
  vatCents: number | null;
  commissionsCents: number;
  expensesCents: number;
  marginCents: number;
  /** providerRef of the confirmed payment (PaymentIntent for Stripe, "stripe_test:<pi>" in test mode). */
  paymentRef: string | null;
  /** Stripe fee of the paid link of this order; null when the sale was not paid through Stripe or Stripe has not reported it. */
  stripeFeeCents: number | null;
  billingStatus: BillingStatus;
  /** Borrador privado del propietario (Autonomo) vinculado a esta venta. */
  draftId: string | null;
}

export interface SalesTotals {
  collectedCents: number;
  taxBaseCents: number | null;
  vatCents: number | null;
  commissionsCents: number;
  expensesCents: number;
  marginCents: number;
  /** Stripe fees of the sales in this bucket (already subtracted from marginCents). */
  stripeFeesCents: number;
}

export interface SalesReport {
  real: { totals: SalesTotals; sales: AgentSale[] };
  simulated: { label: string; totals: SalesTotals; sales: AgentSale[] };
  note: string;
}

export type IntegrationState =
  | "local_only"
  | "disabled"
  | "not_configured"
  | "not_connected"
  | "test_configured"
  | "test_verified"
  | "live_configured"
  | "config_error";
export const INTEGRATION_STATE_LABELS: Record<IntegrationState, string> = {
  local_only: "Solo en pruebas (Preview y local)",
  disabled: "Desactivado en producción",
  not_configured: "No configurado",
  not_connected: "No conectado",
  test_configured: "Configurado en pruebas",
  test_verified: "Conexión verificada en pruebas",
  live_configured: "Configurado en producción",
  config_error: "Error de configuración",
};

export interface IntegrationStatus {
  id: "simulated_payments" | "stripe" | "email" | "contact_form" | "file_storage";
  name: string;
  status: IntegrationState;
  statusLabel: string;
  description: string;
  /** true: the owner can run a connection check now (configuration complete). */
  canVerify?: boolean;
  /** ISO instant of the last connection check of the current key, if any. */
  checkedAt?: string | null;
}

/** Borradores privados de Autonomo: cifrados en el navegador con la DEK; el servidor nunca los descifra. */
export type AutonomoDraftSourceKind = "agent_order";
export const AUTONOMO_DRAFT_SOURCE_KINDS: AutonomoDraftSourceKind[] = ["agent_order"];

export interface AutonomoInvoiceDraftRecord {
  id: string;
  sourceKind: AutonomoDraftSourceKind;
  sourceId: string;
  payload: string;
  payloadIv: string;
  payloadVersion: number;
  createdAt: string;
  updatedAt: string;
}

/**
 * The runtime environment as /api/agent/me reports it (S4). Computed on the server only.
 * - Environment flags (allow*) say what this deployment allows; the agent's own permissions are `permissions`.
 * - `stripe` is what is configured here, and links are only "available" when the mode suits this environment.
 * - `rules` are fixed by the server and cannot be edited from the panel or by the agent.
 */
export interface AgentEnvironment {
  name: import("@/lib/environment").DeploymentName;
  label: string;
  /** False only when the environment could not be verified (`unknown`). */
  verified: boolean;
  isProduction: boolean;
  /** Orders created here are test orders. */
  isSandbox: boolean;
  requiresTestData: boolean;
  allowRealClients: boolean;
  /** Policy for contacting people. The server itself sends no email or messages in any environment. */
  allowExternalCommunications: boolean;
  /** Real commercial operations (real clients, real orders). */
  allowCommercialOperations: boolean;
  /** Internal simulation of a full sale with fictitious data. */
  allowTestOperations: boolean;
  allowRealPayments: boolean;
  stripe: { state: IntegrationState; label: string; mode: "test" | "live" | null; paymentLinksAvailable: boolean };
  rules: { title: string; intro: string[]; items: string[] };
  serverScope: string;
}
