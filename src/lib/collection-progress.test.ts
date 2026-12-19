import { describe, expect, it } from "vitest";
import {
  collectionOwnedPercentDisplay,
  collectionOwnedPercentFill,
} from "@/lib/collection-progress";

describe("collectionOwnedPercentDisplay", () => {
  it("floors completion percentage", () => {
    expect(collectionOwnedPercentDisplay(332, 333)).toBe(99);
    expect(collectionOwnedPercentDisplay(1, 2)).toBe(50);
  });

  it("returns 0 when total is zero", () => {
    expect(collectionOwnedPercentDisplay(5, 0)).toBe(0);
  });
});

describe("collectionOwnedPercentFill", () => {
  it("uses exact ratio for bar width", () => {
    expect(collectionOwnedPercentFill(332, 333)).toBeCloseTo((100 * 332) / 333);
  });

  it("returns 0 when total is zero", () => {
    expect(collectionOwnedPercentFill(5, 0)).toBe(0);
  });
});