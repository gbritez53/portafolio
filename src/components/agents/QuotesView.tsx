import { useMemo, useState } from "react";
import { Check, ChevronDown, Download, ExternalLink, FileText, Inbox, MessageSquarePlus, PencilLine, X } from "lucide-react";
import { ListFilter, ListTools } from "@/components/agents/ListTools";
import type { AgentsViewProps } from "@/components/agents/AgentsPage";
import { ActivityFeed, Disclosure } from "@/components/agents/compact";
import { Badge, Details, EmptyState, ErrorState, InlineError, Panel, quoteTone, ResourceView, smallButtonClass, smallPrimaryButtonClass, TextBlock } from "@/components/agents/ui";
import { FinanceDialog, inputClass, labelClass, primaryButtonClass, secondaryButtonClass } from "@/components/finances/FinanceDialog";
import { useAgentsResource } from "@/hooks/useAgentsAdmin";
import { createInstruction, decideApproval, listApprovals, listQuotes } from "@/lib/agents-admin-api";
import { approvalThresholdLabel, formatCents, formatDateTime, formatDay, madridDayKey } from "@/lib/agents-admin/format";
import { searchRecords, countBy, sortApprovalInbox } from "@/lib/agents-admin/filters";
import { quotePdfUrl } from "@/lib/agents/quote-pdf-url";
import { quoteSendState } from "@/lib/agents/quote-send-state";
import { APPROVAL_DECISION_LABELS, QUOTE_APPROVAL_STATE_LABELS, QUOTE_STATUS_LABELS, QUOTE_STATUSES, type ApprovalDecision, type OwnerQuote, type QuoteStatus } from "@/types/agents";

type StatusFilter = QuoteStatus | "all";

export function QuotesView(props: AgentsViewProps) {
  return (
    <div className="space-y-4">
      <ApprovalInbox {...props} />
      <QuoteList {...props} />
    </div>
  );
}

const decisionCopy: Record<ApprovalDecision, { title: string; submit: string; toast: string; noteLabel: string }> = {
  approved: { title: "Aprobar presupuesto", submit: "Aprobar esta revisión", toast: "Presupuesto aprobado", noteLabel: "Nota para el agente (opcional)" },
  rejected: { title: "Rechazar presupuesto", submit: "Rechazar presupuesto", toast: "Presupuesto rechazado", noteLabel: "Motivo del rechazo (opcional)" },
  changes_requested: { title: "Solicitar modificaciones", submit: "Solicitar modificaciones", toast: "Modificaciones solicitadas", noteLabel: "Qué debe cambiar" },
};

function ApprovalInbox({ admin, agents, agentNames, showToast }: AgentsViewProps) {
  const approvals = useAgentsResource(admin.enabled, listApprovals, `approvals:${admin.revision}`, admin.handleError);
  const [deciding, setDeciding] = useState<{ quote: OwnerQuote; decision: ApprovalDecision } | null>(null);
  const [instructing, setInstructing] = useState<OwnerQuote | null>(null);
  const [notice, setNotice] = useState("");

  if (approvals.data?.length === 0 && !approvals.error && !notice && !deciding && !instructing) {
    return <p id="agents-approvals" className="flex items-center gap-2 px-1 text-sm font-bold text-[var(--muted-strong)]">
      <Check aria-hidden="true" className="size-4 text-[var(--success-text)]" /> Sin aprobaciones pendientes
    </p>;
  }

  return (
    <Panel
      title="Presupuestos que necesitan tu aprobación"
      id="agents-approvals"
      actions={approvals.data && approvals.data.length > 0 ? <Badge tone="warning">{approvals.data.length} {approvals.data.length === 1 ? "pendiente" : "pendientes"}</Badge> : undefined}
      description={`Desde ${approvalThresholdLabel(agents)} por encargo, incluidas las ampliaciones, debes aprobar cada nueva versión antes del envío.`}
    >
      {notice && <div className="mb-3"><ErrorState message={notice} /></div>}
      <ResourceView
        resource={approvals}
        isEmpty={(list) => list.length === 0}
        empty={<EmptyState icon={Inbox} title="No hay presupuestos esperando tu aprobación">Cuando un agente solicite aprobación aparecerá aquí.</EmptyState>}
      >
        {(list) => (
          <ul className="space-y-3">
            {sortApprovalInbox(list).map((quote) => (
              <li key={quote.id} className="space-y-3 rounded-2xl border-2 border-[var(--warning-border)] bg-[var(--warning-soft)] p-3.5 sm:p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate font-extrabold text-[var(--ink)]">{quote.clientName}</p>
                    <QuoteTitle quote={quote} />
                    <p className="text-xs text-[var(--muted-strong)]">{quote.number} · Revisión {quote.revision} · {agentNames[quote.agentId] ?? "Agente"} · Solicitado {formatDateTime(quote.updatedAt)}</p>
                  </div>
                  <p className="shrink-0 text-xl font-extrabold tabular-nums text-[var(--ink)]">{formatCents(quote.totalCents)}</p>
                </div>
                <p className="text-xs font-bold text-[var(--ink)]">{deliveryText(quote)}</p>
                {quote.lastDecision && (
                  <p className="text-xs text-[var(--muted-strong)]">Última decisión: {APPROVAL_DECISION_LABELS[quote.lastDecision.decision]} (revisión {quote.lastDecision.revision}){quote.lastDecision.note ? ` — «${quote.lastDecision.note}»` : ""}</p>
                )}
                <Disclosure summary="Alcance y conceptos" meta={`${quote.items.length} ${quote.items.length === 1 ? "concepto" : "conceptos"}`} className="bg-[var(--surface)]">
                  <QuoteContentSummary quote={quote} />
                </Disclosure>
                <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
                  <PdfActions quote={quote} />
                  <button type="button" onClick={() => setDeciding({ quote, decision: "approved" })} className={smallPrimaryButtonClass}><Check aria-hidden="true" className="size-4" /> Aprobar</button>
                  <button type="button" onClick={() => setDeciding({ quote, decision: "rejected" })} className={smallButtonClass}><X aria-hidden="true" className="size-4" /> Rechazar</button>
                  <button type="button" onClick={() => setDeciding({ quote, decision: "changes_requested" })} className={smallButtonClass}><PencilLine aria-hidden="true" className="size-4" /> Solicitar modificaciones</button>
                  <button type="button" onClick={() => setInstructing(quote)} className={smallButtonClass}><MessageSquarePlus aria-hidden="true" className="size-4" /> Añadir instrucciones</button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </ResourceView>

      {deciding && (
        <DecisionDialog
          quote={deciding.quote}
          decision={deciding.decision}
          onClose={() => setDeciding(null)}
          onSubmit={async (note, instruction) => {
            const { quote, decision } = deciding;
            const result = await admin.run(() => decideApproval({
              quoteId: quote.id,
              expectedVersion: quote.version,
              revision: quote.revision,
              decision,
              note: note || undefined,
              instruction: instruction || undefined,
            }));
            if (result.ok) {
              setNotice("");
              setDeciding(null);
              showToast(decisionCopy[decision].toast);
              return "";
            }
            if (result.conflict) {
              // La revision o la version cambiaron: la bandeja ya se recargo; se cierra para decidir sobre lo nuevo.
              setDeciding(null);
              setNotice(result.error);
              return "";
            }
            return result.error;
          }}
        />
      )}

      {instructing && (
        <InstructionDialog
          quote={instructing}
          onClose={() => setInstructing(null)}
          onSubmit={async (body) => {
            const result = await admin.run(() => createInstruction(instructing.agentId, body));
            if (!result.ok) return result.error;
            setInstructing(null);
            showToast("Instrucción añadida");
            return "";
          }}
        />
      )}
    </Panel>
  );
}

function QuoteContentSummary({ quote }: { quote: OwnerQuote }) {
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[420px] text-left text-sm">
          <caption className="sr-only">Conceptos de {quote.number}</caption>
          <thead className="text-[11px] uppercase tracking-[0.1em] text-[var(--muted-strong)]">
            <tr><th scope="col" className="py-1 pr-2 font-extrabold">Concepto</th><th scope="col" className="py-1 pr-2 text-right font-extrabold">Cant.</th><th scope="col" className="py-1 pr-2 text-right font-extrabold">Precio</th><th scope="col" className="py-1 text-right font-extrabold">Importe</th></tr>
          </thead>
          <tbody>
            {quote.items.map((item, index) => (
              <tr key={index} className="border-t border-[var(--line)]">
                <td className="py-1.5 pr-2 text-[var(--ink)]">{item.description}</td>
                <td className="py-1.5 pr-2 text-right tabular-nums">{item.quantity}</td>
                <td className="py-1.5 pr-2 text-right tabular-nums">{formatCents(item.unitCents)}</td>
                <td className="py-1.5 text-right tabular-nums">{formatCents(item.quantity * item.unitCents)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="text-sm">
            {quote.discountCents > 0 && (
              <tr className="border-t border-[var(--line)]"><th scope="row" colSpan={3} className="py-1 pr-2 text-right font-bold">Descuento</th><td className="py-1 text-right tabular-nums">−{formatCents(quote.discountCents)}</td></tr>
            )}
            <tr className="border-t border-[var(--line)]"><th scope="row" colSpan={3} className="py-1 pr-2 text-right font-extrabold">Total</th><td className="py-1 text-right font-extrabold tabular-nums">{formatCents(quote.totalCents)}</td></tr>
          </tfoot>
        </table>
      </div>
      <TextBlock title="Alcance" text={quote.scope} />
    </div>
  );
}

/** «Entrega en N días · N revisiones incluidas», from the stored quote. */
const deliveryText = (quote: OwnerQuote) =>
  `Entrega en ${quote.deliveryDays} ${quote.deliveryDays === 1 ? "día" : "días"} · ${quote.revisionsIncluded} ${quote.revisionsIncluded === 1 ? "revisión incluida" : "revisiones incluidas"}`;

/** Short title: the first stored concept (or the first line of the scope), cut by CSS. Nothing is invented. */
function QuoteTitle({ quote }: { quote: OwnerQuote }) {
  const title = quote.items.find((item) => item.description.trim())?.description.trim() || quote.scope.split("\n").find((line) => line.trim())?.trim() || "";
  if (!title) return null;
  return <p title={title} className="truncate text-sm text-[var(--ink)]">{title}</p>;
}

/** PDF of the exact revision: opens in a new tab or downloads. The server decides access and renders the frozen document. */
function PdfActions({ quote }: { quote: OwnerQuote }) {
  return (
    <>
      <a href={quotePdfUrl("owner", quote.id, { revision: quote.revision })} target="_blank" rel="noopener noreferrer" className={smallButtonClass}>
        <ExternalLink aria-hidden="true" className="size-4" /> Ver PDF<span className="sr-only"> de {quote.number}, revisión {quote.revision} (se abre en una pestaña nueva)</span>
      </a>
      <a href={quotePdfUrl("owner", quote.id, { revision: quote.revision, download: true })} download className={smallButtonClass}>
        <Download aria-hidden="true" className="size-4" /> Descargar<span className="sr-only"> el PDF de {quote.number}</span>
      </a>
    </>
  );
}

function DecisionDialog({ quote, decision, onClose, onSubmit }: { quote: OwnerQuote; decision: ApprovalDecision; onClose: () => void; onSubmit: (note: string, instruction: string) => Promise<string> }) {
  const copy = decisionCopy[decision];
  const [note, setNote] = useState("");
  const [instruction, setInstruction] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  return (
    <FinanceDialog title={copy.title} eyebrow={`${quote.number} · Revisión ${quote.revision}`} onClose={onClose}>
      <form
        className="space-y-4 px-5 py-5 sm:px-7"
        onSubmit={async (event) => {
          event.preventDefault();
          if (decision === "changes_requested" && !note.trim()) return setError("Indica qué debe cambiar el agente.");
          setSaving(true);
          setError(await onSubmit(note.trim(), instruction.trim()));
          setSaving(false);
        }}
      >
        <p className="rounded-2xl bg-[var(--surface-muted)] p-3 text-sm text-[var(--ink)]">
          {quote.clientName} · <strong>{formatCents(quote.totalCents)}</strong>. Tu decisión se aplica a la revisión {quote.revision}. Si el agente cambia algo después, tendrá que volver a pedir aprobación.
        </p>
        <div>
          <label htmlFor="decision-note" className={labelClass}>{copy.noteLabel}</label>
          <textarea id="decision-note" maxLength={2000} rows={3} required={decision === "changes_requested"} value={note} onChange={(event) => setNote(event.target.value)} className={`${inputClass} min-h-24 py-3`} />
        </div>
        <div>
          <label htmlFor="decision-instruction" className={labelClass}>Instrucción permanente (opcional)</label>
          <textarea id="decision-instruction" maxLength={2000} rows={2} value={instruction} onChange={(event) => setInstruction(event.target.value)} className={`${inputClass} min-h-20 py-3`} />
          <p className="mt-1 text-xs text-[var(--muted-strong)]">Se añade a las instrucciones operativas del agente.</p>
        </div>
        <InlineError message={error} />
        <div className="grid gap-2 sm:grid-cols-2">
          <button type="button" onClick={onClose} className={secondaryButtonClass}>Cancelar</button>
          <button type="submit" disabled={saving} className={primaryButtonClass}>{saving ? "Guardando…" : copy.submit}</button>
        </div>
      </form>
    </FinanceDialog>
  );
}

function InstructionDialog({ quote, onClose, onSubmit }: { quote: OwnerQuote; onClose: () => void; onSubmit: (body: string) => Promise<string> }) {
  const [body, setBody] = useState(`Sobre el presupuesto ${quote.number}: `);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  return (
    <FinanceDialog title="Añadir instrucciones" eyebrow={quote.number} onClose={onClose}>
      <form
        className="space-y-4 px-5 py-5 sm:px-7"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!body.trim()) return setError("Escribe la instrucción.");
          setSaving(true);
          setError(await onSubmit(body.trim()));
          setSaving(false);
        }}
      >
        <div>
          <label htmlFor="quote-instruction" className={labelClass}>Instrucción para el agente</label>
          <textarea id="quote-instruction" required maxLength={2000} rows={4} value={body} onChange={(event) => setBody(event.target.value)} className={`${inputClass} min-h-28 py-3`} />
          <p className="mt-1 text-xs text-[var(--muted-strong)]">No cambia el estado del presupuesto. El agente la verá en su lista de instrucciones activas.</p>
        </div>
        <InlineError message={error} />
        <div className="grid gap-2 sm:grid-cols-2">
          <button type="button" onClick={onClose} className={secondaryButtonClass}>Cancelar</button>
          <button type="submit" disabled={saving} className={primaryButtonClass}>{saving ? "Guardando…" : "Añadir instrucción"}</button>
        </div>
      </form>
    </FinanceDialog>
  );
}

function QuoteList({ admin, agentNames }: AgentsViewProps) {
  const quotes = useAgentsResource(admin.enabled, (signal) => listQuotes({}, signal), `quotes:${admin.revision}`, admin.handleError);
  const [status, setStatus] = useState<StatusFilter>("all");
  const list = quotes.data ?? [];
  const counts = useMemo(() => countBy(list, QUOTE_STATUSES, (quote) => quote.status), [list]);
  const [search, setSearch] = useState("");
  const matching = searchRecords(list, search, (quote) => [quote.clientName, quote.number, ...quote.items.map((item) => item.description)]);
  const visible = status === "all" ? matching : matching.filter((quote) => quote.status === status);

  return (
    <Panel title="Presupuestos" id="agents-quotes">
      <ListTools label="Buscar presupuestos" search={search} setSearch={setSearch} placeholder="Cliente, número o concepto"
        filtered={status !== "all"} visible={visible.length} total={list.length} onReset={() => setStatus("all")}>
        <ListFilter<StatusFilter>
          label="Estado del presupuesto"
          value={status}
          onChange={setStatus}
          options={[{ id: "all", label: "Todos", count: counts.all }, ...QUOTE_STATUSES.map((id) => ({ id, label: QUOTE_STATUS_LABELS[id], count: counts[id] }))]}
        />
      </ListTools>
      <ResourceView
        resource={quotes}
        isEmpty={(all) => all.length === 0}
        empty={<EmptyState icon={FileText} title="Todavía no hay presupuestos">Los presupuestos que prepare el agente aparecerán aquí.</EmptyState>}
      >
        {() => visible.length === 0
          ? <EmptyState icon={FileText} title="Ningún presupuesto coincide con los filtros" />
          : <ul className="space-y-2.5">{visible.map((quote) => <QuoteRow key={quote.id} quote={quote} agentNames={agentNames} />)}</ul>}
      </ResourceView>
    </Panel>
  );
}

function QuoteRow({ quote, agentNames }: { quote: OwnerQuote; agentNames: Record<string, string> }) {
  const [open, setOpen] = useState(false);
  const detailId = `quote-${quote.id}`;
  const pending = quote.status === "pending_approval";
  const delivery = quoteSendState(quote, quote.sends);
  const hasEvidence = Boolean(quote.clientResponse || quote.acceptanceEvidence || quote.acceptanceEvidenceUrl);

  return (
    <li className={`rounded-2xl border bg-[var(--surface-soft)] ${pending ? "border-2 border-[var(--warning-border)]" : "border-[var(--line)]"}`}>
      <div className="space-y-2 p-3.5 sm:p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate font-extrabold text-[var(--ink)]">{quote.clientName}</p>
            <QuoteTitle quote={quote} />
          </div>
          <p className="shrink-0 text-lg font-extrabold tabular-nums text-[var(--ink)]">{formatCents(quote.totalCents)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs text-[var(--muted-strong)]">
          {quote.status !== "sent" && !(quote.status === "draft" && delivery?.state === "ready") && <Badge tone={quoteTone[quote.status]}>{QUOTE_STATUS_LABELS[quote.status]}</Badge>}
          {delivery && delivery.label !== QUOTE_STATUS_LABELS[quote.status] && (
            <Badge tone={delivery.state === "failed" ? "warning" : "neutral"}>{delivery.inFlight ? "Envío en curso" : delivery.label}</Badge>
          )}
          {quote.approvalState === "required" && quote.status === "draft" && <Badge tone="warning">Requiere aprobación</Badge>}
          <span className="tabular-nums">{formatDay(madridDayKey(quote.createdAt))} · {quote.deliveryDays} {quote.deliveryDays === 1 ? "día" : "días"} · {quote.revisionsIncluded} {quote.revisionsIncluded === 1 ? "revisión" : "revisiones"}</span>
        </div>
        <div className="flex flex-wrap gap-2 pt-1">
          <PdfActions quote={quote} />
          <button type="button" aria-expanded={open} aria-controls={detailId} onClick={() => setOpen((value) => !value)} className={smallButtonClass}>
            <ChevronDown aria-hidden="true" className={`size-4 transition ${open ? "rotate-180" : ""}`} /> {open ? "Ocultar detalles" : "Ver detalles"}
          </button>
        </div>
      </div>
      {open && (
        <div id={detailId} className="space-y-2.5 border-t border-[var(--line)] p-3.5 sm:p-4">
          <Details
            items={[
              ["Agente", agentNames[quote.agentId] ?? "—"],
              ["Aprobación", QUOTE_APPROVAL_STATE_LABELS[quote.approvalState]],
              ["Fecha de envío", formatDateTime(quote.sentAt)],
              ["Fecha de aceptación", formatDateTime(quote.acceptedAt)],
            ]}
          />
          {delivery?.send && (
            <Disclosure summary="Correo del presupuesto" meta={`Revisión ${delivery.send.revision}`}>
              <TextBlock title={delivery.send.recipient} text={delivery.send.message} />
              {delivery.send.error && <TextBlock title="Error de envío" text={delivery.send.error} />}
            </Disclosure>
          )}
          <Disclosure summary="Alcance y conceptos" meta={`${quote.items.length} ${quote.items.length === 1 ? "concepto" : "conceptos"}`}>
            <QuoteContentSummary quote={quote} />
          </Disclosure>
          {hasEvidence && (
            <Disclosure summary="Respuesta y evidencia del cliente">
              {quote.clientResponse && <TextBlock title="Respuesta del cliente" text={quote.clientResponse} />}
              {(quote.acceptanceEvidence || quote.acceptanceEvidenceUrl) && (
                <TextBlock title="Evidencia de aceptación (registrada por el agente)" text={[quote.acceptanceEvidence, quote.acceptanceEvidenceUrl].filter(Boolean).join("\n")} />
              )}
            </Disclosure>
          )}
          {quote.approvals.length > 0 && (
            <Disclosure summary="Decisiones de aprobación" meta={quote.approvals.length}>
              <ul className="space-y-1 text-sm">
                {quote.approvals.map((approval) => (
                  <li key={approval.id} className="text-[var(--ink)]">
                    <span className="font-bold">Revisión {approval.revision}:</span> {APPROVAL_DECISION_LABELS[approval.decision]} · {formatDateTime(approval.createdAt)}{approval.revision !== quote.revision ? " (ya no vigente)" : ""}
                    {approval.note && <span className="block text-xs text-[var(--muted-strong)]">«{approval.note}»</span>}
                  </li>
                ))}
              </ul>
            </Disclosure>
          )}
          <Disclosure summary="Historial de cambios" meta={quote.history.length}>
            {quote.history.length === 0 ? <p className="text-sm text-[var(--muted-strong)]">Sin cambios registrados.</p> : <ActivityFeed entries={quote.history} agentNames={agentNames} grouped={false} />}
          </Disclosure>
          <Disclosure summary="Identificadores y fechas">
            <Details
              items={[
                ["Número", quote.number],
                ["Revisión", quote.revision],
                ["Identificador", <code key="id" className="break-all font-mono text-xs">{quote.id}</code>],
                ["Fecha de creación", formatDateTime(quote.createdAt)],
              ]}
            />
          </Disclosure>
        </div>
      )}
    </li>
  );
}
