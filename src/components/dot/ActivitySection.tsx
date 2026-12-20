import { useState } from "react";
import { Activity, BadgeCheck, CircleDollarSign, FileText, KeyRound, Link2, Package, PenLine, Target, type LucideIcon } from "lucide-react";
import { isHttpLink } from "@/lib/dot/format";
import { activityActorLabel, activitySourceLabel } from "@/lib/dot/rules";
import { Badge, EmptyState, Field, Section, Select } from "@/components/dot/ui";
import { activityTitle } from "@/lib/agents/payment-origin";
import { presentActivity, type ActivityKindId } from "@/lib/agents-admin/activity-presenter";
import { formatDateTime, formatLongDay, formatTime } from "@/lib/agents-admin/format";
import { groupActivityByDay } from "@/lib/agents-admin/filters";
import type { AgentActivity } from "@/types/agents";

const KIND_ICONS: Record<ActivityKindId, LucideIcon> = {
  quotes: FileText, orders: Package, payments: CircleDollarSign, links: Link2, opportunities: Target, access: KeyRound, other: Activity,
};

function ActivityRow({ entry, agentName }: { entry: AgentActivity; agentName: string }) {
  // Vera only sees her own rows, so every agent id maps to her commercial name.
  const row = presentActivity(entry, { [entry.agentId]: agentName });
  const Icon = KIND_ICONS[row.kind];
  const sourceLabel = activitySourceLabel(entry.source, agentName);
  return (
    <details id={`actividad-${entry.id}`} className="group border-b border-[var(--line)] last:border-b-0">
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 text-sm font-semibold text-[var(--ink)] focus-visible:outline-3 focus-visible:outline-offset-[-3px] focus-visible:outline-[#c9f568] [&::-webkit-details-marker]:hidden">
        <Icon aria-hidden className="size-4 shrink-0 text-[var(--muted-strong)]" />
        <span className="min-w-0 flex-1 break-words">
          <span className="tabular-nums text-[var(--muted-strong)]">{`${formatTime(entry.createdAt)} · `}</span>
          {row.parts.join(" · ")}
        </span>
        <Badge tone={row.verified ? "success" : "neutral"}>
          {row.verified ? <BadgeCheck aria-hidden className="size-3.5" /> : <PenLine aria-hidden className="size-3.5" />}
          {sourceLabel}
        </Badge>
      </summary>
      <dl className="grid gap-x-4 gap-y-1 px-3 pb-3 pl-9 text-sm sm:grid-cols-[auto_1fr]">
        <dt className="font-bold text-[var(--muted-strong)]">Fecha (Madrid)</dt><dd className="font-semibold tabular-nums">{formatDateTime(entry.createdAt)}</dd>
        <dt className="font-bold text-[var(--muted-strong)]">Quién</dt><dd className="font-semibold">{activityActorLabel(entry.actor, agentName)}</dd>
        <dt className="font-bold text-[var(--muted-strong)]">Origen</dt><dd className="font-semibold">{sourceLabel}</dd>
        <dt className="font-bold text-[var(--muted-strong)]">Acción</dt><dd className="font-semibold">{activityTitle(entry)} <code className="text-xs text-[var(--muted-strong)]">({entry.action})</code></dd>
        {entry.result && <><dt className="font-bold text-[var(--muted-strong)]">Resultado</dt><dd className="font-semibold">{entry.result}</dd></>}
        <dt className="font-bold text-[var(--muted-strong)]">Detalle</dt><dd className="whitespace-pre-wrap font-semibold">{entry.summary || "—"}</dd>
        {(entry.evidenceText || isHttpLink(entry.evidenceUrl)) && (
          <>
            <dt className="font-bold text-[var(--muted-strong)]">Evidencia</dt>
            <dd className="font-semibold">
              {entry.evidenceText}
              {isHttpLink(entry.evidenceUrl) && (
                <a href={entry.evidenceUrl} target="_blank" rel="noopener noreferrer nofollow" className="block break-all text-xs underline">{entry.evidenceUrl}</a>
              )}
            </dd>
          </>
        )}
      </dl>
    </details>
  );
}

/** Historial de solo lectura generado por el servidor. Nadie puede editarlo ni borrarlo desde aqui. */
export function ActivitySection({ activity, agentName }: { activity: AgentActivity[]; agentName: string }) {
  const [source, setSource] = useState("");
  const visible = activity.filter((entry) => !source || entry.source === source);
  const days = groupActivityByDay(visible);

  return (
    <Section id="actividad" title="Registro de actividad" description={`Solo lectura. «Registrado por ${agentName}» lo declaraste tú; «Verificado por el servidor» lo comprobó el sistema. Pulsa una fila para ver el detalle.`}>
      <div role="search" aria-label="Filtrar actividad" className="sm:max-w-sm">
        <Field id="actividad-filtro-origen" label="Filtrar por origen">
          <Select
            id="actividad-filtro-origen"
            value={source}
            onChange={setSource}
            options={[
              { value: "", label: "Todo el historial" },
              { value: "agent", label: activitySourceLabel("agent", agentName) },
              { value: "server", label: activitySourceLabel("server", agentName) },
            ]}
          />
        </Field>
      </div>
      <p id="actividad-recuento" className="text-sm font-bold text-[var(--muted-strong)]">Mostrando {visible.length} de {activity.length} entradas (las más recientes primero).</p>
      {visible.length === 0 ? (
        <EmptyState id="actividad-vacio">Todavía no hay actividad registrada.</EmptyState>
      ) : (
        <div id="actividad-tabla" aria-label="Registro de actividad" className="space-y-4">
          {days.map((day) => (
            <section key={day.dayKey} aria-labelledby={`actividad-dia-${day.dayKey}`}>
              <h3 id={`actividad-dia-${day.dayKey}`} className="mb-1.5 text-xs font-extrabold uppercase tracking-[0.12em] text-[var(--muted-strong)] first-letter:uppercase">
                {formatLongDay(day.dayKey)}
              </h3>
              <ol className="overflow-hidden rounded-[22px] border border-[var(--line)] bg-[var(--surface)]">
                {day.entries.map((entry) => <li key={entry.id}><ActivityRow entry={entry} agentName={agentName} /></li>)}
              </ol>
            </section>
          ))}
        </div>
      )}
    </Section>
  );
}
