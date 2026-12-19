import { describe, expect, it } from "vitest";
import { isOptimisticCardId } from "@/lib/api/card-price-jobs";

describe("isOptimisticCardId", () => {
  it("detects optimistic placeholder ids", () => {
    expect(isOptimisticCardId("optimistic-temp-1")).toBe(true);
  });

  it("rejects real uuid-style ids", () => {
    expect(isOptimisticCardId("550e8400-e29b-41d4-a716-446655440000")).toBe(false);
  });
});