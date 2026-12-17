import { useMemo, useState } from "react";
import { Check, ChevronDown, FileText, Inbox, MessageSquarePlus, PencilLine, X } from "lucide-react";
import type { AgentsViewProps } from "@/components/agents/AgentsPage";
import { ActivityTimeline, Badge, Details, EmptyState, ErrorState, FilterChips, InlineError, Panel, quoteTone, ResourceView, smallButtonClass, smallPrimaryButtonClass, TextBlock } from "@/components/agents/ui";
import { FinanceDialog, inputClass, labelClass, primaryButtonClass, secondaryButtonClass } from "@/components/finances/FinanceDialog";
import { useAgentsResource } from "@/hooks/useAgentsAdmin";
import { createInstruction, decideApproval, listApprovals, listQuotes } from "@/lib/agents-admin-api";
import { approvalThresholdLabel, formatCents, formatDateTime } from "@/lib/agents-admin/format";
import { countBy, sortApprovalInbox } from "@/lib/agents-admin/filters";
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

  return (
    <Panel
      title="Bandeja de aprobaciones"
      id="agents-approvals"
      description={`Los presupuestos que alcanzan ${approvalThresholdLabel(agents)} (sumando todo el trabajo) quedan bloqueados hasta tu decisión. La aprobación vale solo para la revisión que ves: cualquier cambio posterior la invalida.`}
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
              <li key={quote.id} className="space-y-3 rounded-2xl border border-[var(--warning-border)] bg-[var(--surface-soft)] p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-extrabold text-[var(--ink)]">{quote.number} · {quote.clientName}</p>
                    <p className="text-xs text-[var(--muted-strong)]">{agentNames[quote.agentId] ?? "Agente"} · Revisión {quote.revision} · Solicitado {formatDateTime(quote.updatedAt)}</p>
                  </div>
                  <p className="text-xl font-extrabold tabular-nums text-[var(--ink)]">{formatCents(quote.totalCents)}</p>
                </div>
                <QuoteContentSummary quote={quote} />
                {quote.lastDecision && (
                  <p className="text-xs text-[var(--muted-strong)]">Última decisión: {APPROVAL_DECISION_LABELS[quote.lastDecision.decision]} (revisión {quote.lastDecision.revision}){quote.lastDecision.note ? ` — «${quote.lastDecision.note}»` : ""}</p>
                )}
                <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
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
      <p className="text-xs text-[var(--muted-strong)]">Entrega en {quote.deliveryDays} {quote.deliveryDays === 1 ? "día" : "días"} · {quote.revisionsIncluded} {quote.revisionsIncluded === 1 ? "revisión incluida" : "revisiones incluidas"}</p>
    </div>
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
  const visible = status === "all" ? list : list.filter((quote) => quote.status === status);

  return (
    <Panel title="Presupuestos" description="Todos los presupuestos con sus conceptos, decisiones e historial de cambios." id="agents-quotes">
      <div className="mb-4">
        <FilterChips<StatusFilter>
          label="Filtrar presupuestos por estado"
          value={status}
          onChange={setStatus}
          options={[{ id: "all", label: "Todos", count: counts.all }, ...QUOTE_STATUSES.map((id) => ({ id, label: QUOTE_STATUS_LABELS[id], count: counts[id] }))]}
        />
      </div>
      <ResourceView
        resource={quotes}
        isEmpty={(all) => all.length === 0}
        empty={<EmptyState icon={FileText} title="Todavía no hay presupuestos">Los presupuestos que prepare Dot aparecerán aquí.</EmptyState>}
      >
        {() => visible.length === 0
          ? <EmptyState icon={FileText} title="Ningún presupuesto en este estado" />
          : <ul className="space-y-2.5">{visible.map((quote) => <QuoteCard key={quote.id} quote={quote} agentNames={agentNames} />)}</ul>}
      </ResourceView>
    </Panel>
  );
}

function QuoteCard({ quote, agentNames }: { quote: OwnerQuote; agentNames: Record<string, string> }) {
  const [open, setOpen] = useState(false);
  const detailId = `quote-${quote.id}`;
  return (
    <li className="rounded-2xl border border-[var(--line)] bg-[var(--surface-soft)]">
      <button type="button" aria-expanded={open} aria-controls={detailId} onClick={() => setOpen((value) => !value)} className="flex w-full flex-col gap-2 rounded-2xl p-4 text-left sm:flex-row sm:items-center sm:justify-between">
        <span className="min-w-0">
          <span className="block font-extrabold text-[var(--ink)]">{quote.number} · {quote.clientName}</span>
          <span className="block text-sm text-[var(--muted-strong)]">{agentNames[quote.agentId] ?? "Agente"} · Revisión {quote.revision} · {formatDateTime(quote.createdAt)}</span>
        </span>
        <span className="flex flex-wrap items-center gap-2">
          <Badge tone={quoteTone[quote.status]}>{QUOTE_STATUS_LABELS[quote.status]}</Badge>
          {quote.approvalRequired && <Badge tone="warning">Requiere aprobación</Badge>}
          <span className="text-sm font-extrabold tabular-nums text-[var(--ink)]">{formatCents(quote.totalCents)}</span>
          <ChevronDown aria-hidden="true" className={`size-4 transition ${open ? "rotate-180" : ""}`} />
          <span className="sr-only">{open ? "Ocultar detalle" : "Ver detalle"}</span>
        </span>
      </button>
      {open && (
        <div id={detailId} className="space-y-4 border-t border-[var(--line)] p-4">
          <Details
            items={[
              ["Número", quote.number],
              ["Cliente", quote.clientName],
              ["Agente", agentNames[quote.agentId] ?? "—"],
              ["Precio total", formatCents(quote.totalCents)],
              ["Plazo de entrega", `${quote.deliveryDays} ${quote.deliveryDays === 1 ? "día" : "días"}`],
              ["Revisiones incluidas", quote.revisionsIncluded],
              ["Estado", QUOTE_STATUS_LABELS[quote.status]],
              ["Aprobación", QUOTE_APPROVAL_STATE_LABELS[quote.approvalState]],
              ["Fecha de creación", formatDateTime(quote.createdAt)],
              ["Fecha de envío", formatDateTime(quote.sentAt)],
              ["Fecha de aceptación", formatDateTime(quote.acceptedAt)],
            ]}
          />
          <QuoteContentSummary quote={quote} />
          {quote.clientResponse && <TextBlock title="Respuesta del cliente" text={quote.clientResponse} />}
          {(quote.acceptanceEvidence || quote.acceptanceEvidenceUrl) && (
            <TextBlock title="Evidencia de aceptación (registrada por el agente)" text={[quote.acceptanceEvidence, quote.acceptanceEvidenceUrl].filter(Boolean).join("\n")} />
          )}
          {quote.approvals.length > 0 && (
            <div>
              <h3 className="mb-2 text-sm font-extrabold text-[var(--ink)]">Decisiones de aprobación</h3>
              <ul className="space-y-1 text-sm">
                {quote.approvals.map((approval) => (
                  <li key={approval.id} className="text-[var(--ink)]">
                    <span className="font-bold">Revisión {approval.revision}:</span> {APPROVAL_DECISION_LABELS[approval.decision]} · {formatDateTime(approval.createdAt)}{approval.revision !== quote.revision ? " (ya no vigente)" : ""}
                    {approval.note && <span className="block text-xs text-[var(--muted-strong)]">«{approval.note}»</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div>
            <h3 className="mb-2 text-sm font-extrabold text-[var(--ink)]">Historial de cambios</h3>
            {quote.history.length === 0 ? <p className="text-sm text-[var(--muted-strong)]">Sin cambios registrados.</p> : <ActivityTimeline entries={quote.history} agentNames={agentNames} compact />}
          </div>
        </div>
      )}
    </li>
  );
}
