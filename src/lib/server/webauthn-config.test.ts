import { describe, expect, it } from "vitest";
import { checkWebAuthnOrigin, classifyVerificationError, resolveWebAuthnConfig, WebAuthnConfigError } from "./webauthn-config";

describe("resolveWebAuthnConfig", () => {
  it("usa localhost por defecto solo en dev", () => {
    expect(resolveWebAuthnConfig({}, true)).toEqual({
      rpID: "localhost",
      rpName: "Panel privado",
      origins: ["http://localhost:4321"],
    });
  });

  it("en produccion exige rpID y origenes", () => {
    expect(() => resolveWebAuthnConfig({}, false)).toThrow(WebAuthnConfigError);
    expect(() => resolveWebAuthnConfig({ WEBAUTHN_RP_ID: "ejemplo.com" }, false)).toThrow(WebAuthnConfigError);
  });

  it("parsea la lista de origenes separada por comas", () => {
    const config = resolveWebAuthnConfig(
      { WEBAUTHN_RP_ID: "ejemplo.com", WEBAUTHN_RP_NAME: "Mi panel", WEBAUTHN_ORIGINS: "https://ejemplo.com, https://www.ejemplo.com ," },
      false,
    );
    expect(config).toEqual({
      rpID: "ejemplo.com",
      rpName: "Mi panel",
      origins: ["https://ejemplo.com", "https://www.ejemplo.com"],
    });
  });
});

describe("checkWebAuthnOrigin", () => {
  const preview = {
    rpID: "portafolio-git-feat-stripe-checkout-gbritez53s-projects.vercel.app",
    rpName: "Pruebas",
    origins: ["https://portafolio-git-feat-stripe-checkout-gbritez53s-projects.vercel.app"],
  };

  it("accepts the configured origin whose host is the RP ID", () => {
    expect(checkWebAuthnOrigin(preview, "https://portafolio-git-feat-stripe-checkout-gbritez53s-projects.vercel.app")).toBeNull();
    expect(checkWebAuthnOrigin(resolveWebAuthnConfig({}, true), "http://localhost:4321")).toBeNull();
  });

  it("accepts a configured subdomain of the RP ID", () => {
    expect(checkWebAuthnOrigin({ rpID: "example.com", rpName: "x", origins: ["https://admin.example.com"] }, "https://admin.example.com")).toBeNull();
  });

  it("rejects an origin missing from WEBAUTHN_ORIGINS, such as a per-deployment URL", () => {
    expect(checkWebAuthnOrigin(preview, "https://portafolio-abc123-gbritez53s-projects.vercel.app")).toEqual({ reason: "origin_not_allowed" });
  });

  it("rejects an allowed origin whose host is not covered by the RP ID", () => {
    const misconfigured = { ...preview, rpID: "disenocreativo.com" };
    expect(checkWebAuthnOrigin(misconfigured, preview.origins[0])).toEqual({ reason: "rp_id_mismatch" });
    // A look-alike suffix is not a subdomain.
    expect(checkWebAuthnOrigin({ rpID: "example.com", rpName: "x", origins: ["https://evilexample.com"] }, "https://evilexample.com")).toEqual({ reason: "rp_id_mismatch" });
  });

  it("leaves a request without Origin to the middleware", () => {
    expect(checkWebAuthnOrigin(preview, null)).toBeNull();
  });
});

describe("classifyVerificationError", () => {
  it("names the failed check without echoing the library message", () => {
    expect(classifyVerificationError(new Error('Unexpected registration response origin "https://a", expected "https://b"'))).toBe("origin");
    expect(classifyVerificationError(new Error("Unexpected RP ID hash"))).toBe("rp_id");
    expect(classifyVerificationError(new Error('Unexpected registration response challenge "c2VjcmV0LWNoYWxsZW5nZQ", expected "x"'))).toBe("challenge");
    expect(classifyVerificationError(new Error("User verification was required, but user could not be verified"))).toBe("user_verification");
    expect(classifyVerificationError(new Error("Credential ID was not base64url-encoded"))).toBe("other");
    expect(classifyVerificationError("boom")).toBe("other");
  });
});

