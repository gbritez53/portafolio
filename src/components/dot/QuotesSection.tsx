import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Download, FileText, Lock, Pencil } from "lucide-react";
import { useDotForm } from "@/hooks/useDotForm";
import type { DotWorkspace } from "@/hooks/useDotWorkspace";
import { DotApiError, quoteAction, sendQuoteEmail, type QuoteActionInput } from "@/lib/dot-api";
import { quoteSendState, type QuoteSendView } from "@/lib/agents/quote-send-state";
import { formatCents, formatDateTime, isHttpLink } from "@/lib/dot/format";
import { availableQuoteActions, sendBlock } from "@/lib/dot/rules";
import { quotePdfUrl } from "@/lib/agents/quote-pdf-url";
import { daysLabel } from "@/lib/agents/quote-document";
import { QuoteEditor } from "@/components/dot/QuoteEditor";
import {
  Badge, Callout, cardClass, Disclosure, EmptyState, Field, FormFeedback, inputClass, optionsFrom, primaryButtonClass, secondaryButtonClass, Section, Select, textareaClass,
} from "@/components/dot/ui";
import {
  APPROVAL_DECISION_LABELS, QUOTE_APPROVAL_STATE_LABELS, QUOTE_STATUS_LABELS, type Opportunity, type Quote, type QuoteStatus,
} from "@/types/agents";

const STATUS_TONE: Record<QuoteStatus, "neutral" | "accent" | "success" | "danger" | "warning"> = {
  draft: "neutral", pending_approval: "warning", approved: "success", changes_requested: "warning",
  rejected: "danger", sent: "accent", accepted: "success", cancelled: "danger",
};

/** Titulo breve: la primera linea, o la primera linea del alcance si no hay lineas con descripcion. */
function shortTitle(quote: Quote): string {
  const first = quote.items.find((item) => item.description.trim())?.description ?? quote.scope;
  const line = first.split("\n")[0].trim();
  return line.length > 90 ? `${line.slice(0, 89)}…` : line || "Sin descripción";
}

/** Formulario de una accion del presupuesto, plegado en un <details> nativo (teclado y lectores, sin hover). */
function ActionForm({ id, title, submitLabel, disabled, quote, workspace, build, success, children, onReset }: {
  id: string;
  title: string;
  submitLabel: string;
  disabled?: boolean;
  quote: Quote;
  workspace: DotWorkspace;
  build: () => QuoteActionInput | string;
  success: string;
  children?: ReactNode;
  onReset?: () => void;
}) {
  const form = useDotForm();

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const input = build();
    if (typeof input === "string") return form.setError(input);
    const result = await form.submit(() => workspace.run(() => quoteAction(quote.id, quote.version, input), `${quote.number}: ${success}`), success);
    if (result.ok) onReset?.();
  }

  return (
    <details id={id} className="rounded-2xl border border-[var(--line)] bg-[var(--surface-soft)] p-3">
      <summary className="cursor-pointer text-sm font-extrabold text-[var(--ink)]">{title}</summary>
      <form id={`${id}-form`} method="post" onSubmit={onSubmit} className="mt-3 space-y-3">
        {children}
        <FormFeedback id={id} error={form.error} success={form.success} />
        <button id={`${id}-enviar`} type="submit" disabled={disabled || form.pending} className={primaryButtonClass}>
          {form.pending ? "Guardando…" : submitLabel}
        </button>
      </form>
    </details>
  );
}

function SimulatedEmail({ quote, workspace, delivery }: { quote: Quote; workspace: DotWorkspace; delivery: QuoteSendView }) {
  const form = useDotForm();
  const id = `presupuesto-${quote.id}-correo`;
  const [to, setTo] = useState(delivery.send?.recipient ?? "");
  const [message, setMessage] = useState(delivery.send?.message ?? "");
  const success = "Envío simulado con PDF. No salió ningún correo.";

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (form.pending) return;
    const result = await form.submit((idempotencyKey) => workspace.run(async () => {
      const { send } = await sendQuoteEmail(quote.id, { to, message, expectedVersion: quote.version, idempotencyKey });
      // Replaying a request can return an earlier failed or unfinished attempt with HTTP 200.
      if (send.status === "sending") throw new DotApiError("Envío en curso. Recarga en unos minutos.", 409, "send_in_progress");
      if (send.status !== "simulated") throw new DotApiError(send.error || "Comprueba el estado del envío.", 409, "email_failed");
      return send;
    }, `${quote.number} · ${success}`), success);
    if (!result.ok && result.code && result.code !== "version_conflict") await workspace.reload();
  }

  return (
    <details id={id} className="rounded-2xl border border-[var(--line)] bg-[var(--surface-soft)] p-3">
      <summary className="cursor-pointer text-sm font-extrabold text-[var(--ink)]">Simular envío con PDF</summary>
      <form method="post" onSubmit={submit} className="mt-3 space-y-3">
        <p className="text-sm font-semibold">Se adjuntará el PDF de la revisión {quote.revision}. Usa datos ficticios. Nadie recibirá el correo.</p>
        <Field id={`${id}-para`} label="Correo ficticio">
          <input id={`${id}-para`} type="email" autoComplete="off" required maxLength={254} placeholder="cliente@example.com" value={to} onChange={(e) => setTo(e.target.value)} className={inputClass} />
        </Field>
        <Field id={`${id}-mensaje`} label="Mensaje personalizado">
          <textarea id={`${id}-mensaje`} required maxLength={1200} value={message} onChange={(e) => setMessage(e.target.value)} className={textareaClass} />
        </Field>
        <FormFeedback id={id} error={form.error} success={form.success} />
        <button type="submit" className={primaryButtonClass} disabled={form.pending || !message.trim() || !to.trim()}>
          {form.pending ? "Simulando…" : delivery.retryable ? "Reintentar simulación" : "Simular envío"}
        </button>
      </form>
    </details>
  );
}

function QuoteActions({ quote, workspace, delivery }: { quote: Quote; workspace: DotWorkspace; delivery: QuoteSendView | null }) {
  const prefix = `presupuesto-${quote.id}`;
  const actions = availableQuoteActions(quote.status);
  const environment = workspace.data?.me.environment;
  const canSimulate = environment?.verified && !environment.isProduction && (environment.name === "preview" || environment.name === "development");
  const block = sendBlock(quote);
  const [approvalNote, setApprovalNote] = useState("");
  const [sendNote, setSendNote] = useState("");
  const [channel, setChannel] = useState("");
  const [response, setResponse] = useState("");
  const [outcome, setOutcome] = useState<"negotiating" | "declined">("negotiating");
  const [evidence, setEvidence] = useState("");
  const [evidenceUrl, setEvidenceUrl] = useState("");
  const [cancelNote, setCancelNote] = useState("");

  return (
    <div className="space-y-2">
      {actions.includes("request_approval") && (
        <ActionForm id={`${prefix}-solicitar-aprobacion`} title="Solicitar aprobación de Gabriel" submitLabel="Solicitar aprobación" quote={quote} workspace={workspace}
          build={() => ({ action: "request_approval", note: approvalNote.trim() || undefined })} success="aprobación solicitada a Gabriel." onReset={() => setApprovalNote("")}>
          <Field id={`${prefix}-solicitar-aprobacion-nota`} label="Nota para Gabriel (opcional)">
            <textarea id={`${prefix}-solicitar-aprobacion-nota`} value={approvalNote} onChange={(event) => setApprovalNote(event.target.value)} maxLength={2000} className={textareaClass} />
          </Field>
        </ActionForm>
      )}
      {actions.includes("send") && !block.blocked && canSimulate && delivery && !delivery.inFlight && (delivery.state === "ready" || delivery.retryable) && (
        <SimulatedEmail key={delivery.send?.id ?? "new"} quote={quote} workspace={workspace} delivery={delivery} />
      )}
      {actions.includes("send") && (
        <ActionForm id={`${prefix}-registrar-envio`} title="Registrar envío manual" submitLabel="Registrar que envié el presupuesto" disabled={block.blocked || delivery?.inFlight}
          quote={quote} workspace={workspace} build={() => ({ action: "send", channel: channel.trim() || undefined, note: sendNote.trim() || undefined })}
          success="envío del presupuesto registrado." onReset={() => { setChannel(""); setSendNote(""); }}>
          <p className="text-sm font-semibold text-[var(--muted-strong)]">Solo registra el contacto por otro canal. No se envía ningún mensaje.{canSimulate && " En pruebas, registra solo contactos ficticios."}</p>
          {block.blocked && <Callout id={`${prefix}-registrar-envio-bloqueo`} tone="danger" title="Envío bloqueado">{block.reason}</Callout>}
          <Field id={`${prefix}-registrar-envio-canal`} label="Canal usado (opcional)">
            <input id={`${prefix}-registrar-envio-canal`} value={channel} onChange={(event) => setChannel(event.target.value)} maxLength={100} placeholder="Correo, LinkedIn…" className={inputClass} />
          </Field>
          <Field id={`${prefix}-registrar-envio-nota`} label="Nota (opcional)">
            <textarea id={`${prefix}-registrar-envio-nota`} value={sendNote} onChange={(event) => setSendNote(event.target.value)} maxLength={2000} className={textareaClass} />
          </Field>
        </ActionForm>
      )}
      {actions.includes("client_response") && (
        <ActionForm id={`${prefix}-respuesta-cliente`} title="Registrar respuesta del cliente" submitLabel="Registrar respuesta del cliente" quote={quote} workspace={workspace}
          build={() => (response.trim() ? { action: "client_response", response: response.trim(), outcome } : "Escribe la respuesta del cliente.")}
          success="respuesta del cliente registrada." onReset={() => setResponse("")}>
          <Field id={`${prefix}-respuesta-cliente-texto`} label="Respuesta del cliente">
            <textarea id={`${prefix}-respuesta-cliente-texto`} value={response} onChange={(event) => setResponse(event.target.value)} maxLength={2000} required className={textareaClass} />
          </Field>
          <Field id={`${prefix}-respuesta-cliente-resultado`} label="Resultado">
            <Select id={`${prefix}-respuesta-cliente-resultado`} value={outcome} onChange={(value) => setOutcome(value as "negotiating" | "declined")}
              options={[{ value: "negotiating", label: "Sigue negociando" }, { value: "declined", label: "Lo rechaza (cancela el presupuesto)" }]} />
          </Field>
        </ActionForm>
      )}
      {actions.includes("accept") && (
        <ActionForm id={`${prefix}-registrar-aceptacion`} title="Registrar aceptación con evidencia" submitLabel="Registrar aceptación" disabled={block.blocked} quote={quote} workspace={workspace}
          build={() => (evidence.trim() ? { action: "accept", evidence: evidence.trim(), evidenceUrl: evidenceUrl.trim() || undefined } : "Describe la evidencia de la aceptación.")}
          success="aceptación registrada." onReset={() => { setEvidence(""); setEvidenceUrl(""); }}>
          {block.blocked && <Callout id={`${prefix}-registrar-aceptacion-bloqueo`} tone="danger" title="Aceptación bloqueada">{block.reason}</Callout>}
          <Field id={`${prefix}-registrar-aceptacion-evidencia`} label="Evidencia (qué dijo el cliente, dónde y cuándo)">
            <textarea id={`${prefix}-registrar-aceptacion-evidencia`} value={evidence} onChange={(event) => setEvidence(event.target.value)} maxLength={2000} required className={textareaClass} />
          </Field>
          <Field id={`${prefix}-registrar-aceptacion-url`} label="Enlace a la evidencia (opcional)">
            <input id={`${prefix}-registrar-aceptacion-url`} type="url" value={evidenceUrl} onChange={(event) => setEvidenceUrl(event.target.value)} maxLength={2048} placeholder="https://" className={inputClass} />
          </Field>
        </ActionForm>
      )}
      {actions.includes("cancel") && (
        <ActionForm id={`${prefix}-cancelar`} title="Cancelar presupuesto" submitLabel="Cancelar este presupuesto" quote={quote} workspace={workspace}
          build={() => ({ action: "cancel", note: cancelNote.trim() || undefined })} success="presupuesto cancelado." onReset={() => setCancelNote("")}>
          <Field id={`${prefix}-cancelar-nota`} label="Motivo (opcional)">
            <textarea id={`${prefix}-cancelar-nota`} value={cancelNote} onChange={(event) => setCancelNote(event.target.value)} maxLength={2000} className={textareaClass} />
          </Field>
        </ActionForm>
      )}
    </div>
  );
}

function QuoteCard({ quote, opportunity, workspace, opportunities, quotes, thresholdCents }: {
  quote: Quote;
  opportunity: Opportunity | undefined;
  workspace: DotWorkspace;
  opportunities: Opportunity[];
  quotes: Quote[];
  thresholdCents: number;
}) {
  const [editing, setEditing] = useState(false);
  const prefix = `presupuesto-${quote.id}`;
  const block = sendBlock(quote);
  const canEdit = availableQuoteActions(quote.status).includes("edit");
  const delivery = quoteSendState(quote, workspace.data?.quoteSends.filter((send) => send.quoteId === quote.id) ?? []);
  const closed = quote.status === "accepted" || quote.status === "rejected" || quote.status === "cancelled";

  return (
    <article id={prefix} aria-labelledby={`${prefix}-titulo`} className={`${cardClass} space-y-3`}>
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 id={`${prefix}-titulo`} className="text-lg font-extrabold text-[var(--ink)]">{quote.number} · {quote.clientName}</h3>
          <p id={`${prefix}-resumen`} className="truncate text-sm font-semibold text-[var(--muted-strong)]">{shortTitle(quote)}</p>
        </div>
        <p id={`${prefix}-importe`} className="text-xl font-extrabold tabular-nums text-[var(--ink)]"><span className="sr-only">Total: </span>{formatCents(quote.totalCents)}</p>
      </header>
      <div className="flex flex-wrap items-center gap-1.5">
        {quote.status !== "sent" && <Badge tone={STATUS_TONE[quote.status]}>Estado: {QUOTE_STATUS_LABELS[quote.status]}</Badge>}
        {delivery && delivery.label !== QUOTE_STATUS_LABELS[quote.status] && (
          <Badge tone={delivery.state === "failed" ? "danger" : "accent"}>{delivery.inFlight ? "Envío en curso" : delivery.label}</Badge>
        )}
        <Badge tone={quote.approvalState === "approved" || quote.approvalState === "not_required" ? "success" : "warning"}>
          {QUOTE_APPROVAL_STATE_LABELS[quote.approvalState]}
        </Badge>
        <span className="text-xs font-bold text-[var(--muted-strong)]">Plazo {daysLabel(quote.deliveryDays)} · {quote.revisionsIncluded} {quote.revisionsIncluded === 1 ? "revisión" : "revisiones"} · Revisión {quote.revision}</span>
      </div>
      <div className="flex flex-wrap gap-2">
        <a id={`${prefix}-pdf`} href={quotePdfUrl("agent", quote.id, { revision: quote.revision })} target="_blank" rel="noopener noreferrer" className={secondaryButtonClass}>
          <FileText aria-hidden className="size-4" /> Ver PDF<span className="sr-only"> de {quote.number}, revisión {quote.revision}</span>
        </a>
        <a id={`${prefix}-pdf-descargar`} href={quotePdfUrl("agent", quote.id, { revision: quote.revision, download: true })} rel="noopener noreferrer" className={secondaryButtonClass}>
          <Download aria-hidden className="size-4" /> Descargar<span className="sr-only"> el PDF de {quote.number}, revisión {quote.revision}</span>
        </a>
      </div>

      {delivery?.state === "failed" && (
        <Callout id={`${prefix}-error-correo`} tone="danger" title="Error de envío">
          {delivery.send?.error || "El intento se interrumpió."} {!delivery.retryable && "Solicita la intervención de Gabriel."}
        </Callout>
      )}
      {block.blocked && !closed && (
        <Callout id={`${prefix}-bloqueo`} tone="warning" title="Requiere la aprobación de Gabriel">
          <span className="inline-flex items-start gap-1.5"><Lock aria-hidden className="mt-0.5 size-4 shrink-0" /> {block.reason}</span>
        </Callout>
      )}
      {quote.lastDecision && (
        <p id={`${prefix}-decision`} className="rounded-2xl border border-[var(--line)] px-3 py-2 text-sm font-semibold">
          Última decisión de Gabriel (revisión {quote.lastDecision.revision}): <strong>{APPROVAL_DECISION_LABELS[quote.lastDecision.decision]}</strong>
          {quote.lastDecision.note && <> · «{quote.lastDecision.note}»</>} · {formatDateTime(quote.lastDecision.createdAt)}
        </p>
      )}

      <Disclosure id={`${prefix}-detalles`} summary="Ver detalles: líneas, alcance e historial">
        <div className="overflow-x-auto">
          <table id={`${prefix}-lineas`} className="w-full min-w-[28rem] text-left text-sm">
            <caption className="sr-only">Líneas del presupuesto {quote.number}</caption>
            <thead className="text-xs uppercase tracking-[0.08em] text-[var(--muted-strong)]">
              <tr><th scope="col" className="py-1.5 pr-3">Descripción</th><th scope="col" className="py-1.5 pr-3 text-right">Cantidad</th><th scope="col" className="py-1.5 pr-3 text-right">Precio</th><th scope="col" className="py-1.5 text-right">Importe</th></tr>
            </thead>
            <tbody className="divide-y divide-[var(--line)] font-semibold">
              {quote.items.map((item, index) => (
                <tr key={index}>
                  <td className="py-1.5 pr-3">{item.description}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{item.quantity}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{formatCents(item.unitCents)}</td>
                  <td className="py-1.5 text-right tabular-nums">{formatCents(item.quantity * item.unitCents)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="font-extrabold">
              <tr><th scope="row" colSpan={3} className="pt-2 text-right">Subtotal (servidor)</th><td className="pt-2 text-right tabular-nums">{formatCents(quote.subtotalCents)}</td></tr>
              {quote.discountCents > 0 && <tr><th scope="row" colSpan={3} className="text-right">Descuento</th><td className="text-right tabular-nums">−{formatCents(quote.discountCents)}</td></tr>}
              <tr><th scope="row" colSpan={3} className="text-right">Total (servidor)</th><td id={`${prefix}-total`} className="text-right tabular-nums">{formatCents(quote.totalCents)}</td></tr>
            </tfoot>
          </table>
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
          <dt className="font-bold text-[var(--muted-strong)]">Plazo</dt><dd className="font-semibold">{daysLabel(quote.deliveryDays)}</dd>
          <dt className="font-bold text-[var(--muted-strong)]">Revisiones</dt><dd className="font-semibold">{quote.revisionsIncluded}</dd>
          <dt className="font-bold text-[var(--muted-strong)]">Enviado</dt><dd className="font-semibold">{formatDateTime(quote.sentAt)}</dd>
          <dt className="font-bold text-[var(--muted-strong)]">Aceptado</dt><dd className="font-semibold">{formatDateTime(quote.acceptedAt)}</dd>
          <dt className="font-bold text-[var(--muted-strong)]">Oportunidad</dt><dd className="font-semibold">{opportunity?.clientAlias ?? "—"}</dd>
          <dt className="font-bold text-[var(--muted-strong)]">Actualizado</dt><dd className="font-semibold">{formatDateTime(quote.updatedAt)}</dd>
        </dl>
        <p className="whitespace-pre-wrap text-sm font-semibold"><span className="font-extrabold">Alcance:</span> {quote.scope}</p>
        {quote.clientResponse && <p className="whitespace-pre-wrap text-sm font-semibold"><span className="font-extrabold">Respuesta del cliente:</span> {quote.clientResponse}</p>}
        {quote.acceptanceEvidence && (
          <p className="whitespace-pre-wrap text-sm font-semibold">
            <span className="font-extrabold">Evidencia de aceptación:</span> {quote.acceptanceEvidence}
            {isHttpLink(quote.acceptanceEvidenceUrl) && <> · <a href={quote.acceptanceEvidenceUrl} target="_blank" rel="noopener noreferrer nofollow" className="underline">ver enlace</a></>}
          </p>
        )}
      </Disclosure>

      {canEdit && (
        <div className="space-y-3 border-t border-[var(--line)] pt-3">
          {editing ? (
            <QuoteEditor workspace={workspace} opportunities={opportunities} quotes={quotes} thresholdCents={thresholdCents} quote={quote} onDone={() => setEditing(false)} />
          ) : (
            <button id={`${prefix}-editar`} type="button" aria-expanded={false} onClick={() => setEditing(true)} className={secondaryButtonClass}>
              <Pencil aria-hidden className="size-4" /> Editar presupuesto {quote.number}
            </button>
          )}
          <QuoteActions quote={quote} workspace={workspace} delivery={delivery} />
        </div>
      )}
    </article>
  );
}

/** Presupuestos: alta con lineas, aprobaciones pendientes y acciones por estado. */
export function QuotesSection({ workspace, quotes, opportunities, thresholdCents }: {
  workspace: DotWorkspace;
  quotes: Quote[];
  opportunities: Opportunity[];
  thresholdCents: number;
}) {
  const [statusFilter, setStatusFilter] = useState("");
  const byId = useMemo(() => new Map(opportunities.map((item) => [item.id, item])), [opportunities]);
  const visible = quotes.filter((quote) => !statusFilter || quote.status === statusFilter);
  const pending = quotes.filter((quote) => quote.status === "pending_approval");

  return (
    <Section id="presupuestos" title="Presupuestos" description={`Los presupuestos cuyo total acumulado por trabajo llegue a ${formatCents(thresholdCents)} necesitan la aprobación de Gabriel antes de enviarse. Los totales los calcula el servidor.`}>
      <QuoteEditor workspace={workspace} opportunities={opportunities} quotes={quotes} thresholdCents={thresholdCents} />

      <section id="aprobaciones" aria-labelledby="aprobaciones-titulo" className={pending.length ? "rounded-[22px] border border-[var(--warning-border)] bg-[var(--warning-soft)] p-4 text-[var(--warning-text)] sm:p-5" : cardClass}>
        <h3 id="aprobaciones-titulo" className={`text-lg font-extrabold ${pending.length ? "" : "text-[var(--ink)]"}`}>Aprobaciones pendientes de Gabriel ({pending.length})</h3>
        {pending.length === 0 ? (
          <p id="aprobaciones-vacio" className="mt-2 text-sm font-semibold text-[var(--muted-strong)]">No hay presupuestos esperando la aprobación de Gabriel.</p>
        ) : (
          <ul id="aprobaciones-lista" className="mt-2 list-disc space-y-1 pl-5 text-sm font-semibold">
            {pending.map((quote) => (
              <li key={quote.id}><a href={`#presupuesto-${quote.id}`} className="underline">{quote.number} · {quote.clientName} · {formatCents(quote.totalCents)} (revisión {quote.revision})</a></li>
            ))}
          </ul>
        )}
      </section>

      <div role="search" aria-label="Filtrar presupuestos" className="sm:max-w-sm">
        <Field id="presupuestos-filtro-estado" label="Filtrar por estado">
          <Select id="presupuestos-filtro-estado" value={statusFilter} onChange={setStatusFilter} options={[{ value: "", label: "Todos los estados" }, ...optionsFrom(QUOTE_STATUS_LABELS)]} />
        </Field>
      </div>
      <p id="presupuestos-recuento" className="text-sm font-bold text-[var(--muted-strong)]">Mostrando {visible.length} de {quotes.length} presupuestos.</p>

      {visible.length === 0 ? (
        <EmptyState id="presupuestos-vacio">{quotes.length === 0 ? "Todavía no has creado ningún presupuesto." : "Ningún presupuesto coincide con el filtro."}</EmptyState>
      ) : (
        <ul id="presupuestos-lista" className="space-y-4">
          {visible.map((quote) => (
            <li key={`${quote.id}-${quote.version}`}>
              <QuoteCard quote={quote} opportunity={byId.get(quote.opportunityId)} workspace={workspace} opportunities={opportunities} quotes={quotes} thresholdCents={thresholdCents} />
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
