// Which deployment this server is, from VERCEL_ENV (set by Vercel in every deployment) plus the build type.
// Read on every call and never from the client (no hostname, URL, cookie or header). Missing, contradictory or
// unexpected values resolve to `unknown`: real orders, no live keys, and no commercial writes by the agent.

import type { DeploymentName } from "@/lib/environment";

export type { DeploymentName };

/** What the agent API answers to a commercial write while the environment is unverified. */
export const ENVIRONMENT_UNVERIFIED_MESSAGE =
  "El entorno de ejecución no se ha podido verificar. Las operaciones comerciales están detenidas: solicita la intervención de Gabriel.";

export interface DeploymentEnvironment {
  name: DeploymentName;
  /** Live Stripe keys may be used: only Vercel Production with a production build. */
  liveAllowed: boolean;
  /** Orders created here are test orders (D9): only Preview, Vercel development or a local dev build. */
  sandboxOrders: boolean;
}

/** Pure evaluation: `vercelEnv` is VERCEL_ENV ("" or undefined when unset), `isProdBuild` is import.meta.env.PROD. */
export function evaluateEnvironment(vercelEnv: string | undefined, isProdBuild: boolean): DeploymentEnvironment {
  const value = vercelEnv?.trim() ?? "";
  if (value === "production" && isProdBuild) return { name: "production", liveAllowed: true, sandboxOrders: false };
  if (value === "preview") return { name: "preview", liveAllowed: false, sandboxOrders: true };
  // A production build never runs as development: VERCEL_ENV=development there is a contradiction.
  if ((value === "development" || value === "") && !isProdBuild) return { name: "development", liveAllowed: false, sandboxOrders: true };
  return { name: "unknown", liveAllowed: false, sandboxOrders: false };
}

/** The environment of this server right now. */
export function currentEnvironment(): DeploymentEnvironment {
  return evaluateEnvironment(import.meta.env.VERCEL_ENV, Boolean(import.meta.env.PROD));
}
