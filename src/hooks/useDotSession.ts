import { useCallback, useEffect, useState } from "react";
import { DotApiError, getSessionStatus, login as apiLogin, logout as apiLogout, redeemInvitation } from "@/lib/dot-api";
import { retryAfterMessage } from "@/lib/dot/format";

export type DotSessionState = "checking" | "anonymous" | "authenticated" | "unavailable";

/** Mensaje seguro para mostrar: el 429 indica cuando reintentar; el resto usa el texto generico del servidor. */
export function accessErrorMessage(reason: unknown): string {
  if (reason instanceof DotApiError) return reason.status === 429 ? retryAfterMessage(reason.retryAfterSeconds) : reason.message;
  return "No se pudo completar la operación.";
}

export interface DotSession {
  state: DotSessionState;
  error: string;
  check: () => Promise<void>;
  login: (handle: string, passphrase: string) => Promise<void>;
  redeem: (code: string, passphrase: string) => Promise<string>;
  logout: () => Promise<void>;
  expire: () => void;
}

// La sesion vive solo en la cookie HttpOnly (path /api/agent): el navegador no la puede leer, se consulta al servidor.
export function useDotSession(): DotSession {
  const [state, setState] = useState<DotSessionState>("checking");
  const [error, setError] = useState("");

  const check = useCallback(async () => {
    setState("checking");
    try {
      setState((await getSessionStatus()) ? "authenticated" : "anonymous");
      setError("");
    } catch (reason) {
      setError(accessErrorMessage(reason));
      setState("unavailable");
    }
  }, []);

  useEffect(() => { void check(); }, [check]);

  const login = useCallback(async (handle: string, passphrase: string) => {
    await apiLogin(handle, passphrase);
    setError("");
    setState("authenticated");
  }, []);

  const redeem = useCallback(async (code: string, passphrase: string) => (await redeemInvitation(code, passphrase)).handle, []);

  const logout = useCallback(async () => {
    try {
      await apiLogout();
    } catch (reason) {
      // Sin sesion valida ya no hay nada que cerrar; cualquier otro fallo se muestra.
      if (!(reason instanceof DotApiError && reason.status === 401)) throw reason;
    }
    setState("anonymous");
  }, []);

  const expire = useCallback(() => {
    setError("Tu sesión ha caducado o se ha revocado. Inicia sesión de nuevo.");
    setState("anonymous");
  }, []);

  return { state, error, check, login, redeem, logout, expire };
}
