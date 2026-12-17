import { useCallback, useRef, useState } from "react";
import { newId } from "@/lib/dot-api";
import type { ActionResult } from "@/hooks/useDotWorkspace";

export interface DotForm {
  pending: boolean;
  error: string;
  success: string;
  /** UUID del alta en curso: se mantiene en los reintentos (idempotente) y se renueva tras guardar o si ya estaba en uso. */
  createId: () => string;
  submit: <T>(call: (id: string) => Promise<ActionResult<T>>, success: string) => Promise<ActionResult<T>>;
  setError: (message: string) => void;
}

/** Estado de un formulario de /dot: pendiente, error visible y confirmacion visible junto al formulario. */
export function useDotForm(): DotForm {
  const [pending, setPending] = useState(false);
  const [error, setErrorState] = useState("");
  const [success, setSuccess] = useState("");
  const id = useRef<string | null>(null);

  const createId = useCallback(() => {
    id.current ??= newId();
    return id.current;
  }, []);

  const setError = useCallback((message: string) => {
    setSuccess("");
    setErrorState(message);
  }, []);

  const submit = useCallback(async <T,>(call: (id: string) => Promise<ActionResult<T>>, message: string) => {
    setPending(true);
    setErrorState("");
    setSuccess("");
    try {
      const result = await call(createId());
      if (result.ok) {
        id.current = null;
        setSuccess(message);
      } else {
        if (result.code === "id_conflict") id.current = null;
        setErrorState(result.message);
      }
      return result;
    } finally {
      setPending(false);
    }
  }, [createId]);

  return { pending, error, success, createId, submit, setError };
}
