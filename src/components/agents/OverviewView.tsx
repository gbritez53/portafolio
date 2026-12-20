import { useMemo, useState, type ReactNode } from "react";
import { BellRing, Bot, ChevronRight, FileText, FlaskConical, History, UserPlus, type LucideIcon } from "lucide-react";
import type { AgentsViewProps, ViewId } from "@/components/agents/AgentsPage";
import { ActivityFeed, Disclosure } from "@/components/agents/compact";
import { Badge, EmptyState, InlineError, Panel, ProgressRing, ResourceView, smallButtonClass, smallPrimaryButtonClass, Stat, type Tone } from "@/components/agents/ui";
import { FinanceDialog, labelClass, inputClass, primaryButtonClass, secondaryButtonClass } from "@/components/finances/FinanceDialog";
import { useAgentsResource } from "@/hooks/useAgentsAdmin";
import { accessAction, listInterventions, listOpportunities, listOrders, resolveIntervention } from "@/lib/agents-admin-api";
import { isRelevantActivity } from "@/lib/agents-admin/activity-presenter";
import { formatCents, formatDateTime, formatRate } from "@/lib/agents-admin/format";
import { activityEntityLabel } from "@/lib/agents-admin/filters";
import { goalProgress } from "@/lib/agents-admin/progress";
import { agentWorkload, openOpportunities } from "@/lib/agents-admin/overview";
import { AGENT_STATUS_LABELS, INTERVENTION_URGENCY_LABELS, agentLabel, type AgentIntervention, type AgentStatus, type OwnerOverview } from "@/types/agents";

const accessTone: Record<AgentStatus, Tone> = { pending: "warning", active: "success", suspended: "danger" };

export function OverviewView({ admin, agentNames, showToast, onOpen, environment }: AgentsViewProps & { onOpen: (view: ViewId) => void }) {
  const [registering, setRegistering] = useState(false);
  const [registerError, setRegisterError] = useState("");

  const registerDot = async () => {
    setRegistering(true);
    const result = await admin.run(() => accessAction("ensure"));
    setRegistering(false);
    if (result.ok) showToast("Dot registrado. Genera su invitación en Configuración.");
    else setRegisterError(result.error);
  };

  return (
    <ResourceView
      resource={admin.overview}
      isEmpty={(overview) => overview.agents.length === 0}
      empty={
        <EmptyState
          icon={Bot}
          title="Todavía no hay agentes registrados"
          action={
            <div className="space-y-2">
              <button type="button" onClick={() => void registerDot()} disabled={registering} className={smallPrimaryButtonClass}>
                <UserPlus aria-hidden="true" className="size-4" /> {registering ? "Registrando…" : "Registrar a Dot"}
              </button>
              <InlineError message={registerError} />
            </div>
          }
        >
          Registra a Dot para crear su acceso al espacio /dot. Hasta que canjee una invitación no podrá entrar.
        </EmptyState>
      }
    >
      {(overview) => <OverviewContent overview={overview} admin={admin} agentNames={agentNames} showToast={showToast} onOpen={onOpen} testFirst={environment !== "production"} />}
    </ResourceView>
  );
}

function OverviewContent({ overview, admin, agentNames, showToast, onOpen, testFirst }: Pick<AgentsViewProps, "admin" | "agentNames" | "showToast"> & { overview: OwnerOverview; onOpen: (view: ViewId) => void; testFirst: boolean }) {
  const totals = overview.totals;
  const progress = goalProgress(totals);
  const orders = useAgentsResource(admin.enabled, (signal) => listOrders({}, signal), `overview-orders:${admin.revision}`, admin.handleError);
  const opportunities = useAgentsResource(admin.enabled, (signal) => listOpportunities({}, signal), `overview-opps:${admin.revision}`, admin.handleError);
  const workload = useMemo(() => agentWorkload(orders.data ?? []), [orders.data]);
  const openOpps = opportunities.data ? openOpportunities(opportunities.data) : null;
  const recent = overview.recentActivity.filter(isRelevantActivity).slice(0, 5);

  const testBlock = (
    <section aria-label="Datos de prueba" className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-2xl border-2 border-dashed border-[var(--line-strong)] bg-[var(--surface-soft)] px-4 py-2.5 text-sm">
      <span className="flex items-center gap-1.5 font-extrabold text-[var(--ink)]"><FlaskConical aria-hidden="true" className="size-4" /> Pruebas · no es dinero real</span>
      <span className="text-[var(--muted-strong)]">Cobrado en pruebas <strong className="tabular-nums text-[var(--ink)]">{formatCents(overview.simulated.collectedCents)}</strong></span>
      <span className="text-[var(--muted-strong)]">Cobros de prueba <strong className="tabular-nums text-[var(--ink)]">{overview.simulated.payments}</strong></span>
    </section>
  );

  return (
    <div className="space-y-3">
      {(overview.pending.approvals > 0 || overview.pending.interventions > 0) && (
        <div className="grid gap-2 sm:grid-cols-2">
          {overview.pending.approvals > 0 && (
            <Callout icon={FileText} title={`${overview.pending.approvals} ${overview.pending.approvals === 1 ? "presupuesto espera" : "presupuestos esperan"} tu aprobación`}>
              <button type="button" onClick={() => onOpen("quotes")} className={smallPrimaryButtonClass}>Revisar</button>
            </Callout>
          )}
          {overview.pending.interventions > 0 && (
            <Callout icon={BellRing} title={`${overview.pending.interventions} ${overview.pending.interventions === 1 ? "intervención abierta" : "intervenciones abiertas"}`}>
              <a href="#agents-interventions" className={smallButtonClass}>Ver</a>
            </Callout>
          )}
        </div>
      )}

      {testFirst && testBlock}

      <section aria-labelledby="agents-goal-title" className="relative isolate overflow-hidden rounded-[22px] bg-[linear-gradient(135deg,#2e3127_0%,#171917_55%,#0e0f0c_100%)] p-5 text-white shadow-[0_14px_38px_rgba(23,25,23,0.22)] sm:p-6">
        <div className="absolute -bottom-24 -left-16 -z-10 size-64 rounded-full border-[40px] border-[#c9f568]/10" />
        <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-center">
          <ProgressRing percent={progress.percent} label="Progreso hacia el objetivo con cobros reales" />
          <div className="min-w-0 flex-1 space-y-2 text-center sm:text-left">
            <p className="text-xs font-extrabold uppercase tracking-[0.14em] text-[#c9f568]">Objetivo económico</p>
            <h2 id="agents-goal-title" className="font-display text-2xl font-bold tracking-[-0.03em] sm:text-3xl">
              {formatCents(progress.collectedCents)} <span className="text-white/70">de {formatCents(progress.goalCents)}</span>
            </h2>
            <p className="text-sm text-white/75">
              {progress.percent === null ? "No hay objetivo configurado." : progress.reached ? "Objetivo alcanzado con cobros reales." : `Faltan ${formatCents(progress.remainingCents)} para el objetivo.`}
            </p>
            <p className="text-xs text-white/70">Solo cuentan cobros reales confirmados, descontando devoluciones. Los pagos simulados nunca suman.</p>
          </div>
        </div>
      </section>

      <section aria-labelledby="agents-key-title" className="rounded-[22px] border border-[var(--line)] bg-[var(--surface)] p-3.5 sm:p-4">
        <h2 id="agents-key-title" className="sr-only">Indicadores reales</h2>
        <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          <Stat label="Cobrado (real)" value={formatCents(totals.collectedCents)} />
          <Stat label="Pendiente de cobro" value={formatCents(totals.pendingIncomeCents)} />
          <Stat label="Trabajos en curso" value={totals.jobsInProgress} hint={`${totals.jobsDelivered} entregados`} />
          <Stat label="Oportunidades abiertas" value={openOpps === null ? "…" : openOpps} />
        </dl>
        <Disclosure summary="Ver más estadísticas" className="mt-3">
          <dl className="grid grid-cols-2 gap-2 md:grid-cols-3">
            <Stat label="Presupuestos enviados" value={totals.quotesSent} />
            <Stat label="Ventas cerradas" value={totals.salesClosed} />
            <Stat label="Tasa de conversión" value={formatRate(totals.conversionRate)} hint={totals.conversionRate === null ? "Sin presupuestos enviados" : undefined} />
            <Stat label="Comisiones" value={formatCents(totals.commissionsCents)} />
            <Stat label="Gastos" value={formatCents(totals.expensesCents)} />
            <Stat label="Margen estimado" value={formatCents(totals.marginCents)} hint="Cobrado − comisiones − gastos" />
          </dl>
        </Disclosure>
      </section>

      {!testFirst && (overview.simulated.payments > 0 || overview.simulated.collectedCents > 0) && testBlock}

      <section aria-labelledby="agents-list-title" className="space-y-2">
        <h2 id="agents-list-title" className="px-1 text-sm font-extrabold text-[var(--ink)]">Agentes</h2>
        <ul className="grid gap-2 lg:grid-cols-2">
          {overview.agents.map((agent) => {
            const load = workload[agent.id];
            return (
              <li key={agent.id} className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="flex min-w-0 items-center gap-2 font-extrabold text-[var(--ink)]"><Bot aria-hidden="true" className="size-4 shrink-0" /> <span className="truncate">{agentLabel(agent)}</span></p>
                  <Badge tone={accessTone[agent.status]}>{AGENT_STATUS_LABELS[agent.status]}</Badge>
                </div>
                <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
                  <div><dt className="font-bold text-[var(--muted-strong)]">Última actividad registrada</dt><dd className="font-bold text-[var(--ink)]">{agent.lastActivityAt ? formatDateTime(agent.lastActivityAt) : "Ninguna"}</dd></div>
                  <div><dt className="font-bold text-[var(--muted-strong)]">Ingresos generados (real)</dt><dd className="font-bold tabular-nums text-[var(--ink)]">{formatCents(agent.metrics.collectedCents)}</dd></div>
                  <div className="col-span-2 min-w-0"><dt className="font-bold text-[var(--muted-strong)]">Trabajo en curso</dt><dd className="truncate font-bold text-[var(--ink)]">{orders.data === null ? "…" : load?.current ? `${load.current.clientName} · ${load.current.service} · ${load.current.progressPercent} %` : "Ninguno"}</dd></div>
                  <div><dt className="font-bold text-[var(--muted-strong)]">Trabajos pendientes</dt><dd className="font-bold text-[var(--ink)]">{orders.data === null ? "…" : load?.pending ?? 0}</dd></div>
                  <div><dt className="font-bold text-[var(--muted-strong)]">Sesiones abiertas</dt><dd className="font-bold text-[var(--ink)]">{agent.activeSessions}</dd></div>
                </dl>
                {agent.status !== "active" && (
                  <button type="button" onClick={() => onOpen("settings")} className={`${smallButtonClass} mt-2`}>Gestionar acceso</button>
                )}
              </li>
            );
          })}
        </ul>
        <p className="px-1 text-[11px] text-[var(--muted-strong)]">Sin estado en tiempo real: se muestra lo último que registró el servidor.</p>
      </section>

      <InterventionsPanel admin={admin} agentNames={agentNames} showToast={showToast} />

      <section aria-labelledby="agents-recent-title" className="space-y-2">
        <div className="flex items-center justify-between gap-2 px-1">
          <h2 id="agents-recent-title" className="text-sm font-extrabold text-[var(--ink)]">Últimos acontecimientos</h2>
          <button type="button" onClick={() => onOpen("activity")} className="inline-flex min-h-10 items-center gap-1 text-xs font-extrabold text-[var(--ink)] underline-offset-2 hover:underline">
            <History aria-hidden="true" className="size-4" /> Historial completo <ChevronRight aria-hidden="true" className="size-3.5" />
          </button>
        </div>
        {recent.length === 0
          ? <p className="rounded-2xl border border-dashed border-[var(--line)] px-4 py-3 text-sm text-[var(--muted-strong)]">Sin actividad todavía.</p>
          : <ActivityFeed entries={recent} agentNames={agentNames} grouped={false} />}
      </section>
    </div>
  );
}

function Callout({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--warning-border)] bg-[var(--warning-soft)] px-3.5 py-2.5">
      <p className="flex min-w-0 items-center gap-2 text-sm font-extrabold text-[var(--warning-text)]"><Icon aria-hidden="true" className="size-4 shrink-0" /> {title}</p>
      {children}
    </div>
  );
}

function InterventionsPanel({ admin, agentNames, showToast }: Pick<AgentsViewProps, "admin" | "agentNames" | "showToast">) {
  const interventions = useAgentsResource(admin.enabled, (signal) => listInterventions({ status: "open" }, signal), `interventions:${admin.revision}`, admin.handleError);
  const [resolving, setResolving] = useState<AgentIntervention | null>(null);

  return (
    // No open interventions: nothing is shown (no large empty card); the count also lives in the attention callout.
    interventions.data !== null && interventions.data.length === 0 && !interventions.error ? null :
    <Panel title="Intervenciones solicitadas" description="Peticiones de ayuda de los agentes que esperan tu respuesta." id="agents-interventions">
      <ResourceView
        resource={interventions}
        isEmpty={(list) => list.length === 0}
        empty={null}
      >
        {(list) => (
          <ul className="space-y-2">
            {list.map((item) => (
              <li key={item.id} className="flex flex-col gap-3 rounded-2xl border border-[var(--line)] bg-[var(--surface-soft)] p-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={item.urgency === "high" ? "danger" : "neutral"}>{INTERVENTION_URGENCY_LABELS[item.urgency]}</Badge>
                    <span className="text-xs font-bold text-[var(--muted-strong)]">{agentNames[item.agentId] ?? "Agente"} · {formatDateTime(item.createdAt)}{item.entityType ? ` · ${activityEntityLabel(item.entityType)}` : ""}</span>
                  </div>
                  <p className="whitespace-pre-line break-words text-sm text-[var(--ink)]">{item.message}</p>
                </div>
                <button type="button" onClick={() => setResolving(item)} className={smallPrimaryButtonClass}>Responder</button>
              </li>
            ))}
          </ul>
        )}
      </ResourceView>
      {resolving && (
        <ResolveDialog
          intervention={resolving}
          onClose={() => setResolving(null)}
          onSubmit={async (resolution) => {
            const result = await admin.run(() => resolveIntervention({ id: resolving.id, expectedVersion: resolving.version, resolution }));
            if (result.ok) {
              setResolving(null);
              showToast("Intervención resuelta");
            }
            return result.ok ? "" : result.error;
          }}
        />
      )}
    </Panel>
  );
}

function ResolveDialog({ intervention, onClose, onSubmit }: { intervention: AgentIntervention; onClose: () => void; onSubmit: (resolution: string) => Promise<string> }) {
  const [resolution, setResolution] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  return (
    <FinanceDialog title="Responder intervención" eyebrow="Agentes" onClose={onClose}>
      <form
        className="space-y-4 px-5 py-5 sm:px-7"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!resolution.trim()) return setError("Escribe la respuesta para el agente.");
          setSaving(true);
          setError(await onSubmit(resolution.trim()));
          setSaving(false);
        }}
      >
        <p className="whitespace-pre-line rounded-2xl bg-[var(--surface-muted)] p-3 text-sm text-[var(--ink)]">{intervention.message}</p>
        <div>
          <label htmlFor="intervention-resolution" className={labelClass}>Respuesta</label>
          <textarea id="intervention-resolution" required maxLength={2000} rows={4} value={resolution} onChange={(event) => setResolution(event.target.value)} className={`${inputClass} min-h-28 py-3`} />
          <p className="mt-1 text-xs text-[var(--muted-strong)]">El agente verá esta respuesta en su espacio.</p>
        </div>
        <InlineError message={error} />
        <div className="grid gap-2 sm:grid-cols-2">
          <button type="button" onClick={onClose} className={secondaryButtonClass}>Cancelar</button>
          <button type="submit" disabled={saving} className={primaryButtonClass}>{saving ? "Guardando…" : "Marcar como resuelta"}</button>
        </div>
      </form>
    </FinanceDialog>
  );
}
