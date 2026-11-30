import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_RULES, sanitizeRules } from "./rules.js";

describe("sanitizeRules", () => {
  it("fills defaults, clamps, and drops rules it doesn't know", () => {
    const r = sanitizeRules({ riseRate: "70", riseSustain: -4, alertLevel: 50, district: "Nowhere", escalateOnDangerDays: false });
    assert.equal(r.riseRate, 70);
    assert.equal(r.riseSustain, 1);
    assert.equal("alertLevel" in r, false); // a rule an older version stored
    assert.equal(r.district, DEFAULT_RULES.district);
    assert.equal(r.escalateOnDangerDays, false);
    assert.deepEqual(sanitizeRules(null), DEFAULT_RULES);
  });
});
