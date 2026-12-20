// Piezas visuales del espacio /dot. Copian el sistema del panel (variables de global.css) sin depender de sus componentes.
import type { ReactNode } from "react";
import { CheckCircle2, ChevronRight, CircleAlert, Inbox } from "lucide-react";

export const inputClass =
  "min-h-11 w-full rounded-2xl border border-[var(--line)] bg-[var(--surface)] px-4 text-sm font-bold text-[var(--ink)] outline-none transition placeholder:font-medium placeholder:text-[var(--muted)] focus:border-[var(--line-strong)] focus:ring-3 focus:ring-[#c9f568]/35 disabled:opacity-60";
export const textareaClass = `${inputClass} min-h-24 py-3`;
export const labelClass = "mb-1.5 block text-xs font-extrabold uppercase tracking-[0.12em] text-[var(--ink)]";
export const primaryButtonClass =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl bg-[var(--ink)] px-4 text-sm font-extrabold text-[var(--paper)] transition hover:bg-[var(--ink-hover)] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#c9f568] disabled:cursor-not-allowed disabled:opacity-50";
export const secondaryButtonClass =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl border border-[var(--line)] bg-[var(--surface)] px-4 text-sm font-extrabold text-[var(--ink)] transition hover:bg-[var(--surface-muted)] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#c9f568] disabled:cursor-not-allowed disabled:opacity-50";
export const cardClass = "rounded-[22px] border border-[var(--line)] bg-[var(--surface)] p-4 sm:p-5";

export function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <label htmlFor={id} className={labelClass}>{label}</label>
      {children}
      {hint && <p id={`${id}-ayuda`} className="mt-1 text-xs font-semibold text-[var(--muted-strong)]">{hint}</p>}
    </div>
  );
}

/** Confirmacion o error junto al formulario: siempre visible, nunca solo un color. */
export function FormFeedback({ id, error, success }: { id: string; error: string; success: string }) {
  if (error) {
    return (
      <p id={`${id}-error`} role="alert" className="flex items-start gap-2 rounded-xl border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3 py-2 text-sm font-bold text-[var(--danger-text)]">
        <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" /> Error: {error}
      </p>
    );
  }
  if (success) {
    return (
      <p id={`${id}-ok`} role="status" className="flex items-start gap-2 rounded-xl border border-[var(--success-border)] bg-[var(--success-soft)] px-3 py-2 text-sm font-bold text-[var(--success-text)]">
        <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0" /> Hecho: {success}
      </p>
    );
  }
  return null;
}

export function Section({ id, title, description, children }: { id: string; title: string; description?: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-titulo`} className="scroll-mt-28 space-y-4">
      <header>
        <h2 id={`${id}-titulo`} className="font-[var(--font-display)] text-2xl font-bold tracking-tight text-[var(--ink)]">{title}</h2>
        {description && <p className="mt-1 max-w-3xl text-sm font-semibold text-[var(--muted-strong)]">{description}</p>}
      </header>
      {children}
    </section>
  );
}

export function EmptyState({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p id={id} className="flex items-center gap-3 rounded-[22px] border border-dashed border-[var(--line)] px-5 py-6 text-sm font-bold text-[var(--muted-strong)]">
      <Inbox aria-hidden className="size-5 shrink-0" /> {children}
    </p>
  );
}

type Tone = "neutral" | "success" | "warning" | "danger" | "accent";
const TONES: Record<Tone, string> = {
  neutral: "border-[var(--line)] bg-[var(--surface-muted)] text-[var(--ink)]",
  success: "border-[var(--success-border)] bg-[var(--success-soft)] text-[var(--success-text)]",
  warning: "border-[var(--warning-border)] bg-[var(--warning-soft)] text-[var(--warning-text)]",
  danger: "border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--danger-text)]",
  accent: "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text-strong)]",
};

export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-extrabold ${TONES[tone]}`}>{children}</span>;
}

export function Callout({ id, tone = "warning", title, children }: { id?: string; tone?: Tone; title: string; children: ReactNode }) {
  return (
    <div id={id} className={`rounded-2xl border px-4 py-3 text-sm font-semibold ${TONES[tone]}`}>
      <p className="font-extrabold">{title}</p>
      <div className="mt-0.5">{children}</div>
    </div>
  );
}

/** Barra de progreso nativa con su valor escrito: legible por personas y por agentes. */
export function Progress({ id, label, value }: { id: string; label: string; value: number }) {
  const clamped = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div>
      <div className="mb-1 flex justify-between text-xs font-extrabold text-[var(--muted-strong)]">
        <label htmlFor={id}>{label}</label>
        <span>{clamped} %</span>
      </div>
      <progress id={id} max={100} value={clamped} className="h-2.5 w-full overflow-hidden rounded-full accent-[#c9f568] [&::-moz-progress-bar]:bg-[#c9f568] [&::-webkit-progress-bar]:bg-[var(--surface-muted)] [&::-webkit-progress-value]:bg-[#9fcb3c]">
        {clamped} %
      </progress>
    </div>
  );
}

export function Select({ id, value, onChange, options, disabled }: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
  disabled?: boolean;
}) {
  return (
    <select id={id} name={id} value={value} onChange={(event) => onChange(event.target.value)} disabled={disabled} className={inputClass}>
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  );
}

export const optionsFrom = <K extends string>(labels: Record<K, string>, keys?: K[]) =>
  (keys ?? (Object.keys(labels) as K[])).map((value) => ({ value, label: labels[value] }));

/**
 * Contenido secundario plegado en un <details> nativo: cerrado por defecto, sigue en el DOM (lectores y agentes de
 * navegador lo leen) y se abre con teclado. Nunca se usa para formularios ni acciones principales.
 */
export function Disclosure({ id, summary, summaryId, children }: { id: string; summary: ReactNode; summaryId?: string; children: ReactNode }) {
  return (
    <details id={id} className="group rounded-2xl border border-[var(--line)] bg-[var(--surface-soft)] px-3 py-2">
      <summary className="flex min-h-9 cursor-pointer list-none items-center gap-2 rounded-xl text-sm font-extrabold text-[var(--ink)] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#c9f568] [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden className="size-4 shrink-0 transition group-open:rotate-90" />
        <span id={summaryId}>{summary}</span>
      </summary>
      <div className="mt-2 space-y-3 pb-1">{children}</div>
    </details>
  );
}
