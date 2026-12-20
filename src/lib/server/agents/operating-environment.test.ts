// What /api/agent/me says about the environment (S4, S5): flags, Stripe availability and the server rules.
import { describe, expect, it } from "vitest";
import { evaluateEnvironment } from "@/lib/server/environment";
import { describeOperatingEnvironment } from "@/lib/server/agents/operating-environment";

const settings = { goalCents: 12345, approvalThresholdCents: 25000, currency: "EUR" };
const env = {
  production: evaluateEnvironment("production", true),
  preview: evaluateEnvironment("preview", true),
  development: evaluateEnvironment("", false),
  unknown: evaluateEnvironment(undefined, true),
};
const plain = (text: string) => text.replace(/\s/g, " ");

const PREVIEW_RULES = [
  "Utiliza exclusivamente clientes y datos ficticios.",
  "No contactes con clientes reales.",
  "No envíes correos electrónicos reales.",
  "No publiques ofertas ni propuestas comerciales reales.",
  "No compartas enlaces de pago con terceros.",
  "Utiliza exclusivamente Stripe Sandbox.",
  "No realices gastos ni operaciones económicas reales.",
  "No contabilices estas operaciones como ingresos reales.",
  "No accedas al entorno de producción durante esta prueba.",
  "Identifica tus informes con el prefijo [PRUEBAS].",
  "Si detectas alguna contradicción, detente y consulta a Gabriel.",
];

describe("describeOperatingEnvironment", () => {
  it("Preview: test operations only, Stripe Sandbox links available, the verbatim rules", () => {
    const info = describeOperatingEnvironment(env.preview, { state: "test_verified", mode: "test" }, settings);
    expect(info).toMatchObject({
      name: "preview", label: "Entorno de pruebas", verified: true,
      isProduction: false, isSandbox: true, requiresTestData: true,
      allowRealClients: false, allowExternalCommunications: false, allowCommercialOperations: false,
      allowTestOperations: true, allowRealPayments: false,
      stripe: { state: "test_verified", label: "Conexión verificada en pruebas", mode: "test", paymentLinksAvailable: true },
    });
    expect(info.rules.title).toBe("Entorno y reglas de operación");
    expect(info.rules.intro).toEqual([
      "Estás trabajando en el entorno de pruebas de Diseño Creativo.",
      "Todas las operaciones de este entorno tienen carácter de prueba.",
    ]);
    expect(info.rules.items).toEqual(PREVIEW_RULES);
  });

  it("Preview never offers links with a live key (the server refuses live keys there)", () => {
    const info = describeOperatingEnvironment(env.preview, { state: "config_error", mode: null }, settings);
    expect(info.stripe.paymentLinksAvailable).toBe(false);
    expect(info.allowRealPayments).toBe(false);
  });

  it("Development: the same restrictions, labelled for local work", () => {
    const info = describeOperatingEnvironment(env.development, { state: "test_configured", mode: "test" }, settings);
    expect(info).toMatchObject({ name: "development", label: "Desarrollo local", isSandbox: true, allowTestOperations: true, allowRealPayments: false, allowRealClients: false });
    expect(info.rules.intro[0]).toBe("Estás trabajando en el entorno de desarrollo local de Diseño Creativo.");
    expect(info.rules.items).toContain("Identifica tus informes con el prefijo [DESARROLLO].");
    expect(info.rules.items).toContain("Utiliza exclusivamente Stripe Sandbox.");
  });

  it("Production with live Stripe: real operations and payments, with the configured limit and goal", () => {
    const info = describeOperatingEnvironment(env.production, { state: "live_configured", mode: "live" }, settings);
    expect(info).toMatchObject({
      name: "production", label: "Producción", isProduction: true, isSandbox: false, requiresTestData: false,
      allowRealClients: true, allowExternalCommunications: true, allowCommercialOperations: true,
      allowTestOperations: false, allowRealPayments: true,
      stripe: { state: "live_configured", mode: "live", paymentLinksAvailable: true },
    });
    expect(info.rules.intro).toEqual([
      "Estás trabajando en el entorno de producción de Diseño Creativo.",
      "Las operaciones realizadas aquí pueden tener consecuencias reales.",
    ]);
    const items = info.rules.items.map(plain);
    expect(items).toContain("Respeta el límite de aprobación económica configurado (actualmente 250,00 €).");
    expect(items).toContain("Objetivo económico configurado: 123,45 €.");
    expect(items).toContain("No dividas encargos para evitar dicho límite.");
    expect(items).toContain("Genera enlaces de pago reales únicamente cuando Stripe esté habilitado.");
    expect(items.join(" ")).not.toContain("100,00 €");
  });

  it("Production is not a payment promise: without live Stripe there are no real payments nor links", () => {
    for (const stripe of [
      { state: "test_configured", mode: "test" },
      { state: "not_configured", mode: null },
      { state: "config_error", mode: null },
    ] as const) {
      const info = describeOperatingEnvironment(env.production, stripe, settings);
      expect(info.allowRealPayments, stripe.state).toBe(false);
      expect(info.stripe.paymentLinksAvailable, stripe.state).toBe(false);
    }
  });

  it("Unknown: everything off and the stop rule", () => {
    const info = describeOperatingEnvironment(env.unknown, { state: "live_configured", mode: "live" }, settings);
    expect(info).toMatchObject({
      name: "unknown", label: "Entorno no verificado", verified: false, isProduction: false, isSandbox: false,
      allowRealClients: false, allowExternalCommunications: false, allowCommercialOperations: false,
      allowTestOperations: false, allowRealPayments: false, requiresTestData: false,
      stripe: { paymentLinksAvailable: false },
    });
    expect(info.rules.intro).toEqual([
      "El entorno de ejecución no se ha podido verificar. Detén las operaciones comerciales, no generes enlaces de pago, no contactes clientes y solicita la intervención de Gabriel.",
    ]);
    expect(info.rules.items).toEqual([]);
  });

  it("states that the server cannot control actions outside Diseño Creativo", () => {
    const info = describeOperatingEnvironment(env.preview, { state: "test_verified", mode: "test" }, settings);
    expect(info.serverScope).toBe("El servidor aplica estas reglas solo dentro de Diseño Creativo. Lo que hagas desde ChatGPT, tu correo u otros servicios externos no lo puede bloquear: depende de que cumplas estas reglas.");
  });
});
