// Names and visible texts of the runtime environment, shared by the server and the panels. The value itself is
// always decided on the server (src/lib/server/environment.ts); this module only describes it.

export type DeploymentName = "production" | "preview" | "development" | "unknown";

const NAMES: readonly DeploymentName[] = ["production", "preview", "development", "unknown"];

/** Anything that is not one of the four names is treated as an unverified environment, never as Production. */
export function toDeploymentName(value: unknown): DeploymentName {
  return NAMES.includes(value as DeploymentName) ? (value as DeploymentName) : "unknown";
}

export const ENVIRONMENT_LABELS: Record<DeploymentName, string> = {
  production: "Producción",
  preview: "Entorno de pruebas",
  development: "Desarrollo local",
  unknown: "Entorno no verificado",
};

/** Texts of the permanent indicator in /admin and /dot. */
export const ENVIRONMENT_INDICATOR: Record<DeploymentName, { title: string; detail: string }> = {
  production: { title: "PRODUCCIÓN", detail: "Entorno de operaciones reales." },
  preview: { title: "ENTORNO DE PRUEBAS", detail: "Operaciones de prueba. No utilizar clientes reales." },
  development: { title: "DESARROLLO LOCAL", detail: "Entorno local de desarrollo." },
  unknown: { title: "ENTORNO NO VERIFICADO", detail: "Operaciones comerciales restringidas por seguridad." },
};
