import { Fragment, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import HeartbeatLog from "../components/HeartbeatLog";
import LocationPanel from "../components/LocationPanel";
import useLocations from "../components/useLocations";
import useMeshes from "../components/useMeshes";
import useFire from "../components/useFire";
import RiskChart from "../components/RiskChart";
import TimeSlice, { MIN_SPAN } from "../components/TimeSlice";
import {
  SILENT_AFTER_S,
  WINDOW_S,
  fmtAge,
  fmtChange,
  fmtSpan,
  fmtSpanWords,
  fmtTime,
  parseLogs,
  summarize,
} from "../lib/telemetry";
import { meshState } from "../lib/mesh";

const POLL_MS = 1000;
const DEFAULT_SLICE = { mode: "follow", startAgo: WINDOW_S, endAgo: 0 };

/**
 * The chart's time slice. Unlocked ("follow"), it is stored as seconds before now, so it
 * slides along with the live data. Locked ("fixed"), it is stored as clock times and stays put.
 */
function useSlice(now, from) {
  const [slice, setSlice] = useState(DEFAULT_SLICE);
  const locked = slice.mode === "fixed";

  let start = locked ? slice.start : now - slice.startAgo;
  let end = locked ? slice.end : now - slice.endAgo;
  end = Math.min(end, now);
  start = Math.max(start, from);
  if (end - start < MIN_SPAN) start = Math.max(from, end - MIN_SPAN);
  if (end - start < MIN_SPAN) end = Math.min(now, start + MIN_SPAN);

  const setRange = (s, e) =>
    setSlice((prev) =>
      prev.mode === "fixed" ? { mode: "fixed", start: s, end: e } : { mode: "follow", startAgo: now - s, endAgo: now - e }
    );
  const toggleLock = () =>
    setSlice(locked ? { mode: "follow", startAgo: now - start, endAgo: now - end } : { mode: "fixed", start, end });
  const reset = () => setSlice(DEFAULT_SLICE);

  const isDefault = !locked && slice.endAgo < 1.5 && Math.abs(slice.startAgo - WINDOW_S) < 1.5;
  const following = !locked && slice.endAgo < 1.5;
  return { start, end, locked, setRange, toggleLock, reset, isDefault, following };
}

function LockIcon({ locked }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path
        className="lock-shackle"
        d={locked ? "M8 11V8a4 4 0 0 1 8 0v3" : "M8 11V8a4 4 0 0 1 7.6-1.7"}
        strokeLinecap="round"
      />
    </svg>
  );
}

function useHeartbeats(paused) {
  const [raw, setRaw] = useState(null); // null = first load still pending
  const [error, setError] = useState(false);
  const [lastGood, setLastGood] = useState(null);
  const [now, setNow] = useState(() => Date.now() / 1000);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (paused) return;
    let alive = true;
    const load = () =>
      fetch("/api/logs")
        .then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.json();
        })
        .then((data) => {
          if (!alive) return;
          const t = Date.now() / 1000;
          setRaw(data);
          setError(false);
          setLastGood(t);
          setNow(t);
        })
        .catch(() => {
          if (!alive) return;
          setError(true);
          setNow(Date.now() / 1000);
        });
    load();
    const id = setInterval(load, POLL_MS);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [paused, attempt]);

  return { raw, error, lastGood, now, retry: () => setAttempt((n) => n + 1) };
}

const fmtEta = (min) => (min >= 90 ? `${Math.round(min / 60)} h` : `${min} min`);

/**
 * The fire front, worked out from sensor alerts alone (backend/fire.py): direction,
 * speed, and when it reaches the next locations in its path. Times are real-world
 * equivalents; the demo replay runs faster.
 */
function FireLine({ fire }) {
  if (!fire || fire.status === "none") return null;
  const n = fire.alerts.length;
  if (fire.status !== "tracking") {
    return (
      <p className="fire-line">
        <span className="pill pill-negative">Fire</span>
        {n} {n === 1 ? "sensor has" : "sensors have"} reported smoke. Direction needs alerts from at least {fire.need}{" "}
        spread-out sensors.
      </p>
    );
  }
  const next = fire.ahead.slice(0, 3).map((a) => `${a.suburb} in about ${fmtEta(a.etaRealMinutes)}`);
  return (
    <p className="fire-line">
      <span className="pill pill-negative">Fire</span>
      Front moving {fire.compass} at about {fire.speedKmh} km/h, from {fire.basedOn} sensor alerts.{" "}
      {next.length ? `Next: ${next.join(", ")}.` : "No other location is in its path."}
    </p>
  );
}

function Finding({ summary }) {
  const { live, highest, alerts, devices } = summary;
  if (!devices.length) return "Waiting for the first heartbeat from a device.";
  if (!live.length) return `No device has reported in the last ${SILENT_AFTER_S} s.`;
  if (alerts.length) {
    const d = alerts[0];
    return `${d.short} raised a fire alert, air quality ${d.score}${
      alerts.length > 1 ? `, with ${alerts.length - 1} more alerting` : ""
    }.`;
  }
  const change = fmtChange(highest.change);
  return `No fire alerts from the ${live.length} reporting devices. Worst air is ${highest.short} at ${
    highest.score
  }${change ? `, ${change} on 1 min before` : ""}.`;
}

function Kpis({ summary }) {
  const { live, devices, highest, lastMinute, alerts } = summary;
  return (
    <section className="panel kpis" aria-label="Key figures">
      <div className="kpi kpi-lead">
        <span className="kpi-label">Worst air quality</span>
        <span className="kpi-value num">{highest ? highest.score : <span className="dash">—</span>}</span>
      </div>
      <div className="kpi">
        <span className="kpi-label">Devices reporting</span>
        <span className="kpi-value num">
          {live.length}
          <span className="unit"> / {devices.length}</span>
        </span>
      </div>
      <div className="kpi">
        <span className="kpi-label">Fire alerts</span>
        <span className="kpi-value num">{alerts.length}</span>
      </div>
      <div className="kpi">
        <span className="kpi-label">Heartbeats</span>
        <span className="kpi-value num">{lastMinute}</span>
      </div>
    </section>
  );
}

function DeviceRow({ d, selectedId, onSelect }) {
  return (
    <tr className={`${d.silent ? "is-silent" : ""} ${d.id === selectedId ? "is-selected" : ""}`}>
      <td>
        <button
          type="button"
          className="row-select"
          onClick={() => onSelect(d.id)}
          aria-pressed={d.id === selectedId}
          title={d.id}
        >
          <span className="mono id">{d.short}</span>
          {d.fire && !d.silent && <span className="pill pill-negative">Fire alert</span>}
          {d.silent && <span className="pill pill-neutral">Silent</span>}
        </button>
      </td>
      <td className="num strong">{d.score}</td>
      <td className="num muted">{fmtChange(d.change) ?? "—"}</td>
      <td className="num muted">{fmtAge(d.age)}</td>
    </tr>
  );
}

function ConnectivityEvidence({ gateway, stale }) {
  const event = gateway.lossOfConnectivity;
  const hasField = Object.prototype.hasOwnProperty.call(gateway, "lossOfConnectivity");
  const eventTime = event ? new Date(event.eventTime) : null;
  const timeLabel = eventTime && Number.isFinite(eventTime.getTime())
    ? eventTime.toLocaleString()
    : event?.eventTime ?? "Unknown time";
  return (
    <div className="mesh-connectivity">
      <span className="mesh-connectivity-label">Loss of Connectivity</span>
      {event ? (
        <>
          <span className="pill pill-negative">Event received</span>
          <span className="muted">{event.source === "mock" ? "Simulated Telstra event" : "Unverified source"}</span>
          <span className="mesh-connectivity-detail">
            <span>MSISDN <span className="mono">{event.msisdn}</span></span>
            <span>Reason {event.lossOfConnectReason}: <span className="mono">{event.reason ?? "Unknown"}</span></span>
            <span title={event.eventTime}>Event time: {timeLabel}</span>
          </span>
        </>
      ) : (
        <span className="muted">{hasField ? "No active connectivity loss event received" : "Connectivity evidence unavailable"}</span>
      )}
      {stale && <span className="muted">Last snapshot · may be stale</span>}
    </div>
  );
}

// A mesh is one location (postcode): its sensors and the gateway that carries them.
function MeshHeader({ mesh, stale }) {
  const st = meshState(mesh.classification);
  return (
    <tr className="mesh-row">
      <th colSpan={4} scope="colgroup">
        <span className="mesh-name">{mesh.suburb}</span>
        <span className="mono muted">{mesh.postcode}</span>
        <span className={`pill ${st.pill}`}>{st.label}</span>
        {mesh.gateway.state === "down" && <span className="muted">gateway {mesh.gateway.id} down</span>}
        <Link className="text-action mesh-link" to={`/outages?location=${encodeURIComponent(mesh.label)}`}>
          Outages
        </Link>
        <ConnectivityEvidence gateway={mesh.gateway} stale={stale} />
      </th>
    </tr>
  );
}

function DeviceList({ summary, meshes, selectedId, onSelect, meshStale }) {
  const [showSilent, setShowSilent] = useState(false);
  const live = summary.devices.filter((d) => !d.silent);
  const silent = summary.devices.filter((d) => d.silent);
  const visible = (ds) => (showSilent ? ds : ds.filter((d) => !d.silent));

  // One group per mesh, then whatever no mesh claims. With no meshes (backend not
  // answering /meshes) this is a single ungrouped list, as before.
  const meshOf = new Map(meshes.flatMap((m) => m.sensors.map((s) => [s.id, m.id ?? m.postcode])));
  const groups = [
    ...meshes.map((m) => ({ mesh: m, devices: summary.devices.filter((d) => meshOf.get(d.id) === (m.id ?? m.postcode)) })),
    { mesh: null, devices: summary.devices.filter((d) => !meshOf.has(d.id)) },
  ].filter((g) => g.mesh || g.devices.length);

  return (
    <section className="panel devices" aria-labelledby="devices-title">
      <header className="panel-head">
        <h2 id="devices-title">Devices</h2>
        <span className="panel-meta num">{live.length} reporting</span>
      </header>
      <table className="table">
        <thead>
          <tr>
            <th scope="col">Device</th>
            <th scope="col" className="num">Air quality</th>
            <th scope="col" className="num">1 min</th>
            <th scope="col" className="num">Last seen</th>
          </tr>
        </thead>
        <tbody>
          {groups.map((g) => {
            const rows = visible(g.devices);
            return (
              <Fragment key={g.mesh ? (g.mesh.id ?? g.mesh.postcode) : "ungrouped"}>
                {g.mesh && <MeshHeader mesh={g.mesh} stale={meshStale} />}
                {rows.map((d) => (
                  <DeviceRow key={d.id} d={d} selectedId={selectedId} onSelect={onSelect} />
                ))}
                {g.mesh && !rows.length && (
                  <tr>
                    <td colSpan={4} className="empty-row">
                      No device in {g.mesh.suburb} is reporting right now.
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
          {!groups.length && (
            <tr>
              <td colSpan={4} className="empty-row">
                No device is reporting right now.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {silent.length > 0 && (
        <button type="button" className="text-action" onClick={() => setShowSilent((s) => !s)}>
          {showSilent ? "Hide silent devices" : `Show ${silent.length} silent ${silent.length === 1 ? "device" : "devices"}`}
        </button>
      )}
    </section>
  );
}

function Skeleton() {
  return (
    <div className="skeleton" aria-busy="true" aria-label="Loading">
      <div className="panel kpis">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="kpi">
            <span className="bar" style={{ width: 120, height: 12 }} />
            <span className="bar" style={{ width: 56, height: i ? 20 : 30 }} />
          </div>
        ))}
      </div>
    </div>
  );
}

export default function Home() {
  const [paused, setPaused] = useState(false);
  const [picked, setPicked] = useState(null);
  const [sensor, setSensor] = useState(null); // the sensor the chart follows
  // Picking a sensor moves the chart to it; picking a gateway leaves the chart where it is.
  const pick = (id) => {
    setPicked(id);
    if (!id?.startsWith("gateway-")) setSensor(id);
  };
  const { raw, error, lastGood, now, retry } = useHeartbeats(paused);

  const readings = useMemo(() => parseLogs(raw), [raw]);
  const summary = useMemo(() => summarize(readings, now), [readings, now]);
  // Start on the worst sensor, then stay on whatever was picked last. (Following the worst
  // sensor live made the selection jump around during a fire.)
  if (sensor === null && summary.highest) setSensor(summary.highest.id); // once, during render
  const selectedId = summary.devices.find((d) => d.id === sensor)?.id ?? summary.highest?.id ?? null;
  const selected = summary.devices.find((d) => d.id === selectedId);
  // Gateways send no readings, so picking one only selects it in the location panel;
  // the chart and device list keep their sensor.
  const pickedGateway = picked?.startsWith("gateway-") ? picked : null;
  const { locations, error: locError, check: checkLocation, checking } = useLocations(paused);
  const { meshes, widerOutage, meshesDown, error: meshError } = useMeshes(paused);
  const { fire, replay, start: startReplay, reset: resetReplay, setSpeed } = useFire(paused);
  const silentIds = useMemo(() => new Set(summary.devices.filter((d) => d.silent).map((d) => d.id)), [summary]);
  const from = readings[0]?.t ?? now - WINDOW_S;
  const slice = useSlice(now, from);
  const sliceTitle = slice.following
    ? `Air quality, last ${fmtSpanWords(slice.end - slice.start)}`
    : `Air quality, ${fmtTime(slice.start)} – ${fmtTime(slice.end)}`;

  return (
    <main className="canvas">
        <header className="title-row">
          <div>
            <h1>Sensor overview</h1>
            <p className="finding">
              {raw ? <Finding summary={summary} /> : "Connecting to the backend…"}
              {widerOutage && (
                <>
                  {" "}
                  <span className="pill pill-negative">Wider outage</span> {meshesDown.length} locations are cut off.
                </>
              )}
            </p>
            <FireLine fire={fire} />
          </div>
          <div className="title-actions">
            {error ? (
              <span className="stamp stamp-error" role="status">
                Backend unreachable{lastGood ? ` · last good ${fmtTime(lastGood)}` : ""}
                <button type="button" className="text-action" onClick={retry}>
                  Retry
                </button>
              </span>
            ) : (
              <span className="stamp num" role="status">
                {paused ? "Paused" : "Live"}
                {lastGood ? ` · updated ${fmtTime(lastGood)}` : ""}
              </span>
            )}
            {replay && (
              <label className="replay-stamp num" title={replay.config.name}>
                Replay{" "}
                <select
                  className="replay-speed"
                  value={replay.config.timeScale}
                  onChange={(e) => setSpeed(Number(e.target.value))}
                  aria-label="Fire replay speed"
                >
                  {replay.speeds.map((s) => (
                    <option key={s} value={s}>
                      {s}×
                    </option>
                  ))}
                </select>
                {replay.running && ` · ${Math.round(replay.realMinutes)} min in`}
              </label>
            )}
            {replay?.running ? (
              <button type="button" className="button" onClick={resetReplay} title="Stop the fire and clear all data">
                Reset fire
              </button>
            ) : (
              <button type="button" className="button" onClick={startReplay} title="Clear all data and start the fire, sped up">
                Start fire replay
              </button>
            )}
            <button type="button" className="button" onClick={() => setPaused((p) => !p)} aria-pressed={paused}>
              {paused ? "Resume" : "Pause"}
            </button>
          </div>
        </header>

        {raw === null && !error ? (
          <Skeleton />
        ) : (
          <div className="grid">
            <Kpis summary={summary} />
            <LocationPanel
              locations={locations}
              meshes={meshes}
              error={locError}
              selectedId={selectedId}
              selectedGateway={pickedGateway}
              silentIds={silentIds}
              onSelect={pick}
              onCheck={checkLocation}
              checking={checking}
              fire={fire}
            />

            <section className="panel chart-panel" aria-labelledby="chart-title">
              <header className="panel-head">
                <h2 id="chart-title">
                  {sliceTitle}
                </h2>
                <div className="legend" aria-hidden="true">
                  <span className="legend-item">
                    <span className="swatch swatch-selected" />
                    <span className="mono">{selected?.short ?? "—"}</span>
                  </span>
                  <span className="legend-item">
                    <span className="swatch swatch-other" />
                    Other sensors
                  </span>
                  <span className="legend-item">
                    <span className="swatch swatch-alert" />
                    Fire alert
                  </span>
                </div>
              </header>
              <RiskChart
                devices={summary.devices}
                selectedId={selectedId}
                start={slice.start}
                end={slice.end}
                height={208}
              />
              <div className="slice-block">
                <TimeSlice
                  devices={summary.devices}
                  selectedId={selectedId}
                  from={from}
                  to={now}
                  start={slice.start}
                  end={slice.end}
                  onChange={slice.setRange}
                />
                <div className="slice-bar">
                  <span className="slice-range num">
                    {fmtTime(from)} – {fmtTime(now)} · showing {fmtSpan(slice.end - slice.start)}
                  </span>
                  <div className="slice-actions">
                    {!slice.isDefault && (
                      <button type="button" className="text-action" onClick={slice.reset}>
                        Back to last {fmtSpanWords(WINDOW_S)}
                      </button>
                    )}
                    <button
                      type="button"
                      className="button button-sm lock"
                      aria-pressed={slice.locked}
                      onClick={slice.toggleLock}
                      title={slice.locked ? "The slice stays at these times" : "The slice moves with live data"}
                    >
                      <LockIcon locked={slice.locked} />
                      <span className="lock-label">{slice.locked ? "Slice locked" : "Lock slice"}</span>
                    </button>
                  </div>
                </div>
              </div>
            </section>

            <DeviceList summary={summary} meshes={meshes} selectedId={selectedId} onSelect={pick} meshStale={paused || meshError} />
            <HeartbeatLog readings={readings} />
          </div>
        )}
    </main>
  );
}
