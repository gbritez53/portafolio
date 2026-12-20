import { CheckCircle2, ListTodo } from "lucide-react";
import { dotPriorities, type PriorityTone } from "@/lib/dot/priorities";
import type { AgentIntervention, Order, Quote } from "@/types/agents";

const TONES: Record<PriorityTone, string> = {
  warning: "border-[var(--warning-border)] bg-[var(--warning-soft)] text-[var(--warning-text)]",
  success: "border-[var(--success-border)] bg-[var(--success-soft)] text-[var(--success-text)]",
  accent: "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text-strong)]",
  neutral: "border-[var(--line)] bg-[var(--surface)] text-[var(--ink)]",
};

/** Lo que pide atencion ahora, con un enlace a cada sitio. Solo cuenta datos ya cargados del servidor. */
export function PrioritiesStrip({ quotes, orders, interventions }: { quotes: Quote[]; orders: Order[]; interventions: AgentIntervention[] }) {
  const items = dotPriorities({ quotes, orders, interventions });
  return (
    <section id="dot-prioridades" aria-labelledby="dot-prioridades-titulo" className="space-y-2">
      <h2 id="dot-prioridades-titulo" className="flex items-center gap-2 text-sm font-extrabold uppercase tracking-[0.12em] text-[var(--muted-strong)]">
        <ListTodo aria-hidden className="size-4" /> Prioridades
      </h2>
      {items.length === 0 ? (
        <p id="dot-prioridades-vacio" className="inline-flex items-center gap-2 rounded-full border border-[var(--success-border)] bg-[var(--success-soft)] px-3 py-1.5 text-sm font-extrabold text-[var(--success-text)]">
          <CheckCircle2 aria-hidden className="size-4" /> Sin tareas pendientes
        </p>
      ) : (
        <ul id="dot-prioridades-lista" className="flex flex-wrap gap-2">
          {items.map((item) => (
            <li key={item.id}>
              <a
                id={`dot-prioridad-${item.id}`}
                href={item.href}
                className={`inline-flex min-h-10 items-center gap-2 rounded-full border px-3 text-sm font-extrabold transition hover:opacity-85 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#c9f568] ${TONES[item.tone]}`}
              >
                <span className="tabular-nums text-base">{item.count}</span> {item.label}
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
