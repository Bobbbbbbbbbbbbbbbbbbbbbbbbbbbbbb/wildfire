import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeAlerts,
  duplicateEpisodes,
  estimateSpread,
  intersectIntervals,
  riseAt,
  fireEpisodes,
  riseEpisodes,
  silentEpisodes,
  spikeEpisodes,
  stuckEpisodes,
} from "./alerts.js";
import { bearingDeg, offsetPoint, projector } from "./geo.js";
import { DEFAULT_RULES } from "./rules.js";
import { summarize } from "./telemetry.js";

const rules = { ...DEFAULT_RULES };
const series = (scores, t0 = 0, step = 5) => scores.map((score, i) => ({ device: "d", t: t0 + i * step, score, fire: false }));
/** Readings every 5 s whose fire alert (fireAlertStatus 2) is on where `flags` is 1. */
const alerting = (flags, t0 = 0, step = 5) => flags.map((f, i) => ({ device: "d", t: t0 + i * step, score: f ? 200 : 40, fire: f === 1 }));

// In these scenarios a sensor reading FIRE or more has raised its own fire alert; below that it hasn't.
const FIRE = 50;

// The backend's demo mesh (backend/location.py): gateway -> position and sensor offsets in metres.
const M_LAT = 111_320;
const M_LON = 111_320 * 0.7944;
const CLUSTERS = {
  "gateway-0": { at: [-37.403, 145.104], site: "NW cluster", sensors: [["device-0", 180, -110], ["device-1", -150, -170], ["device-2", -40, 210]] },
  "gateway-1": { at: [-37.422, 145.13], site: "Central cluster", sensors: [["device-3", 170, 140], ["device-4", -180, 90], ["device-5", 20, -230]] },
  "gateway-2": { at: [-37.441, 145.156], site: "SE cluster", sensors: [["device-6", 160, 130], ["device-7", -170, -90]] },
};
const gateways = Object.entries(CLUSTERS).map(([device, c]) => ({
  kind: "gateway",
  device,
  site: c.site,
  position: { latitude: c.at[0], longitude: c.at[1] },
  sensors: c.sensors.map(([id]) => id),
  status: "located",
}));
const sensors = Object.entries(CLUSTERS).flatMap(([gw, c]) =>
  c.sensors.map(([id, n, e]) => ({
    kind: "sensor",
    device: id,
    gateway: gw,
    site: c.site,
    position: { latitude: c.at[0] + n / M_LAT, longitude: c.at[1] + e / M_LON },
  }))
);
const ALL = sensors.map((s) => s.device);

/**
 * Heartbeats every 5 s from t=0 to `until` for each device; score(id, t) gives the air quality,
 * and returning null skips that heartbeat (the device is quiet). A small wobble keeps calm
 * sensors from looking stuck.
 */
function history(until, score, ids = ALL) {
  const readings = [];
  for (let t = 0; t <= until; t += 5) {
    ids.forEach((id, k) => {
      const s = score(id, t);
      if (s !== null) readings.push({ device: id, t: t + k * 0.1, score: s + ((t / 5 + k) % 3), fire: s >= FIRE });
    });
  }
  return readings.sort((a, b) => a.t - b.t);
}

function run(readings, now, extra = {}) {
  const devices = summarize(readings, now).devices;
  return computeAlerts({ devices, gateways, sensors, now, rules, ...extra });
}
const kinds = (result) => result.alerts.map((a) => `${a.kind}:${a.subject}`).sort();

describe("episode detectors", () => {
  it("follows the sensor's own fire alert from its first reading to the first without it", () => {
    const eps = fireEpisodes(alerting([0, 1, 1, 1, 0, 0, 1]));
    assert.equal(eps.length, 2);
    assert.deepEqual([eps[0].start, eps[0].end, eps[0].peak], [5, 20, 200]);
    assert.equal(eps[1].start, 30);
  });

  it("doesn't raise on high air quality the sensor didn't alert on", () => {
    assert.deepEqual(fireEpisodes(series([10, 300, 10, 300, 10])), []);
  });

  it("keeps a fire episode open when the device goes quiet", () => {
    const eps = fireEpisodes(alerting([1, 1, 1, 1]));
    assert.equal(eps[0].end, null);
  });

  it("keeps rises to the tenth that air quality comes in", () => {
    const rows = series([42.2, 42.2, 42.2, 42.2, 42.2, 42.2, 42.2, 42.2, 42.2, 42.2, 42.2, 42.2, 155.3]);
    assert.equal(riseAt(rows, rows.length - 1), 113.1);
  });

  it("finds rapid rises and ignores slow ones", () => {
    const ramp = series([...Array(12).fill(10), ...Array.from({ length: 15 }, (_, i) => 10 + 3 * (i + 1))]);
    const eps = riseEpisodes(ramp, rules);
    assert.equal(eps.length, 1);
    assert.ok(eps[0].peakRise >= rules.riseRate);
    assert.deepEqual(riseEpisodes(series(Array.from({ length: 40 }, (_, i) => 10 + i)), rules), []);
  });

  it("finds silent spells, open at the end if still quiet", () => {
    const rows = [0, 5, 10, 40, 45].map((t) => ({ t, score: 1 }));
    assert.deepEqual(silentEpisodes(rows, 70, 15), [
      { start: 25, end: 40, lastIndex: 2 },
      { start: 60, end: null, lastIndex: 4 },
    ]);
  });

  it("flags stuck, spiky and duplicated readings", () => {
    assert.equal(stuckEpisodes(series(Array(30).fill(7)), 24)[0].count, 30);
    assert.deepEqual(stuckEpisodes(series([1, 2, 1, 2]), 3), []);
    const spiky = series([10, 40, 10, 11, 12, 45, 12, 13]);
    assert.equal(spikeEpisodes(spiky, 40, 20)[0].count, 2);
    const dup = [0, 5, 5.3, 10, 15].map((t) => ({ t, score: 1 }));
    assert.equal(duplicateEpisodes(dup, 20, 1).length, 1);
  });

  it("intersects interval lists", () => {
    assert.deepEqual(intersectIntervals([[0, 10], [20, Infinity]], [[5, 25], [30, 40]]), [[5, 10], [20, 25], [30, 40]]);
  });
});

describe("estimateSpread", () => {
  const origin = gateways[0].position;
  const front = (bearing, speed, t0 = 1000) =>
    sensors.map((s) => {
      const { toXY } = projector(origin);
      const [x, y] = toXY(s.position);
      const along = x * Math.sin((bearing * Math.PI) / 180) + y * Math.cos((bearing * Math.PI) / 180);
      return { device: s.device, position: s.position, t: t0 + along / speed };
    });

  it("recovers the direction and speed of a moving front", () => {
    const s = estimateSpread(front(135, 0.8));
    assert.ok(s.ok, s.reason);
    assert.ok(Math.abs(s.bearing - 135) < 1, `bearing ${s.bearing}`);
    assert.ok(Math.abs(s.speed - 0.8) < 0.01, `speed ${s.speed}`);
    assert.equal(s.compass, "SE");
    assert.ok(s.r2 > 0.99);
  });

  it("projects arrival further along the front", () => {
    const s = estimateSpread(front(135, 0.8).slice(0, 6)); // NW and Central clusters only
    const ahead = offsetPoint(gateways[1].position, 135, 800);
    assert.ok(s.predict(ahead) - s.predict(gateways[1].position) > 900); // 800 m at 0.8 m/s = 1000 s
  });

  it("declines without enough sensors, in a line, or with times that don't fit a front", () => {
    assert.equal(estimateSpread(front(135, 0.8).slice(0, 2)).ok, false);
    const line = [0, 1, 2, 3].map((i) => ({ device: `x${i}`, position: offsetPoint(origin, 90, i * 300), t: i * 100 }));
    assert.match(estimateSpread(line).reason, /line/);
    const scrambled = front(135, 0.8).map((a, i) => ({ ...a, t: 1000 + ((i * 7919) % 13) * 300 }));
    assert.equal(estimateSpread(scrambled).ok, false);
  });
});

describe("computeAlerts", () => {
  it("raises nothing for a calm, healthy mesh", () => {
    const now = 600;
    assert.deepEqual(kinds(run(history(now, () => 10), now)), []);
  });

  it("warns on one hot sensor and goes critical when a neighbour agrees", () => {
    const now = 600;
    const alone = run(history(now, (id, t) => (id === "device-0" && t >= 300 ? 60 : 10)), now);
    const over = alone.alerts.find((a) => a.kind === "fire-alert");
    assert.equal(over.severity, "warning");
    assert.equal(over.corroborated, false);

    const pair = run(history(now, (id, t) => (["device-0", "device-1"].includes(id) && t >= 300 ? 60 : 10)), now);
    const both = pair.alerts.filter((a) => a.kind === "fire-alert");
    assert.equal(both.length, 2);
    assert.ok(both.every((a) => a.severity === "critical" && a.corroborated));
  });

  it("corroborates with a satellite hotspot and raises a level on danger days", () => {
    const now = 600;
    const readings = history(now, (id, t) => (id === "device-3" && t >= 300 ? 60 : 10));
    const spot = { id: "h1", position: offsetPoint(sensors[3].position, 45, 1200), time: now - 3600, satellite: "NOAA 20", sensor: "VIIRS", confidence: 80 };
    const withSpot = run(readings, now, { hotspots: [spot] });
    assert.equal(withSpot.alerts.find((a) => a.kind === "fire-alert").severity, "critical");
    assert.ok(withSpot.alerts.some((a) => a.kind === "hotspot" && a.subject === "gateway-1"));

    const danger = { district: "Central", rating: "EXTREME", extreme: true, ban: true, escalate: true, catastrophic: false, dayStart: 0 };
    const onBadDay = run(readings, now, { danger });
    assert.equal(onBadDay.alerts.find((a) => a.kind === "fire-alert").severity, "critical");
    assert.ok(onBadDay.alerts.some((a) => a.kind === "fire-danger"));
  });

  it("folds a cluster's silent sensors into one gateway alert", () => {
    const now = 600;
    const result = run(history(now, (id, t) => (["device-6", "device-7"].includes(id) && t > 300 ? null : 10)), now);
    assert.deepEqual(kinds(result), ["gateway-dark:gateway-2"]);
    const gw = result.alerts[0];
    assert.equal(gw.severity, "warning");
    assert.deepEqual(gw.children.map((c) => c.subject).sort(), ["device-6", "device-7"]);
  });

  // The backend's view of each mesh (GET /meshes), as far as the alerts use it.
  const meshFor = (gw, classification, lastSeen) => ({
    postcode: gw,
    suburb: { "gateway-0": "Strath Creek", "gateway-1": "Humevale", "gateway-2": "Kinglake" }[gw],
    label: gw,
    classification,
    gateway: { id: gw, state: classification === "mesh-outage" ? "down" : "up", lastSeen },
    sensors: CLUSTERS[gw].sensors.map(([id]) => ({ id })),
  });

  it("tells a gateway that's down from sensors lost while their gateway is up", () => {
    const now = 600;
    const readings = history(now, (id, t) => (["device-6", "device-7"].includes(id) && t > 300 ? null : 10));
    const down = run(readings, now, { meshes: [meshFor("gateway-2", "mesh-outage", 302)] }).alerts[0];
    assert.deepEqual([down.kind, down.title, down.severity], ["gateway-dark", "gateway-2 is down", "warning"]);
    assert.match(down.detail, /the link, not the sensors/);

    const lost = run(readings, now, { meshes: [meshFor("gateway-2", "sensors-lost", 598)] }).alerts[0];
    assert.equal(lost.title, "Every sensor in Kinglake is silent");
    assert.match(lost.detail, /gateway-2 is still up/);
    assert.equal(lost.id, down.id, "the same spell, whatever the backend calls it");
  });

  it("raises a gateway that's down even when its sensors never reported", () => {
    const now = 600;
    const result = run(history(now, () => 10, ALL.filter((id) => !["device-6", "device-7"].includes(id))), now, {
      meshes: [meshFor("gateway-2", "mesh-outage", 20)],
    });
    assert.deepEqual(kinds(result), ["gateway-dark:gateway-2"]);
    assert.deepEqual(result.alerts[0].children.map((c) => `${c.kind}:${c.subject}`).sort(), ["never-heard:device-6", "never-heard:device-7"]);
  });

  it("folds a one-sensor mesh's silent sensor into its gateway being down", () => {
    const solo = [
      ...gateways,
      { kind: "gateway", device: "gateway-3", site: "Wandong", position: { latitude: -37.36, longitude: 145.03 }, sensors: ["device-8"], status: "located" },
    ];
    const extra = [...sensors, { kind: "sensor", device: "device-8", gateway: "gateway-3", site: "Wandong", position: { latitude: -37.361, longitude: 145.031 } }];
    const now = 600;
    const readings = history(now, (id, t) => (id === "device-8" && t > 300 ? null : 10), [...ALL, "device-8"]);
    const devices = summarize(readings, now).devices;
    const mesh = { ...meshFor("gateway-2", "mesh-outage", 302), gateway: { id: "gateway-3", state: "down", lastSeen: 302 }, suburb: "Wandong", sensors: [{ id: "device-8" }] };
    const result = computeAlerts({ devices, gateways: solo, sensors: extra, now, rules, meshes: [mesh] });
    assert.deepEqual(kinds(result), ["gateway-dark:gateway-3"]);
    assert.deepEqual(result.alerts[0].children.map((c) => `${c.kind}:${c.subject}`), ["silent:device-8"]);
  });

  it("folds several gateways down at once into one wider outage", () => {
    const now = 600;
    const quiet = ["device-0", "device-1", "device-2", "device-6", "device-7"];
    const readings = history(now, (id, t) => (quiet.includes(id) && t > 300 ? null : 10));
    const meshes = [meshFor("gateway-0", "mesh-outage", 302), meshFor("gateway-1", "ok", 598), meshFor("gateway-2", "mesh-outage", 303)];
    const result = run(readings, now, { meshes, widerOutage: true });
    assert.deepEqual(kinds(result), ["wider-outage:network"]);
    assert.deepEqual(result.alerts[0].children.map((c) => c.subject).sort(), ["gateway-0", "gateway-2"]);
    assert.equal(result.alerts[0].title, "Wider outage: 2 locations cut off");
  });

  it("treats a sensor going quiet in a fire alert as possible fire damage", () => {
    const now = 600;
    const result = run(history(now, (id, t) => (id === "device-4" ? (t > 300 ? null : t >= 240 ? 60 : 10) : 10)), now);
    const quiet = result.alerts.find((a) => a.subject === "device-4" && a.kind === "fire-damage");
    assert.ok(quiet, kinds(result).join(", "));
    assert.equal(quiet.severity, "critical");
  });

  it("waits a minute before calling a quiet sensor burnt, and keeps its id when it does", () => {
    const readings = history(600, (id, t) => (id === "device-4" ? (t > 400 ? null : t >= 240 ? 60 : 10) : 10));
    const at = (now) => run(readings.filter((r) => r.t <= now), now).alerts.find((a) => a.subject === "device-4");
    const early = at(430); // quiet for ~30 s
    const later = at(520); // quiet for ~2 min
    assert.deepEqual([early.kind, early.severity], ["silent", "warning"]);
    assert.deepEqual([later.kind, later.severity], ["fire-damage", "critical"]);
    assert.equal(early.id, later.id);
  });

  it("folds a burnt-out sensor's open fire alert into its silence alert", () => {
    const now = 600;
    const result = run(history(now, (id, t) => (id === "device-4" ? (t > 400 ? null : t >= 300 ? 70 : 10) : 10)), now);
    const quiet = result.alerts.find((a) => a.kind === "fire-damage");
    assert.ok(quiet);
    assert.ok(quiet.children.some((c) => c.kind === "fire-alert" && c.subject === "device-4"));
    assert.ok(!result.alerts.some((a) => a.kind === "fire-alert"), "the fire alert is inside, not beside it");
  });

  it("treats sensors failing one after another as one dark cluster", () => {
    const now = 1200;
    // A front crossing the NW cluster: each sensor reads high, then goes quiet a few minutes apart.
    const quietAt = { "device-0": 500, "device-1": 650, "device-2": 800 };
    const result = run(
      history(now, (id, t) => (id in quietAt ? (t > quietAt[id] ? null : t >= 300 ? 75 : 10) : 10)),
      now
    );
    const nw = result.alerts.filter((a) => a.gateway === "gateway-0" || ["device-0", "device-1", "device-2"].includes(a.subject));
    assert.deepEqual(nw.map((a) => a.kind), ["gateway-dark"]);
    assert.equal(nw[0].severity, "critical");
    assert.equal(nw[0].children.length, 3);
  });

  it("counts each hotspot once, against its nearest cluster", () => {
    const now = 600;
    const spot = { id: "h1", position: offsetPoint(gateways[0].position, 315, 500), time: now - 600, satellite: "NOAA 21", sensor: "VIIRS", confidence: 90 };
    const result = run(history(now, () => 10), now, { hotspots: [spot] });
    assert.deepEqual(kinds(result), ["hotspot:gateway-0"]);
  });

  it("doesn't call a sensor pinned high during its fire alert stuck", () => {
    const now = 600;
    const flat = (id, t) => (id === "device-3" ? (t >= 200 ? 95 : 10) : 10);
    const readings = history(now, flat).map((r) => (r.device === "device-3" && r.t >= 200 ? { ...r, score: 95 } : r));
    assert.ok(!run(readings, now).alerts.some((a) => a.kind === "stuck"));
  });

  it("calls it a stalled feed when every device goes quiet at once", () => {
    const now = 600;
    const result = run(history(now, (id, t) => (t > 300 ? null : 10)), now);
    assert.deepEqual(kinds(result), ["feed-stalled:all-devices"]);
    assert.ok(result.alerts[0].children.some((c) => c.kind === "gateway-dark"));
  });

  it("reports registered sensors that never spoke and devices nobody registered", () => {
    const now = 600;
    const result = run(history(now, () => 10, ALL.filter((id) => id !== "device-5")), now, {
      unregistered: [{ id: "intruder", count: 3, first: 100, lastSeen: 590, peak: 250 }],
    });
    assert.deepEqual(kinds(result), ["never-heard:device-5", "unregistered:intruder"]);
  });

  it("keeps the same ids as time moves on", () => {
    const readings = history(900, (id, t) => (id === "device-0" && t >= 300 ? 60 : 10));
    const ids = (now) => run(readings.filter((r) => r.t <= now), now).alerts.map((a) => a.id).sort();
    assert.deepEqual(ids(700), ids(900));
  });

  it("estimates the front from the sensors' fire alerts and projects the next cluster", () => {
    // A front moving SE at 2 m/s: every sensor it passes raises its fire alert.
    const origin = gateways[0].position;
    const { toXY } = projector(origin);
    const arrival = new Map(
      sensors.map((s) => {
        const [x, y] = toXY(s.position);
        return [s.device, 600 + (x * Math.sin((135 * Math.PI) / 180) + y * Math.cos((135 * Math.PI) / 180) + 400) / 2];
      })
    );
    const now = arrival.get("device-4") + 120; // the Central cluster has tripped; the SE cluster hasn't
    const result = run(history(now, (id, t) => (t >= arrival.get(id) ? 70 : 10)), now);
    assert.ok(result.spread.ok, result.spread.reason);
    assert.ok(Math.abs(result.spread.bearing - 135) < 8, `bearing ${result.spread.bearing}`);
    assert.ok(Math.abs(result.spread.kmh - 7.2) < 1, `speed ${result.spread.kmh}`);
    const spread = result.alerts.find((a) => a.kind === "spread");
    assert.match(spread.title, /SE/);
    assert.deepEqual(result.spread.projections.map((p) => p.gateway), ["gateway-2"]);
    assert.ok(Math.abs(bearingDeg(gateways[0].position, gateways[2].position) - 135) < 15);
  });
});
