// Which deployment this server is, from VERCEL_ENV (set by Vercel in every deployment) plus the build type.
// Read on every call and never from the client. Ambiguous runtimes fail safe: real orders, no live keys.

export type DeploymentName = "production" | "preview" | "development" | "unknown";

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
  if (value === "development" || (value === "" && !isProdBuild)) return { name: "development", liveAllowed: false, sandboxOrders: true };
  return { name: "unknown", liveAllowed: false, sandboxOrders: false };
}

/** The environment of this server right now. */
export function currentEnvironment(): DeploymentEnvironment {
  return evaluateEnvironment(import.meta.env.VERCEL_ENV, Boolean(import.meta.env.PROD));
}
