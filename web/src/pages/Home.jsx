import { useState } from "react";
import { Link, useOutletContext } from "react-router-dom";
import { SeverityBadge } from "../components/AlertCard";
import ErrorBoundary from "../components/ErrorBoundary";
import HeartbeatLog from "../components/HeartbeatLog";
import LocationPanel from "../components/LocationPanel";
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
} from "../lib/telemetry";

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

const sensorsPhrase = (n) => (n === 2 ? "both sensors" : `all ${n} sensors`);

/** One or two sentences: what's over the alert level, what has gone quiet, and the rest. */
export function Finding({ summary, stalled, dark, alertLevel }) {
  const { live, silent, highest, above, devices } = summary;
  if (!devices.length) return "Waiting for the first heartbeat from a device.";
  if (stalled) {
    return `No heartbeat from any device for ${fmtAge(stalled.age)}. The devices may be fine: the backend may have stopped receiving from the broker.`;
  }
  const sentences = [];
  if (above.length) {
    const d = above[0];
    sentences.push(
      `${d.short} is at ${d.score}, above the alert level of ${alertLevel}${
        above.length > 1 ? `, with ${above.length - 1} more over it` : ""
      }.`
    );
  }
  if (silent.length) {
    const including = dark.length
      ? `, including ${dark.map((g) => `${sensorsPhrase(g.sensors.length)} behind ${g.gateway}`).join(" and ")}`
      : "";
    sentences.push(
      silent.length === 1 && !dark.length
        ? `${silent[0].short} is silent, last heard ${fmtAge(silent[0].age)} ago.`
        : `${silent.length} devices are silent${including}.`
    );
  }
  if (!above.length && highest) {
    const change = fmtChange(highest.change);
    sentences.push(
      silent.length
        ? `The other ${live.length} ${live.length === 1 ? "is" : "are"} below ${alertLevel}; highest is ${highest.short} at ${highest.score}.`
        : `All ${live.length} reporting devices are below ${alertLevel}. Highest is ${highest.short} at ${highest.score}${
            change ? `, ${change} on 1 min before` : ""
          }.`
    );
  }
  return sentences.join(" ");
}

function Kpis({ summary, interval, alertLevel }) {
  const { live, devices, highest, mean, lastMinute } = summary;
  return (
    <section className="panel kpis" aria-label="Key figures">
      <div className="kpi kpi-lead">
        <span className="kpi-label">Highest risk score</span>
        <span className="kpi-value num">{highest ? highest.score : <span className="dash">—</span>}</span>
        <span className="kpi-sub">
          {highest ? (
            <>
              <span className="mono">{highest.short}</span> · {fmtChange(highest.change) ?? "—"} on 1 min before
            </>
          ) : (
            "No device reporting"
          )}
        </span>
      </div>
      <div className="kpi">
        <span className="kpi-label">Devices reporting</span>
        <span className="kpi-value num">
          {live.length}
          <span className="unit"> / {devices.length}</span>
        </span>
        <span className="kpi-sub">Silent after {SILENT_AFTER_S} s without a heartbeat</span>
      </div>
      <div className="kpi">
        <span className="kpi-label">Mean score, reporting devices</span>
        <span className="kpi-value num">{mean === null ? <span className="dash">—</span> : mean.toFixed(1)}</span>
        <span className="kpi-sub">Alert level {alertLevel}</span>
      </div>
      <div className="kpi">
        <span className="kpi-label">Heartbeats, last minute</span>
        <span className="kpi-value num">{lastMinute}</span>
        <span className="kpi-sub">{interval ? `One per device every ${fmtSpan(interval)}` : "Heartbeat interval not known yet"}</span>
      </div>
    </section>
  );
}

function DeviceList({ summary, unregistered, selectedId, onSelect, alertLevel }) {
  // Silent devices stay in view: a sensor going dark can be the first sign of trouble.
  const [showSilent, setShowSilent] = useState(true);
  const { live, silent } = summary;
  const rows = showSilent ? summary.devices : live;

  return (
    <section className="panel devices" aria-labelledby="devices-title">
      <header className="panel-head">
        <h2 id="devices-title">Devices</h2>
        <span className="panel-meta num">
          {live.length} reporting{silent.length ? ` · ${silent.length} silent` : ""}
        </span>
      </header>
      <table className="table">
        <thead>
          <tr>
            <th scope="col">Device</th>
            <th scope="col" className="num">Score</th>
            <th scope="col" className="num">1 min</th>
            <th scope="col" className="num">Last seen</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((d) => (
            <tr
              key={d.id}
              className={`${d.silent ? "is-silent" : ""} ${d.id === selectedId ? "is-selected" : ""}`}
            >
              <td>
                <button
                  type="button"
                  className="row-select"
                  onClick={() => onSelect(d.id)}
                  aria-pressed={d.id === selectedId}
                  title={d.id}
                >
                  <span className="mono id">{d.short}</span>
                  {d.score >= alertLevel && !d.silent && <span className="pill pill-negative">Over alert</span>}
                  {d.silent && <span className="pill pill-neutral">Silent</span>}
                </button>
              </td>
              <td className="num strong">{d.score}</td>
              <td className="num muted">{fmtChange(d.change) ?? "—"}</td>
              <td className="num muted">{fmtAge(d.age)}</td>
            </tr>
          ))}
          {!rows.length && (
            <tr>
              <td colSpan={4} className="empty-row">
                No device is reporting right now.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {unregistered.length > 0 && (
        <p className="panel-note" role="note">
          Ignoring heartbeats from{" "}
          {unregistered.map((u, i) => (
            <span key={u.id}>
              {i ? ", " : ""}
              <span className="mono">{u.id}</span>
            </span>
          ))}
          : {unregistered.length === 1 ? "it isn't" : "they aren't"} in the gateway registry, so{" "}
          {unregistered.length === 1 ? "it" : "they"} could be misconfigured or spoofed.
        </p>
      )}
      {silent.length > 0 && (
        <button type="button" className="text-action" onClick={() => setShowSilent((s) => !s)}>
          {showSilent ? "Hide silent devices" : `Show ${silent.length} silent ${silent.length === 1 ? "device" : "devices"}`}
        </button>
      )}
    </section>
  );
}

function Feed({ interval }) {
  // Facts from device/device.py, backend/logic.py and wildfire.yaml; the heartbeat
  // interval is measured from the data.
  const rows = [
    ["Broker", "mosquitto:1883"],
    ["Heartbeat topic", "devices/+/hb"],
    ["Status topic", "devices/+/status"],
    ["Heartbeat every", interval ? fmtSpan(interval) : "—"],
    ["Silent after", `${SILENT_AFTER_S} s`],
    ["Backend endpoint", "GET /logs :8080"],
    ["Dashboard polls every", "1 s or slower"],
  ];
  return (
    <section className="panel feed" aria-labelledby="feed-title">
      <header className="panel-head">
        <h2 id="feed-title">Feed</h2>
      </header>
      <dl className="kv">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd className="mono">{v}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export function Skeleton() {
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

/** The most pressing alerts, with a way to the Alerts tab. */
function AlertBanner({ attention, onSelect }) {
  if (!attention.length) return null;
  const top = attention[0];
  return (
    <section className={`alert-banner is-${top.severity}`} aria-label="Alerts needing attention">
      <SeverityBadge severity={top.severity} />
      <span className="alert-banner-text">
        <strong>{top.title}</strong> · {top.detail}
        {attention.length > 1 ? ` ${attention.length - 1} more ${attention.length === 2 ? "alert needs" : "alerts need"} attention.` : ""}
      </span>
      <Link className="text-action" to="/alerts" onClick={() => onSelect(top.id)}>
        Open alerts
      </Link>
    </section>
  );
}

export default function Home() {
  const {
    header,
    data,
    summary,
    readings,
    unregistered,
    interval,
    stalled,
    dark,
    darkIds,
    alertLevel,
    locations,
    attention,
    setSelectedAlertId,
  } = useOutletContext();
  const [picked, setPicked] = useState(null);
  const { now } = data;
  const selectedId = summary.devices.find((d) => d.id === picked)?.id ?? summary.highest?.id ?? null;
  const selected = summary.devices.find((d) => d.id === selectedId);
  // Gateways send no readings, so picking one only selects it in the location panel;
  // the chart and device list keep their sensor.
  const pickedGateway = picked?.startsWith("gateway-") ? picked : null;
  const silentIds = new Set(summary.silent.map((d) => d.id));
  const from = readings[0]?.t ?? now - WINDOW_S;
  const slice = useSlice(now, from);
  const sliceTitle = slice.following
    ? `Risk score, last ${fmtSpanWords(slice.end - slice.start)}`
    : `Risk score, ${fmtTime(slice.start)} – ${fmtTime(slice.end)}`;

  return (
    <main className="canvas">
      {header(
        "Sensor overview",
        data.readings ? <Finding summary={summary} stalled={stalled} dark={dark} alertLevel={alertLevel} /> : "Connecting to the backend…"
      )}
      <AlertBanner attention={attention} onSelect={setSelectedAlertId} />

      {data.readings === null && !data.error ? (
        <Skeleton />
      ) : (
        <div className="grid">
          <ErrorBoundary name="Key figures" wide>
            <Kpis summary={summary} interval={interval} alertLevel={alertLevel} />
          </ErrorBoundary>

          <ErrorBoundary name="Risk chart">
            <section className="panel chart-panel" aria-labelledby="chart-title">
              <header className="panel-head">
                <h2 id="chart-title">{sliceTitle}</h2>
                <div className="legend" aria-hidden="true">
                  <span className="legend-item">
                    <span className="swatch swatch-selected" />
                    <span className="mono">{selected?.short ?? "—"}</span>
                  </span>
                  <span className="legend-item">
                    <span className="swatch swatch-other" />
                    Other devices
                  </span>
                  <span className="legend-item">
                    <span className="swatch swatch-ref" />
                    Alert level
                  </span>
                </div>
              </header>
              <RiskChart
                devices={summary.devices}
                selectedId={selectedId}
                start={slice.start}
                end={slice.end}
                height={208}
                alertLevel={alertLevel}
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
                  alertLevel={alertLevel}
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
          </ErrorBoundary>

          <ErrorBoundary name="Devices">
            <DeviceList
              summary={summary}
              unregistered={unregistered}
              selectedId={selectedId}
              onSelect={setPicked}
              alertLevel={alertLevel}
            />
          </ErrorBoundary>
          <ErrorBoundary name="Network location" wide>
            <LocationPanel
              locations={locations.locations}
              error={locations.error}
              selectedId={selectedId}
              selectedGateway={pickedGateway}
              silentIds={silentIds}
              darkIds={darkIds}
              stalled={Boolean(stalled)}
              onSelect={setPicked}
              onCheck={locations.check}
              checking={locations.checking}
            />
          </ErrorBoundary>
          <ErrorBoundary name="Latest heartbeats">
            <HeartbeatLog readings={readings} />
          </ErrorBoundary>
          <ErrorBoundary name="Feed">
            <Feed interval={interval} />
          </ErrorBoundary>
        </div>
      )}
    </main>
  );
}
