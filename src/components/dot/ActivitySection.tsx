import { useState } from "react";
import { BadgeCheck, PenLine } from "lucide-react";
import { formatDateTime, isHttpLink } from "@/lib/dot/format";
import { activityActorLabel, activitySourceLabel } from "@/lib/dot/rules";
import { Badge, EmptyState, Field, Section, Select } from "@/components/dot/ui";
import { activityTitle } from "@/lib/agents/payment-origin";
import type { AgentActivity } from "@/types/agents";

/** Historial de solo lectura generado por el servidor. Nadie puede editarlo ni borrarlo desde aqui. */
export function ActivitySection({ activity, agentName }: { activity: AgentActivity[]; agentName: string }) {
  const [source, setSource] = useState("");
  const visible = activity.filter((entry) => !source || entry.source === source);

  return (
    <Section id="actividad" title="Registro de actividad" description="Historial generado por el servidor (solo lectura). «Registrado por Dot» es lo que declaraste tú; «Verificado por el servidor» es un hecho que el sistema comprobó.">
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
        <div className="overflow-x-auto rounded-[22px] border border-[var(--line)] bg-[var(--surface)]">
          <table id="actividad-tabla" className="w-full min-w-[44rem] text-left text-sm">
            <caption className="sr-only">Registro de actividad</caption>
            <thead className="bg-[var(--surface-muted)] text-xs uppercase tracking-[0.08em] text-[var(--muted-strong)]">
              <tr>
                <th scope="col" className="px-3 py-2">Fecha (Madrid)</th>
                <th scope="col" className="px-3 py-2">Origen</th>
                <th scope="col" className="px-3 py-2">Quién</th>
                <th scope="col" className="px-3 py-2">Acción</th>
                <th scope="col" className="px-3 py-2">Detalle</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--line)] font-semibold">
              {visible.map((entry) => (
                <tr key={entry.id} id={`actividad-${entry.id}`}>
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums">{formatDateTime(entry.createdAt)}</td>
                  <td className="px-3 py-2">
                    <Badge tone={entry.source === "server" ? "success" : "neutral"}>
                      {entry.source === "server" ? <BadgeCheck aria-hidden className="size-3.5" /> : <PenLine aria-hidden className="size-3.5" />}
                      {activitySourceLabel(entry.source, agentName)}
                    </Badge>
                  </td>
                  <td className="px-3 py-2">{activityActorLabel(entry.actor, agentName)}</td>
                  <td className="px-3 py-2">{activityTitle(entry)}</td>
                  <td className="px-3 py-2">
                    {entry.summary || entry.result || "—"}
                    {entry.evidenceText && <span className="block text-xs text-[var(--muted-strong)]">Evidencia: {entry.evidenceText}</span>}
                    {isHttpLink(entry.evidenceUrl) && (
                      <a href={entry.evidenceUrl} target="_blank" rel="noopener noreferrer nofollow" className="block break-all text-xs underline">{entry.evidenceUrl}</a>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}
