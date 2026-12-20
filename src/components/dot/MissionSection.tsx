import { ShieldCheck, ShieldX } from "lucide-react";
import { Badge, Callout, cardClass, EmptyState, Progress, Section } from "@/components/dot/ui";
import { EnvironmentRules } from "@/components/dot/EnvironmentRules";
import { formatCents, formatDateTime } from "@/lib/dot/format";
import type { DotMe } from "@/lib/dot-api";
import { SIMULATED_LABEL } from "@/types/agents";

function Stat({ id, label, value, note }: { id: string; label: string; value: string; note?: string }) {
  return (
    <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface-soft)] p-3">
      <dt className="text-xs font-extrabold uppercase tracking-[0.1em] text-[var(--muted-strong)]">{label}</dt>
      <dd id={id} className="mt-1 text-xl font-extrabold tabular-nums text-[var(--ink)]">{value}</dd>
      {note && <dd className="text-xs font-semibold text-[var(--muted-strong)]">{note}</dd>}
    </div>
  );
}

/** Mision, objetivo (solo cobros reales confirmados), limite de aprobacion (solo lectura) e instrucciones activas. */
export function MissionSection({ me }: { me: DotMe }) {
  const { mission, metrics, instructions, pending, permissions } = me;
  const conversion = metrics.conversionRate === null ? "—" : `${Math.round(metrics.conversionRate * 100)} %`;

  return (
    <Section id="mision" title="Mi misión y objetivos" description="Datos calculados por el servidor. El progreso solo cuenta cobros reales confirmados, descontando devoluciones.">
      <EnvironmentRules environment={me.environment} />

      <Callout id="dot-aviso-limites" tone="accent" title="Qué hace y qué no hace este espacio">
        Aquí solo se registra lo que haces fuera del sistema. Esta web no envía correos, no contacta con clientes, no cobra pagos ni ejecuta trabajos.
        Los cobros solo los confirma Gabriel o el servidor; tú no puedes confirmarlos.
      </Callout>

      <div className={`${cardClass} space-y-4`}>
        <Progress id="dot-objetivo-progreso" label={`Progreso hacia el objetivo de ${formatCents(mission.goalCents)}`} value={metrics.progressPercent ?? 0} />
        <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat id="dot-objetivo" label="Objetivo" value={formatCents(mission.goalCents)} />
          <Stat id="dot-cobrado" label="Cobrado real" value={formatCents(metrics.collectedCents)} note="Confirmado por el servidor" />
          <Stat id="dot-pendiente-cobro" label="Pendiente de cobro" value={formatCents(metrics.pendingIncomeCents)} />
          <Stat id="dot-limite-aprobacion" label="Límite de aprobación" value={formatCents(mission.approvalThresholdCents)} note="Solo lectura: lo fija Gabriel" />
          <Stat id="dot-presupuestos-enviados" label="Presupuestos enviados" value={String(metrics.quotesSent)} />
          <Stat id="dot-ventas-cerradas" label="Ventas cerradas" value={String(metrics.salesClosed)} note={`Conversión: ${conversion}`} />
          <Stat id="dot-trabajos-en-curso" label="Trabajos en curso" value={String(metrics.jobsInProgress)} />
          <Stat id="dot-trabajos-entregados" label="Trabajos entregados" value={String(metrics.jobsDelivered)} />
        </dl>
        <p id="dot-pendientes" className="text-sm font-bold text-[var(--muted-strong)]">
          Aprobaciones pendientes de Gabriel: {pending.approvals} · Intervenciones abiertas: {pending.interventions}
        </p>
        {metrics.simulated.payments > 0 && (
          <Callout id="dot-simulado" tone="warning" title={SIMULATED_LABEL}>
            Cobros de prueba: {metrics.simulated.payments} ({formatCents(metrics.simulated.collectedCents)}). No suman al objetivo.
          </Callout>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section aria-labelledby="instrucciones-titulo" className={cardClass}>
          <h3 id="instrucciones-titulo" className="text-lg font-extrabold text-[var(--ink)]">Instrucciones de Gabriel</h3>
          {instructions.length === 0 ? (
            <div className="mt-3"><EmptyState id="dot-instrucciones-vacio">Gabriel no tiene instrucciones activas para ti ahora mismo.</EmptyState></div>
          ) : (
            <ol id="dot-instrucciones" className="mt-3 space-y-2">
              {instructions.map((instruction) => (
                <li key={instruction.id} id={`instruccion-${instruction.id}`} className="rounded-2xl border border-[var(--line)] p-3">
                  <p className="whitespace-pre-wrap text-sm font-semibold text-[var(--ink)]">{instruction.body}</p>
                  <p className="mt-1 text-xs font-bold text-[var(--muted-strong)]">Desde {formatDateTime(instruction.createdAt)}</p>
                </li>
              ))}
            </ol>
          )}
        </section>

        <section aria-labelledby="permisos-titulo" className={cardClass}>
          <h3 id="permisos-titulo" className="text-lg font-extrabold text-[var(--ink)]">Mis permisos</h3>
          <h4 className="mt-3"><Badge tone="success"><ShieldCheck aria-hidden className="size-3.5" /> Puedo</Badge></h4>
          <ul id="dot-permisos-permitidos" className="mt-2 list-disc space-y-1 pl-5 text-sm font-semibold text-[var(--ink)]">
            {permissions.allowed.map((item) => <li key={item}>{item}</li>)}
          </ul>
          <h4 className="mt-3"><Badge tone="danger"><ShieldX aria-hidden className="size-3.5" /> No puedo</Badge></h4>
          <ul id="dot-permisos-denegados" className="mt-2 list-disc space-y-1 pl-5 text-sm font-semibold text-[var(--ink)]">
            {permissions.denied.map((item) => <li key={item}>{item}</li>)}
          </ul>
        </section>
      </div>
    </Section>
  );
}
