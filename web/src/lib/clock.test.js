import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";
import { createClock } from "./clock.js";

/** The HTTP Date header a server whose clock is `skewMs` ahead would send at local time `t`. */
const dateHeader = (t, skewMs) => new Date(Math.floor((t + skewMs) / 1000) * 1000).toUTCString();

describe("createClock", () => {
  it("learns a server clock 20 s ahead to within a second", () => {
    const clock = createClock();
    for (let i = 0; i < 15; i++) {
      const sent = 1_700_000_000_000 + i * 1037; // spread across second boundaries
      const received = sent + 40;
      clock.observe(dateHeader(sent + 20, 20_000), sent, received);
    }
    assert.ok(Math.abs(clock.offset() - 20_000) <= 1000, `offset ${clock.offset()}`);
  });

  it("ignores missing headers and slow round trips", () => {
    const clock = createClock();
    clock.observe(null, 0, 10);
    clock.observe("not a date", 0, 10);
    clock.observe(dateHeader(0, 60_000), 0, 5000);
    assert.equal(clock.offset(), 0);
  });

  it("reports server time in seconds", () => {
    mock.timers.enable({ apis: ["Date"], now: 1_700_000_000_000 });
    try {
      const clock = createClock();
      clock.observe(dateHeader(Date.now(), 30_000), Date.now(), Date.now());
      assert.ok(Math.abs(clock.now() - (1_700_000_000 + 30)) <= 1);
    } finally {
      mock.timers.reset();
    }
  });
});
