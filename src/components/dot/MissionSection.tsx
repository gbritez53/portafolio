import { ShieldCheck, ShieldX } from "lucide-react";
import { Badge, Callout, cardClass, Disclosure, EmptyState, Progress, Section } from "@/components/dot/ui";
import { EnvironmentRules } from "@/components/dot/EnvironmentRules";
import { autonomyExplanation } from "@/lib/agents/engagements";
import { formatCents, formatDateTime } from "@/lib/dot/format";
import type { DotMe } from "@/lib/dot-api";
import { SIMULATED_LABEL } from "@/types/agents";

function Stat({ id, label, value, note }: { id: string; label: string; value: string; note?: string }) {
  return (
    <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface-soft)] px-3 py-2">
      <dt className="text-[0.7rem] font-extrabold uppercase tracking-[0.1em] text-[var(--muted-strong)]">{label}</dt>
      <dd id={id} className="text-lg font-extrabold tabular-nums text-[var(--ink)]">{value}</dd>
      {note && <dd className="text-xs font-semibold text-[var(--muted-strong)]">{note}</dd>}
    </div>
  );
}

const yesNo = (value: boolean) => (value ? "Sí" : "No");

/** Gabriel's commercial preferences: operative instructions for the agent below the approval limit (read-only). */
function CommercialPreferences({ commercial }: { commercial: DotMe["mission"]["commercial"] }) {
  return (
    <Disclosure id="dot-preferencias-comerciales" summary="Preferencias comerciales de Gabriel">
      {commercial ? (
        <>
          <dl className="space-y-2 text-sm">
            <div>
              <dt className="font-extrabold text-[var(--ink)]">Estrategia comercial de lanzamiento</dt>
              <dd id="dot-preferencia-estrategia" className="whitespace-pre-wrap font-semibold text-[var(--ink)]">{commercial.launchStrategy || "Sin indicar."}</dd>
            </div>
            <div>
              <dt className="font-extrabold text-[var(--ink)]">Orientaciones de precios</dt>
              <dd id="dot-preferencia-precios" className="whitespace-pre-wrap font-semibold text-[var(--ink)]">{commercial.pricingGuidelines || "Sin indicar."}</dd>
            </div>
          </dl>
          <ul className="list-disc space-y-1 pl-5 text-sm font-semibold text-[var(--ink)]">
            <li id="dot-preferencia-pequenos">Prefiere trabajos pequeños y rápidos: {yesNo(commercial.preferSmallQuickJobs)}</li>
            <li id="dot-preferencia-libertad">Libertad para fijar precios sin mínimo obligatorio: {yesNo(commercial.freePricingNoMinimum)}</li>
          </ul>
          <p className="text-xs font-semibold text-[var(--muted-strong)]">Solo lectura: las fija Gabriel. El límite de aprobación se aplica siempre.</p>
        </>
      ) : (
        <EmptyState id="dot-preferencias-vacio">Gabriel todavía no ha indicado preferencias comerciales.</EmptyState>
      )}
    </Disclosure>
  );
}

/** Mision, objetivo (solo cobros reales confirmados), limite de aprobacion (solo lectura) e instrucciones activas. */
export function MissionSection({ me }: { me: DotMe }) {
  const { mission, metrics, instructions, pending, permissions } = me;
  const conversion = metrics.conversionRate === null ? "—" : `${Math.round(metrics.conversionRate * 100)} %`;

  return (
    <Section id="mision" title="Mi misión y objetivos" description="Calculado por el servidor. El objetivo solo cuenta cobros reales confirmados, sin devoluciones.">
      <EnvironmentRules environment={me.environment} />

      <Callout id="dot-aviso-limites" tone="accent" title="Qué hace y qué no hace este espacio">
        Aquí solo se registra lo que haces fuera del sistema. Esta web no envía correos, no contacta con clientes, no cobra pagos ni ejecuta trabajos.
        Los cobros solo los confirma Gabriel o el servidor; tú no puedes confirmarlos.
      </Callout>

      <div className={`${cardClass} space-y-3`}>
        <dl className="grid grid-cols-2 gap-2 md:grid-cols-4">
          <Stat id="dot-cobrado" label="Cobrado real" value={formatCents(metrics.collectedCents)} note="Confirmado por el servidor" />
          <Stat id="dot-pendiente-cobro" label="Pendiente de cobro" value={formatCents(metrics.pendingIncomeCents)} />
          <Stat id="dot-trabajos-en-curso" label="Trabajos en curso" value={String(metrics.jobsInProgress)} />
          <Stat id="dot-limite-aprobacion" label="Límite de aprobación" value={formatCents(mission.approvalThresholdCents)} note="Solo lectura: lo fija Gabriel" />
        </dl>
        <p id="dot-autonomia" className="rounded-2xl border border-[var(--line)] px-3 py-2 text-sm font-semibold text-[var(--ink)]">
          <strong className="font-extrabold">Tu autonomía:</strong> {mission.autonomy ?? autonomyExplanation(mission.approvalThresholdCents)}
        </p>
        <Progress id="dot-objetivo-progreso" label={`Progreso hacia el objetivo de ${formatCents(mission.goalCents)}`} value={metrics.progressPercent ?? 0} />
        <p id="dot-pendientes" className="text-sm font-bold text-[var(--muted-strong)]">
          Aprobaciones pendientes de Gabriel: {pending.approvals} · Intervenciones abiertas: {pending.interventions}
        </p>
        {metrics.simulated.payments > 0 && (
          <Callout id="dot-simulado" tone="warning" title={SIMULATED_LABEL}>
            Cobros de prueba: {metrics.simulated.payments} ({formatCents(metrics.simulated.collectedCents)}). No suman al objetivo.
          </Callout>
        )}
        <Disclosure id="dot-mas-estadisticas" summary="Ver más estadísticas">
          <dl className="grid grid-cols-2 gap-2 md:grid-cols-4">
            <Stat id="dot-objetivo" label="Objetivo" value={formatCents(mission.goalCents)} />
            <Stat id="dot-presupuestos-enviados" label="Presupuestos enviados" value={String(metrics.quotesSent)} />
            <Stat id="dot-ventas-cerradas" label="Ventas cerradas" value={String(metrics.salesClosed)} note={`Conversión: ${conversion}`} />
            <Stat id="dot-trabajos-entregados" label="Trabajos entregados" value={String(metrics.jobsDelivered)} />
          </dl>
        </Disclosure>
      </div>

      <CommercialPreferences commercial={mission.commercial} />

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

      <Disclosure id="dot-permisos" summaryId="permisos-titulo" summary="Mis permisos">
        <h4><Badge tone="success"><ShieldCheck aria-hidden className="size-3.5" /> Puedo</Badge></h4>
        <ul id="dot-permisos-permitidos" className="list-disc space-y-1 pl-5 text-sm font-semibold text-[var(--ink)]">
          {permissions.allowed.map((item) => <li key={item}>{item}</li>)}
        </ul>
        <h4><Badge tone="danger"><ShieldX aria-hidden className="size-3.5" /> No puedo</Badge></h4>
        <ul id="dot-permisos-denegados" className="list-disc space-y-1 pl-5 text-sm font-semibold text-[var(--ink)]">
          {permissions.denied.map((item) => <li key={item}>{item}</li>)}
        </ul>
      </Disclosure>
    </Section>
  );
}
