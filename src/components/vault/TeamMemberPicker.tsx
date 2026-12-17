import { useState } from "react";
import { LoaderCircle, Users } from "lucide-react";
import { MemberAvatar } from "@/components/clients/OwnerAvatars";
import { ErrorNote, primaryButtonClass, VaultCard } from "@/components/vault/VaultCard";
import { teamMembers } from "@/lib/client-owner";

interface TeamMemberPickerProps {
  /** Seccion desde la que se desbloqueo la boveda. */
  eyebrow: string;
  /** Personas del equipo que ya eligio otro usuario. */
  taken: string[];
  onConfirm: (teamMember: string) => Promise<void>;
}

// Se pregunta una sola vez, al desbloquear la boveda: decide la foto del selector y que clientes ve.
// Despues no se puede cambiar desde el panel.
export function TeamMemberPicker({ eyebrow, taken, onConfirm }: TeamMemberPickerProps) {
  const [selected, setSelected] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const confirm = async () => {
    if (!selected) return;
    setSaving(true);
    setError("");
    try {
      await onConfirm(selected);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo guardar.");
      setSelected(null);
    } finally {
      setSaving(false);
    }
  };

  const selectedName = teamMembers().find((member) => member.id === selected)?.name;

  return (
    <VaultCard icon={Users} eyebrow={eyebrow} title="¿Quién eres del equipo?">
      <p className="mb-5 text-sm font-medium leading-6 text-[var(--ink)]">
        Solo se pregunta esta vez. Verás los clientes donde figuras como responsable, y tu foto aparecerá al elegir usuario.
      </p>

      <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Persona del equipo">
        {teamMembers().map((member) => {
          const isTaken = taken.includes(member.id);
          const isSelected = selected === member.id;
          return (
            <button
              key={member.id}
              type="button"
              role="radio"
              aria-checked={isSelected}
              disabled={isTaken || saving}
              onClick={() => setSelected(member.id)}
              className={`flex min-h-16 items-center gap-3 rounded-2xl border px-4 py-3 text-left transition disabled:cursor-not-allowed disabled:opacity-45 ${isSelected ? "border-[var(--ink)] bg-[var(--accent-soft)]" : "border-[var(--line)] bg-[var(--surface)] hover:bg-[var(--surface-muted)]"}`}
            >
              <MemberAvatar member={member} size="lg" />
              <span className="min-w-0">
                <span className="block truncate text-sm font-extrabold text-[var(--ink)]">{member.name}</span>
                {isTaken && <span className="block text-xs font-semibold text-[var(--muted-strong)]">Ya la eligió otro usuario</span>}
              </span>
            </button>
          );
        })}
      </div>

      <ErrorNote message={error} />

      <button type="button" onClick={() => void confirm()} disabled={!selected || saving} className={`${primaryButtonClass} mt-5`}>
        {saving && <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />}
        {selectedName ? `Soy ${selectedName}` : "Elige una persona"}
      </button>
    </VaultCard>
  );
}
