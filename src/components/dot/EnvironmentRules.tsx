import { BadgeCheck, FlaskConical, SquareTerminal, TriangleAlert } from "lucide-react";
import type { AgentEnvironment } from "@/types/agents";

const TONE: Record<AgentEnvironment["name"], string> = {
  production: "border-[var(--success-border)] bg-[var(--surface)] text-[var(--ink)]",
  preview: "border-[var(--warning-border)] bg-[var(--warning-soft)] text-[var(--warning-text)]",
  development: "border-[var(--info-border)] bg-[var(--info-soft)] text-[var(--info-text)]",
  unknown: "border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--danger-text)]",
};
const ICON = { production: BadgeCheck, preview: FlaskConical, development: SquareTerminal, unknown: TriangleAlert };

/**
 * "Entorno y reglas de operación": fixed by the server for this deployment (GET /api/agent/me), shown as is.
 * Nothing here can be edited from the panel or by the agent; Gabriel's own instructions are listed separately.
 */
export function EnvironmentRules({ environment }: { environment: AgentEnvironment }) {
  const Icon = ICON[environment.name] ?? TriangleAlert;
  const { stripe } = environment;
  return (
    <section
      id="dot-entorno-reglas"
      data-environment={environment.name}
      aria-labelledby="dot-entorno-reglas-titulo"
      className={`rounded-2xl border px-4 py-4 text-sm ${TONE[environment.name] ?? TONE.unknown}`}
    >
      <h3 id="dot-entorno-reglas-titulo" className="flex items-center gap-2 text-base font-extrabold">
        <Icon aria-hidden className="size-5 shrink-0" /> {environment.rules.title}
        <span className="text-xs font-extrabold uppercase tracking-[0.08em] opacity-80">· {environment.label}</span>
      </h3>
      <div className="mt-2 space-y-1 font-semibold">
        {environment.rules.intro.map((line) => <p key={line}>{line}</p>)}
      </div>
      {environment.rules.items.length > 0 && (
        <ul id="dot-entorno-reglas-lista" className="mt-3 list-disc space-y-1 pl-5 font-semibold">
          {environment.rules.items.map((item) => <li key={item}>{item}</li>)}
        </ul>
      )}
      <p id="dot-entorno-stripe" className="mt-3 font-semibold">
        Stripe: {stripe.label}. Enlaces de pago disponibles en este entorno: {stripe.paymentLinksAvailable ? "sí" : "no"}.
      </p>
      <p className="mt-2 text-xs font-semibold opacity-80">{environment.serverScope}</p>
    </section>
  );
}
