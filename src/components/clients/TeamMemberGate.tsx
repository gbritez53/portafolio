import { useCallback, useEffect, useState, type ReactNode } from "react";
import { LoaderCircle } from "lucide-react";
import { MemberAvatar } from "@/components/clients/OwnerAvatars";
import { claimTeamMember, getTeamMemberState } from "@/lib/client-api";
import { teamMembers } from "@/lib/client-owner";

type State =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "pick"; taken: string[] }
  | { kind: "ready"; teamMember: string };

interface TeamMemberGateProps {
  /** Errores de la API: un 401 bloquea la boveda. */
  onSessionError: (reason: unknown) => void;
  /** Contenido cuando ya se sabe quien es. `reset` vuelve a preguntar al servidor. */
  children: (teamMember: string, reset: () => void) => ReactNode;
}

const cardClass = "rounded-[22px] border border-[var(--line)] bg-[var(--surface)] p-5 shadow-[0_10px_28px_rgba(23,25,23,0.06)] sm:p-7";

// Cada usuario de la boveda es una persona del equipo y solo ve los clientes donde figura como responsable.
// Se elige una sola vez: despues no se puede cambiar desde el panel.
export function TeamMemberGate({ onSessionError, children }: TeamMemberGateProps) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [selected, setSelected] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async (signal?: AbortSignal) => {
    setState({ kind: "loading" });
    try {
      const { teamMember, taken } = await getTeamMemberState(signal);
      setState(teamMember ? { kind: "ready", teamMember } : { kind: "pick", taken });
    } catch (reason) {
      if (signal?.aborted) return;
      onSessionError(reason);
      setState({ kind: "error", message: reason instanceof Error ? reason.message : "No se pudo comprobar quién eres del equipo." });
    }
  }, [onSessionError]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const reset = useCallback(() => void load(), [load]);

  const confirm = async () => {
    if (!selected) return;
    setSaving(true);
    setError("");
    try {
      await claimTeamMember(selected);
      setState({ kind: "ready", teamMember: selected });
    } catch (reason) {
      onSessionError(reason);
      setError(reason instanceof Error ? reason.message : "No se pudo guardar.");
      setSelected(null);
      // Puede que otro usuario la haya elegido mientras tanto: se recarga la lista de ocupadas.
      try {
        const { teamMember, taken } = await getTeamMemberState();
        setState(teamMember ? { kind: "ready", teamMember } : { kind: "pick", taken });
      } catch {
        // Se queda el selector con el error visible.
      }
    } finally {
      setSaving(false);
    }
  };

  if (state.kind === "ready") return <>{children(state.teamMember, reset)}</>;

  if (state.kind === "loading") {
    return (
      <div className={`${cardClass} flex items-center gap-3 text-sm font-bold text-[var(--muted-strong)]`}>
        <LoaderCircle aria-hidden="true" className="size-4 animate-spin" /> Cargando tus clientes…
      </div>
    );
  }

  if (state.kind === "error") {
    return (
      <div className={`${cardClass} space-y-3`}>
        <p className="text-sm font-bold text-[var(--danger-text)]">{state.message}</p>
        <button type="button" onClick={reset} className="inline-flex min-h-10 items-center rounded-full border border-[var(--line)] px-4 text-sm font-bold text-[var(--ink)] transition hover:bg-[var(--surface-muted)]">
          Reintentar
        </button>
      </div>
    );
  }

  return (
    <section className={`${cardClass} space-y-5`} aria-labelledby="team-member-title">
      <div className="space-y-1.5">
        <h2 id="team-member-title" className="font-display text-xl font-bold tracking-[-0.02em] text-[var(--ink)]">¿Quién eres del equipo?</h2>
        <p className="text-sm text-[var(--muted-strong)]">
          Solo verás los clientes donde figuras como responsable. Se elige una sola vez y no se puede cambiar desde el panel.
        </p>
      </div>

      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Persona del equipo">
        {teamMembers().map((member) => {
          const taken = state.taken.includes(member.id);
          const isSelected = selected === member.id;
          return (
            <button
              key={member.id}
              type="button"
              role="radio"
              aria-checked={isSelected}
              disabled={taken || saving}
              onClick={() => setSelected(member.id)}
              className={`inline-flex min-h-11 items-center gap-2 rounded-full border py-1 pl-1 pr-4 text-sm font-bold transition disabled:cursor-not-allowed disabled:opacity-45 ${isSelected ? "border-[var(--ink)] bg-[var(--accent-soft)] text-[var(--ink)]" : "border-[var(--line)] text-[var(--muted-strong)] hover:bg-[var(--surface-muted)]"}`}
            >
              <MemberAvatar member={member} size="md" />
              {member.name}
              {taken && <span className="text-xs font-semibold">· ya elegido</span>}
            </button>
          );
        })}
      </div>

      {error && <p className="text-sm font-bold text-[var(--danger-text)]">{error}</p>}

      <button
        type="button"
        onClick={() => void confirm()}
        disabled={!selected || saving}
        className="inline-flex min-h-11 items-center gap-2 rounded-full bg-[#171917] px-5 text-sm font-extrabold text-white transition hover:bg-[#2f322c] disabled:cursor-not-allowed disabled:opacity-45"
      >
        {saving && <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />}
        {selected ? `Soy ${teamMembers().find((member) => member.id === selected)?.name}` : "Elige una persona"}
      </button>
    </section>
  );
}
