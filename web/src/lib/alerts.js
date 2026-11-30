// Alerts derived from the heartbeat history and the mesh: its layout and the backend's view of it.
//
// Everything here is a pure function of its inputs: the same history always yields the
// same alerts with the same ids, so who acknowledged or resolved an alert (stored against
// its id) survives the recomputation that happens on every poll.

import { distanceM, fmtMetres } from "./geo.js";
import { fmtAge, fmtTime, readingAt } from "./telemetry.js";

export const SEVERITIES = ["critical", "warning", "info"];
export const severityRank = (s) => SEVERITIES.indexOf(s);

const GROUP_WINDOW_S = 30; // devices going quiet this close to a feed outage belong to it
const CLUSTER_WINDOW_S = 900; // sensors failing in the 15 min before their cluster went dark belong to it (a front takes minutes to cross one)
const CORROBORATE_WINDOW_S = 300; // a neighbour counts if it was hot within 5 min of this alert
const FIRE_DAMAGE_AFTER_S = 60; // quiet this long (from the last reading) before silence counts as possible fire damage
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

const listNames = (ids) => (ids.length <= 1 ? ids.join("") : `${ids.slice(0, -1).join(", ")} and ${ids.at(-1)}`);

/** Sentence case, except for lines that start with a device or gateway name. */
const capitalise = (s) => (/^[a-z]+-\d/.test(s) ? s : s.charAt(0).toUpperCase() + s.slice(1));

/**
 * Every alert at `now`.
 *  devices      summarize(...).devices: registered devices with their rows
 *  gateways     gateway entries from /locations (sensors, position, site, status)
 *  sensors      sensor entries from /locations (position, gateway, site)
 *  unregistered devices publishing that the registry doesn't know
 *  meshes       GET /meshes: each mesh's classification and its gateway's state
 * Returns { alerts, all }: top-level alerts (folded children inside their parent) and a
 * flat list for lookups.
 */
export function computeAlerts({
  devices,
  gateways = [],
  sensors = [],
  unregistered = [],
  now,
  rules,
  silentAfter = 15,
  meshes = [],
  widerOutage = false,
}) {
  const alerts = [];
  const position = new Map();
  for (const s of sensors) if (s.position) position.set(s.device, s.position);
  const gatewayOf = new Map();
  for (const g of gateways) for (const id of g.sensors ?? []) gatewayOf.set(id, g);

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
  function scoreAlert(d, ep, kind) {
    const p = position.get(d.id) ?? null;
    const hot = hotNear(d.id, ep.start - CORROBORATE_WINDOW_S, ep.end ?? now);
    const corroborated = 1 + hot.length >= rules.corroborateMin;
    const severity = corroborated ? "critical" : "warning";
    const evidence = hot.map((h) => `${h.id} ${h.why}, ${fmtMetres(h.distance)} away`);
    if (!corroborated) evidence.push(`No neighbour within ${fmtMetres(rules.neighbourRadius)} agrees yet`);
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

  const top = alerts.filter((a) => !folded.has(a.id));
  top.sort((a, b) => severityRank(a.severity) - severityRank(b.severity) || b.start - a.start);
  return { alerts: top, all: alerts };
}

/** Human time since an alert started, or how long it lasted. */
export function alertDuration(alert, now) {
  return fmtAge(Math.max(0, (alert.end ?? now) - alert.start));
}
