import { useMemo, useState } from "react";
import { createClock } from "../lib/clock";
import { meshFrom, splitByRegistry } from "../lib/mesh";
import { SILENT_AFTER_S, heartbeatInterval, summarize } from "../lib/telemetry";
import useHeartbeats from "./useHeartbeats";
import useLocations from "./useLocations";
import useMeshes from "./useMeshes";

/**
 * What the pages share: one poll of the backend, the mesh and its figures. It runs in the
 * router's layout, above the pages, so every page reads the same poll and the history
 * isn't parsed again from scratch after a visit to another page.
 */
export default function useDashboard() {
  const [clock] = useState(createClock);
  const [paused, setPaused] = useState(false);

  const data = useHeartbeats(paused, clock);
  const locations = useLocations(paused, clock);
  const { meshes, widerOutage, meshesDown, error: meshError } = useMeshes(paused, clock);
  const { now } = data;

  const mesh = useMemo(() => meshFrom(locations.locations), [locations.locations]);
  const { accepted: readings, unregistered } = useMemo(
    () => splitByRegistry(data.readings ?? [], mesh.registry),
    [data.readings, mesh.registry]
  );
  const summary = useMemo(() => summarize(readings, now), [readings, now]);
  const interval = useMemo(() => heartbeatInterval(summary.live), [summary]);

  // The backend answers but nothing has reported for longer than the silence threshold:
  // either every device lost contact or the backend stopped receiving from the broker.
  const stalled =
    !data.error && summary.newest !== null && now - summary.newest > SILENT_AFTER_S
      ? { since: summary.newest, age: now - summary.newest }
      : null;
  const isStalled = stalled !== null;
  // Meshes none of whose sensors is heard, as the backend classifies them (GET /meshes).
  // While the whole feed is stalled, that says more about the backend than about any mesh.
  const cutOff = useMemo(
    () => (isStalled ? [] : meshes.filter((m) => m.classification === "sensors-lost" || m.classification === "mesh-outage")),
    [isStalled, meshes]
  );

  return {
    data,
    paused,
    setPaused,
    stalled,
    summary,
    readings,
    unregistered,
    interval,
    cutOff,
    meshes,
    widerOutage,
    meshesDown,
    meshError,
    mesh,
    locations,
  };
}
