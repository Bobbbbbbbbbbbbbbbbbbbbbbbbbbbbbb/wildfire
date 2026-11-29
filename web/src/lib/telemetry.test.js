import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { maxOf } from "./telemetry.js";

describe("maxOf", () => {
  it("handles more values than Math.max(...spread) can take", () => {
    const values = Array.from({ length: 300_000 }, (_, i) => i % 1000);
    assert.equal(maxOf(values, 50), 999);
    assert.equal(maxOf([], 50), 50);
  });
});
