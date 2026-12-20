// Which Turso/libSQL connection this server may open. Pure, so the rules are testable without a database.
// - A remote database (libsql://, https://, wss://, http://...) always needs TURSO_AUTH_TOKEN, as before.
// - A local SQLite file (file:...) or :memory: needs no token: there is no server to authenticate against.
// - Production only ever uses a remote database: a local one is refused there, token or not.
import type { DeploymentEnvironment } from "@/lib/server/environment";

export interface TursoConnection {
  url: string;
  authToken?: string;
}

const isLocal = (url: string) => url === ":memory:" || url.startsWith("file:");

export function evaluateTursoConfig(rawUrl: string | undefined, rawToken: string | undefined, environment: DeploymentEnvironment): TursoConnection | null {
  const url = rawUrl?.trim() ?? "";
  const authToken = rawToken?.trim() ?? "";
  if (!url) return null;
  if (isLocal(url)) {
    if (environment.name === "production") return null;
    return authToken ? { url, authToken } : { url };
  }
  return authToken ? { url, authToken } : null;
}
