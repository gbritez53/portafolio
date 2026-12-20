// The environment Vera works in, as the server sees it (S4, S5): flags, Stripe availability and the operating
// rules. Built from currentEnvironment(), the Stripe configuration and the mission settings; nothing comes from
// the client and nothing here can be edited from the panel or by the agent.
import { ENVIRONMENT_LABELS } from "@/lib/environment";
import { formatEuros } from "@/lib/agents/format";
import { currentEnvironment, type DeploymentEnvironment } from "@/lib/server/environment";
import { loadStripeStatus } from "@/lib/server/agents/integrations";
import { INTEGRATION_STATE_LABELS, type AgentEnvironment, type IntegrationState } from "@/types/agents";

export interface StripeStatus {
  state: IntegrationState;
  mode: "test" | "live" | null;
}

interface MissionValues {
  goalCents: number;
  approvalThresholdCents: number;
}

const RULES_TITLE = "Entorno y reglas de operación";

export const SERVER_SCOPE =
  "El servidor aplica estas reglas solo dentro de Diseño Creativo. Lo que hagas desde ChatGPT, tu correo u otros servicios externos no lo puede bloquear: depende de que cumplas estas reglas.";

const testRules = (place: "pruebas" | "desarrollo") => ({
  intro: place === "pruebas"
    ? ["Estás trabajando en el entorno de pruebas de Diseño Creativo.", "Todas las operaciones de este entorno tienen carácter de prueba."]
    : ["Estás trabajando en el entorno de desarrollo local de Diseño Creativo.", "Todas las operaciones de este entorno tienen carácter de prueba."],
  items: [
    "Utiliza exclusivamente clientes y datos ficticios.",
    "No contactes con clientes reales.",
    "No envíes correos electrónicos reales.",
    "No publiques ofertas ni propuestas comerciales reales.",
    "No compartas enlaces de pago con terceros.",
    "Utiliza exclusivamente Stripe Sandbox.",
    "No realices gastos ni operaciones económicas reales.",
    "No contabilices estas operaciones como ingresos reales.",
    place === "pruebas" ? "No accedas al entorno de producción durante esta prueba." : "No accedas al entorno de producción mientras trabajas en local.",
    place === "pruebas" ? "Identifica tus informes con el prefijo [PRUEBAS]." : "Identifica tus informes con el prefijo [DESARROLLO].",
    "Si detectas alguna contradicción, detente y consulta a Gabriel.",
  ],
});

const productionRules = (mission: MissionValues) => ({
  intro: ["Estás trabajando en el entorno de producción de Diseño Creativo.", "Las operaciones realizadas aquí pueden tener consecuencias reales."],
  items: [
    "Utiliza únicamente datos y oportunidades legítimas.",
    "Respeta los permisos y las instrucciones activas de Gabriel.",
    `Respeta el límite de aprobación económica configurado (actualmente ${formatEuros(mission.approvalThresholdCents)}).`,
    "No dividas encargos para evitar dicho límite.",
    `Objetivo económico configurado: ${formatEuros(mission.goalCents)}.`,
    "Comprueba la disponibilidad de las integraciones antes de utilizarlas.",
    "Genera enlaces de pago reales únicamente cuando Stripe esté habilitado.",
    "No confirmes pagos por tu cuenta.",
    "No entregues trabajos sin cumplir las condiciones de cobro.",
    "Registra las operaciones realizadas.",
    "Si detectas contradicciones o una situación no autorizada, solicita la intervención de Gabriel.",
  ],
});

const UNKNOWN_RULES = {
  intro: ["El entorno de ejecución no se ha podido verificar. Detén las operaciones comerciales, no generes enlaces de pago, no contactes clientes y solicita la intervención de Gabriel."],
  items: [] as string[],
};

/** Pure: what this environment allows, given Stripe's state here and the mission values. */
export function describeOperatingEnvironment(environment: DeploymentEnvironment, stripe: StripeStatus, mission: MissionValues): AgentEnvironment {
  const { name } = environment;
  const production = name === "production";
  const testing = environment.sandboxOrders;
  const testReady = stripe.mode === "test" && (stripe.state === "test_configured" || stripe.state === "test_verified");
  const liveReady = stripe.mode === "live" && stripe.state === "live_configured";
  // A test key only pays test orders and a live key only real ones (D9), so the mode must suit the environment.
  const paymentLinksAvailable = (testing && testReady) || (production && environment.liveAllowed && liveReady);
  const rules = production ? productionRules(mission) : name === "preview" ? testRules("pruebas") : name === "development" ? testRules("desarrollo") : UNKNOWN_RULES;

  return {
    name,
    label: ENVIRONMENT_LABELS[name],
    verified: name !== "unknown",
    isProduction: production,
    isSandbox: testing,
    requiresTestData: testing,
    allowRealClients: production,
    allowExternalCommunications: production,
    allowCommercialOperations: production,
    allowTestOperations: testing,
    allowRealPayments: production && environment.liveAllowed && liveReady,
    stripe: { state: stripe.state, label: INTEGRATION_STATE_LABELS[stripe.state], mode: stripe.mode, paymentLinksAvailable },
    rules: { title: RULES_TITLE, intro: [...rules.intro], items: [...rules.items] },
    serverScope: SERVER_SCOPE,
  };
}

/** The environment of this server right now, for the agent. */
export async function loadOperatingEnvironment(mission: MissionValues): Promise<AgentEnvironment> {
  return describeOperatingEnvironment(currentEnvironment(), await loadStripeStatus(), mission);
}
