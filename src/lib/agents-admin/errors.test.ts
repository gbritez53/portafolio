import { describe, expect, it } from "vitest";
import { isConflict, ownerForbiddenFrom } from "@/lib/agents-admin/errors";

describe("ownerForbiddenFrom", () => {
  it("reads the unconfigured-owner answer with the caller's own user id", () => {
    expect(ownerForbiddenFrom(403, { error: "Sin propietario.", code: "owner_not_configured", userId: "u-1" })).toEqual({
      reason: "owner_not_configured",
      message: "Sin propietario.",
      userId: "u-1",
    });
  });

  it("reads the not-owner answer without a user id", () => {
    expect(ownerForbiddenFrom(403, { error: "Solo el propietario.", code: "not_owner" })).toEqual({
      reason: "not_owner",
      message: "Solo el propietario.",
      userId: null,
    });
  });

  it("ignores 403 answers that are not about ownership, and other statuses", () => {
    expect(ownerForbiddenFrom(403, { error: "El pago simulado solo está disponible en Preview y en desarrollo local; en producción está desactivado." })).toBeNull();
    expect(ownerForbiddenFrom(403, { error: "Solicitud no permitida." })).toBeNull();
    expect(ownerForbiddenFrom(409, { error: "x", code: "version_conflict" })).toBeNull();
    expect(ownerForbiddenFrom(401, { error: "x" })).toBeNull();
    expect(ownerForbiddenFrom(403, null)).toBeNull();
  });
});

describe("isConflict", () => {
  it("recognises stale-data conflicts that need a reload", () => {
    expect(isConflict(409, "version_conflict")).toBe(true);
    expect(isConflict(409, "revision_conflict")).toBe(true);
    expect(isConflict(409, "invalid_state")).toBe(true);
  });

  it("does not treat business rule refusals or other statuses as stale data", () => {
    expect(isConflict(409, "already_paid")).toBe(false);
    expect(isConflict(409, "refund_exceeds")).toBe(false);
    expect(isConflict(400, "version_conflict")).toBe(false);
  });
});
