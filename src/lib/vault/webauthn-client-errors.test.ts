// Passkey failures: each browser/SimpleWebAuthn error gets its own code and message, the stage that failed is
// kept, and the technical diagnostic (safe fields only) is shown only when the server enables diagnostics.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const browser = vi.hoisted(() => ({
  startRegistration: vi.fn(),
  startAuthentication: vi.fn(),
  browserSupportsWebAuthn: vi.fn(() => true),
}));
vi.mock("@simplewebauthn/browser", () => browser);

const { createPasskey, getAssertion, PasskeyError } = await import("./webauthn-client");

const HOST = "portafolio-git-feat-stripe-checkout-gbritez53s-projects.vercel.app";
const CHALLENGE = "Y2hhbGxlbmdlLW11c3Qtbm90LWxlYWs";
const creation = (rpId = HOST) => ({
  challenge: CHALLENGE,
  rp: { id: rpId, name: "Pruebas" },
  user: { id: "dS0x", name: "Nuevo", displayName: "Nuevo" },
  pubKeyCredParams: [{ type: "public-key" as const, alg: -7 }],
});
const request = { challenge: CHALLENGE, rpId: HOST };

function domError(name: string, extra: Record<string, unknown> = {}) {
  return Object.assign(new Error(`browser said ${name}`), { name }, extra);
}
async function failure(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error as InstanceType<typeof PasskeyError>;
  }
  throw new Error("expected a PasskeyError");
}

beforeEach(() => {
  vi.stubGlobal("location", { hostname: HOST });
  browser.browserSupportsWebAuthn.mockReturnValue(true);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("createPasskey errors", () => {
  it.each([
    ["NotAllowedError", "CANCELLED", "Cancelaste la operación o se agotó el tiempo."],
    ["InvalidStateError", "ALREADY_REGISTERED", "Esta passkey ya está registrada en este dispositivo."],
    ["SecurityError", "RP_ID_MISMATCH", "Esta dirección no está autorizada para usar passkeys. Abre el panel desde la URL configurada en WEBAUTHN_ORIGINS."],
    ["NotSupportedError", "AUTHENTICATOR_INCOMPATIBLE", "Este autenticador no admite lo que pide la passkey (verificación de usuario o algoritmo). Prueba con otro."],
    ["ConstraintError", "AUTHENTICATOR_INCOMPATIBLE", "Este autenticador no admite lo que pide la passkey (verificación de usuario o algoritmo). Prueba con otro."],
    ["UnknownError", "AUTHENTICATOR_ERROR", "El autenticador no pudo completar la operación. Inténtalo de nuevo o prueba con otro."],
    ["AbortError", "ABORTED", "La operación con la passkey se interrumpió. Inténtalo de nuevo."],
    ["TypeError", "INVALID_OPTIONS", "La configuración de la passkey recibida no es válida."],
    ["Error", "FAILED", "No se pudo completar la operación con la passkey."],
  ])("%s → %s, with the user message alone outside diagnostics", async (name, code, message) => {
    browser.startRegistration.mockRejectedValueOnce(domError(name, { code: "ERROR_X" }));
    const error = await failure(createPasskey(creation()));
    expect(error).toBeInstanceOf(PasskeyError);
    expect(error.code).toBe(code);
    expect(error.message).toBe(message);
    expect(error.diagnostic).toEqual({ stage: "registration", errorName: name, libraryCode: "ERROR_X", rpId: HOST, hostname: HOST });
  });

  it("appends the safe diagnostic to the message and logs it only when diagnostics are on", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    browser.startRegistration.mockRejectedValueOnce(domError("SecurityError", { code: "ERROR_INVALID_RP_ID" }));
    const error = await failure(createPasskey(creation(), { diagnostics: true }));
    expect(error.message).toBe(
      "Esta dirección no está autorizada para usar passkeys. Abre el panel desde la URL configurada en WEBAUTHN_ORIGINS." +
      ` [diagnóstico: etapa=registration, error=SecurityError, código=ERROR_INVALID_RP_ID, rpId=${HOST}, host=${HOST}]`,
    );
    expect(warn).toHaveBeenCalledWith("[passkey]", error.diagnostic);
    expect(JSON.stringify([error.message, error.diagnostic, warn.mock.calls])).not.toContain(CHALLENGE);

    warn.mockClear();
    browser.startRegistration.mockRejectedValueOnce(domError("SecurityError"));
    await failure(createPasskey(creation()));
    expect(warn).not.toHaveBeenCalled();
  });

  it("refuses before the ceremony when the RP ID does not cover the current host", async () => {
    const error = await failure(createPasskey(creation("disenocreativo.com")));
    expect(error.code).toBe("RP_ID_MISMATCH");
    expect(error.diagnostic).toEqual({ stage: "registration", errorName: "RpIdMismatch", rpId: "disenocreativo.com", hostname: HOST });
    expect(browser.startRegistration).not.toHaveBeenCalled();
  });

  it("reports a browser without WebAuthn as unsupported, without calling it", async () => {
    browser.browserSupportsWebAuthn.mockReturnValue(false);
    const error = await failure(createPasskey(creation()));
    expect(error.code).toBe("UNSUPPORTED");
    expect(error.message).toBe("Este navegador no permite usar passkeys en esta página.");
    expect(browser.startRegistration).not.toHaveBeenCalled();
  });

  it("tells a failure of the follow-up PRF assertion apart from the registration", async () => {
    browser.startRegistration.mockResolvedValueOnce({
      id: "cred-new", rawId: "cred-new", type: "public-key",
      response: { transports: ["internal"] }, clientExtensionResults: { prf: { enabled: true } },
    });
    browser.startAuthentication.mockRejectedValueOnce(domError("NotAllowedError"));
    const error = await failure(createPasskey(creation()));
    expect(error.code).toBe("CANCELLED");
    expect(error.message).toBe("La passkey se creó, pero no se pudo leer su clave de cifrado (PRF). Cancelaste la operación o se agotó el tiempo.");
    expect(error.diagnostic).toEqual({ stage: "prf", errorName: "NotAllowedError", rpId: HOST, hostname: HOST, prfEnabled: true });
  });

  it("still returns the PRF output straight from the registration when the authenticator gives it", async () => {
    browser.startRegistration.mockResolvedValueOnce({
      id: "cred-new", rawId: "cred-new", type: "public-key",
      response: { transports: ["internal"] }, clientExtensionResults: { prf: { enabled: true, results: { first: new Uint8Array([7, 7]).buffer } } },
    });
    const result = await createPasskey(creation());
    expect(Array.from(result.prfFirst!)).toEqual([7, 7]);
    expect(result.response.clientExtensionResults).toEqual({ prf: { enabled: true } });
    expect(browser.startAuthentication).not.toHaveBeenCalled();
  });
});

describe("getAssertion errors", () => {
  it("keeps the authentication stage", async () => {
    browser.startAuthentication.mockRejectedValueOnce(domError("SecurityError"));
    const error = await failure(getAssertion(request));
    expect(error.code).toBe("RP_ID_MISMATCH");
    expect(error.diagnostic).toEqual({ stage: "authentication", errorName: "SecurityError", rpId: HOST, hostname: HOST });
  });
});
