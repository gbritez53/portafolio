import { useMemo, useState } from "react";
import { ChevronDown, CreditCard, FlaskConical, Package, ReceiptText, TriangleAlert, Undo2 } from "lucide-react";
import { ListFilter, ListTools } from "@/components/agents/ListTools";
import type { AgentsViewProps } from "@/components/agents/AgentsPage";
import { ActivityFeed, Disclosure } from "@/components/agents/compact";
import { Badge, Details, EmptyState, ErrorState, ExternalUrl, InlineError, Panel, paymentTone, ProgressBar, ResourceView, smallButtonClass, smallPrimaryButtonClass, TextBlock, type Tone } from "@/components/agents/ui";
import { FinanceDialog, inputClass, labelClass, primaryButtonClass, secondaryButtonClass } from "@/components/finances/FinanceDialog";
import { useAgentsResource, type CommandResult } from "@/hooks/useAgentsAdmin";
import { confirmPayment, listIntegrations, listOrders, listQuotes, refundPayment, simulatePayment, type PaymentResult } from "@/lib/agents-admin-api";
import { centsToInput, formatCents, formatDateTime, formatDay, parseEurosInput, safeExternalUrl } from "@/lib/agents-admin/format";
import { searchRecords, countBy } from "@/lib/agents-admin/filters";
import { refundableCents } from "@/lib/agents-admin/payments";
import { adminPaymentLinkUrl, paidThroughStripe, reviewReasonLabel, stripeModeLabel } from "@/lib/agents-admin/stripe";
import { PAYMENT_CONFIRMATION_LABELS, PAYMENT_ORIGIN_LABELS, paymentOrigin } from "@/lib/agents/payment-origin";
import { PaymentLinkActions, PaymentOriginBadge } from "@/components/agents/payments-ui";
import {
  ORDER_PAYMENT_STATUS_LABELS,
  ORDER_WORK_STATUS_LABELS,
  PAYMENT_LINK_STATE_LABELS,
  type OrderPaymentStatus,
  type OrderWorkStatus,
  type AgentPayment,
  type OwnerCheckout,
  type OwnerOrder,
  type PaymentLinkState,
} from "@/types/agents";

const WORK_STATUSES: OrderWorkStatus[] = ["pending", "in_progress", "ready", "delivered", "cancelled"];
const PAYMENT_STATUSES: OrderPaymentStatus[] = ["unpaid", "paid", "refunded"];

type PaymentAction = "confirm" | "refund" | "simulate";

const linkTone: Record<PaymentLinkState, Tone> = {
  not_generated: "neutral",
  generated: "info",
  awaiting_payment: "info",
  processing: "warning",
  paid: "success",
  failed: "danger",
  expired: "neutral",
  canceled: "neutral",
  partially_refunded: "warning",
  refunded: "danger",
  needs_review: "danger",
};

/** Text under the internal simulation button and in its dialog (S3, verbatim). */
export const INTERNAL_SIMULATION_EXPLANATION =
  "Esta acción registra un cobro ficticio directamente en el sistema. No procesa una tarjeta ni comprueba la integración con Stripe. Si existe un enlace de pago activo, se cancelará.";

/** A Stripe link of the order that the customer can still pay. */
const hasActiveLink = (order: Pick<OwnerOrder, "checkouts">) => order.checkouts.some((checkout) => checkout.state === "generated" || checkout.state === "awaiting_payment");

/** The confirmed charge of the order, if any: it gives the origin of the payment. */
const confirmedCharge = (order: OwnerOrder) => order.payments.find((item) => item.kind === "payment" && item.status === "confirmed") ?? null;

/** Links that can no longer start a payment: kept as history only. */
const CLOSED_STATES: PaymentLinkState[] = ["paid", "expired", "canceled", "failed", "partially_refunded", "refunded"];

export function OrdersView({ admin, agentNames, showToast }: AgentsViewProps) {
  const orders = useAgentsResource(admin.enabled, (signal) => listOrders({}, signal), `orders:${admin.revision}`, admin.handleError);
  const quotes = useAgentsResource(admin.enabled, (signal) => listQuotes({}, signal), `orders-quotes:${admin.revision}`, admin.handleError);
  // El servidor dice si los pagos simulados estan disponibles (solo fuera de produccion).
  const integrations = useAgentsResource(admin.enabled, listIntegrations, "orders-integrations", admin.handleError);
  const simulationAllowed = integrations.data?.some((item) => item.id === "simulated_payments" && item.status === "local_only") ?? false;

  const [work, setWork] = useState<OrderWorkStatus | "all">("all");
  const [payment, setPayment] = useState<OrderPaymentStatus | "all">("all");
  const [action, setAction] = useState<{ order: OwnerOrder; kind: PaymentAction } | null>(null);
  const [notice, setNotice] = useState("");

  const list = orders.data ?? [];
  const quoteNumbers = useMemo(() => Object.fromEntries((quotes.data ?? []).map((quote) => [quote.id, quote.number])), [quotes.data]);
  const workCounts = useMemo(() => countBy(list, WORK_STATUSES, (order) => order.workStatus), [list]);
  const paymentCounts = useMemo(() => countBy(list, PAYMENT_STATUSES, (order) => order.paymentStatus), [list]);
  const [search, setSearch] = useState("");
  const matching = searchRecords(list, search, (order) => [order.clientName, order.code, order.service, quoteNumbers[order.quoteId]]);
  const visible = matching.filter((order) => (work === "all" || order.workStatus === work) && (payment === "all" || order.paymentStatus === payment));

  const submit = async (run: () => Promise<PaymentResult>, success: string): Promise<string> => {
    const result: CommandResult<PaymentResult> = await admin.run(run);
    if (result.ok) {
      setAction(null);
      setNotice("");
      showToast(result.value.outcome === "existing" ? "Ya estaba registrado; no se ha duplicado" : success);
      return "";
    }
    if (result.conflict) {
      setAction(null);
      setNotice(result.error);
      return "";
    }
    return result.error;
  };

  return (
    <Panel title="Pedidos" description="Abre un pedido para ver sus archivos, enlaces de pago e historial." id="agents-orders">
      <ListTools label="Buscar pedidos" search={search} setSearch={setSearch} placeholder="Cliente, servicio o referencia"
        filtered={work !== "all" || payment !== "all"} visible={visible.length} total={list.length}
        onReset={() => { setWork("all"); setPayment("all"); }}>
        <ListFilter<OrderWorkStatus | "all">
          label="Estado del trabajo"
          value={work}
          onChange={setWork}
          options={[{ id: "all", label: "Todos", count: workCounts.all }, ...WORK_STATUSES.map((id) => ({ id, label: ORDER_WORK_STATUS_LABELS[id], count: workCounts[id] }))]}
        />
        <ListFilter<OrderPaymentStatus | "all">
          label="Estado del cobro"
          value={payment}
          onChange={setPayment}
          options={[{ id: "all", label: "Todos", count: paymentCounts.all }, ...PAYMENT_STATUSES.map((id) => ({ id, label: ORDER_PAYMENT_STATUS_LABELS[id], count: paymentCounts[id] }))]}
        />
      </ListTools>
      {notice && <div className="mb-3"><ErrorState message={notice} /></div>}

      <ResourceView
        resource={orders}
        isEmpty={(all) => all.length === 0}
        empty={<EmptyState icon={Package} title="Todavía no hay pedidos">Se crean cuando un presupuesto queda aceptado.</EmptyState>}
      >
        {() => visible.length === 0
          ? <EmptyState icon={Package} title="Ningún pedido coincide con los filtros" />
          : (
            <ul className="space-y-2.5">
              {visible.map((order) => (
                <OrderCard
                  key={order.id}
                  order={order}
                  agentNames={agentNames}
                  quoteNumber={quoteNumbers[order.quoteId]}
                  simulationAllowed={simulationAllowed}
                  onAction={(kind) => setAction({ order, kind })}
                  onToast={showToast}
                />
              ))}
            </ul>
          )}
      </ResourceView>

      {action?.kind === "confirm" && (
        <ConfirmPaymentDialog
          order={action.order}
          onClose={() => setAction(null)}
          onSubmit={(input) => submit(() => confirmPayment({ orderId: action.order.id, ...input }), "Cobro registrado")}
        />
      )}
      {action?.kind === "refund" && (
        <RefundDialog
          order={action.order}
          onClose={() => setAction(null)}
          onSubmit={(input) => submit(() => refundPayment({ orderId: action.order.id, ...input }), "Devolución registrada")}
        />
      )}
      {action?.kind === "simulate" && (
        <SimulateDialog
          order={action.order}
          onClose={() => setAction(null)}
          onSubmit={(id) => submit(() => simulatePayment({ id, orderId: action.order.id }), "Cobro interno simulado (sin Stripe): no cuenta como ingreso")}
        />
      )}
    </Panel>
  );
}

/** Next step of an order, derived only from the statuses the server stores. Nothing here changes the order. */
export function orderNextStep(order: Pick<OwnerOrder, "workStatus" | "paymentStatus" | "amountCents" | "checkouts"> & { sandbox?: boolean }): { label: string; tone: Tone } {
  if (order.checkouts.some((checkout) => checkout.state === "needs_review")) return { label: "Revisar el cobro en Stripe", tone: "danger" };
  if (order.workStatus === "cancelled") return { label: "Pedido cancelado", tone: "neutral" };
  if (order.paymentStatus === "refunded") return { label: "Cobro devuelto", tone: "neutral" };
  if (order.paymentStatus === "unpaid" && order.amountCents > 0) {
    if (order.checkouts.some((checkout) => checkout.state === "processing")) return { label: "Stripe está procesando el pago", tone: "info" };
    return hasActiveLink(order) ? { label: "Esperando el pago del enlace", tone: "info" } : { label: "Pendiente de cobro", tone: "warning" };
  }
  if (order.workStatus === "pending") return { label: "Empezar el trabajo", tone: "info" };
  if (order.workStatus === "in_progress") return { label: "Terminar el trabajo", tone: "info" };
  if (order.workStatus === "ready") return { label: order.sandbox ? "Registrar entrega de prueba" : "Entregar al cliente", tone: "warning" };
  return { label: "Completado", tone: "success" };
}

function OrderCard({ order, agentNames, quoteNumber, simulationAllowed, onAction, onToast }: {
  order: OwnerOrder;
  agentNames: Record<string, string>;
  quoteNumber: string | undefined;
  simulationAllowed: boolean;
  onAction: (kind: PaymentAction) => void;
  onToast: (message: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const detailId = `order-${order.id}`;
  const closed = order.workStatus === "cancelled";
  // Un pedido admite un solo cobro confirmado: tras una devolucion no se vuelve a cobrar desde aqui.
  const canCharge = !closed && order.paymentStatus === "unpaid" && order.amountCents > 0;
  // D9: a test order never takes a real (manual) charge; a real one never takes a simulated payment.
  const canChargeReal = canCharge && !order.sandbox;
  const canSimulate = canCharge && order.sandbox && simulationAllowed;
  const canRefund = refundableCents(order.payments) > 0;
  const charge = confirmedCharge(order);
  const next = orderNextStep(order);
  const needsReview = order.checkouts.some((checkout) => checkout.state === "needs_review");
  const finished = order.workStatus === "delivered" || closed;
  const processing = order.checkouts.some((checkout) => checkout.state === "processing");
  const awaitingPayment = order.paymentStatus === "unpaid" && order.amountCents > 0;
  const showNext = needsReview || (!finished && order.paymentStatus !== "refunded" && (!awaitingPayment || processing || hasActiveLink(order)));
  const latestLink = order.checkouts.at(-1) ?? null;

  return (
    <li className="rounded-2xl border border-[var(--line)] bg-[var(--surface-soft)]">
      <button type="button" aria-expanded={open} aria-controls={detailId} onClick={() => setOpen((value) => !value)} className="flex w-full items-start gap-3 rounded-2xl p-3.5 text-left sm:p-4">
        <span className="min-w-0 flex-1 space-y-1.5">
          <span className="flex items-baseline justify-between gap-3">
            <span className="truncate font-extrabold text-[var(--ink)]">{order.clientName}</span>
            <span className="shrink-0 font-extrabold tabular-nums text-[var(--ink)]">{formatCents(order.amountCents)}</span>
          </span>
          <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <span className="min-w-0 truncate text-sm text-[var(--muted-strong)]">{order.service}</span>
            <span className="flex flex-wrap items-center gap-1.5">
              {order.sandbox && <Badge tone="simulated"><FlaskConical aria-hidden="true" className="size-3.5" /> Prueba</Badge>}
              <Badge tone={order.workStatus === "delivered" ? "success" : "neutral"}>{ORDER_WORK_STATUS_LABELS[order.workStatus]}</Badge>
              <Badge tone={paymentTone[order.paymentStatus]}>{ORDER_PAYMENT_STATUS_LABELS[order.paymentStatus]}</Badge>
            </span>
          </span>
          {!finished && (
            <span className="flex flex-wrap items-center gap-2.5">
              <span className="min-w-16 flex-1"><ProgressBar percent={order.progressPercent} label={`Progreso del pedido ${order.code}`} /></span>
              <span className="text-xs font-bold tabular-nums text-[var(--muted-strong)]">{order.progressPercent} % · Entrega prevista {formatDay(order.dueOn)}</span>
            </span>
          )}
          {order.deliveredAt && <span className="block text-xs font-bold text-[var(--muted-strong)]">Entregado el {formatDateTime(order.deliveredAt)}</span>}
          {showNext && (
            <span className="flex flex-wrap items-center gap-1.5 text-xs font-bold text-[var(--muted-strong)]">
              {needsReview ? "Requiere atención" : awaitingPayment ? "Cobro" : "Siguiente paso"}
              <Badge tone={next.tone}>{next.label}</Badge>
            </span>
          )}
        </span>
        <ChevronDown aria-hidden="true" className={`mt-1 size-4 shrink-0 text-[var(--muted-strong)] transition ${open ? "rotate-180" : ""}`} />
        <span className="sr-only">{open ? "Ocultar detalle" : "Ver detalle"}</span>
      </button>
      {open && (
        <div id={detailId} className="space-y-2.5 border-t border-[var(--line)] p-3.5 sm:p-4">
          {needsReview && (
            <p role="alert" className="flex items-start gap-2 rounded-xl bg-[var(--danger-soft)] px-3 py-2 text-xs font-bold text-[var(--danger-text)]">
              <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" /> Un enlace de pago requiere revisión. Ábrelo en «Enlaces de pago de Stripe».
            </p>
          )}
          {(canChargeReal || canRefund || canSimulate) && (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-2">
                {canChargeReal && <button type="button" onClick={() => onAction("confirm")} className={smallPrimaryButtonClass}><ReceiptText aria-hidden="true" className="size-4" /> Registrar cobro</button>}
                {canRefund && <button type="button" onClick={() => onAction("refund")} className={smallButtonClass}><Undo2 aria-hidden="true" className="size-4" /> Registrar devolución</button>}
                {canSimulate && <button type="button" onClick={() => onAction("simulate")} className={smallButtonClass}><FlaskConical aria-hidden="true" className="size-4" /> Simular cobro interno (sin Stripe)</button>}
              </div>
              {canSimulate && <p className="text-xs text-[var(--muted-strong)]">{INTERNAL_SIMULATION_EXPLANATION}</p>}
            </div>
          )}

          {order.checkouts.length > 0 && (
            <Disclosure
              summary="Enlaces de pago de Stripe"
              meta={latestLink ? PAYMENT_LINK_STATE_LABELS[latestLink.state] : undefined}
              defaultOpen={hasActiveLink(order) || needsReview || processing}
            >
              <CheckoutList order={order} onToast={onToast} showHeading={false} />
            </Disclosure>
          )}

          <Disclosure summary="Entregables" meta={order.deliverables.length}>
            {order.deliveryNote && <TextBlock title="Nota de entrega" text={order.deliveryNote} />}
            {order.deliverables.length === 0 ? <p className="text-sm text-[var(--muted-strong)]">Sin entregables registrados.</p> : (
              <ul className="space-y-1 text-sm">
                {order.deliverables.map((deliverable) => (
                  <li key={deliverable.id} className="break-words">
                    <span className="font-bold">{deliverable.name}</span> · {safeExternalUrl(deliverable.reference) ? <ExternalUrl url={deliverable.reference} /> : deliverable.reference}
                    <span className="block text-xs text-[var(--muted-strong)]">{formatDateTime(deliverable.createdAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Disclosure>

          <Disclosure summary="Cobros y devoluciones" meta={charge ? PAYMENT_ORIGIN_LABELS[paymentOrigin(charge)] : order.payments.length}>
            <PaymentsList payments={order.payments} showHeading={false} />
          </Disclosure>

          <Disclosure summary="Detalles del pedido">
            <Details
              items={[
                ["Código de pedido", order.code],
                ["Tipo de pedido", order.sandbox ? "De prueba: no cuenta en ingresos, encargos, ventas ni objetivo" : "Real"],
                ["Presupuesto asociado", quoteNumber ?? "—"],
                ["Agente responsable", agentNames[order.agentId] ?? "—"],
                ["Estado del cobro", `${ORDER_PAYMENT_STATUS_LABELS[order.paymentStatus]}${charge ? ` · ${PAYMENT_ORIGIN_LABELS[paymentOrigin(charge)]}` : ""}`],
                ["Estado del trabajo", ORDER_WORK_STATUS_LABELS[order.workStatus]],
                ["Revisiones", `${order.revisionsUsed} de ${order.revisionsIncluded} usadas`],
                ["Entregado", formatDateTime(order.deliveredAt)],
              ]}
            />
            <p className="text-xs font-bold text-[var(--muted-strong)]">Progreso declarado por el agente: {order.progressPercent} %</p>
            {order.progressNote && <p className="text-sm text-[var(--ink)]">{order.progressNote}</p>}
          </Disclosure>

          <Disclosure summary="Historial" meta={order.history.length}>
            {order.history.length === 0 ? <p className="text-sm text-[var(--muted-strong)]">Sin historial.</p> : <ActivityFeed entries={order.history} agentNames={agentNames} grouped={false} />}
          </Disclosure>
        </div>
      )}
    </li>
  );
}

/** Payments and refunds of an order, each with its origin and how it was confirmed. */
export function PaymentsList({ payments, showHeading = true }: { payments: AgentPayment[]; showHeading?: boolean }) {
  return (
    <div>
      {showHeading && <h3 className="mb-2 text-sm font-extrabold text-[var(--ink)]">Cobros y devoluciones</h3>}
      {payments.length === 0 ? <p className="text-sm text-[var(--muted-strong)]">Sin cobros registrados.</p> : (
        <ul className="space-y-1.5 text-sm">
          {payments.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center gap-2">
              <span className="font-bold">{item.kind === "refund" ? "Devolución" : "Cobro"} {item.kind === "refund" ? "−" : ""}{formatCents(item.amountCents)}</span>
              <PaymentOriginBadge origin={paymentOrigin(item)} />
              <span className="text-xs text-[var(--muted-strong)]">{PAYMENT_CONFIRMATION_LABELS[item.confirmation]}</span>
              {item.commissionCents > 0 && <span className="text-xs text-[var(--muted-strong)]">Comisión {formatCents(item.commissionCents)}</span>}
              <span className="text-xs text-[var(--muted-strong)]">{formatDateTime(item.confirmedAt ?? item.createdAt)}</span>
              {item.note && <span className="w-full text-xs text-[var(--muted-strong)]">«{item.note}»</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Stripe links of the order, newest first, with the references and the fee the server already stored. Only a
 * payable link offers «Abrir» and «Copiar»; closed links stay as history and cannot start another payment.
 */
export function CheckoutList({ order, onToast, showHeading = true }: { order: OwnerOrder; onToast: (message: string) => void; showHeading?: boolean }) {
  const checkouts: OwnerCheckout[] = order.checkouts;
  return (
    <div>
      {showHeading && <h3 className="mb-2 flex items-center gap-2 text-sm font-extrabold text-[var(--ink)]"><CreditCard aria-hidden="true" className="size-4" /> Enlaces de pago de Stripe</h3>}
      <ul className="space-y-2.5">
        {[...checkouts].reverse().map((checkout) => (
          <li key={checkout.id} className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3 text-sm">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <Badge tone={linkTone[checkout.state]}>{PAYMENT_LINK_STATE_LABELS[checkout.state]}</Badge>
              <Badge tone={checkout.livemode ? "info" : "simulated"}>{stripeModeLabel(checkout.livemode)}</Badge>
              <span className="font-bold tabular-nums">{formatCents(checkout.amountCents)}</span>
            </div>
            <Details
              items={[
                ["Sesión de Checkout", <span className="break-all font-mono text-xs">{checkout.stripeSessionId ?? "—"}</span>],
                ["PaymentIntent", <span className="break-all font-mono text-xs">{checkout.paymentIntentId ?? "—"}</span>],
                ["Comisión de Stripe", formatCents(checkout.feeCents)],
                ["Importe neto", formatCents(checkout.netCents)],
                ["Caduca", formatDateTime(checkout.expiresAt)],
                ["Creado", formatDateTime(checkout.createdAt)],
                ...(checkout.refundedCents > 0 ? [["Reembolsado en Stripe", formatCents(checkout.refundedCents)] as [string, string]] : []),
              ]}
            />
            {checkout.state === "needs_review" && (
              <p className="mt-2 rounded-xl bg-[var(--danger-soft)] px-3 py-2 text-xs font-bold text-[var(--danger-text)]">
                {reviewReasonLabel(checkout.reviewReason) || "Revisa este cobro en Stripe."}
              </p>
            )}
            <LinkAccess order={order} checkout={checkout} onToast={onToast} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function LinkAccess({ order, checkout, onToast }: { order: OwnerOrder; checkout: OwnerCheckout; onToast: (message: string) => void }) {
  const url = adminPaymentLinkUrl(order, checkout);
  if (url) return <PaymentLinkActions url={url} livemode={checkout.livemode} onToast={onToast} />;
  if (CLOSED_STATES.includes(checkout.state)) {
    return <p className="mt-2 text-xs text-[var(--muted-strong)]">Enlace cerrado: se conserva como historial y no puede iniciar otro pago.</p>;
  }
  return null;
}

function DialogActions({ onClose, saving, label }: { onClose: () => void; saving: boolean; label: string }) {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <button type="button" onClick={onClose} className={secondaryButtonClass}>Cancelar</button>
      <button type="submit" disabled={saving} className={primaryButtonClass}>{saving ? "Guardando…" : label}</button>
    </div>
  );
}

function ConfirmPaymentDialog({ order, onClose, onSubmit }: { order: OwnerOrder; onClose: () => void; onSubmit: (input: { id: string; commissionCents?: number; note?: string }) => Promise<string> }) {
  // El id se fija al abrir: reintentar el mismo envio no duplica el cobro.
  const [id] = useState(() => window.crypto.randomUUID());
  const [commission, setCommission] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  return (
    <FinanceDialog title="Registrar cobro real" eyebrow={order.code} onClose={onClose}>
      <form
        className="space-y-4 px-5 py-5 sm:px-7"
        onSubmit={async (event) => {
          event.preventDefault();
          const commissionCents = commission.trim() ? parseEurosInput(commission) : 0;
          if (commissionCents === null || commissionCents > order.amountCents) return setError("La comisión debe ser un importe válido que no supere el del pedido.");
          setSaving(true);
          setError(await onSubmit({ id, commissionCents: commissionCents || undefined, note: note.trim() || undefined }));
          setSaving(false);
        }}
      >
        <p className="rounded-2xl bg-[var(--surface-muted)] p-3 text-sm text-[var(--ink)]">
          Confirmas que has recibido <strong>{formatCents(order.amountCents)}</strong> de {order.clientName}. El importe lo fija el servidor desde el pedido. Cuenta como ingreso real.
        </p>
        {hasActiveLink(order) && (
          <p className="text-xs text-[var(--muted-strong)]">El enlace de pago de Stripe abierto se cerrará antes de registrar el cobro, para que el cliente no pueda pagar dos veces.</p>
        )}
        <div>
          <label htmlFor="payment-commission" className={labelClass}>Comisión de la pasarela (€, opcional)</label>
          <input id="payment-commission" inputMode="decimal" value={commission} onChange={(event) => setCommission(event.target.value)} placeholder="0,00" className={inputClass} />
        </div>
        <div>
          <label htmlFor="payment-note" className={labelClass}>Nota (opcional)</label>
          <input id="payment-note" maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} placeholder="Ej.: transferencia recibida" className={inputClass} />
        </div>
        <InlineError message={error} />
        <DialogActions onClose={onClose} saving={saving} label="Confirmar cobro" />
      </form>
    </FinanceDialog>
  );
}

function RefundDialog({ order, onClose, onSubmit }: { order: OwnerOrder; onClose: () => void; onSubmit: (input: { id: string; amountCents: number; note?: string }) => Promise<string> }) {
  // A Stripe charge is refunded in Stripe; the webhook records the refund, so no manual form is offered.
  if (paidThroughStripe(order.payments)) {
    return (
      <FinanceDialog title="Registrar devolución" eyebrow={order.code} onClose={onClose}>
        <div className="space-y-4 px-5 py-5 sm:px-7">
          <p className="flex items-start gap-2 rounded-2xl bg-[var(--surface-muted)] p-3 text-sm text-[var(--ink)]">
            <CreditCard aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <span>Este cobro se hizo con Stripe. Devuélvelo desde Stripe; se registrará solo.</span>
          </p>
          <button type="button" onClick={onClose} className={secondaryButtonClass}>Cerrar</button>
        </div>
      </FinanceDialog>
    );
  }
  return <ManualRefundDialog order={order} onClose={onClose} onSubmit={onSubmit} />;
}

function ManualRefundDialog({ order, onClose, onSubmit }: { order: OwnerOrder; onClose: () => void; onSubmit: (input: { id: string; amountCents: number; note?: string }) => Promise<string> }) {
  const max = refundableCents(order.payments);
  const [id] = useState(() => window.crypto.randomUUID());
  const [amount, setAmount] = useState(centsToInput(max));
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  return (
    <FinanceDialog title="Registrar devolución" eyebrow={order.code} onClose={onClose}>
      <form
        className="space-y-4 px-5 py-5 sm:px-7"
        onSubmit={async (event) => {
          event.preventDefault();
          const amountCents = parseEurosInput(amount);
          if (!amountCents || amountCents <= 0) return setError("Indica un importe mayor que cero.");
          setSaving(true);
          setError(await onSubmit({ id, amountCents, note: note.trim() || undefined }));
          setSaving(false);
        }}
      >
        <p className="rounded-2xl bg-[var(--surface-muted)] p-3 text-sm text-[var(--ink)]">Se descuenta del total cobrado. Máximo según los cobros registrados: <strong>{formatCents(max)}</strong>.</p>
        <div>
          <label htmlFor="refund-amount" className={labelClass}>Importe devuelto (€)</label>
          <input id="refund-amount" required inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} className={inputClass} />
        </div>
        <div>
          <label htmlFor="refund-note" className={labelClass}>Motivo (opcional)</label>
          <input id="refund-note" maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} className={inputClass} />
        </div>
        <InlineError message={error} />
        <DialogActions onClose={onClose} saving={saving} label="Registrar devolución" />
      </form>
    </FinanceDialog>
  );
}

export function SimulateDialog({ order, onClose, onSubmit }: { order: OwnerOrder; onClose: () => void; onSubmit: (id: string) => Promise<string> }) {
  const [id] = useState(() => globalThis.crypto.randomUUID());
  const activeLink = hasActiveLink(order);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  return (
    <FinanceDialog title="Simular cobro interno (sin Stripe)" eyebrow={order.code} onClose={onClose}>
      <form
        className="space-y-4 px-5 py-5 sm:px-7"
        onSubmit={async (event) => {
          event.preventDefault();
          setSaving(true);
          setError(await onSubmit(id));
          setSaving(false);
        }}
      >
        <p className="flex items-start gap-2 rounded-2xl border-2 border-dashed border-[var(--line-strong)] bg-[var(--surface-soft)] p-3 text-sm text-[var(--ink)]">
          <FlaskConical aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>{INTERNAL_SIMULATION_EXPLANATION} Desbloquea la entrega de este pedido de prueba, pero no suma al objetivo, al margen ni a las ventas reales.</span>
        </p>
        {activeLink && (
          <p role="alert" data-testid="simulation-active-link-warning" className="flex items-start gap-2 rounded-2xl bg-[var(--warning-soft)] p-3 text-sm font-bold text-[var(--warning-text)]">
            <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <span>Este pedido tiene un enlace de pago de Stripe activo. Si continúas, el enlace se cancelará y el cliente ya no podrá pagar con él.</span>
          </p>
        )}
        <InlineError message={error} />
        <DialogActions onClose={onClose} saving={saving} label={activeLink ? "Cancelar el enlace y simular el cobro" : "Simular cobro interno"} />
      </form>
    </FinanceDialog>
  );
}
