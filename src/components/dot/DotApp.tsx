import { RefreshCw } from "lucide-react";
import { useDotSession } from "@/hooks/useDotSession";
import { DotAccess } from "@/components/dot/DotAccess";
import { DotWorkspaceView } from "@/components/dot/DotWorkspaceView";
import { FormFeedback, secondaryButtonClass } from "@/components/dot/ui";

/** Raiz de /dot: comprueba la sesion del agente (cookie HttpOnly) y muestra el acceso o el espacio de trabajo. */
export function DotApp() {
  const session = useDotSession();

  if (session.state === "checking") {
    return <p id="dot-comprobando" role="status" className="grid min-h-screen place-items-center text-sm font-bold text-[var(--muted-strong)]">Comprobando la sesión…</p>;
  }
  if (session.state === "unavailable") {
    return (
      <main id="dot-no-disponible" className="mx-auto grid min-h-screen max-w-xl content-center gap-4 px-4">
        <FormFeedback id="dot-sesion" error={session.error} success="" />
        <button id="dot-reintentar" type="button" onClick={() => void session.check()} className={secondaryButtonClass}>
          <RefreshCw aria-hidden className="size-4" /> Volver a intentarlo
        </button>
      </main>
    );
  }
  return session.state === "authenticated" ? <DotWorkspaceView session={session} /> : <DotAccess session={session} />;
}
