// Payment block of an order in /dot Pedidos. Vera can generate, copy and check a Stripe payment link and ask
// Gabriel for help. She cannot confirm payments, refund, change amounts or see any Stripe key: there is no UI for it.
import { useState, type FormEvent } from "react";
import { Copy, LifeBuoy, Link2, RefreshCw } from "lucide-react";
import { useDotForm } from "@/hooks/useDotForm";
import type { DotWorkspace } from "@/hooks/useDotWorkspace";
import { createIntervention, paymentLinkAction } from "@/lib/dot-api";
import { paymentLinkActions } from "@/lib/agents/checkout";
import { formatCents, formatDateTime } from "@/lib/dot/format";
import { confirmationText, generateLabel, interventionMessage, orderLinkState, paymentStateTone, pendingCents } from "@/lib/dot/payment-link";
import {
  Badge, Field, FormFeedback, inputClass, optionsFrom, primaryButtonClass, secondaryButtonClass, Select, textareaClass,
} from "@/components/dot/ui";
import { INTERVENTION_URGENCY_LABELS, PAYMENT_LINK_STATE_LABELS, type InterventionUrgency, type Order } from "@/types/agents";

function InterventionForm({ order, workspace, prefix }: { order: Order; workspace: DotWorkspace; prefix: string }) {
  const form = useDotForm();
  const [message, setMessage] = useState(() => interventionMessage(order));
  const [urgency, setUrgency] = useState<InterventionUrgency>("normal");

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!message.trim()) return form.setError("Escribe qué necesitas de Gabriel.");
    await form.submit(
      (id) => workspace.run(
        () => createIntervention({ id, message: message.trim(), urgency, entityType: "order", entityId: order.id }),
        `${order.code}: intervención solicitada a Gabriel.`,
      ),
      "Intervención solicitada a Gabriel.",
    );
  }

  return (
    <details id={`${prefix}-intervencion`} className="rounded-2xl border border-[var(--line)] px-4 py-3">
      <summary className="cursor-pointer text-sm font-extrabold text-[var(--ink)]">Solicitar intervención de Gabriel</summary>
      <form id={`${prefix}-intervencion-form`} method="post" onSubmit={onSubmit} className="mt-3 space-y-3" aria-label={`Solicitar intervención de Gabriel con el cobro del pedido ${order.code}`}>
        <Field id={`${prefix}-intervencion-mensaje`} label="Mensaje para Gabriel">
          <textarea id={`${prefix}-intervencion-mensaje`} value={message} onChange={(event) => setMessage(event.target.value)} maxLength={2000} className={textareaClass} />
        </Field>
        <div className="sm:max-w-xs">
          <Field id={`${prefix}-intervencion-urgencia`} label="Urgencia">
            <Select id={`${prefix}-intervencion-urgencia`} value={urgency} onChange={(value) => setUrgency(value as InterventionUrgency)} options={optionsFrom(INTERVENTION_URGENCY_LABELS)} />
          </Field>
        </div>
        <FormFeedback id={`${prefix}-intervencion`} error={form.error} success={form.success} />
        <button id={`${prefix}-intervencion-enviar`} type="submit" disabled={form.pending} className={secondaryButtonClass}>
          <LifeBuoy aria-hidden className="size-4" /> {form.pending ? "Enviando…" : "Solicitar intervención de Gabriel"}
        </button>
      </form>
    </details>
  );
}

export function PaymentLinkPanel({ order, workspace }: { order: Order; workspace: DotWorkspace }) {
  const form = useDotForm();
  const prefix = `pedido-${order.id}-pago`;
  const checkout = order.checkout;
  const state = orderLinkState(order);
  const actions = paymentLinkActions(state, order);
  const [busy, setBusy] = useState<"generate" | "refresh" | null>(null);
  const [copied, setCopied] = useState("");

  async function runLinkAction(action: "generate" | "refresh") {
    setCopied("");
    setBusy(action);
    try {
      // run() reloads the workspace after success, so the card shows the order the server now holds.
      await form.submit(
        () => workspace.run(
          () => paymentLinkAction(order.id, action),
          action === "generate" ? `${order.code}: enlace de pago generado.` : `${order.code}: estado del pago consultado.`,
        ),
        action === "generate" ? "Enlace de pago generado." : "Estado del pago actualizado.",
      );
    } finally {
      setBusy(null);
    }
  }

  async function copyLink() {
    const url = checkout?.url;
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      setCopied("");
      return form.setError("No se pudo copiar el enlace. Selecciónalo en el campo y cópialo a mano.");
    }
    form.setError("");
    setCopied("Enlace de pago copiado. Envíaselo al cliente.");
    // Record the copy on the server; a failure here must not bother Vera.
    paymentLinkAction(order.id, "shared").then((result) => workspace.updateOrder(result.order), () => undefined);
  }

  return (
    <section id={prefix} aria-labelledby={`${prefix}-titulo`} className="space-y-3 rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)] p-4">
      <h4 id={`${prefix}-titulo`} className="text-sm font-extrabold uppercase tracking-[0.1em] text-[var(--ink)]">Cobro con Stripe</h4>
      <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
        <dt className="font-bold text-[var(--muted-strong)]">Importe pendiente</dt>
        <dd id={`${prefix}-pendiente`} className="font-semibold">{formatCents(pendingCents(order, state))}</dd>
        <dt className="font-bold text-[var(--muted-strong)]">Estado del pago</dt>
        <dd id={`${prefix}-estado`} className="flex flex-wrap items-center gap-1.5 font-semibold">
          <Badge tone={paymentStateTone(state)}>{PAYMENT_LINK_STATE_LABELS[state]}</Badge>
          {checkout?.livemode === false && <span className="text-xs font-extrabold text-[var(--muted-strong)]">(modo prueba)</span>}
        </dd>
        <dt className="font-bold text-[var(--muted-strong)]">Fecha de caducidad</dt>
        <dd id={`${prefix}-caducidad`} className="font-semibold">{formatDateTime(checkout?.expiresAt)}</dd>
        <dt className="font-bold text-[var(--muted-strong)]">Estado de confirmación</dt>
        <dd id={`${prefix}-confirmacion`} className="font-semibold">{confirmationText(state, checkout)}</dd>
      </dl>
      {checkout?.url && (
        <Field id={`${prefix}-enlace`} label="Enlace de pago">
          <input id={`${prefix}-enlace`} readOnly value={checkout.url} onFocus={(event) => event.currentTarget.select()} className={`${inputClass} font-mono text-xs`} />
        </Field>
      )}
      <FormFeedback id={prefix} error={form.error} success={form.success || copied} />
      <div className="flex flex-wrap gap-2">
        {actions.generate && (
          <button id={`${prefix}-generar`} type="button" onClick={() => void runLinkAction("generate")} disabled={form.pending} className={primaryButtonClass}>
            <Link2 aria-hidden className="size-4" /> {busy === "generate" ? "Generando…" : generateLabel(state)}
          </button>
        )}
        {actions.copy && checkout?.url && (
          <button id={`${prefix}-copiar`} type="button" onClick={() => void copyLink()} disabled={form.pending} className={secondaryButtonClass}>
            <Copy aria-hidden className="size-4" /> Copiar enlace de pago
          </button>
        )}
        {actions.refresh && checkout && (
          <button id={`${prefix}-consultar`} type="button" onClick={() => void runLinkAction("refresh")} disabled={form.pending} className={secondaryButtonClass}>
            <RefreshCw aria-hidden className="size-4" /> {busy === "refresh" ? "Consultando…" : "Consultar estado del pago"}
          </button>
        )}
      </div>
      <InterventionForm order={order} workspace={workspace} prefix={prefix} />
    </section>
  );
}
