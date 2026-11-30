// Alerts derived from the heartbeat history, the mesh layout and outside feeds.
//
// Everything here is a pure function of its inputs: the same history always yields the
// same alerts with the same ids, so who acknowledged or resolved an alert (stored against
// its id) survives the recomputation that happens on every poll.

import { bearingDeg, centroid, compass, distanceM, distanceToGeometry, fmtMetres, projector } from "./geo.js";
import { fmtAge, fmtClock, fmtTime, readingAt } from "./telemetry.js";

export const SEVERITIES = ["critical", "warning", "info"];
export const severityRank = (s) => SEVERITIES.indexOf(s);

const GROUP_WINDOW_S = 30; // devices going quiet this close to a feed outage belong to it
const CLUSTER_WINDOW_S = 900; // sensors failing in the 15 min before their cluster went dark belong to it (a front takes minutes to cross one)
const CORROBORATE_WINDOW_S = 300; // a neighbour counts if it was hot within 5 min of this alert
const FIRE_DAMAGE_AFTER_S = 60; // quiet this long (from the last reading) before silence counts as possible fire damage
const HOTSPOT_CORROBORATE_M = 3000;
const HOTSPOT_CORROBORATE_AGE_S = 6 * 3600;
const PROJECTION_HORIZON_S = 6 * 3600;
const UNREGISTERED_QUIET_S = 120; // an unknown publisher counts as gone after two quiet minutes, whatever its interval

// ---------- Episodes in one device's readings (rows sorted by time) ----------

/**
 * Runs of readings that carry the sensor's own fire alert (fireAlertStatus 2). The sensor
 * decides: it learns its clean-air baseline, then alerts once several readings in a row are
 * well above it. An episode ends at the first reading without the alert, never because the
 * sensor went quiet.
 */
export function fireEpisodes(rows) {
  const out = [];
  let ep = null;
  for (const r of rows) {
    if (r.fire) {
      if (ep) ep.peak = Math.max(ep.peak, r.score);
      else ep = { start: r.t, confirmed: r.t, end: null, peak: r.score };
    } else if (ep) {
      ep.end = r.t;
      out.push(ep);
      ep = null;
    }
  }
  if (ep) out.push(ep);
  return out;
}

/** Change over the minute before rows[i], or null without a reading 60-90 s earlier. */
export function riseAt(rows, i) {
  const r = rows[i];
  const ref = readingAt(rows, r.t - 60);
  return ref && ref.t >= r.t - 90 ? tenth(r.score - ref.score) : null;
}

/** Air quality comes to one decimal; differences are kept there too (no 113.10000000000001). */
const tenth = (v) => Math.round(v * 10) / 10;

/** `riseSustain` readings in a row rising at least riseRate per minute; ends when the rise halves. */
export function riseEpisodes(rows, { riseRate, riseSustain }) {
  const out = [];
  let run = [];
  let ep = null;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const rise = riseAt(rows, i);
    if (ep) {
      if (rise === null || rise < riseRate / 2) {
        ep.end = r.t;
        out.push(ep);
        ep = null;
      } else {
        ep.peakRise = Math.max(ep.peakRise, rise);
        ep.peak = Math.max(ep.peak, r.score);
      }
      continue;
    }
    if (rise === null || rise < riseRate) {
      run = [];
      continue;
    }
    run.push({ r, rise });
    if (run.length >= riseSustain) {
      ep = {
        start: run[0].r.t,
        end: null,
        peakRise: Math.max(...run.map((x) => x.rise)),
        peak: Math.max(...run.map((x) => x.r.score)),
        from: tenth(run[0].r.score - run[0].rise),
      };
      run = [];
    }
  }
  if (ep) out.push(ep);
  return out;
}

/** Spells with no heartbeat for longer than silentAfter. The last one is open if still quiet at `now`. */
export function silentEpisodes(rows, now, silentAfter) {
  const out = [];
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].t - rows[i - 1].t > silentAfter) {
      out.push({ start: rows[i - 1].t + silentAfter, end: rows[i].t, lastIndex: i - 1 });
    }
  }
  const last = rows.length - 1;
  if (last >= 0 && now - rows[last].t > silentAfter) out.push({ start: rows[last].t + silentAfter, end: null, lastIndex: last });
  return out;
}

/** At least `count` identical readings in a row: a stuck sensor rather than a calm one. */
export function stuckEpisodes(rows, count) {
  const out = [];
  let from = 0;
  for (let i = 1; i <= rows.length; i++) {
    if (i < rows.length && rows[i].score === rows[from].score) continue;
    if (i - from >= count) out.push({ start: rows[from].t, end: i < rows.length ? rows[i].t : null, value: rows[from].score, count: i - from });
    from = i;
  }
  return out;
}

/** Single-reading spikes (up then straight back, or down then up) of at least `jump`, two or more within 5 min. */
export function spikeEpisodes(rows, now, jump, window = 300) {
  const spikes = [];
  for (let i = 1; i < rows.length - 1; i++) {
    const [a, b, c] = [rows[i - 1].score, rows[i].score, rows[i + 1].score];
    if ((b - a >= jump && b - c >= jump) || (a - b >= jump && c - b >= jump)) spikes.push(rows[i].t);
  }
  return groupTimes(spikes, now, window, 2);
}

/** Heartbeats closer together than `gap` seconds: two clients publishing under one name. */
export function duplicateEpisodes(rows, now, gap, window = 60) {
  const hits = [];
  for (let i = 1; i < rows.length; i++) if (rows[i].t - rows[i - 1].t < gap) hits.push(rows[i].t);
  return groupTimes(hits, now, window, 1);
}

/** Times within `window` of each other form one episode, lasting until `window` after the last. */
function groupTimes(times, now, window, min) {
  const groups = [];
  let g = [];
  for (const t of times) {
    if (g.length && t - g.at(-1) > window) {
      groups.push(g);
      g = [];
    }
    g.push(t);
  }
  if (g.length) groups.push(g);
  return groups
    .filter((x) => x.length >= min)
    .map((x) => ({ start: x[0], end: now - x.at(-1) > window ? x.at(-1) + window : null, count: x.length }));
}

/** Where two sorted lists of [start, end] intervals overlap (end = Infinity while open). */
export function intersectIntervals(a, b) {
  const out = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const s = Math.max(a[i][0], b[j][0]);
    const e = Math.min(a[i][1], b[j][1]);
    if (s < e) out.push([s, e]);
    if (a[i][1] < b[j][1]) i++;
    else j++;
  }
  return out;
}

// ---------- Fire spread ----------

/**
 * Fits arrival time as a plane over position, t = a·x + b·y + c, to the moments sensors
 * first raised a fire alert. The gradient (a, b) points the way the fire is moving and
 * its length is 1 / speed. Needs 3+ sensors not in a line, a good fit (R²) and a speed a
 * landscape fire can actually have; otherwise says why there's no estimate.
 */
export function estimateSpread(arrivals, { minSensors = 3, minR2 = 0.7, minSpeed = 0.02, maxSpeed = 15 } = {}) {
  const n = arrivals.length;
  if (n < minSensors) return { ok: false, n, reason: `${n} of ${minSensors} sensors needed have raised a fire alert` };
  const origin = centroid(arrivals.map((a) => a.position));
  const { toXY, toLatLon } = projector(origin);
  const pts = arrivals.map((a) => {
    const [x, y] = toXY(a.position);
    return { x, y, t: a.t };
  });
  const mx = pts.reduce((s, p) => s + p.x, 0) / n;
  const my = pts.reduce((s, p) => s + p.y, 0) / n;
  const mt = pts.reduce((s, p) => s + p.t, 0) / n;
  let sxx = 0, syy = 0, sxy = 0, sxt = 0, syt = 0, stt = 0; // prettier-ignore
  for (const p of pts) {
    const [dx, dy, dt] = [p.x - mx, p.y - my, p.t - mt];
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
    sxt += dx * dt;
    syt += dy * dt;
    stt += dt * dt;
  }
  // The spread of positions along its two principal axes. A mesh strung out along a valley
  // is fine; one with no width across (all in a line) can't tell which side the fire came from.
  const half = (sxx + syy) / 2;
  const root = Math.sqrt(((sxx - syy) / 2) ** 2 + sxy * sxy);
  const [major, minor] = [half + root, half - root];
  if (minor <= 0.002 * major || Math.sqrt(minor / n) < 30) {
    return { ok: false, n, reason: "the sensors that alerted lie too close to a line" };
  }
  const det = sxx * syy - sxy * sxy;
  if (stt <= 0) return { ok: false, n, reason: "every sensor alerted at the same moment" };
  const a = (sxt * syy - syt * sxy) / det;
  const b = (syt * sxx - sxt * sxy) / det;
  let ssRes = 0;
  for (const p of pts) ssRes += (p.t - mt - a * (p.x - mx) - b * (p.y - my)) ** 2;
  const r2 = 1 - ssRes / stt;
  const speed = 1 / Math.hypot(a, b);
  if (r2 < minR2) return { ok: false, n, r2, reason: "crossing times don't line up with a moving front" };
  if (!(speed >= minSpeed && speed <= maxSpeed)) return { ok: false, n, r2, reason: "the implied speed isn't plausible for a fire" };
  const bearing = ((Math.atan2(a, b) * 180) / Math.PI + 360) % 360;
  return {
    ok: true,
    n,
    r2,
    speed,
    kmh: speed * 3.6,
    bearing,
    compass: compass(bearing),
    origin: toLatLon([mx, my]),
    first: Math.min(...arrivals.map((x) => x.t)),
    last: Math.max(...arrivals.map((x) => x.t)),
    devices: arrivals.map((x) => x.device),
    /** Projected arrival time (s) at a position, on the fitted plane. */
    predict: (position) => {
      const [x, y] = toXY(position);
      return mt + a * (x - mx) + b * (y - my);
    },
  };
}

// ---------- All alerts ----------

const make = (fields) => ({
  end: null,
  evidence: [],
  related: [],
  children: [],
  position: null,
  corroborated: false,
  ...fields,
  // idKind keeps one id when an alert changes kind (a silence upgraded to possible fire damage).
  id: `${fields.idKind ?? fields.kind}:${fields.subject}:${Math.round(fields.start)}`,
});

function dangerText(d) {
  if (d.catastrophic) return `Catastrophic fire danger in ${d.district} today`;
  if (d.extreme) return `${d.rating.toLowerCase().replace(/^./, (c) => c.toUpperCase())} fire danger in ${d.district} today`;
  return `Total fire ban in ${d.district} today`;
}

const listNames = (ids) => (ids.length <= 1 ? ids.join("") : `${ids.slice(0, -1).join(", ")} and ${ids.at(-1)}`);

/** Sentence case, except for lines that start with a device or gateway name. */
const capitalise = (s) => (/^[a-z]+-\d/.test(s) ? s : s.charAt(0).toUpperCase() + s.slice(1));

/**
 * Every alert at `now`.
 *  devices      summarize(...).devices: registered devices with their rows
 *  gateways     gateway entries from /locations (sensors, position, site, status)
 *  sensors      sensor entries from /locations (position, gateway, site)
 *  unregistered devices publishing that the registry doesn't know
 *  hotspots     parseHotspots(...); incidents: parseVicEmergency(...).items; danger: dangerFor(...)
 * Returns { alerts, spread, all }: top-level alerts (folded children inside their parent),
 * the fire spread estimate for the map, and a flat list for lookups.
 */
export function computeAlerts({
  devices,
  gateways = [],
  sensors = [],
  unregistered = [],
  now,
  rules,
  silentAfter = 15,
  hotspots = [],
  incidents = [],
  danger = null,
  meshes = [],
  widerOutage = false,
}) {
  const alerts = [];
  const position = new Map();
  for (const s of sensors) if (s.position) position.set(s.device, s.position);
  const gatewayOf = new Map();
  for (const g of gateways) for (const id of g.sensors ?? []) gatewayOf.set(id, g);
  const escalate = rules.escalateOnDangerDays && danger?.escalate;

  // Neighbours within the radius, nearest first.
  const neighbours = new Map();
  for (const [id, p] of position) {
    const near = [];
    for (const [other, q] of position) {
      if (other === id) continue;
      const d = distanceM(p, q);
      if (d <= rules.neighbourRadius) near.push({ id: other, distance: d });
    }
    neighbours.set(id, near.sort((a, b) => a.distance - b.distance));
  }

  // Per-device episodes.
  const eps = new Map();
  for (const d of devices) {
    eps.set(d.id, {
      over: fireEpisodes(d.rows),
      rise: riseEpisodes(d.rows, rules),
      silent: silentEpisodes(d.rows, now, silentAfter),
    });
  }
  const hotNear = (id, from, to) => {
    const out = [];
    for (const n of neighbours.get(id) ?? []) {
      const e = eps.get(n.id);
      if (!e) continue;
      const overlaps = (x) => x.start <= to && (x.end ?? now) >= from;
      if (e.over.some(overlaps)) out.push({ ...n, why: "in fire alert" });
      else if (e.rise.some(overlaps)) out.push({ ...n, why: "rising fast" });
    }
    return out;
  };
  const spotsNear = (p, from) =>
    p
      ? hotspots
          .filter((h) => h.time >= from && distanceM(p, h.position) <= HOTSPOT_CORROBORATE_M)
          .map((h) => ({ ...h, distance: distanceM(p, h.position), bearing: bearingDeg(p, h.position) }))
      : [];
  const spotText = (h) =>
    `Satellite hotspot ${fmtMetres(h.distance)} ${compass(h.bearing)}, ${fmtClock(h.time)} (${[h.satellite, h.sensor].filter(Boolean).join(" ")})`;

  function scoreAlert(d, ep, kind) {
    const p = position.get(d.id) ?? null;
    const hot = hotNear(d.id, ep.start - CORROBORATE_WINDOW_S, ep.end ?? now);
    const spots = spotsNear(p, ep.start - HOTSPOT_CORROBORATE_AGE_S);
    const corroborated = 1 + hot.length >= rules.corroborateMin || spots.length > 0;
    let severity = corroborated ? "critical" : "warning";
    const evidence = [
      ...hot.map((h) => `${h.id} ${h.why}, ${fmtMetres(h.distance)} away`),
      ...spots.slice(0, 2).map(spotText),
    ];
    if (!corroborated) evidence.push(`No neighbour within ${fmtMetres(rules.neighbourRadius)} agrees yet`);
    if (severity === "warning" && escalate) {
      severity = "critical";
      evidence.push(`Raised a level: ${dangerText(danger)}`);
    }
    const tail = ep.end
      ? kind === "fire-alert"
        ? `; cleared at ${fmtTime(ep.end)}`
        : `; eased off at ${fmtTime(ep.end)}`
      : d.silent
        ? `; no data since ${fmtTime(d.lastSeen)}`
        : `; now ${d.score}`;
    const detail =
      kind === "fire-alert"
        ? `${d.id} raised a fire alert at ${fmtTime(ep.start)}, air quality peak ${ep.peak}${tail}.`
        : `${d.id} rose ${ep.peakRise} in a minute, from ${ep.from} to ${ep.peak}, starting ${fmtTime(ep.start)}${tail}.`;
    return make({
      kind,
      severity,
      subject: d.id,
      subjectKind: "sensor",
      title: kind === "fire-alert" ? "Fire alert" : "Rapid rise",
      detail,
      start: ep.start,
      end: ep.end,
      peak: ep.peak,
      corroborated,
      evidence,
      related: [d.id, ...hot.map((h) => h.id)],
      position: p,
      gateway: gatewayOf.get(d.id)?.device ?? null,
    });
  }

  // Fire and rise alerts, then silences (which look at what was hot around them).
  const scoreAlerts = new Map(); // device -> its fire-alert and rapid-rise alerts
  for (const d of devices) {
    const e = eps.get(d.id);
    const mine = [...e.over.map((ep) => scoreAlert(d, ep, "fire-alert")), ...e.rise.map((ep) => scoreAlert(d, ep, "rapid-rise"))];
    scoreAlerts.set(d.id, mine);
    alerts.push(...mine);
  }

  const folded = new Set();
  const silentAlerts = new Map(); // device -> its silence alerts
  for (const d of devices) {
    const e = eps.get(d.id);
    const p = position.get(d.id) ?? null;
    for (const ep of e.silent) {
      const last = d.rows[ep.lastIndex];
      const rise = riseAt(d.rows, ep.lastIndex);
      const wasOver = e.over.some((o) => o.start <= last.t && (o.end ?? Infinity) > last.t);
      const hot = hotNear(d.id, last.t - CORROBORATE_WINDOW_S, ep.start);
      const reasons = [];
      if (wasOver) reasons.push(`in fire alert when it went quiet, air quality ${last.score}`);
      if (rise !== null && rise >= rules.riseRate * 0.6) reasons.push(`air quality rising ${rise > 0 ? "+" : ""}${rise} in its last minute`);
      for (const h of hot) reasons.push(`${h.id} ${h.why} ${fmtMetres(h.distance)} away`);
      // A burnt sensor stays dead; one that skipped a heartbeat or rebooted is back in seconds.
      // So silence becomes possible fire damage only once it has lasted a minute.
      const damage = reasons.length > 0 && (ep.end ?? now) - last.t >= FIRE_DAMAGE_AFTER_S;
      // Rising fast, raising a fire alert, then going quiet is one story: while the sensor stays
      // quiet, its alerts from the run-up (and any still open, which can't clear without data)
      // go inside the silence alert.
      const inside =
        damage && ep.end === null
          ? (scoreAlerts.get(d.id) ?? []).filter(
              (s) => s.start <= last.t && (s.end === null || s.start >= last.t - CLUSTER_WINDOW_S)
            )
          : [];
      for (const s of inside) folded.add(s.id);
      const a = make({
        kind: damage ? "fire-damage" : "silent",
        idKind: "silence",
        severity: damage ? "critical" : "warning",
        subject: d.id,
        subjectKind: "sensor",
        title: damage ? "Went quiet while readings were high" : "Sensor silent",
        detail: damage
          ? `${d.id} stopped reporting at ${fmtTime(last.t)} (${reasons[0]}). It may have been damaged by fire.`
          : `${d.id} stopped reporting at ${fmtTime(last.t)}, last air quality ${last.score}.`,
        start: ep.start,
        end: ep.end,
        evidence: damage ? reasons.slice(1).map(capitalise) : [],
        related: [d.id, ...hot.map((h) => h.id)],
        position: p,
        gateway: gatewayOf.get(d.id)?.device ?? null,
        lastSeen: last.t,
        children: inside,
      });
      alerts.push(a);
      if (!silentAlerts.has(d.id)) silentAlerts.set(d.id, []);
      silentAlerts.get(d.id).push(a);
    }
  }

  // Registered sensors that haven't reported at all since the history began.
  const historyStart = devices.length ? Math.min(...devices.map((d) => d.rows[0].t)) : null;
  if (historyStart !== null && now - historyStart > silentAfter) {
    const heard = new Set(devices.map((d) => d.id));
    for (const g of gateways) {
      for (const id of g.sensors ?? []) {
        if (heard.has(id)) continue;
        alerts.push(
          make({
            kind: "never-heard",
            severity: "warning",
            subject: id,
            subjectKind: "sensor",
            title: "Never reported",
            detail: `${id} is registered to ${g.device} but hasn't sent a heartbeat since the history began at ${fmtTime(historyStart)}.`,
            start: historyStart + silentAfter,
            related: [id],
            position: position.get(id) ?? g.position ?? null,
            gateway: g.device,
          })
        );
      }
    }
  }

  // A gateway whose heard sensors are all quiet at once. While it lasts, the backend's mesh
  // state (GET /meshes) says whether the gateway itself is up: if it is, the trouble is the
  // area, not the link.
  const intervalsOf = (id) => (eps.get(id)?.silent ?? []).map((s) => [s.start, s.end ?? Infinity]);
  const meshOf = new Map(meshes.map((m) => [m.gateway.id, m]));
  const gatewayAlerts = [];
  for (const g of gateways) {
    const members = (g.sensors ?? []).filter((id) => eps.has(id));
    const mesh = meshOf.get(g.device);
    if (members.length < 2) {
      // Too few sensors to read a cluster from their silence (a one-sensor mesh, or sensors that
      // never reported), but the backend can still say the gateway is down. Its sensors' own
      // alerts, never reported or silent now, go inside.
      if (mesh?.classification === "mesh-outage" && mesh.gateway.lastSeen) {
        const mine = new Set(g.sensors ?? []);
        const inside = [
          ...alerts.filter((a) => a.kind === "never-heard" && a.gateway === g.device),
          ...members.flatMap((id) => (silentAlerts.get(id) ?? []).filter((a) => a.end === null && mine.has(a.subject))),
        ];
        for (const c of inside) folded.add(c.id);
        const damage = inside.some((c) => c.kind === "fire-damage");
        const a = make({
          kind: "gateway-dark",
          severity: damage ? "critical" : "warning",
          subject: g.device,
          subjectKind: "gateway",
          title: `${g.device} is down`,
          detail: `${g.device} (${mesh.suburb ?? g.site ?? g.device}) was last heard at ${fmtTime(mesh.gateway.lastSeen)}, so none of its sensors can be heard. ${
            damage
              ? "Readings were high before it went quiet: the area may have been damaged by fire."
              : "That's the link, not the sensors: they may be fine."
          }`,
          start: mesh.gateway.lastSeen,
          related: [g.device, ...(g.sensors ?? [])],
          position: g.position ?? null,
          gateway: g.device,
          children: inside,
        });
        gatewayAlerts.push(a);
        alerts.push(a);
      }
      continue;
    }
    let common = intervalsOf(members[0]);
    for (const id of members.slice(1)) common = intersectIntervals(common, intervalsOf(id));
    for (const [s, e] of common) {
      const at = (id) => (silentAlerts.get(id) ?? []).find((a) => a.start <= s && (a.end ?? Infinity) >= s);
      const quiet = members.map(at).filter(Boolean);
      const children = quiet.filter((a) => a.start >= s - CLUSTER_WINDOW_S);
      const damage = quiet.some((a) => a.kind === "fire-damage");
      const evidence = quiet.map((a) => `${a.subject} last heard ${fmtTime(a.lastSeen)}`);
      if (g.status === "unavailable" && g.checkedAt >= s - 60) {
        evidence.push(`The network couldn't locate its SIM at ${fmtTime(g.checkedAt)}${g.error?.code ? ` (${g.error.code.split(".").pop()})` : ""}`);
      }
      // The backend's view holds for the spell that's still going on, not for past ones.
      const state = e === Infinity ? mesh?.classification : null;
      const where = mesh?.suburb ?? g.site ?? g.device;
      const why =
        state === "mesh-outage"
          ? damage
            ? `Readings were high before it went quiet, and ${g.device} is down too: the area may have been damaged by fire.`
            : `${g.device} itself is down, so this is the link, not the sensors: they may be fine.`
          : state === "sensors-lost"
            ? damage
              ? `${g.device} is still up, so the sensors themselves went quiet after high readings: they may have been damaged by fire.`
              : `${g.device} is still up, so the trouble is in the area, not the link.`
            : damage
              ? "Readings were high before it went quiet: the cluster may have been damaged by fire."
              : "The gateway or its uplink may be down.";
      const a = make({
        kind: "gateway-dark",
        severity: damage ? "critical" : "warning",
        subject: g.device,
        subjectKind: "gateway",
        title: damage
          ? "Cluster went dark while readings were high"
          : state === "mesh-outage"
            ? `${g.device} is down`
            : `Every sensor ${state === "sensors-lost" ? `in ${where}` : `behind ${g.device}`} is silent`,
        detail: `${listNames(members)} (${where}) all stopped reporting by ${fmtTime(s)}. ${why}`,
        start: s,
        end: e === Infinity ? null : e,
        evidence,
        related: [g.device, ...members],
        position: g.position ?? null,
        gateway: g.device,
        children,
      });
      for (const c of children) folded.add(c.id);
      gatewayAlerts.push(a);
      alerts.push(a);
    }
  }

  // Every device quiet at once: more likely the pipeline than the field.
  const heardIds = devices.map((d) => d.id);
  if (heardIds.length >= 2) {
    let common = intervalsOf(heardIds[0]);
    for (const id of heardIds.slice(1)) common = intersectIntervals(common, intervalsOf(id));
    for (const [s, e] of common) {
      const near = (a) => a.start >= s - GROUP_WINDOW_S && a.start <= s && (a.end ?? Infinity) >= s;
      const children = [
        ...gatewayAlerts.filter(near),
        ...[...silentAlerts.values()].flat().filter((a) => near(a) && !folded.has(a.id)),
      ];
      for (const c of children) folded.add(c.id);
      alerts.push(
        make({
          kind: "feed-stalled",
          severity: "critical",
          subject: "all-devices",
          subjectKind: "fleet",
          title: "No heartbeats from any device",
          detail: `Nothing has arrived since ${fmtTime(s - silentAfter)}. Either every device lost contact at once, or the backend stopped receiving from the broker: check the backend's log.`,
          start: s,
          end: e === Infinity ? null : e,
          related: heardIds,
          children,
        })
      );
    }
  }

  // Several gateways down at once, as the backend sees it, points at the network rather than
  // the field. Not while every device is quiet: that's the stalled feed above.
  const stalledNow = alerts.some((a) => a.kind === "feed-stalled" && a.end === null);
  const down = meshes.filter((m) => m.classification === "mesh-outage" && m.gateway.lastSeen);
  if (widerOutage && down.length > 1 && !stalledNow) {
    const ids = new Set(down.map((m) => m.gateway.id));
    const children = gatewayAlerts.filter((a) => ids.has(a.subject) && a.end === null && !folded.has(a.id));
    for (const c of children) folded.add(c.id);
    alerts.push(
      make({
        kind: "wider-outage",
        severity: children.some((c) => c.severity === "critical") ? "critical" : "warning",
        subject: "network",
        subjectKind: "fleet",
        title: `Wider outage: ${down.length} locations cut off`,
        detail: `${listNames(down.map((m) => m.gateway.id))} are down at once. Several meshes failing together points at the network rather than the field: check the Outages page for these locations.`,
        start: Math.min(...down.map((m) => m.gateway.lastSeen)),
        evidence: down.map((m) => `${m.label ?? m.suburb}: ${m.gateway.id} last heard ${fmtTime(m.gateway.lastSeen)}`),
        related: [...ids],
        children,
      })
    );
  }

  // Data quality.
  for (const d of devices) {
    const p = position.get(d.id) ?? null;
    // A sensor pinned high during its own fire alert is maxed out, not stuck: that's for the
    // fire alerts.
    const fires = eps.get(d.id).over;
    const duringFire = (x) => fires.some((o) => o.start <= (x.end ?? now) && (o.end ?? now) >= x.start);
    for (const ep of stuckEpisodes(d.rows, rules.stuckReadings).filter((x) => !duringFire(x))) {
      alerts.push(
        make({
          kind: "stuck",
          severity: "info",
          subject: d.id,
          subjectKind: "sensor",
          title: "Stuck reading",
          detail: `${d.id} reported the same air quality, ${ep.value}, ${ep.count} times in a row from ${fmtTime(ep.start)}. The sensor may be stuck.`,
          start: ep.start,
          end: ep.end,
          related: [d.id],
          position: p,
        })
      );
    }
    for (const ep of spikeEpisodes(d.rows, now, rules.spikeJump)) {
      alerts.push(
        make({
          kind: "noisy",
          severity: "info",
          subject: d.id,
          subjectKind: "sensor",
          title: "Noisy readings",
          detail: `${d.id} had ${ep.count} one-reading spikes of ${rules.spikeJump} or more from ${fmtTime(ep.start)}, each straight back to where it was. Check the sensor.`,
          start: ep.start,
          end: ep.end,
          related: [d.id],
          position: p,
        })
      );
    }
    for (const ep of duplicateEpisodes(d.rows, now, rules.duplicateGap)) {
      alerts.push(
        make({
          kind: "duplicate",
          severity: "warning",
          subject: d.id,
          subjectKind: "sensor",
          title: "Duplicate heartbeats",
          detail: `${d.id} sent ${ep.count + 1} heartbeats less than ${rules.duplicateGap} s apart from ${fmtTime(ep.start)}. Another client may be publishing under its name.`,
          start: ep.start,
          end: ep.end,
          related: [d.id],
          position: p,
        })
      );
    }
  }

  for (const u of unregistered) {
    alerts.push(
      make({
        kind: "unregistered",
        severity: "warning",
        subject: u.id,
        subjectKind: "device",
        title: "Unregistered device publishing",
        detail: `${u.id} sent ${u.count} heartbeat${u.count === 1 ? "" : "s"} (peak ${u.peak}) but isn't in the gateway registry. Its readings are ignored; it may be misconfigured or spoofed.`,
        start: u.first,
        end: now - u.lastSeen > UNREGISTERED_QUIET_S ? u.lastSeen + UNREGISTERED_QUIET_S : null,
      })
    );
  }

  // Outside data, measured against each cluster: a gateway and its sensors.
  const clusters = gateways
    .filter((g) => g.position)
    .map((g) => ({
      gateway: g.device,
      site: g.site ?? g.device,
      points: [g.position, ...(g.sensors ?? []).map((id) => position.get(id)).filter(Boolean)],
      position: g.position,
    }));
  const meshPoints = clusters.flatMap((c) => c.points);
  const nearestCluster = (p) => {
    let best = null;
    for (const c of clusters) {
      for (const q of c.points) {
        const d = distanceM(q, p);
        if (!best || d < best.distance) best = { cluster: c, distance: d };
      }
    }
    return best;
  };

  // Each recent hotspot counts once, against the cluster it's closest to.
  const recent = hotspots
    .filter((h) => h.time >= now - rules.hotspotMaxAgeH * 3600)
    .map((h) => ({ ...h, nearest: nearestCluster(h.position) }))
    .filter((h) => h.nearest && h.nearest.distance <= rules.hotspotRadiusKm * 1000);
  for (const c of clusters) {
    const near = recent
      .filter((h) => h.nearest.cluster === c)
      .map((h) => ({ ...h, distance: h.nearest.distance }))
      .sort((a, b) => a.distance - b.distance);
    if (!near.length) continue;
    const first = near.reduce((m, h) => (h.time < m.time ? h : m), near[0]);
    const closest = near[0];
    alerts.push(
      make({
        kind: "hotspot",
        severity: "warning",
        subject: c.gateway,
        subjectKind: "external",
        title: `Satellite hotspot${near.length === 1 ? "" : "s"} near ${c.site}`,
        detail: `${near.length} detection${near.length === 1 ? "" : "s"} within ${rules.hotspotRadiusKm} km; nearest ${fmtMetres(closest.distance)} ${compass(
          bearingDeg(c.position, closest.position)
        )} of ${c.gateway} at ${fmtTime(closest.time)}.`,
        start: first.time,
        evidence: near.slice(0, 3).map(
          (h) =>
            `${fmtClock(h.time)} · ${fmtMetres(h.distance)} · ${[h.satellite, h.sensor].filter(Boolean).join(" ")}${
              h.confidence !== null ? ` · ${h.confidence}% confidence` : ""
            }${h.accuracy ? ` · ${h.accuracy}` : ""}`
        ),
        related: [c.gateway],
        position: closest.position,
        gateway: c.gateway,
        hotspots: near.map((h) => h.id),
      })
    );
  }

  if (meshPoints.length) {
    for (const item of incidents) {
      // The id comes from the start time, so an item without one would change id every poll.
      if (!item.fire || item.kind === "burn-area" || (item.created ?? item.updated) === null) continue;
      const distance = Math.min(...meshPoints.map((p) => distanceToGeometry(p, item.geometry)));
      if (distance > rules.incidentRadiusKm * 1000) continue;
      const nearest = nearestCluster(item.anchor);
      const severity =
        item.kind === "warning"
          ? { emergency: "critical", "watch-act": "warning" }[item.level] ?? "info"
          : item.kind === "incident" && item.landscapeFire
            ? "warning"
            : "info";
      const what =
        item.kind === "warning"
          ? `${item.category}${item.subcategory ? `: ${item.subcategory}` : ""}`
          : item.kind === "planned-burn"
            ? "Planned burn"
            : item.subcategory ?? item.category ?? "Fire";
      alerts.push(
        make({
          kind: "incident",
          severity,
          subject: item.id,
          subjectKind: "external",
          title: `${what} ${distance === 0 ? "over the mesh" : `${fmtMetres(distance)} away`}`,
          detail: [item.title !== item.category ? item.title : null, item.location, item.status, item.size]
            .filter(Boolean)
            .join(" · ") + (nearest ? `. Nearest cluster: ${nearest.cluster.site}.` : "."),
          start: item.created ?? item.updated,
          evidence: [item.action ? `Advice: ${item.action}` : null, item.kind === "planned-burn" ? "Expect smoke on nearby sensors" : null].filter(Boolean),
          position: item.anchor,
          url: item.url,
          gateway: nearest?.cluster.gateway ?? null,
        })
      );
    }
  }

  if (danger && (danger.extreme || danger.ban)) {
    alerts.push(
      make({
        kind: "fire-danger",
        severity: danger.catastrophic ? "critical" : "warning",
        subject: danger.district.replace(/\s+/g, "-").toLowerCase(),
        subjectKind: "external",
        title: danger.extreme ? dangerText(danger) : `Total fire ban in ${danger.district} today`,
        detail: `Fire danger rating ${danger.rating ?? "unknown"}${danger.ban ? ", total fire ban in force" : ""}.${
          rules.escalateOnDangerDays ? " Sensor alerts are raised a level today." : ""
        }`,
        start: danger.dayStart ?? Math.floor(now / 86400) * 86400,
      })
    );
  }

  // Fire spread, from the first time each sensor raised a fire alert in the window.
  const arrivals = [];
  for (const d of devices) {
    const p = position.get(d.id);
    const first = eps.get(d.id).over.find((ep) => ep.start >= now - rules.spreadWindowMin * 60);
    if (p && first) arrivals.push({ device: d.id, position: p, t: first.start });
  }
  const spread = estimateSpread(arrivals);
  if (spread.ok) {
    const tripped = new Set(spread.devices);
    spread.projections = clusters
      .filter((c) => !gateways.find((g) => g.device === c.gateway)?.sensors?.some((id) => tripped.has(id)))
      .map((c) => ({ gateway: c.gateway, site: c.site, position: c.position, t: spread.predict(c.position) }))
      .filter((x) => x.t > now && x.t - now <= PROJECTION_HORIZON_S)
      .sort((a, b) => a.t - b.t);
    alerts.push(
      make({
        kind: "spread",
        severity: "warning",
        subject: "front",
        subjectKind: "fleet",
        title: `Fire front moving ${spread.compass} at ${spread.kmh.toFixed(1)} km/h`,
        detail: `From the fire alerts of ${spread.n} sensors between ${fmtTime(spread.first)} and ${fmtTime(spread.last)} (fit R² ${spread.r2.toFixed(2)}).`,
        start: spread.first,
        evidence: [
          ...spread.projections.map((x) => `Projected to reach ${x.site} around ${fmtClock(x.t)}, in ${fmtAge(x.t - now)}`),
          "A straight-line projection from trip times: wind and terrain will change it",
        ],
        related: spread.devices,
        position: spread.origin,
      })
    );
  }

  const top = alerts.filter((a) => !folded.has(a.id));
  top.sort((a, b) => severityRank(a.severity) - severityRank(b.severity) || b.start - a.start);
  return { alerts: top, all: alerts, spread };
}

/** Human time since an alert started, or how long it lasted. */
export function alertDuration(alert, now) {
  return fmtAge(Math.max(0, (alert.end ?? now) - alert.start));
}
