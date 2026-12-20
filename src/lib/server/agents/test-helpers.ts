// Utilidades de las pruebas de la API de agentes (sin dependencias de Astro en tiempo de ejecucion).
import { vi } from "vitest";

export type Handler = (context: never) => Response | Promise<Response>;

export function fakeCookies(initial: Record<string, string> = {}) {
  const jar = new Map(Object.entries(initial));
  return {
    jar,
    get: (name: string) => (jar.has(name) ? { value: jar.get(name)! } : undefined),
    has: (name: string) => jar.has(name),
    set: (name: string, value: string, options?: { maxAge?: number }) => {
      if (options?.maxAge === 0) jar.delete(name);
      else jar.set(name, value);
    },
    delete: (name: string) => jar.delete(name),
  };
}

export interface CallOptions {
  method?: string;
  body?: unknown;
  agentId?: string;
  /** Usuario de la boveda resuelto por el middleware (rutas del propietario). */
  userId?: string;
  cookies?: ReturnType<typeof fakeCookies>;
  ip?: string;
  url?: string;
  /** Extra request headers, e.g. Origin. */
  headers?: Record<string, string>;
}

export async function call(handler: Handler | undefined, options: CallOptions = {}) {
  if (!handler) throw new Error("handler not exported");
  const url = options.url ?? "http://localhost/api/agent/test";
  const request = new Request(url, {
    method: options.method ?? "GET",
    headers: { ...(options.body === undefined ? {} : { "Content-Type": "application/json" }), ...options.headers },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const response = await handler({
    request,
    url: new URL(url),
    locals: { ...(options.agentId ? { agentId: options.agentId } : {}), ...(options.userId ? { userId: options.userId } : {}) },
    cookies: options.cookies ?? fakeCookies(),
    clientAddress: options.ip ?? "203.0.113.1",
  } as never);
  return { status: response.status, body: (await response.json()) as Record<string, any>, headers: response.headers };
}

type MiddlewareContext = { url: URL; request: Request; cookies: ReturnType<typeof fakeCookies>; locals: Record<string, unknown> };

/** Ejecuta el middleware real (requiere `vi.mock("astro:middleware", ...)` en la prueba) y dice si llego al handler. */
export async function runMiddleware(path: string, init: { method?: string; cookies?: Record<string, string>; origin?: string | null } = {}) {
  const { onRequest } = await import("@/middleware");
  const url = new URL(`http://localhost${path}`);
  const method = init.method ?? "GET";
  const headers = new Headers();
  // origin: null sends no Origin header at all (what a server-to-server webhook does).
  if (method !== "GET" && init.origin !== null) headers.set("origin", init.origin ?? "http://localhost");
  const context: MiddlewareContext = { url, request: new Request(url, { method, headers }), cookies: fakeCookies(init.cookies), locals: {} };
  let reached = false;
  const response = await (onRequest as unknown as (c: MiddlewareContext, n: () => Promise<Response>) => Promise<Response>)(context, async () => {
    reached = true;
    return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });
  });
  return { status: response.status, body: (await response.json()) as Record<string, any>, reached, locals: context.locals };
}

/**
 * Runs `fn` as Vercel Production (D9): orders created inside are real orders. Tests run locally by default, where
 * orders are test orders. Restores the local runtime afterwards.
 */
export async function inProduction<T>(fn: () => Promise<T>): Promise<T> {
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("PROD", true);
  try {
    return await fn();
  } finally {
    vi.stubEnv("VERCEL_ENV", "");
    vi.stubEnv("PROD", false);
  }
}

/** A real order that got a Stripe test link before D9 existed (history): built behind the immutability trigger. */
export async function makeOrderReal(orderId: string): Promise<void> {
  const { getTurso, AGENT_ORDER_TRIGGERS } = await import("@/lib/turso");
  const database = await getTurso();
  await database.execute("DROP TRIGGER agent_orders_sandbox_immutable");
  await database.execute({ sql: "UPDATE agent_orders SET sandbox = 0 WHERE id = ?", args: [orderId] });
  for (const statement of AGENT_ORDER_TRIGGERS) await database.execute(statement);
}
