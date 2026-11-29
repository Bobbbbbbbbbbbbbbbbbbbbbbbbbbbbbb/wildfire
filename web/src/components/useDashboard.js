import { useCallback, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { computeAlerts, severityRank } from "../lib/alerts";
import { createClock } from "../lib/clock";
import { darkGateways, meshFrom, splitByRegistry } from "../lib/mesh";
import { DEFAULT_RULES, sanitizeRules } from "../lib/rules";
import { SILENT_AFTER_S, heartbeatInterval, summarize } from "../lib/telemetry";
import useAlertState, { statusOf } from "./useAlertState";
import useHeartbeats from "./useHeartbeats";
import useLocations from "./useLocations";
import useNotifications, { useTitle } from "./useNotifications";
import useStoredState from "./useStoredState";

const DEFAULT_NOTIFY = { desktop: false, sound: false, minSeverity: "warning" };

const booleans = (defaults) => (v) =>
  Object.fromEntries(Object.entries(defaults).map(([k, d]) => [k, typeof v?.[k] === "boolean" ? v[k] : d]));
const sanitizeNotify = (v) => ({
  ...booleans({ desktop: false, sound: false })(v),
  minSeverity: ["critical", "warning", "info"].includes(v?.minSeverity) ? v.minSeverity : DEFAULT_NOTIFY.minSeverity,
});

/**
 * What the pages share: one poll of the backend, the mesh and its figures, and the alerts with
 * who acknowledged what. It runs in the router's layout, above the pages, so the alerts and
 * their notifications keep going whichever page is open.
 */
export default function useDashboard() {
  const [clock] = useState(createClock);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [paused, setPaused] = useState(false);
  const [rules, setRules] = useStoredState("wildfire.rules.v1", DEFAULT_RULES, sanitizeRules);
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
          }),
    [ready, summary, mesh, unregistered, now, rules]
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
      navigate("/alerts");
    },
    [navigate]
  );
  useNotifications(result.alerts, statusFor, notify, openAlert, { ready, now });
  useTitle(pathname, attention.length);


  return {
    data,
    paused,
    setPaused,
    stalled,
    summary,
    readings,
    unregistered,
    interval,
    dark,
    darkIds,
    mesh,
    locations,
    rules,
    setRules,
    alertLevel: rules.alertLevel,
    notify,
    setNotify,
    alerts: result.alerts,
    spread: result.spread,
    statusFor,
    alertState,
    attention,
    openAlert,
    selectedAlertId,
    setSelectedAlertId,
  };
}
