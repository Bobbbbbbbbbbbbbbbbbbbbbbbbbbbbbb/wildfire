import { Fragment, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import ErrorBoundary from "../components/ErrorBoundary";
import HeartbeatLog from "../components/HeartbeatLog";
import LocationPanel from "../components/LocationPanel";
import RiskChart from "../components/RiskChart";
import TimeSlice, { MIN_SPAN } from "../components/TimeSlice";
import useHeartbeats from "../components/useHeartbeats";
import useLocations from "../components/useLocations";
import useMeshes from "../components/useMeshes";
import { createClock } from "../lib/clock";
import {
  SILENT_AFTER_S,
  WINDOW_S,
  fmtAge,
  fmtChange,
  fmtSpan,
  fmtSpanWords,
  fmtTime,
  heartbeatInterval,
  summarize,
} from "../lib/telemetry";
import { meshFrom, meshState, splitByRegistry } from "../lib/mesh";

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

const sensorsPhrase = (n) => (n === 1 ? "the only sensor" : n === 2 ? "both sensors" : `all ${n} sensors`);
const listPhrase = (items) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/**
 * A mesh none of whose sensors is heard, from the backend's classification (GET /meshes).
 * Whether its gateway is up says if the trouble is the area or the link.
 */
function cutOffPhrase(m) {
  const state = m.classification === "mesh-outage" ? "down" : "up";
  return `${sensorsPhrase(m.sensors.length)} in ${m.suburb} (${m.gateway.id} is ${state})`;
}

/** One or two sentences: fire alerts, what has gone quiet, and the rest. */
function Finding({ summary, stalled, cutOff }) {
  const { live, silent, highest, alerts, devices } = summary;
  if (!devices.length) return "Waiting for the first heartbeat from a device.";
  if (stalled) {
    return `No heartbeat from any device for ${fmtAge(stalled.age)}. The devices may be fine: the backend may have stopped receiving from the broker.`;
  }
  const sentences = [];
  if (alerts.length) {
    const d = alerts[0];
    sentences.push(
      `${d.short} raised a fire alert, air quality ${d.score}${
        alerts.length > 1 ? `, with ${alerts.length - 1} more alerting` : ""
      }.`
    );
  }
  if (silent.length) {
    const including = cutOff.length ? `, including ${listPhrase(cutOff.map(cutOffPhrase))}` : "";
    sentences.push(
      silent.length === 1 && !cutOff.length
        ? `${silent[0].short} is silent, last heard ${fmtAge(silent[0].age)} ago.`
        : `${silent.length} devices are silent${including}.`
    );
  }
  if (!alerts.length && highest) {
    const change = fmtChange(highest.change);
    sentences.push(
      silent.length
        ? `No fire alerts from the other ${live.length}; worst air is ${highest.short} at ${highest.score}.`
        : `No fire alerts from the ${live.length} reporting devices. Worst air is ${highest.short} at ${highest.score}${
            change ? `, ${change} on 1 min before` : ""
          }.`
    );
  }
  return sentences.join(" ");
}

function Kpis({ summary, interval }) {
  const { live, devices, highest, lastMinute, alerts } = summary;
  return (
    <section className="panel kpis" aria-label="Key figures">
      <div className="kpi kpi-lead">
        <span className="kpi-label">Worst air quality</span>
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
        <span className="kpi-label">Fire alerts</span>
        <span className="kpi-value num">{alerts.length}</span>
        <span className="kpi-sub">Raised by each sensor's own smoke detection</span>
      </div>
      <div className="kpi">
        <span className="kpi-label">Heartbeats, last minute</span>
        <span className="kpi-value num">{lastMinute}</span>
        <span className="kpi-sub">{interval ? `One per device every ${fmtSpan(interval)}` : "Heartbeat interval not known yet"}</span>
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

function DeviceList({ summary, meshes, unregistered, selectedId, onSelect, meshStale }) {
  const [showSilent, setShowSilent] = useState(false);
  const live = summary.devices.filter((d) => !d.silent);
  const silent = summary.devices.filter((d) => d.silent);
  const visible = (ds) => (showSilent ? ds : ds.filter((d) => !d.silent));

  // One group per mesh, then whatever no mesh claims. With no meshes (backend not
  // answering /meshes) this is a single ungrouped list, as before.
  const meshOf = new Map(meshes.flatMap((m) => m.sensors.map((s) => [s.id, m.postcode])));
  const groups = [
    ...meshes.map((m) => ({ mesh: m, devices: summary.devices.filter((d) => meshOf.get(d.id) === m.postcode) })),
    { mesh: null, devices: summary.devices.filter((d) => !meshOf.has(d.id)) },
  ].filter((g) => g.mesh || g.devices.length);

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
            <th scope="col" className="num">Air quality</th>
            <th scope="col" className="num">1 min</th>
            <th scope="col" className="num">Last seen</th>
          </tr>
        </thead>
        <tbody>
          {groups.map((g) => {
            const rows = visible(g.devices);
            return (
              <Fragment key={g.mesh?.postcode ?? "ungrouped"}>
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

function Stamp({ error, stalled, paused, lastGood, newest, onRetry }) {
  if (error) {
    return (
      <span className="stamp stamp-error" role="status">
        Backend unreachable{lastGood ? ` · last good ${fmtTime(lastGood)}` : ""}
        <button type="button" className="text-action" onClick={onRetry}>
          Retry
        </button>
      </span>
    );
  }
  if (stalled) {
    return (
      <span className="stamp stamp-warn num" role="status" title="The backend answers, but no device has reported">
        Stalled · last heartbeat {fmtTime(newest)}
      </span>
    );
  }
  return (
    <span className="stamp num" role="status">
      {paused ? "Paused" : "Live"}
      {lastGood ? ` · updated ${fmtTime(lastGood)}` : ""}
    </span>
  );
}

export default function Home() {
  const [clock] = useState(createClock);
  const [paused, setPaused] = useState(false);
  const [picked, setPicked] = useState(null);
  const { readings: allReadings, error, lastGood, now, retry } = useHeartbeats(paused, clock);
  const { locations, error: locError, check: checkLocation, checking } = useLocations(paused, clock);
  const { meshes, widerOutage, meshesDown, error: meshError } = useMeshes(paused, clock);

  const { registry } = useMemo(() => meshFrom(locations), [locations]);
  const { accepted: readings, unregistered } = useMemo(
    () => splitByRegistry(allReadings ?? [], registry),
    [allReadings, registry]
  );
  const summary = useMemo(() => summarize(readings, now), [readings, now]);
  const interval = useMemo(() => heartbeatInterval(summary.live), [summary]);

  // The backend answers but nothing has reported for longer than the silence threshold:
  // either every device lost contact or the backend stopped receiving from the broker.
  const stalled =
    !error && summary.newest !== null && now - summary.newest > SILENT_AFTER_S
      ? { since: summary.newest, age: now - summary.newest }
      : null;
  const selectedId =
    summary.devices.find((d) => d.id === picked)?.id ?? summary.highest?.id ?? null;
  const selected = summary.devices.find((d) => d.id === selectedId);
  // Gateways send no readings, so picking one only selects it in the location panel;
  // the chart and device list keep their sensor.
  const pickedGateway = picked?.startsWith("gateway-") ? picked : null;
  const isStalled = stalled !== null;
  // Meshes none of whose sensors is heard, as the backend classifies them (GET /meshes).
  // While the whole feed is stalled, that says more about the backend than about any mesh.
  const cutOff = useMemo(
    () => (isStalled ? [] : meshes.filter((m) => m.classification === "sensors-lost" || m.classification === "mesh-outage")),
    [isStalled, meshes]
  );
  const silentIds = useMemo(() => new Set(summary.silent.map((d) => d.id)), [summary]);
  const from = readings[0]?.t ?? now - WINDOW_S;
  const slice = useSlice(now, from);
  const sliceTitle = slice.following
    ? `Air quality, last ${fmtSpanWords(slice.end - slice.start)}`
    : `Air quality, ${fmtTime(slice.start)} – ${fmtTime(slice.end)}`;

  return (
    <main className="canvas">
      <header className="title-row">
        <div>
          <p className="scope">Wildfire IoT · minikube</p>
          <h1>Sensor overview</h1>
          <p className="finding">
            {allReadings ? <Finding summary={summary} stalled={stalled} cutOff={cutOff} /> : "Connecting to the backend…"}
            {widerOutage && !stalled && (
              <>
                {" "}
                <span className="pill pill-negative">Wider outage</span> {meshesDown.length} locations are cut off.
              </>
            )}
          </p>
        </div>
        <div className="title-actions">
          <Stamp
            error={error}
            stalled={stalled}
            paused={paused}
            lastGood={lastGood}
            newest={summary.newest}
            onRetry={retry}
          />
          <button type="button" className="button" onClick={() => setPaused((p) => !p)} aria-pressed={paused}>
            {paused ? "Resume" : "Pause"}
          </button>
        </div>
      </header>

      {allReadings === null && !error ? (
        <Skeleton />
      ) : (
        <div className="grid">
          <ErrorBoundary name="Key figures" wide>
            <Kpis summary={summary} interval={interval} />
          </ErrorBoundary>
          <ErrorBoundary name="Network location" wide>
            <LocationPanel
              locations={locations}
              meshes={meshes}
              error={locError}
              selectedId={selectedId}
              selectedGateway={pickedGateway}
              silentIds={silentIds}
              stalled={Boolean(stalled)}
              onSelect={setPicked}
              onCheck={checkLocation}
              checking={checking}
            />
          </ErrorBoundary>

          <ErrorBoundary name="Air quality chart">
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
          </ErrorBoundary>

          <ErrorBoundary name="Devices">
            <DeviceList
              summary={summary}
              meshes={meshes}
              unregistered={unregistered}
              selectedId={selectedId}
              onSelect={setPicked}
              meshStale={paused || meshError}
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
