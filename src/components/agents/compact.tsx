// Compact building blocks of the simplified Agents panels: collapsible sections (closed by default), a search field
// and the one-line activity feed. Same visual language as ui.tsx (global.css variables, light and dark).
import { useId, useState, type ReactNode } from "react";
import { Banknote, ChevronDown, CircleCheck, FileText, Link2, Package, PenLine, Search, Settings2, Target, Trash2, UserRound, type LucideIcon } from "lucide-react";
import { Badge, EvidenceLink, type Tone } from "@/components/agents/ui";
import { formatDateTime, formatLongDay, formatTime } from "@/lib/agents-admin/format";
import { activityEntityLabel, activitySourceLabel, groupActivityByDay } from "@/lib/agents-admin/filters";
import { presentActivity, type ActivityKindId } from "@/lib/agents-admin/activity-presenter";
import type { AgentActivity } from "@/types/agents";

/** Collapsible section, closed by default. Native <details>: keyboard and screen-reader friendly without script. */
export function Disclosure({ summary, meta, children, defaultOpen = false, className = "" }: { summary: ReactNode; meta?: ReactNode; children: ReactNode; defaultOpen?: boolean; className?: string }) {
  return (
    <details open={defaultOpen} className={`group rounded-2xl border border-[var(--line)] bg-[var(--surface-soft)] ${className}`}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-2xl px-3.5 py-2 text-sm font-extrabold text-[var(--ink)] marker:hidden hover:bg-[var(--surface-muted)] [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 truncate">{summary}</span>
        <span className="flex shrink-0 items-center gap-2 text-xs font-bold text-[var(--muted-strong)]">
          {meta}
          <ChevronDown aria-hidden="true" className="size-4 transition group-open:rotate-180" />
        </span>
      </summary>
      <div className="space-y-3 border-t border-[var(--line)] px-3.5 py-3">{children}</div>
    </details>
  );
}

export function SearchField({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (value: string) => void; placeholder?: string }) {
  const id = useId();
  return (
    <div className="relative min-w-0 flex-1">
      <label htmlFor={id} className="sr-only">{label}</label>
      <Search aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-[var(--muted-strong)]" />
      <input
        id={id}
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder ?? label}
        className="min-h-11 w-full rounded-full border border-[var(--line)] bg-[var(--surface)] pl-10 pr-4 text-sm font-semibold text-[var(--ink)] outline-none placeholder:text-[var(--muted)] focus:border-[var(--ink)]"
      />
    </div>
  );
}

const KIND_ICONS: Record<ActivityKindId, LucideIcon> = {
  quotes: FileText,
  orders: Package,
  payments: Banknote,
  links: Link2,
  opportunities: Target,
  access: UserRound,
  other: Settings2,
};

const iconTone: Record<Tone, string> = {
  neutral: "bg-[var(--surface-muted)] text-[var(--ink)]",
  success: "bg-[var(--success-soft)] text-[var(--success-text)]",
  warning: "bg-[var(--warning-soft)] text-[var(--warning-text)]",
  danger: "bg-[var(--danger-soft)] text-[var(--danger-text)]",
  info: "bg-[var(--accent-soft)] text-[var(--accent-text-strong)]",
  simulated: "border border-dashed border-[var(--line-strong)] bg-[var(--surface-soft)] text-[var(--muted-strong)]",
};

/**
 * One-line activity feed grouped by day (Madrid). Each row opens on its own to show the full stored description,
 * evidence and technical data. Verified (server) and declared (agent) rows keep distinct marks.
 */
export function ActivityFeed({ entries, agentNames, grouped = true }: { entries: AgentActivity[]; agentNames: Record<string, string>; grouped?: boolean }) {
  const days = grouped ? groupActivityByDay(entries) : [{ dayKey: "", entries }];
  return (
    <div className="space-y-4">
      {days.map((day) => (
        <section key={day.dayKey || "all"} aria-label={day.dayKey ? formatLongDay(day.dayKey) : "Acontecimientos"}>
          {day.dayKey && <h3 className="mb-1.5 text-xs font-extrabold uppercase tracking-[0.12em] text-[var(--muted-strong)] first-letter:uppercase">{formatLongDay(day.dayKey)}</h3>}
          <ol className="divide-y divide-[var(--line)] overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--surface)]">
            {day.entries.map((entry) => <ActivityRowItem key={entry.id} entry={entry} agentNames={agentNames} showDay={!grouped} />)}
          </ol>
        </section>
      ))}
    </div>
  );
}

function ActivityRowItem({ entry, agentNames, showDay }: { entry: AgentActivity; agentNames: Record<string, string>; showDay: boolean }) {
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  const row = presentActivity(entry, agentNames);
  const Icon = KIND_ICONS[row.kind];
  const agentName = agentNames[entry.agentId] ?? "";
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={detailsId}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-start gap-3 px-3 py-2.5 text-left transition hover:bg-[var(--surface-soft)]"
      >
        <span className={`grid size-8 shrink-0 place-items-center rounded-xl ${iconTone[row.tone]}`}><Icon aria-hidden="true" className="size-4" /></span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2 text-sm">
            <time dateTime={entry.createdAt} title={formatDateTime(entry.createdAt)} className="shrink-0 font-bold tabular-nums text-[var(--muted-strong)]">
              {showDay ? formatDateTime(entry.createdAt) : formatTime(entry.createdAt)}
            </time>
            <span className="line-clamp-2 font-bold text-[var(--ink)]">{row.parts.join(" · ")}</span>
          </span>
        </span>
        <span className="mt-1 flex shrink-0 items-center gap-1.5">
          {row.verified
            ? <CircleCheck aria-label="Verificado por el servidor" className="size-4 text-[var(--success-text)]" />
            : <PenLine aria-label={activitySourceLabel(entry.source, agentName)} className="size-4 text-[var(--muted-strong)]" />}
          <ChevronDown aria-hidden="true" className={`size-4 text-[var(--muted-strong)] transition ${open ? "rotate-180" : ""}`} />
        </span>
      </button>
      {open && (
        <div id={detailsId} className="space-y-2 bg-[var(--surface-soft)] px-3 pb-3 pl-14 pt-1 text-sm">
          <div className="flex flex-wrap gap-1.5">
            <Badge tone={row.verified ? "success" : "neutral"}>{activitySourceLabel(entry.source, agentName)}</Badge>
            {row.tone === "simulated" && <Badge tone="simulated">Prueba: no es dinero real</Badge>}
          </div>
          {entry.result && <p className="text-[var(--ink)]"><span className="font-extrabold">Resultado:</span> {entry.result}</p>}
          {entry.summary && <p className="whitespace-pre-line break-words text-[var(--ink)]">{entry.summary}</p>}
          <EvidenceLink url={entry.evidenceUrl} text={entry.evidenceText} />
          <dl className="grid gap-x-4 gap-y-1 text-xs text-[var(--muted-strong)] sm:grid-cols-2">
            <div><dt className="inline font-extrabold">Fecha: </dt><dd className="inline">{formatDateTime(entry.createdAt)}</dd></div>
            <div><dt className="inline font-extrabold">Entidad: </dt><dd className="inline">{activityEntityLabel(entry.entityType)}</dd></div>
            <div><dt className="inline font-extrabold">Acción técnica: </dt><dd className="inline font-mono">{entry.action}</dd></div>
            {entry.entityId && <div className="min-w-0"><dt className="inline font-extrabold">Id: </dt><dd className="inline break-all font-mono">{entry.entityId}</dd></div>}
          </dl>
        </div>
      )}
    </li>
  );
}

/**
 * Two-step delete: the first click only asks inline (never a browser dialog, which would block the agent's browser).
 * Ids: `${id}`, `${id}-confirmar`, `${id}-cancelar`. `buttonClass` follows the host panel's button style.
 */
export function ConfirmDelete({ id, label, question, pending, onConfirm, buttonClass }: {
  id: string; label: string; question: string; pending: boolean; onConfirm: () => void; buttonClass: string;
}) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <button id={id} type="button" onClick={() => setAsking(true)} className={`${buttonClass} text-[var(--danger-text)]`}>
        <Trash2 aria-hidden="true" className="size-4" /> {label}
      </button>
    );
  }
  return (
    <div role="group" aria-labelledby={`${id}-pregunta`} className="flex flex-col gap-2 rounded-2xl border border-[var(--danger-border-soft)] bg-[var(--danger-soft)] p-3 sm:flex-row sm:items-center">
      <p id={`${id}-pregunta`} className="flex-1 text-sm font-bold text-[var(--danger-text)]">{question}</p>
      <div className="flex flex-wrap gap-2">
        <button id={`${id}-confirmar`} type="button" disabled={pending} onClick={onConfirm}
          className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-full bg-[var(--danger)] px-3.5 text-sm font-extrabold text-white transition hover:bg-[var(--danger-hover)] disabled:opacity-60">
          <Trash2 aria-hidden="true" className="size-4" /> {pending ? "Eliminando…" : "Sí, eliminar"}
        </button>
        <button id={`${id}-cancelar`} type="button" disabled={pending} onClick={() => setAsking(false)} className={buttonClass}>Cancelar</button>
      </div>
    </div>
  );
}
