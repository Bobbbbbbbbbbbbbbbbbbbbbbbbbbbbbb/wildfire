import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  appendLogs,
  decimate,
  fmtAge,
  fmtChange,
  heartbeatInterval,
  linePath,
  maxOf,
  parseLogs,
  readingNear,
  sliceRows,
  summarize,
} from "./telemetry.js";

/** A log row as the backend stores it: the sensor's Dryad-style heartbeat, as its gateway relayed it. */
const row = (device, timestamp, score, fire = false) => ({
  device,
  timestamp,
  payload: JSON.stringify({ sensorNSId: device, airQuality: score, fireAlertStatus: fire ? 2 : 0, gatewayId: "gateway-0" }),
});

/** n heartbeats per device, every 5 s, deterministic scores. */
function log(devices, n, t0 = 1000) {
  const rows = [];
  for (let i = 0; i < n; i++) devices.forEach((d, k) => rows.push(row(d, t0 + i * 5 + k * 0.5, (i * 7 + k * 13) % 60)));
  return rows;
}

describe("maxOf", () => {
  it("handles more values than Math.max(...spread) can take", () => {
    const values = Array.from({ length: 300_000 }, (_, i) => i % 1000);
    assert.equal(maxOf(values, 50), 999);
    assert.equal(maxOf([], 50), 50);
  });
});

describe("parseLogs / appendLogs", () => {
  it("skips malformed payloads and sorts by time", () => {
    const raw = [row("a", 3, 1), { device: "a", timestamp: 2, payload: "not json" }, row("b", 1, 2), { device: "c", payload: "{}" }];
    assert.deepEqual(parseLogs(raw), [
      { device: "b", t: 1, score: 2, fire: false },
      { device: "a", t: 3, score: 1, fire: false },
    ]);
  });

  it("reads air quality and the sensor's own fire alert", () => {
    const old = { device: "a", timestamp: 5, payload: JSON.stringify({ score: 40 }) }; // the payload before Dryad
    assert.deepEqual(parseLogs([row("a", 4, 231.5, true), old]), [{ device: "a", t: 4, score: 231.5, fire: true }]);
  });

  it("parses incrementally to the same result as a full parse", () => {
    const raw = log(["device-0", "device-1"], 50);
    let state = null;
    for (const n of [0, 10, 11, 40, 100]) state = appendLogs(state, raw.slice(0, n));
    assert.deepEqual(state.readings, parseLogs(raw.slice(0, 100)));
  });

  it("returns the same object when nothing was added", () => {
    const raw = log(["device-0"], 5);
    const a = appendLogs(null, raw);
    assert.equal(appendLogs(a, raw), a);
  });

  it("starts over when the backend restarts", () => {
    const before = appendLogs(null, log(["device-0"], 20, 1000));
    const shrunk = appendLogs(before, log(["device-0"], 3, 9000));
    assert.equal(shrunk.readings.length, 3);
    assert.equal(shrunk.readings[0].t, 9000);
    const sameLength = appendLogs(before, log(["device-0"], 20, 9000));
    assert.equal(sameLength.readings[0].t, 9000);
  });
});

describe("binary-search helpers match the linear versions", () => {
  const rows = parseLogs(log(["device-0"], 200)).filter((_, i) => i % 3); // uneven spacing
  const linearSlice = (start, end) => {
    const i = rows.findIndex((r) => r.t >= start);
    if (i === -1) return rows.length ? [rows.at(-1)] : [];
    let j = rows.findIndex((r) => r.t > end);
    if (j === -1) j = rows.length;
    return rows.slice(Math.max(0, i - 1), Math.min(rows.length, j + 1));
  };
  const linearNear = (t, tol) => {
    let best = null;
    for (const r of rows) {
      const d = Math.abs(r.t - t);
      if (d <= tol && (!best || d < Math.abs(best.t - t))) best = r;
      if (r.t > t + tol) break;
    }
    return best;
  };

  it("sliceRows", () => {
    for (const [s, e] of [[0, 500], [1100, 1400], [1990, 3000], [5000, 6000], [1000, 1000]]) {
      assert.deepEqual(sliceRows(rows, s, e), linearSlice(s, e), `slice ${s}-${e}`);
    }
  });

  it("readingNear", () => {
    for (let t = 990; t < 2010; t += 3.7) assert.deepEqual(readingNear(rows, t, 4), linearNear(t, 4), `t=${t}`);
  });
});

describe("decimate", () => {
  const rows = parseLogs(log(["device-0"], 20_000));
  const start = rows[0].t;
  const end = rows.at(-1).t;

  it("keeps a few points per bucket, the ends, and each bucket's extremes", () => {
    const out = decimate(rows, start, end, 100);
    assert.ok(out.length <= 2 * 100 + 2, `${out.length} points`);
    assert.equal(out[0], rows[0]);
    assert.equal(out.at(-1), rows.at(-1));
    assert.equal(maxOf(out.map((r) => r.score)), maxOf(rows.map((r) => r.score)));
    for (let i = 1; i < out.length; i++) assert.ok(out[i].t >= out[i - 1].t, "stays in time order");
  });

  it("leaves short series alone", () => {
    const few = rows.slice(0, 50);
    assert.equal(decimate(few, start, end, 100), few);
  });
});

describe("fmtAge", () => {
  it("rounds before splitting into minutes and seconds", () => {
    assert.equal(fmtAge(1559.7), "26 m 00 s");
    assert.equal(fmtAge(59.6), "1 m 00 s");
    assert.equal(fmtAge(42.2), "42 s");
    assert.equal(fmtAge(7322), "2 h 2 m");
  });
});

describe("linePath", () => {
  it("lifts the pen across gaps longer than the threshold", () => {
    const pts = [
      { t: 0, score: 1 },
      { t: 5, score: 2 },
      { t: 40, score: 3 },
      { t: 45, score: 4 },
    ];
    const d = linePath(pts, (t) => t, (v) => v, 15);
    assert.equal(d, "M0.0,1.0L5.0,2.0M40.0,3.0L45.0,4.0");
  });
});

describe("summarize", () => {
  const readings = parseLogs([
    ...log(["device-0", "device-1"], 30, 1000),
    row("device-2", 1010, 70, true),
    row("device-1", 1000 + 29 * 5 + 1, 180, true),
  ]);
  const now = 1000 + 29 * 5 + 2;
  const s = summarize(readings, now, { silentAfter: 15 });

  it("splits reporting and silent devices", () => {
    assert.deepEqual(s.live.map((d) => d.id).sort(), ["device-0", "device-1"]);
    assert.deepEqual(s.silent.map((d) => d.id), ["device-2"]);
  });

  it("counts the sensors whose last heartbeat raised a fire alert, if they still report", () => {
    assert.deepEqual(s.alerts.map((d) => d.id), ["device-1"]);
    assert.equal(s.highest.id, "device-1");
  });

  it("counts the last minute and knows the newest reading", () => {
    assert.equal(s.lastMinute, readings.filter((r) => r.t > now - 60).length);
    assert.equal(s.newest, readings.at(-1).t);
  });

  it("measures the heartbeat interval from the data", () => {
    assert.equal(heartbeatInterval(s.live), 5);
  });
});

describe("fmtChange", () => {
  it("rounds to the tenth that air quality is reported in", () => {
    assert.equal(fmtChange(1.26), "+1.3");
    assert.equal(fmtChange(-12), "−12");
    assert.equal(fmtChange(0.04), "0");
    assert.equal(fmtChange(null), null);
  });
});
