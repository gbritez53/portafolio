// Piezas compartidas de la seccion Agentes: tarjetas, estados (carga, error, vacio), filtros, insignias,
// progreso y cronologia. Mismo lenguaje visual que el resto del panel (variables de global.css).
import type { ReactNode } from "react";
import { AlertTriangle, CircleCheck, ExternalLink, FlaskConical, LoaderCircle, PenLine, RefreshCw, type LucideIcon } from "lucide-react";
import { formatDateTime, formatLongDay, formatTime, safeExternalUrl } from "@/lib/agents-admin/format";
import { activityEntityLabel, activitySourceLabel, groupActivityByDay } from "@/lib/agents-admin/filters";
import { activityTitle } from "@/lib/agents/payment-origin";
import { ACTIVITY_ACTOR_LABELS, type AgentActivity, type OpportunityStatus, type OrderPaymentStatus, type OrderWorkStatus, type QuoteStatus } from "@/types/agents";
import type { Resource } from "@/hooks/useAgentsAdmin";

export function Panel({ title, description, actions, children, id }: { title: string; description?: ReactNode; actions?: ReactNode; children: ReactNode; id?: string }) {
  const headingId = id ? `${id}-title` : undefined;
  return (
    <section id={id} aria-labelledby={headingId} className="scroll-mt-4 rounded-[22px] border border-[var(--line)] bg-[var(--surface)] p-4 shadow-[0_10px_30px_rgba(23,25,23,0.05)] sm:p-5">
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 id={headingId} className="text-lg font-extrabold tracking-[-0.02em] text-[var(--ink)]">{title}</h2>
          {description && <p className="mt-1 text-sm text-[var(--muted-strong)]">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

export const smallButtonClass = "inline-flex min-h-10 items-center justify-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--surface)] px-3.5 text-xs font-extrabold text-[var(--ink)] transition hover:bg-[var(--surface-muted)] disabled:opacity-60 sm:text-sm";
export const smallPrimaryButtonClass = "inline-flex min-h-10 items-center justify-center gap-1.5 rounded-full bg-[var(--ink)] px-3.5 text-xs font-extrabold text-[var(--paper)] transition hover:bg-[var(--ink-hover)] disabled:opacity-60 sm:text-sm";

export function LoadingState({ label = "Cargando…" }: { label?: string }) {
  return (
    <div role="status" className="flex items-center justify-center gap-2 py-10 text-sm font-bold text-[var(--muted-strong)]">
      <LoaderCircle aria-hidden="true" className="size-5 animate-spin" /> {label}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-start gap-3 rounded-2xl border border-[var(--danger-border-soft)] bg-[var(--danger-soft)] p-4 text-sm font-bold text-[var(--danger-text)] sm:flex-row sm:items-center sm:justify-between">
      <span className="flex items-start gap-2"><AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0" /> {message}</span>
      {onRetry && (
        <button type="button" onClick={onRetry} className={smallButtonClass}>
          <RefreshCw aria-hidden="true" className="size-4" /> Reintentar
        </button>
      )}
    </div>
  );
}

export function EmptyState({ icon: Icon, title, children, action }: { icon: LucideIcon; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-[var(--line)] bg-[var(--surface-soft)] px-5 py-9 text-center">
      <span className="grid size-11 place-items-center rounded-2xl bg-[var(--surface-muted)] text-[var(--ink)]"><Icon aria-hidden="true" className="size-5" /></span>
      <p className="font-extrabold text-[var(--ink)]">{title}</p>
      {children && <p className="max-w-md text-sm text-[var(--muted-strong)]">{children}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function InlineError({ message }: { message: string }) {
  if (!message) return null;
  return <p role="alert" className="rounded-xl bg-[var(--danger-soft)] px-3 py-2 text-sm font-bold text-[var(--danger-text)]">{message}</p>;
}

/**
 * Carga, error y vacio de un recurso. Mientras recarga con datos ya mostrados no parpadea; un error con
 * datos previos se muestra encima de ellos.
 */
export function ResourceView<T>({ resource, isEmpty, empty, children }: { resource: Resource<T>; isEmpty: (data: T) => boolean; empty: ReactNode; children: (data: T) => ReactNode }) {
  if (resource.data === null) {
    if (resource.error) return <ErrorState message={resource.error} onRetry={resource.reload} />;
    return <LoadingState />;
  }
  return (
    <div className="space-y-3">
      {resource.error && <ErrorState message={resource.error} onRetry={resource.reload} />}
      {isEmpty(resource.data) ? empty : children(resource.data)}
    </div>
  );
}

export type Tone = "neutral" | "success" | "warning" | "danger" | "info" | "simulated";
const toneClass: Record<Tone, string> = {
  neutral: "border-[var(--line)] bg-[var(--surface-muted)] text-[var(--ink)]",
  success: "border-[var(--success-border)] bg-[var(--success-soft)] text-[var(--success-text)]",
  warning: "border-[var(--warning-border)] bg-[var(--warning-soft)] text-[var(--warning-text)]",
  danger: "border-[var(--danger-border-soft)] bg-[var(--danger-soft)] text-[var(--danger-text)]",
  info: "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text-strong)]",
  simulated: "border-dashed border-[var(--line-strong)] bg-[var(--surface-soft)] text-[var(--muted-strong)]",
};

export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-extrabold ${toneClass[tone]}`}>{children}</span>;
}

export const opportunityTone: Record<OpportunityStatus, Tone> = {
  detected: "neutral",
  analyzed: "info",
  contacted: "info",
  negotiating: "warning",
  converted: "success",
  discarded: "danger",
};

export const quoteTone: Record<QuoteStatus, Tone> = {
  draft: "neutral",
  pending_approval: "warning",
  approved: "success",
  changes_requested: "warning",
  rejected: "danger",
  sent: "info",
  accepted: "success",
  cancelled: "danger",
};

export const workTone: Record<OrderWorkStatus, Tone> = {
  pending: "neutral",
  in_progress: "info",
  ready: "warning",
  delivered: "success",
  cancelled: "danger",
};

export const paymentTone: Record<OrderPaymentStatus, Tone> = { unpaid: "warning", paid: "success", refunded: "danger" };

export interface FilterOption<T extends string> {
  id: T;
  label: string;
  count?: number;
}

/** Filtro de pastillas (radiogroup): accesible con teclado y sin depender del hover. */
export function FilterChips<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: FilterOption<T>[]; onChange: (value: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
      {options.map((option) => {
        const selected = option.id === value;
        return (
          <button
            key={option.id}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(option.id)}
            className={`inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-xs font-extrabold transition sm:text-sm ${
              selected ? "border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]" : "border-[var(--line)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-muted)]"
            }`}
          >
            {option.label}
            {option.count !== undefined && <span className={`rounded-full px-1.5 text-[11px] ${selected ? "bg-white/20" : "bg-[var(--surface-muted)]"}`}>{option.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface-soft)] p-3.5">
      <dt className="text-[11px] font-extrabold uppercase tracking-[0.1em] text-[var(--muted-strong)]">{label}</dt>
      <dd className="mt-1 text-lg font-extrabold tracking-[-0.02em] text-[var(--ink)] tabular-nums">{value}</dd>
      {hint && <dd className="mt-0.5 text-xs text-[var(--muted-strong)]">{hint}</dd>}
    </div>
  );
}

/** Bloque de datos simulados: siempre aparte y con su aviso, nunca mezclado con lo real. */
export function SimulatedBlock({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section aria-label="Datos simulados" className="rounded-[22px] border-2 border-dashed border-[var(--line-strong)] bg-[var(--surface-soft)] p-4 sm:p-5">
      <p className="mb-3 flex items-start gap-2 text-sm font-extrabold text-[var(--ink)]">
        <FlaskConical aria-hidden="true" className="mt-0.5 size-4 shrink-0" /> {label}
      </p>
      {children}
    </section>
  );
}

/** Anillo de progreso (0..100). El valor y el texto vienen siempre de cobros reales. */
export function ProgressRing({ percent, label }: { percent: number | null; label: string }) {
  const value = percent ?? 0;
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent ?? undefined} aria-valuetext={percent === null ? "Sin objetivo" : `${value} %`} className="relative grid size-32 shrink-0 place-items-center">
      <svg viewBox="0 0 120 120" className="size-full -rotate-90" aria-hidden="true">
        <circle cx="60" cy="60" r={radius} fill="none" stroke="rgba(255,255,255,0.14)" strokeWidth="11" />
        <circle cx="60" cy="60" r={radius} fill="none" stroke="#c9f568" strokeWidth="11" strokeLinecap="round" strokeDasharray={circumference} strokeDashoffset={circumference * (1 - value / 100)} className="transition-[stroke-dashoffset] duration-700 ease-out" />
      </svg>
      <span className="absolute font-display text-2xl font-bold text-white">{percent === null ? "—" : `${value}%`}</span>
    </div>
  );
}

export function ProgressBar({ percent, label }: { percent: number; label: string }) {
  const value = Math.max(0, Math.min(100, percent));
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value} className="h-2 w-full overflow-hidden rounded-full bg-[var(--surface-muted)]">
      <div className="h-full rounded-full bg-[#c9f568] transition-[width] duration-500" style={{ width: `${value}%` }} />
    </div>
  );
}

export function SourceBadge({ source, agentName }: { source: AgentActivity["source"]; agentName: string }) {
  const verified = source === "server";
  return (
    <Badge tone={verified ? "success" : "neutral"}>
      {verified ? <CircleCheck aria-hidden="true" className="size-3.5" /> : <PenLine aria-hidden="true" className="size-3.5" />}
      {activitySourceLabel(source, agentName)}
    </Badge>
  );
}

export function EvidenceLink({ url, text }: { url: string; text?: string }) {
  if (!url && !text) return null;
  const href = safeExternalUrl(url);
  return (
    <p className="mt-1 break-words text-xs text-[var(--muted-strong)]">
      <span className="font-extrabold">Evidencia:</span>{" "}
      {text}
      {url && !href && `${text ? " · " : ""}${url}`}
      {href && (
        <>
          {text ? " · " : ""}
          <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-bold text-[var(--ink)] underline underline-offset-2">
            Abrir enlace <ExternalLink aria-hidden="true" className="size-3" />
          </a>
        </>
      )}
    </p>
  );
}

/** Cronologia agrupada por dia (Madrid). Solo lectura: el historial lo genera el servidor. */
export function ActivityTimeline({ entries, agentNames, compact = false }: { entries: AgentActivity[]; agentNames: Record<string, string>; compact?: boolean }) {
  return (
    <div className="space-y-4">
      {groupActivityByDay(entries).map((day) => (
        <section key={day.dayKey} aria-label={formatLongDay(day.dayKey)}>
          <h3 className="mb-2 text-xs font-extrabold uppercase tracking-[0.12em] text-[var(--muted-strong)] first-letter:uppercase">{formatLongDay(day.dayKey)}</h3>
          <ol className="space-y-2 border-l-2 border-[var(--line)] pl-4">
            {day.entries.map((entry) => {
              const agentName = agentNames[entry.agentId] ?? "";
              return (
                <li key={entry.id} className="relative">
                  <span aria-hidden="true" className={`absolute -left-[23px] top-1.5 size-3 rounded-full border-2 border-[var(--surface)] ${entry.source === "server" ? "bg-[var(--success-text)]" : "bg-[var(--line-strong)]"}`} />
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <time dateTime={entry.createdAt} title={formatDateTime(entry.createdAt)} className="text-xs font-bold tabular-nums text-[var(--muted-strong)]">{formatTime(entry.createdAt)}</time>
                    <span className="text-sm font-extrabold text-[var(--ink)]">{activityTitle(entry)}</span>
                    <SourceBadge source={entry.source} agentName={agentName} />
                  </div>
                  {!compact && (
                    <p className="mt-0.5 text-xs text-[var(--muted-strong)]">
                      {entry.actor === "agent" && agentName ? agentName : ACTIVITY_ACTOR_LABELS[entry.actor]} · {activityEntityLabel(entry.entityType)}
                      {entry.result ? ` · Resultado: ${entry.result}` : ""}
                    </p>
                  )}
                  {entry.summary && <p className="mt-0.5 text-sm text-[var(--ink)]">{entry.summary}</p>}
                  {!compact && <EvidenceLink url={entry.evidenceUrl} text={entry.evidenceText} />}
                </li>
              );
            })}
          </ol>
        </section>
      ))}
    </div>
  );
}

/** Lista de definicion para fichas de detalle. */
export function Details({ items }: { items: Array<[string, ReactNode]> }) {
  return (
    <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2">
      {items.map(([term, value]) => (
        <div key={term} className="min-w-0">
          <dt className="text-[11px] font-extrabold uppercase tracking-[0.1em] text-[var(--muted-strong)]">{term}</dt>
          <dd className="break-words text-[var(--ink)]">{value === "" || value === null || value === undefined ? "—" : value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function ExternalUrl({ url }: { url: string }) {
  const href = safeExternalUrl(url);
  if (!href) return <>{url || "—"}</>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex max-w-full items-center gap-1 font-bold underline underline-offset-2">
      <span className="truncate">{url}</span> <ExternalLink aria-hidden="true" className="size-3 shrink-0" />
    </a>
  );
}

export function TextBlock({ title, text }: { title: string; text: string }) {
  return (
    <div>
      <h3 className="mb-1 text-[11px] font-extrabold uppercase tracking-[0.1em] text-[var(--muted-strong)]">{title}</h3>
      <p className="whitespace-pre-line break-words text-sm text-[var(--ink)]">{text}</p>
    </div>
  );
}
