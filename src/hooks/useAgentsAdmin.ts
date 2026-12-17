import { useCallback, useEffect, useRef, useState } from "react";
import { errorMessage, getOverview, isStaleConflict, ownerForbidden } from "@/lib/agents-admin-api";
import type { OwnerForbidden } from "@/lib/agents-admin/errors";
import type { OwnerOverview } from "@/types/agents";

export interface Resource<T> {
  data: T | null;
  loading: boolean;
  error: string;
  reload: () => void;
}

/** Resultado de una orden: `conflict` indica que los datos estaban desactualizados y ya se recargaron. */
export type CommandResult<T> = { ok: true; value: T } | { ok: false; error: string; conflict: boolean };

const REFRESH_MS = 30_000;
const CONFLICT_NOTICE = "Los datos habían cambiado. Se han recargado: revisa la información y vuelve a intentarlo.";

/**
 * Estado comun de la seccion Agentes. `onSessionError` recibe todos los errores para que un 401 bloquee
 * la boveda (como en Clientes). Un 403 de propiedad deja la seccion en `forbidden`: lo decide el servidor.
 * `revision` sube tras cada escritura (y cada 30 s con la seccion visible) para que las vistas recarguen.
 */
export function useAgentsAdmin(active: boolean, onSessionError: (reason: unknown) => void) {
  const [forbidden, setForbidden] = useState<OwnerForbidden | null>(null);
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((value) => value + 1), []);

  const handleError = useCallback((reason: unknown): string => {
    onSessionError(reason);
    const denied = ownerForbidden(reason);
    if (denied) setForbidden(denied);
    return errorMessage(reason);
  }, [onSessionError]);

  useEffect(() => {
    if (!active || forbidden) return;
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, REFRESH_MS);
    return () => window.clearInterval(intervalId);
  }, [active, forbidden, refresh]);

  const enabled = active && !forbidden;
  const overview = useAgentsResource<OwnerOverview>(enabled, getOverview, `overview:${revision}`, handleError);

  const run = useCallback(async <T>(command: () => Promise<T>): Promise<CommandResult<T>> => {
    try {
      const value = await command();
      refresh();
      return { ok: true, value };
    } catch (reason) {
      const conflict = isStaleConflict(reason);
      const message = handleError(reason);
      refresh();
      return { ok: false, error: conflict ? `${message} ${CONFLICT_NOTICE}` : message, conflict };
    }
  }, [handleError, refresh]);

  const retryAccess = useCallback(() => {
    setForbidden(null);
    refresh();
  }, [refresh]);

  return { enabled, forbidden, retryAccess, revision, refresh, handleError, run, overview };
}

export type AgentsAdmin = ReturnType<typeof useAgentsAdmin>;

/**
 * Carga `load` cuando `enabled` y cada vez que cambia `key`. Mantiene los datos anteriores mientras
 * recarga (sin parpadeos) y cancela la peticion anterior.
 */
export function useAgentsResource<T>(
  enabled: boolean,
  load: (signal: AbortSignal) => Promise<T>,
  key: string,
  handleError: (reason: unknown) => string,
): Resource<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [nonce, setNonce] = useState(0);
  // `load` suele ser una funcion nueva en cada render: la que vale es la ultima, sin relanzar la carga.
  const loadRef = useRef(load);
  const handleErrorRef = useRef(handleError);
  useEffect(() => {
    loadRef.current = load;
    handleErrorRef.current = handleError;
  });

  useEffect(() => {
    if (!enabled) {
      // Sin acceso no hay carga en curso: el indicador no puede quedarse girando.
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    loadRef.current(controller.signal)
      .then((value) => {
        if (controller.signal.aborted) return;
        setData(value);
        setError("");
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        setError(handleErrorRef.current(reason));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [enabled, key, nonce]);

  const reload = useCallback(() => setNonce((value) => value + 1), []);
  return { data, loading, error, reload };
}
