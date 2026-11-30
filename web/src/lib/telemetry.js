// Turns the backend's raw heartbeat log into what the overview shows.
// Every figure on screen is derived here from the rows, never typed separately.

export const SILENT_AFTER_S = 15; // matches backend MISSED_AFTER (backend/logic.py)
export const WINDOW_S = 300; // chart window: last 5 minutes

/** Round axis steps covering [min, max]. */
export function niceRange(min, max, ticks = 4) {
  const raw = Math.max(1, max - min) / ticks;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const values = [];
  for (let v = lo; v <= hi + 1e-9; v += step) values.push(Math.round(v * 100) / 100);
  return { lo, hi, values };
}

/**
 * "device-548bf98489-wl9lc" -> "wl9lc": the part that differs between pods.
 * Stable StatefulSet names ("device-2") are already short and stay whole.
 */
export function shortId(id) {
  if (/^[a-z]+-\d+$/.test(String(id))) return String(id);
  const parts = String(id).split("-");
  return parts[parts.length - 1] || id;
}

/**
 * One raw log row -> { device, t, score, fire }, or null when it isn't a heartbeat. score is
 * the heartbeat's airQuality; fire is its fireAlertStatus (2 = smoke or fire).
 */
export function parseRow(row) {
  let score = NaN;
  let fire = false;
  try {
    const hb = JSON.parse(row.payload);
    score = Number(hb.airQuality);
    fire = hb.fireAlertStatus === 2;
  } catch {
    /* not a heartbeat payload */
  }
  if (!Number.isFinite(score) || !Number.isFinite(row?.timestamp) || typeof row.device !== "string") return null;
  return { device: row.device, t: row.timestamp, score, fire };
}

/** Raw log rows -> [{ device, t, score, fire }] sorted by time. Malformed payloads are skipped. */
export function parseLogs(raw) {
  const out = [];
  for (const row of raw ?? []) {
    const r = parseRow(row);
    if (r) out.push(r);
  }
  return out.sort((a, b) => a.t - b.t);
}

const rowKey = (row) => (row ? `${row.device}@${row.timestamp}` : null);

/**
 * parseLogs for an append-only log: parses only the rows added since `prev`, so a poll
 * costs the new rows rather than the whole history. Starts over when the log shrank or
 * its first row changed (the backend restarted). Returns `prev` itself when nothing changed.
 */
export function appendLogs(prev, raw) {
  const rows = raw ?? [];
  const first = rowKey(rows[0]);
  const fresh = !prev || rows.length < prev.count || first !== prev.first;
  if (!fresh && rows.length === prev.count) return prev;

  const base = fresh ? [] : prev.readings;
  const added = [];
  for (let i = fresh ? 0 : prev.count; i < rows.length; i++) {
    const r = parseRow(rows[i]);
    if (r) added.push(r);
  }
  const readings = base.concat(added);
  // The backend stamps rows as they arrive, so they come in time order; sort only if not.
  for (let i = Math.max(1, base.length); i < readings.length; i++) {
    if (readings[i].t < readings[i - 1].t) {
      readings.sort((a, b) => a.t - b.t);
      break;
    }
  }
  return { count: rows.length, first, readings };
}

/** Largest value without spreading: Math.max(...values) throws past ~125k values. */
export function maxOf(values, init = -Infinity) {
  let m = init;
  for (const v of values) if (v > m) m = v;
  return m;
}

/** Index of the first row with r.t >= t (rows sorted by time); rows.length if none. */
export function lowerBound(rows, t) {
  let lo = 0;
  let hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (rows[mid].t < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Index of the first row with r.t > t (rows sorted by time); rows.length if none. */
export function upperBound(rows, t) {
  let lo = 0;
  let hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (rows[mid].t <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Last reading at or before time t (rows sorted by time). */
export function readingAt(rows, t) {
  return rows[upperBound(rows, t) - 1] ?? null;
}

/**
 * Per-device state at `now`. `silentAfter` is how long without a heartbeat before a
 * device counts as silent. `alerts` are the reporting devices whose last heartbeat carried
 * the sensor's own fire alert.
 */
export function summarize(readings, now, { silentAfter = SILENT_AFTER_S } = {}) {
  const byDevice = new Map();
  for (const r of readings) {
    if (!byDevice.has(r.device)) byDevice.set(r.device, []);
    byDevice.get(r.device).push(r);
  }

  const devices = [...byDevice].map(([id, rows]) => {
    const last = rows[rows.length - 1];
    const ref = readingAt(rows, last.t - 60);
    const age = Math.max(0, now - last.t);
    return {
      id,
      short: shortId(id),
      rows,
      score: last.score,
      fire: last.fire,
      lastSeen: last.t,
      age,
      change: ref ? last.score - ref.score : null, // vs 1 min before its last reading
      silent: age > silentAfter,
    };
  });

  // Reporting first, worst air first; silent devices after, most recent first.
  devices.sort((a, b) =>
    a.silent !== b.silent ? (a.silent ? 1 : -1) : a.silent ? b.lastSeen - a.lastSeen : b.score - a.score
  );

  const live = devices.filter((d) => !d.silent);
  const silent = devices.filter((d) => d.silent);
  const highest = live[0] ?? null;
  const lastMinute = readings.length - upperBound(readings, now - 60);
  const alerts = live.filter((d) => d.fire);
  const newest = readings.length ? readings[readings.length - 1].t : null;

  return { devices, live, silent, highest, lastMinute, alerts, newest };
}

/** Median gap between one device's consecutive heartbeats: the interval devices actually use. */
export function heartbeatInterval(devices) {
  const gaps = [];
  for (const d of devices) {
    for (let i = Math.max(1, d.rows.length - 12); i < d.rows.length; i++) gaps.push(d.rows[i].t - d.rows[i - 1].t);
  }
  if (!gaps.length) return null;
  gaps.sort((a, b) => a - b);
  return gaps[gaps.length >> 1];
}

/** Round, even axis steps with the top tick above the maximum. */
export function niceScale(max, ticks = 4) {
  const raw = Math.max(1, max) / ticks;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  let top = Math.ceil(max / step) * step;
  if (top <= max) top += step;
  const values = [];
  for (let v = 0; v <= top + 1e-9; v += step) values.push(v);
  return { top, values };
}

export const fmtTime = (t) =>
  new Date(t * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });

export const fmtClock = (t) =>
  new Date(t * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });

export function fmtAge(s) {
  s = Math.round(s); // rounding first: 1559.7 s is "26 m 00 s", not "25 m 60 s"
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} m ${String(s % 60).padStart(2, "0")} s`;
  return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} m`;
}

export function fmtSpan(s) {
  s = Math.round(s);
  if (s < 60) return `${s} s`;
  if (s < 3600) return s % 60 ? `${Math.floor(s / 60)} m ${s % 60} s` : `${s / 60} m`;
  const m = Math.floor((s % 3600) / 60);
  return m ? `${Math.floor(s / 3600)} h ${m} m` : `${Math.floor(s / 3600)} h`;
}

/** Words for a title: "5 minutes", "45 seconds", "1 hour 20 minutes". */
export function fmtSpanWords(s) {
  s = Math.round(s);
  const unit = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  if (s < 60) return unit(s, "second");
  if (s < 3600) {
    const m = Math.floor(s / 60);
    return s % 60 >= 5 ? `${unit(m, "minute")} ${unit(s % 60, "second")}` : unit(m, "minute");
  }
  const m = Math.floor((s % 3600) / 60);
  return m ? `${unit(Math.floor(s / 3600), "hour")} ${unit(m, "minute")}` : unit(Math.floor(s / 3600), "hour");
}

const TICK_STEPS = [5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600];

/** Time-axis labels on one round step, at most maxLabels of them. */
export function timeTicks(start, end, maxLabels) {
  const span = end - start;
  const step = TICK_STEPS.find((s) => span / s <= maxLabels) ?? TICK_STEPS.at(-1);
  const ticks = [];
  for (let t = Math.ceil(start / step) * step; t <= end; t += step) ticks.push(t);
  return { step, ticks };
}

/** Rows inside [start, end] plus one either side, so lines run to the plot's edges. */
export function sliceRows(rows, start, end) {
  const i = lowerBound(rows, start);
  if (i === rows.length) return rows.length ? [rows.at(-1)] : [];
  const j = upperBound(rows, end);
  return rows.slice(Math.max(0, i - 1), Math.min(rows.length, j + 1));
}

/**
 * At most the lowest and highest reading per bucket (in time order), plus the first and
 * last row, so a path over hours of history stays a few points per pixel.
 */
export function decimate(rows, start, end, buckets) {
  buckets = Math.max(1, Math.floor(buckets));
  if (rows.length <= Math.max(4, buckets * 2)) return rows;
  const span = Math.max(1e-9, end - start);
  const out = [rows[0]];
  let bucket = null;
  let lo = null;
  let hi = null;
  const flush = () => {
    if (!lo) return;
    if (lo === hi) out.push(lo);
    else if (lo.t <= hi.t) out.push(lo, hi);
    else out.push(hi, lo);
  };
  for (let i = 1; i < rows.length - 1; i++) {
    const r = rows[i];
    const k = Math.min(buckets - 1, Math.max(0, Math.floor(((r.t - start) / span) * buckets)));
    if (k !== bucket) {
      flush();
      bucket = k;
      lo = hi = r;
    } else {
      if (r.score < lo.score) lo = r;
      if (r.score > hi.score) hi = r;
    }
  }
  flush();
  out.push(rows[rows.length - 1]);
  return out;
}

/**
 * SVG path through the readings. A gap longer than `gap` seconds lifts the pen, so a
 * silent spell shows as a break in the line rather than a straight bridge across it.
 */
export function linePath(pts, x, y, gap = SILENT_AFTER_S) {
  let d = "";
  let prev = null;
  for (const p of pts) {
    d += `${!prev || p.t - prev.t > gap ? "M" : "L"}${x(p.t).toFixed(1)},${y(p.score).toFixed(1)}`;
    prev = p;
  }
  return d;
}

/** The reading nearest to t, if one lies within tolerance seconds. */
export function readingNear(rows, t, tolerance) {
  const i = lowerBound(rows, t);
  let best = null;
  for (const r of [rows[i - 1], rows[i]]) {
    if (r && Math.abs(r.t - t) <= tolerance && (!best || Math.abs(r.t - t) < Math.abs(best.t - t))) best = r;
  }
  return best;
}

export function fmtChange(c) {
  if (c === null) return null;
  const r = Math.round(c * 10) / 10;
  return r === 0 ? "0" : `${r > 0 ? "+" : "−"}${Math.abs(r)}`;
}
