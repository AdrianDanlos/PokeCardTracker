import { describe, expect, it } from "vitest";
import {
  clampCollectionDescription,
  MAX_COLLECTION_DESCRIPTION_LENGTH,
} from "@/lib/collection-limits";

describe("clampCollectionDescription", () => {
  it("leaves short text unchanged", () => {
    expect(clampCollectionDescription("hello")).toBe("hello");
  });

  it(`truncates at ${MAX_COLLECTION_DESCRIPTION_LENGTH} characters`, () => {
    const long = "a".repeat(MAX_COLLECTION_DESCRIPTION_LENGTH + 10);
    expect(clampCollectionDescription(long)).toHaveLength(
      MAX_COLLECTION_DESCRIPTION_LENGTH,
    );
  });
});