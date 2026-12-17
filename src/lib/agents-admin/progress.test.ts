import { describe, expect, it } from "vitest";
import { goalProgress } from "@/lib/agents-admin/progress";

const metrics = (collectedCents: number, goalCents: number, simulatedCollected = 0) => ({
  collectedCents,
  goalCents,
  simulated: { collectedCents: simulatedCollected, payments: simulatedCollected > 0 ? 1 : 0 },
});

describe("goalProgress", () => {
  it("measures progress toward the goal with real collected money only", () => {
    const progress = goalProgress(metrics(2500, 6000, 9000));
    expect(progress.percent).toBe(41);
    expect(progress.collectedCents).toBe(2500);
    expect(progress.remainingCents).toBe(3500);
    expect(progress.reached).toBe(false);
  });

  it("never counts simulated payments toward the goal", () => {
    expect(goalProgress(metrics(0, 6000, 6000))).toMatchObject({ percent: 0, remainingCents: 6000, reached: false });
  });

  it("caps the percentage at 100 and reports the goal as reached", () => {
    expect(goalProgress(metrics(9000, 6000))).toMatchObject({ percent: 100, remainingCents: 0, reached: true });
    expect(goalProgress(metrics(6000, 6000))).toMatchObject({ percent: 100, reached: true });
  });

  it("does not go below zero after refunds exceed collections", () => {
    expect(goalProgress(metrics(-500, 6000))).toMatchObject({ percent: 0, remainingCents: 6500, reached: false });
  });

  it("has no percentage when there is no goal", () => {
    expect(goalProgress(metrics(2500, 0))).toMatchObject({ percent: null, remainingCents: 0, reached: false });
  });
});
