import { useEffect, useState } from "react";

const POLL_MS = 5000;

/**
 * Polls GET /meshes: each location's (postcode's) gateway, sensors and classification.
 * Stops while the dashboard is paused.
 */
export default function useMeshes(paused) {
  const [data, setData] = useState({ meshes: [], widerOutage: false, meshesDown: [] });
  const [error, setError] = useState(false);

  useEffect(() => {
    if (paused) return;
    let alive = true;
    const load = () =>
      fetch("/api/meshes")
        .then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.json();
        })
        .then((d) => {
          if (!alive) return;
          setData(d);
          setError(false);
        })
        .catch(() => alive && setError(true));
    load();
    const id = setInterval(load, POLL_MS);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [paused]);

  return { ...data, error };
}
