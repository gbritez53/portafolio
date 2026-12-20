import { useCallback, useEffect, useRef, useState } from "react";
import {
  DotApiError, getMe, listActivity, listInterventions, listOpportunities, listOrders, listQuotes, listQuoteSends, type DotMe,
} from "@/lib/dot-api";
import type { AgentActivity, AgentIntervention, Opportunity, Order, Quote, QuoteSendRecord } from "@/types/agents";

export interface DotData {
  me: DotMe;
  opportunities: Opportunity[];
  quotes: Quote[];
  quoteSends: QuoteSendRecord[];
  orders: Order[];
  interventions: AgentIntervention[];
  activity: AgentActivity[];
}

export interface DotNotice {
  kind: "success" | "error";
  message: string;
  at: number;
}

export type ActionResult<T> = { ok: true; value: T } | { ok: false; message: string; code: string | null };

export interface DotWorkspace {
  data: DotData | null;
  loading: boolean;
  loadError: string;
  loadedAt: string | null;
  notice: DotNotice | null;
  reload: () => Promise<void>;
  run: <T>(call: () => Promise<T>, success: string) => Promise<ActionResult<T>>;
  /** Replaces one order with the copy the server returned, without reloading the whole workspace. */
  updateOrder: (order: Order) => void;
  dismiss: () => void;
}

const CONFLICT_MESSAGE = "Otro cambio se guardó antes que el tuyo. Los datos se han recargado: revísalos y vuelve a intentarlo.";

/** Carga todo el espacio de trabajo y ejecuta las acciones: 401 vuelve al login y 409 de version recarga los datos. */
export function useDotWorkspace(onUnauthorized: () => void): DotWorkspace {
  const [data, setData] = useState<DotData | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [loadedAt, setLoadedAt] = useState<string | null>(null);
  const [notice, setNotice] = useState<DotNotice | null>(null);
  const unauthorized = useRef(onUnauthorized);
  unauthorized.current = onUnauthorized;

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const [me, opportunities, quotes, orders, interventions, activity, quoteSends] = await Promise.all([
        getMe(), listOpportunities(), listQuotes(), listOrders(), listInterventions(), listActivity(), listQuoteSends(),
      ]);
      setData({ me, opportunities, quotes, orders, interventions, activity, quoteSends });
      setLoadError("");
      setLoadedAt(new Date().toISOString());
    } catch (reason) {
      if (reason instanceof DotApiError && reason.status === 401) {
        unauthorized.current();
        return;
      }
      setLoadError(reason instanceof Error ? reason.message : "No se pudieron cargar los datos.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void reload(); }, [reload]);

  const run = useCallback(async <T,>(call: () => Promise<T>, success: string): Promise<ActionResult<T>> => {
    try {
      const value = await call();
      setNotice({ kind: "success", message: success, at: Date.now() });
      await reload();
      return { ok: true, value };
    } catch (reason) {
      if (reason instanceof DotApiError && reason.status === 401) {
        unauthorized.current();
        return { ok: false, message: reason.message, code: null };
      }
      const code = reason instanceof DotApiError ? reason.code : null;
      const message = code === "version_conflict" ? CONFLICT_MESSAGE : reason instanceof Error ? reason.message : "No se pudo completar la operación.";
      setNotice({ kind: "error", message, at: Date.now() });
      if (code === "version_conflict") await reload();
      return { ok: false, message, code };
    }
  }, [reload]);

  const updateOrder = useCallback((order: Order) => {
    setData((current) => current && { ...current, orders: current.orders.map((item) => (item.id === order.id ? order : item)) });
  }, []);

  const dismiss = useCallback(() => setNotice(null), []);

  return { data, loading, loadError, loadedAt, notice, reload, run, updateOrder, dismiss };
}
