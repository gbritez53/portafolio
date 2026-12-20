import { useState, type FormEvent } from "react";
import { CircleDollarSign, FilePlus2, FlaskConical, PackageCheck, Save, ShoppingBag } from "lucide-react";
import { useDotForm } from "@/hooks/useDotForm";
import type { DotWorkspace } from "@/hooks/useDotWorkspace";
import { addDeliverable, createOrder, registerDelivery, updateOrderProgress } from "@/lib/dot-api";
import { formatCents, formatDateTime, formatDay, isHttpLink } from "@/lib/dot/format";
import { deliveryBlock, parseWholeNumber } from "@/lib/dot/rules";
import { paymentBlockVisible } from "@/lib/dot/payment-link";
import { PaymentLinkPanel } from "@/components/dot/PaymentLinkPanel";
import {
  Badge, Callout, cardClass, Disclosure, EmptyState, Field, FormFeedback, inputClass, optionsFrom, primaryButtonClass, Progress, secondaryButtonClass, Section, Select, textareaClass,
} from "@/components/dot/ui";
import { ORDER_PAYMENT_STATUS_LABELS, ORDER_WORK_STATUS_LABELS, SIMULATED_LABEL, type Order, type Quote } from "@/types/agents";

function CreateOrderForm({ workspace, quotes, orders }: { workspace: DotWorkspace; quotes: Quote[]; orders: Order[] }) {
  const form = useDotForm();
  const withOrder = new Set(orders.map((order) => order.quoteId));
  const accepted = quotes.filter((quote) => quote.status === "accepted" && !withOrder.has(quote.id));
  const [quoteId, setQuoteId] = useState(accepted[0]?.id ?? "");
  const selected = accepted.some((quote) => quote.id === quoteId) ? quoteId : accepted[0]?.id ?? "";

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!selected) return form.setError("No hay presupuestos aceptados sin pedido.");
    await form.submit((id) => workspace.run(() => createOrder(id, selected), "Pedido creado."), "Pedido creado desde el presupuesto aceptado.");
  }

  return (
    <form id="pedido-nuevo-form" method="post" onSubmit={onSubmit} className={`${cardClass} space-y-3`} aria-labelledby="pedido-nuevo-titulo">
      <h3 id="pedido-nuevo-titulo" className="text-lg font-extrabold text-[var(--ink)]">Crear pedido desde un presupuesto aceptado</h3>
      <p className="text-sm font-semibold text-[var(--muted-strong)]">El importe, el cliente, las revisiones y la fecha de entrega los toma el servidor del presupuesto aceptado.</p>
      <Field id="pedido-nuevo-presupuesto" label="Presupuesto aceptado">
        <Select
          id="pedido-nuevo-presupuesto"
          value={selected}
          onChange={setQuoteId}
          disabled={!accepted.length}
          options={accepted.length ? accepted.map((quote) => ({ value: quote.id, label: `${quote.number} · ${quote.clientName} · ${formatCents(quote.totalCents)}` })) : [{ value: "", label: "No hay presupuestos aceptados sin pedido" }]}
        />
      </Field>
      <FormFeedback id="pedido-nuevo" error={form.error} success={form.success} />
      <button id="pedido-nuevo-crear" type="submit" disabled={form.pending || !accepted.length} className={primaryButtonClass}>
        <ShoppingBag aria-hidden className="size-4" /> {form.pending ? "Creando…" : "Crear pedido"}
      </button>
    </form>
  );
}

function ProgressForm({ order, workspace }: { order: Order; workspace: DotWorkspace }) {
  const form = useDotForm();
  const prefix = `pedido-${order.id}-progreso`;
  const [workStatus, setWorkStatus] = useState<"in_progress" | "ready">(order.workStatus === "ready" ? "ready" : "in_progress");
  const [percent, setPercent] = useState(String(order.progressPercent));
  const [note, setNote] = useState(order.progressNote);
  const [revisionsUsed, setRevisionsUsed] = useState(String(order.revisionsUsed));

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const progressPercent = parseWholeNumber(percent, 0, 100);
    const revisions = parseWholeNumber(revisionsUsed, 0, 100);
    if (progressPercent === null) return form.setError("El progreso debe ser un número entero entre 0 y 100.");
    if (revisions === null) return form.setError("Las revisiones usadas deben ser un número entero entre 0 y 100.");
    await form.submit(() => workspace.run(() => updateOrderProgress({
      id: order.id, expectedVersion: order.version, workStatus, progressPercent, progressNote: note, revisionsUsed: revisions,
    }), `${order.code}: progreso actualizado.`), "Progreso actualizado.");
  }

  return (
    <form id={`${prefix}-form`} method="post" onSubmit={onSubmit} className="space-y-3" aria-label={`Actualizar progreso del pedido ${order.code}`}>
      <h4 className="text-sm font-extrabold uppercase tracking-[0.1em] text-[var(--ink)]">Actualizar progreso</h4>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field id={`${prefix}-estado`} label="Estado del trabajo">
          <Select id={`${prefix}-estado`} value={workStatus} onChange={(value) => setWorkStatus(value as "in_progress" | "ready")} options={optionsFrom(ORDER_WORK_STATUS_LABELS, ["in_progress", "ready"])} />
        </Field>
        <Field id={`${prefix}-porcentaje`} label="Progreso (%)">
          <input id={`${prefix}-porcentaje`} type="number" min={0} max={100} step={1} value={percent} onChange={(event) => setPercent(event.target.value)} className={inputClass} />
        </Field>
        <Field id={`${prefix}-revisiones`} label={`Revisiones usadas (de ${order.revisionsIncluded})`}>
          <input id={`${prefix}-revisiones`} type="number" min={0} max={100} step={1} value={revisionsUsed} onChange={(event) => setRevisionsUsed(event.target.value)} className={inputClass} />
        </Field>
      </div>
      <Field id={`${prefix}-nota`} label="Nota de progreso">
        <textarea id={`${prefix}-nota`} value={note} onChange={(event) => setNote(event.target.value)} maxLength={2000} className={textareaClass} />
      </Field>
      <FormFeedback id={prefix} error={form.error} success={form.success} />
      <button id={`${prefix}-guardar`} type="submit" disabled={form.pending} className={secondaryButtonClass}>
        <Save aria-hidden className="size-4" /> {form.pending ? "Guardando…" : "Guardar progreso"}
      </button>
    </form>
  );
}

function DeliverableForm({ order, workspace }: { order: Order; workspace: DotWorkspace }) {
  const form = useDotForm();
  const prefix = `pedido-${order.id}-entregable`;
  const [name, setName] = useState("");
  const [reference, setReference] = useState("");

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim() || !reference.trim()) return form.setError("Escribe el nombre del entregable y su enlace o descripción.");
    const result = await form.submit(
      (id) => workspace.run(() => addDeliverable({ id, orderId: order.id, name: name.trim(), reference: reference.trim() }), `${order.code}: entregable adjuntado.`),
      "Entregable adjuntado.",
    );
    if (result.ok) { setName(""); setReference(""); }
  }

  return (
    <form id={`${prefix}-form`} method="post" onSubmit={onSubmit} className="space-y-3" aria-label={`Adjuntar entregable al pedido ${order.code}`}>
      <h4 className="text-sm font-extrabold uppercase tracking-[0.1em] text-[var(--ink)]">Adjuntar entregable</h4>
      <p className="text-xs font-semibold text-[var(--muted-strong)]">Solo referencias: un enlace o una descripción. En esta versión no se suben archivos.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id={`${prefix}-nombre`} label="Nombre del entregable">
          <input id={`${prefix}-nombre`} value={name} onChange={(event) => setName(event.target.value)} maxLength={200} className={inputClass} />
        </Field>
        <Field id={`${prefix}-referencia`} label="Enlace o descripción">
          <input id={`${prefix}-referencia`} value={reference} onChange={(event) => setReference(event.target.value)} maxLength={2048} placeholder="https://… o dónde está el archivo" className={inputClass} />
        </Field>
      </div>
      <FormFeedback id={prefix} error={form.error} success={form.success} />
      <button id={`${prefix}-adjuntar`} type="submit" disabled={form.pending} className={secondaryButtonClass}>
        <FilePlus2 aria-hidden className="size-4" /> {form.pending ? "Adjuntando…" : "Adjuntar entregable"}
      </button>
    </form>
  );
}

function DeliveryForm({ order, workspace }: { order: Order; workspace: DotWorkspace }) {
  const form = useDotForm();
  const prefix = `pedido-${order.id}-entrega`;
  const block = deliveryBlock(order);
  const [note, setNote] = useState("");

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    await form.submit(() => workspace.run(() => registerDelivery(order.id, order.version, note.trim() || undefined), `${order.code}: entrega registrada.`), "Entrega registrada.");
  }

  return (
    <form id={`${prefix}-form`} method="post" onSubmit={onSubmit} className="space-y-3" aria-label={`Registrar entrega del pedido ${order.code}`}>
      <h4 className="text-sm font-extrabold uppercase tracking-[0.1em] text-[var(--ink)]">Registrar entrega</h4>
      {block.blocked && <Callout id={`${prefix}-bloqueo`} tone="danger" title="Entrega bloqueada">{block.reason}</Callout>}
      <Field id={`${prefix}-nota`} label="Nota de entrega (opcional)">
        <textarea id={`${prefix}-nota`} value={note} onChange={(event) => setNote(event.target.value)} maxLength={2000} disabled={block.blocked} className={textareaClass} />
      </Field>
      <FormFeedback id={prefix} error={form.error} success={form.success} />
      <button id={`${prefix}-registrar`} type="submit" disabled={form.pending || block.blocked} className={primaryButtonClass}>
        <PackageCheck aria-hidden className="size-4" /> {form.pending ? "Registrando…" : "Registrar entrega al cliente"}
      </button>
    </form>
  );
}

function OrderCard({ order, workspace }: { order: Order; workspace: DotWorkspace }) {
  const prefix = `pedido-${order.id}`;
  const open = order.workStatus !== "delivered" && order.workStatus !== "cancelled";
  const paid = order.paymentStatus === "paid";

  return (
    <article id={prefix} aria-labelledby={`${prefix}-titulo`} className={`${cardClass} space-y-3`}>
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 id={`${prefix}-titulo`} className="text-lg font-extrabold text-[var(--ink)]">{order.code} · {order.clientName}</h3>
          <p className="text-sm font-semibold text-[var(--muted-strong)]">{order.service || "Servicio sin indicar"} · <strong className="tabular-nums text-[var(--ink)]">{formatCents(order.amountCents)}</strong></p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {order.sandbox && <Badge tone="warning"><FlaskConical aria-hidden className="size-3.5" /> Pedido de prueba</Badge>}
          <Badge tone={order.workStatus === "delivered" ? "success" : order.workStatus === "cancelled" ? "danger" : "accent"}>Trabajo: {ORDER_WORK_STATUS_LABELS[order.workStatus]}</Badge>
          <Badge tone={paid ? "success" : "warning"}><CircleDollarSign aria-hidden className="size-3.5" /> Cobro: {ORDER_PAYMENT_STATUS_LABELS[order.paymentStatus]}</Badge>
        </div>
      </header>
      <Progress id={`${prefix}-barra`} label="Progreso del trabajo" value={order.progressPercent} />
      <p className="text-sm font-semibold text-[var(--muted-strong)]">
        Entrega prevista: <strong className="text-[var(--ink)]">{formatDay(order.dueOn)}</strong> · Revisiones: {order.revisionsUsed} de {order.revisionsIncluded}
      </p>
      <p id={`${prefix}-cobro`} className="text-sm font-semibold text-[var(--muted-strong)]">
        {paid
          ? "Cobro verificado por el servidor."
          : "Cobro sin confirmar. Solo Gabriel o el servidor pueden confirmarlo; tú no puedes registrar pagos."}
      </p>
      {order.sandbox && <Callout id={`${prefix}-prueba`} tone="warning" title="Pedido de prueba">No cuenta en tus ingresos, encargos ni objetivo. Solo admite pagos de prueba.</Callout>}
      {order.paymentSimulated && <Callout id={`${prefix}-simulado`} tone="warning" title="Cobro simulado">{SIMULATED_LABEL}</Callout>}
      {paymentBlockVisible(order) && <PaymentLinkPanel order={order} workspace={workspace} />}

      <Disclosure id={`${prefix}-detalles`} summary={`Ver detalles y entregables (${order.deliverables.length})`}>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
          <dt className="font-bold text-[var(--muted-strong)]">Entrega prevista</dt><dd className="font-semibold">{formatDay(order.dueOn)}</dd>
          <dt className="font-bold text-[var(--muted-strong)]">Revisiones</dt><dd className="font-semibold">{order.revisionsUsed} de {order.revisionsIncluded}</dd>
          <dt className="font-bold text-[var(--muted-strong)]">Creado</dt><dd className="font-semibold">{formatDateTime(order.createdAt)}</dd>
          <dt className="font-bold text-[var(--muted-strong)]">Entregado</dt><dd className="font-semibold">{formatDateTime(order.deliveredAt)}</dd>
        </dl>
        {order.progressNote && <p className="whitespace-pre-wrap text-sm font-semibold"><span className="font-extrabold">Nota de progreso:</span> {order.progressNote}</p>}
        {order.deliveryNote && <p className="whitespace-pre-wrap text-sm font-semibold"><span className="font-extrabold">Nota de entrega:</span> {order.deliveryNote}</p>}

        <section aria-labelledby={`${prefix}-entregables-titulo`}>
          <h4 id={`${prefix}-entregables-titulo`} className="text-sm font-extrabold uppercase tracking-[0.1em] text-[var(--ink)]">Entregables ({order.deliverables.length})</h4>
          {order.deliverables.length === 0 ? (
            <p className="mt-1 text-sm font-semibold text-[var(--muted-strong)]">Sin entregables adjuntados.</p>
          ) : (
            <ul id={`${prefix}-entregables`} className="mt-1 space-y-1 text-sm font-semibold">
              {order.deliverables.map((deliverable) => (
                <li key={deliverable.id} id={`entregable-${deliverable.id}`}>
                  <span className="font-extrabold">{deliverable.name}</span> · {isHttpLink(deliverable.reference)
                    ? <a href={deliverable.reference} target="_blank" rel="noopener noreferrer nofollow" className="break-all underline">{deliverable.reference}</a>
                    : <span className="break-words">{deliverable.reference}</span>} · {formatDateTime(deliverable.createdAt)}
                </li>
              ))}
            </ul>
          )}
        </section>
      </Disclosure>

      {open && (
        <div className="space-y-5 border-t border-[var(--line)] pt-3">
          <ProgressForm order={order} workspace={workspace} />
          <DeliverableForm order={order} workspace={workspace} />
          <DeliveryForm order={order} workspace={workspace} />
        </div>
      )}
    </article>
  );
}

/** Pedidos y entregas. La entrega queda bloqueada hasta que el servidor ve un cobro confirmado. */
export function OrdersSection({ workspace, orders, quotes }: { workspace: DotWorkspace; orders: Order[]; quotes: Quote[] }) {
  const [filter, setFilter] = useState("");
  const visible = orders.filter((order) => !filter || order.workStatus === filter);

  return (
    <Section id="pedidos" title="Pedidos y entregas" description="Crea el pedido cuando el cliente acepte, registra el progreso y los entregables, y registra la entrega cuando el cobro esté confirmado.">
      <CreateOrderForm workspace={workspace} quotes={quotes} orders={orders} />
      <div role="search" aria-label="Filtrar pedidos" className="sm:max-w-sm">
        <Field id="pedidos-filtro-estado" label="Filtrar por estado del trabajo">
          <Select id="pedidos-filtro-estado" value={filter} onChange={setFilter} options={[{ value: "", label: "Todos los estados" }, ...optionsFrom(ORDER_WORK_STATUS_LABELS)]} />
        </Field>
      </div>
      <p id="pedidos-recuento" className="text-sm font-bold text-[var(--muted-strong)]">Mostrando {visible.length} de {orders.length} pedidos.</p>
      {visible.length === 0 ? (
        <EmptyState id="pedidos-vacio">{orders.length === 0 ? "Todavía no hay pedidos. Se crean desde un presupuesto aceptado." : "Ningún pedido coincide con el filtro."}</EmptyState>
      ) : (
        <ul id="pedidos-lista" className="space-y-4">
          {visible.map((order) => <li key={`${order.id}-${order.version}`}><OrderCard order={order} workspace={workspace} /></li>)}
        </ul>
      )}
    </Section>
  );
}
