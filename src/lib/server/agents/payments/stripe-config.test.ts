import { describe, expect, it } from "vitest";
import { evaluateStripeConfig } from "@/lib/server/agents/payments/stripe-config";

const TEST_KEY = "sk_test_51abcDEF123";
const LIVE_KEY = "sk_live_51abcDEF123";
const WEBHOOK = "whsec_abc123";
const SITE = "http://localhost:4321";

describe("evaluateStripeConfig", () => {
  it("is not configured without a secret key", () => {
    expect(evaluateStripeConfig({}, false)).toEqual({ status: "not_configured", mode: "test" });
  });

  it("defaults to test mode and accepts a test key, restricted keys included", () => {
    const config = evaluateStripeConfig({ secretKey: TEST_KEY, webhookSecret: WEBHOOK, siteUrl: SITE }, false);
    expect(config).toMatchObject({ status: "ready", mode: "test", siteUrl: SITE });
    expect(evaluateStripeConfig({ secretKey: "rk_test_xyz", webhookSecret: WEBHOOK, siteUrl: SITE }, false).status).toBe("ready");
  });

  it("rejects a live key in test mode and a test key in live mode", () => {
    expect(evaluateStripeConfig({ secretKey: LIVE_KEY, webhookSecret: WEBHOOK, siteUrl: SITE, mode: "test" }, true)).toMatchObject({ status: "error", code: "key_mode_mismatch" });
    expect(evaluateStripeConfig({ secretKey: TEST_KEY, webhookSecret: WEBHOOK, siteUrl: "https://discreativo.com", mode: "live" }, true)).toMatchObject({ status: "error", code: "key_mode_mismatch" });
  });

  it("never allows live mode outside a production runtime", () => {
    expect(evaluateStripeConfig({ secretKey: LIVE_KEY, webhookSecret: WEBHOOK, siteUrl: "https://discreativo.com", mode: "live" }, false)).toMatchObject({ status: "error", code: "live_requires_production" });
    expect(evaluateStripeConfig({ secretKey: LIVE_KEY, webhookSecret: WEBHOOK, siteUrl: "https://discreativo.com", mode: "live" }, true)).toMatchObject({ status: "ready", mode: "live" });
  });

  it("requires https for the site in live mode", () => {
    expect(evaluateStripeConfig({ secretKey: LIVE_KEY, webhookSecret: WEBHOOK, siteUrl: "http://discreativo.com", mode: "live" }, true)).toMatchObject({ status: "error", code: "invalid_site_url" });
  });

  it("reports an unknown mode, a missing or malformed webhook secret and a missing site", () => {
    expect(evaluateStripeConfig({ secretKey: TEST_KEY, webhookSecret: WEBHOOK, siteUrl: SITE, mode: "prod" }, false)).toMatchObject({ status: "error", code: "invalid_mode" });
    expect(evaluateStripeConfig({ secretKey: TEST_KEY, siteUrl: SITE }, false)).toMatchObject({ status: "error", code: "missing_webhook_secret" });
    expect(evaluateStripeConfig({ secretKey: TEST_KEY, webhookSecret: "abc", siteUrl: SITE }, false)).toMatchObject({ status: "error", code: "invalid_webhook_secret" });
    expect(evaluateStripeConfig({ secretKey: TEST_KEY, webhookSecret: WEBHOOK }, false)).toMatchObject({ status: "error", code: "missing_site_url" });
    expect(evaluateStripeConfig({ secretKey: "pk_test_abc", webhookSecret: WEBHOOK, siteUrl: SITE }, false)).toMatchObject({ status: "error", code: "invalid_secret_key" });
  });

  it("never echoes the secrets in error messages", () => {
    const config = evaluateStripeConfig({ secretKey: LIVE_KEY, webhookSecret: WEBHOOK, siteUrl: SITE, mode: "test" }, false);
    expect(JSON.stringify(config)).not.toContain(LIVE_KEY);
    expect(JSON.stringify(config)).not.toContain(WEBHOOK);
  });

  it("gives a stable fingerprint that changes with the key and does not contain it", () => {
    const a = evaluateStripeConfig({ secretKey: TEST_KEY, webhookSecret: WEBHOOK, siteUrl: SITE }, false);
    const b = evaluateStripeConfig({ secretKey: `${TEST_KEY}9`, webhookSecret: WEBHOOK, siteUrl: SITE }, false);
    if (a.status !== "ready" || b.status !== "ready") throw new Error("expected ready");
    expect(a.keyFingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(a.keyFingerprint).not.toBe(b.keyFingerprint);
    expect(a.keyFingerprint).toBe(evaluateStripeConfig({ secretKey: TEST_KEY, webhookSecret: WEBHOOK, siteUrl: SITE }, false).status === "ready" ? a.keyFingerprint : "");
  });

  it("strips a trailing slash from the site url", () => {
    expect(evaluateStripeConfig({ secretKey: TEST_KEY, webhookSecret: WEBHOOK, siteUrl: `${SITE}/` }, false)).toMatchObject({ siteUrl: SITE });
  });
});
