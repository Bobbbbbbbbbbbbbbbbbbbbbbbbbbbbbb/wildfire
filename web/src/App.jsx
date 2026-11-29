import { useCallback, useMemo, useState } from "react";
import useAlertState, { statusOf } from "./components/useAlertState";
import useFeeds from "./components/useFeeds";
import useHeartbeats from "./components/useHeartbeats";
import useLocations from "./components/useLocations";
import useNotifications, { useTitle } from "./components/useNotifications";
import useRoute, { PATHS } from "./components/useRoute";
import useStoredState from "./components/useStoredState";
import { computeAlerts, severityRank } from "./lib/alerts";
import { createClock } from "./lib/clock";
import { dangerFor } from "./lib/feeds";
import { boundsAround, distanceM, distanceToGeometry } from "./lib/geo";
import { darkGateways, meshFrom, splitByRegistry } from "./lib/mesh";
import { DEFAULT_RULES, sanitizeRules } from "./lib/rules";
import { SILENT_AFTER_S, fmtTime, heartbeatInterval, summarize } from "./lib/telemetry";
import Alerts from "./pages/Alerts";
import Overview from "./pages/Overview";

const DEFAULT_SOURCES = { hotspots: true, vic: true };
const DEFAULT_LAYERS = { risk: true, spread: true, hotspots: true, incidents: true, burnt: false, areas: false };
const DEFAULT_NOTIFY = { desktop: false, sound: false, minSeverity: "warning" };

const booleans = (defaults) => (v) =>
  Object.fromEntries(Object.entries(defaults).map(([k, d]) => [k, typeof v?.[k] === "boolean" ? v[k] : d]));
const sanitizeSources = booleans(DEFAULT_SOURCES);
const sanitizeLayers = booleans(DEFAULT_LAYERS);
const sanitizeNotify = (v) => ({
  ...booleans({ desktop: false, sound: false })(v),
  minSeverity: ["critical", "warning", "info"].includes(v?.minSeverity) ? v.minSeverity : DEFAULT_NOTIFY.minSeverity,
});

function Mark() {
  // A flame drawn as one stroke: the product's mark.
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M12 2.5c.6 3.2 4.8 5.6 4.8 10.4A4.8 4.8 0 0 1 12 17.7a4.8 4.8 0 0 1-4.8-4.8c0-2 1-3.4 2.1-4.6.2 1.7.9 2.8 2 3.3-.5-3.5.1-6.4.7-9.1Z"
        fill="none"
        stroke="var(--data)"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path d="M8 21.5h8" stroke="var(--data)" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

const ICONS = {
  overview: <path d="M3 12h4l3-7 4 14 3-7h4" strokeLinecap="round" strokeLinejoin="round" />,
  alerts: (
    <>
      <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15Z" strokeLinejoin="round" />
      <path d="M10 20.5a2 2 0 0 0 4 0" strokeLinecap="round" />
    </>
  ),
};

function Rail({ page, navigate, attention }) {
  const link = (to, label, badge = 0) => (
    <a
      className="rail-item"
      href={PATHS[to]}
      aria-current={page === to ? "page" : undefined}
      aria-label={badge ? `${label}, ${badge} need attention` : label}
      title={label}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        navigate(to);
      }}
    >
      <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5">
        {ICONS[to]}
      </svg>
      {badge > 0 && (
        <span className="rail-badge num" aria-hidden="true">
          {badge > 99 ? "99+" : badge}
        </span>
      )}
    </a>
  );
  return (
    <nav className="rail" aria-label="Main">
      <a
        className="rail-mark"
        href="/"
        aria-label="Wildfire IoT home"
        title="Wildfire IoT"
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
          e.preventDefault();
          navigate("overview");
        }}
      >
        <Mark />
      </a>
      {link("overview", "Sensor overview")}
      {link("alerts", "Alerts", attention)}
    </nav>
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

export default function App() {
  const [clock] = useState(createClock);
  const [page, navigate] = useRoute();
  const [paused, setPaused] = useState(false);
  const [rules, setRules] = useStoredState("wildfire.rules.v1", DEFAULT_RULES, sanitizeRules);
  const [sources, setSources] = useStoredState("wildfire.sources.v1", DEFAULT_SOURCES, sanitizeSources);
  const [layers, setLayers] = useStoredState("wildfire.layers.v1", DEFAULT_LAYERS, sanitizeLayers);
  const [notify, setNotify] = useStoredState("wildfire.notify.v1", DEFAULT_NOTIFY, sanitizeNotify);
  const [selectedAlertId, setSelectedAlertId] = useState(null);

  const data = useHeartbeats(paused, clock);
  const locations = useLocations(paused, clock);
  const { now } = data;

  const mesh = useMemo(() => meshFrom(locations.locations), [locations.locations]);
  const { accepted: readings, unregistered } = useMemo(
    () => splitByRegistry(data.readings ?? [], mesh.registry),
    [data.readings, mesh.registry]
  );
  const summary = useMemo(() => summarize(readings, now, { alertLevel: rules.alertLevel }), [readings, now, rules.alertLevel]);
  const interval = useMemo(() => heartbeatInterval(summary.live), [summary]);

  // The backend answers but nothing has reported for longer than the silence threshold:
  // either every device lost contact or the backend stopped receiving from the broker.
  const stalled =
    !data.error && summary.newest !== null && now - summary.newest > SILENT_AFTER_S
      ? { since: summary.newest, age: now - summary.newest }
      : null;
  const isStalled = stalled !== null;
  const dark = useMemo(
    () => (isStalled ? [] : darkGateways(mesh.gateways, summary.devices)),
    [isStalled, mesh.gateways, summary]
  );
  const darkIds = useMemo(() => new Set(dark.map((g) => g.gateway)), [dark]);

  // Outside data around the mesh: fetched for whichever radius is wider, the map's or the alerts'.
  const meshPoints = useMemo(
    () => [...mesh.gateways.map((g) => g.position), ...mesh.sensors.map((s) => s.position)].filter(Boolean),
    [mesh]
  );
  const reachKm = Math.max(rules.overlayRadiusKm, rules.hotspotRadiusKm, rules.incidentRadiusKm);
  const feedBounds = useMemo(() => (meshPoints.length ? boundsAround(meshPoints, reachKm) : null), [meshPoints, reachKm]);
  const feeds = useFeeds({ bounds: feedBounds, hotspots: sources.hotspots, vic: sources.vic, paused, clock });
  const overlay = useMemo(() => {
    const reach = rules.overlayRadiusKm * 1000;
    return {
      hotspots: feeds.hotspots.items.filter((h) => meshPoints.some((q) => distanceM(q, h.position) <= reach)),
      incidents: feeds.vic.items.filter((i) => i.fire && meshPoints.some((q) => distanceToGeometry(q, i.geometry) <= reach)),
    };
  }, [feeds.hotspots.items, feeds.vic.items, meshPoints, rules.overlayRadiusKm]);
  const danger = useMemo(() => dangerFor(feeds.vic.conditions, rules.district), [feeds.vic.conditions, rules.district]);

  // Alerts wait for the heartbeats and the gateway registry: before the registry arrives every
  // device is accepted, and a spoofed one would raise alerts that vanish a second later.
  const ready = data.readings !== null && (locations.loaded || locations.error);
  const result = useMemo(
    () =>
      !ready
        ? { alerts: [], all: [], spread: null }
        : computeAlerts({
            devices: summary.devices,
            gateways: mesh.gateways,
            sensors: mesh.sensors,
            unregistered,
            now,
            rules,
            silentAfter: SILENT_AFTER_S,
            hotspots: feeds.hotspots.items,
            incidents: feeds.vic.items,
            danger,
          }),
    [ready, summary, mesh, unregistered, now, rules, feeds.hotspots.items, feeds.vic.items, danger]
  );

  const alertState = useAlertState(result.alerts, now, clock, ready);
  const statusFor = useCallback((a) => statusOf(a, alertState.actions), [alertState.actions]);
  const attention = useMemo(
    () =>
      result.alerts
        .filter((a) => statusFor(a) === "active" && a.severity !== "info")
        .sort((a, b) => severityRank(a.severity) - severityRank(b.severity) || b.start - a.start),
    [result.alerts, statusFor]
  );
  const openAlert = useCallback(
    (id) => {
      setSelectedAlertId(id);
      navigate("alerts");
    },
    [navigate]
  );
  useNotifications(result.alerts, statusFor, notify, openAlert, { ready, now });
  useTitle(page, attention.length);

  const header = (title, finding) => (
    <header className="title-row">
      <div>
        <p className="scope">Wildfire IoT · minikube</p>
        <h1>{title}</h1>
        <p className="finding">{finding}</p>
      </div>
      <div className="title-actions">
        <Stamp
          error={data.error}
          stalled={stalled}
          paused={paused}
          lastGood={data.lastGood}
          newest={summary.newest}
          onRetry={data.retry}
        />
        <button type="button" className="button" onClick={() => setPaused((p) => !p)} aria-pressed={paused}>
          {paused ? "Resume" : "Pause"}
        </button>
      </div>
    </header>
  );

  return (
    <div className="shell">
      <Rail page={page} navigate={navigate} attention={attention.length} />
      <main className="canvas">
        {page === "alerts" ? (
          <Alerts
            header={header}
            data={data}
            alerts={result.alerts}
            spread={result.spread}
            danger={danger}
            statusFor={statusFor}
            alertState={alertState}
            mesh={mesh}
            summary={summary}
            alertLevel={rules.alertLevel}
            darkIds={darkIds}
            feeds={feeds}
            overlay={overlay}
            rules={rules}
            setRules={setRules}
            sources={sources}
            setSources={setSources}
            layers={layers}
            setLayers={setLayers}
            notify={notify}
            setNotify={setNotify}
            selectedId={selectedAlertId}
            setSelectedId={setSelectedAlertId}
          />
        ) : (
          <Overview
            header={header}
            data={data}
            summary={summary}
            readings={readings}
            unregistered={unregistered}
            interval={interval}
            stalled={stalled}
            dark={dark}
            darkIds={darkIds}
            alertLevel={rules.alertLevel}
            locations={locations}
            attention={attention}
            onOpenAlert={openAlert}
          />
        )}
      </main>
    </div>
  );
}
