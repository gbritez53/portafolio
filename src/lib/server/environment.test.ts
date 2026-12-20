// Runtime environment (S1): one server source, contradictory or missing input resolves to `unknown`.
import { describe, expect, it } from "vitest";
import { evaluateEnvironment } from "@/lib/server/environment";

describe("evaluateEnvironment", () => {
  it("recognises the three Vercel environments", () => {
    expect(evaluateEnvironment("production", true)).toEqual({ name: "production", liveAllowed: true, sandboxOrders: false });
    expect(evaluateEnvironment("preview", true)).toEqual({ name: "preview", liveAllowed: false, sandboxOrders: true });
    expect(evaluateEnvironment("development", false)).toEqual({ name: "development", liveAllowed: false, sandboxOrders: true });
  });

  it("treats a local dev server without VERCEL_ENV as development", () => {
    expect(evaluateEnvironment(undefined, false).name).toBe("development");
    expect(evaluateEnvironment("", false).name).toBe("development");
  });

  it("resolves missing variables on a production build to unknown", () => {
    expect(evaluateEnvironment(undefined, true)).toEqual({ name: "unknown", liveAllowed: false, sandboxOrders: false });
    expect(evaluateEnvironment("  ", true).name).toBe("unknown");
  });

  it("resolves contradictory or unexpected values to unknown", () => {
    // Production values on a dev server, development values on a production build: neither can be trusted.
    expect(evaluateEnvironment("production", false).name).toBe("unknown");
    expect(evaluateEnvironment("development", true).name).toBe("unknown");
    expect(evaluateEnvironment("staging", true).name).toBe("unknown");
    expect(evaluateEnvironment("Production", true).name).toBe("unknown");
  });
});
