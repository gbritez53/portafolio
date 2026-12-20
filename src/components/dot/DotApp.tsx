import { RefreshCw } from "lucide-react";
import { useDotSession } from "@/hooks/useDotSession";
import { DotAccess } from "@/components/dot/DotAccess";
import { DotWorkspaceView } from "@/components/dot/DotWorkspaceView";
import { EnvironmentIndicator } from "@/components/environment/EnvironmentIndicator";
import { FormFeedback, secondaryButtonClass } from "@/components/dot/ui";

/**
 * Raiz de /dot: comprueba la sesion del agente (cookie HttpOnly) y muestra el acceso o el espacio de trabajo.
 * `environment` lo pone el servidor al generar la pagina; todas las pantallas muestran el mismo indicador.
 */
export function DotApp({ environment }: { environment?: string }) {
  const session = useDotSession();

  if (session.state === "checking") {
    return (
      <div className="grid min-h-screen place-items-center content-center gap-3">
        <EnvironmentIndicator environment={environment} />
        <p id="dot-comprobando" role="status" className="text-sm font-bold text-[var(--muted-strong)]">Comprobando la sesión…</p>
      </div>
    );
  }
  if (session.state === "unavailable") {
    return (
      <main id="dot-no-disponible" className="mx-auto grid min-h-screen max-w-xl content-center gap-4 px-4">
        <EnvironmentIndicator environment={environment} className="justify-self-start" />
        <FormFeedback id="dot-sesion" error={session.error} success="" />
        <button id="dot-reintentar" type="button" onClick={() => void session.check()} className={secondaryButtonClass}>
          <RefreshCw aria-hidden className="size-4" /> Volver a intentarlo
        </button>
      </main>
    );
  }
  return session.state === "authenticated"
    ? <DotWorkspaceView session={session} environment={environment} />
    : <DotAccess session={session} environment={environment} />;
}
