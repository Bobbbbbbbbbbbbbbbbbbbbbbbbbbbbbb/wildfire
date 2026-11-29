import { useEffect, useState } from "react";
import { startPolling } from "../lib/poll";

const POLL_MS = 5000;

/**
 * Polls GET /meshes: each location's (postcode's) gateway, sensors and classification, one
 * request at a time, like the other polls. Stops while the dashboard is paused. When the
 * backend stops answering, the last answer stays and `error` is set.
 */
export default function useMeshes(paused, clock) {
  const [data, setData] = useState({ meshes: [], widerOutage: false, meshesDown: [] });
  const [error, setError] = useState(false);

  useEffect(() => {
    if (paused) return;
    return startPolling(
      async (signal) => {
        const sent = Date.now();
        try {
          const r = await fetch("/api/meshes", { signal, cache: "no-store" });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          clock?.observe(r.headers.get("Date"), sent, Date.now());
          setData(await r.json());
          setError(false);
        } catch {
          if (!signal.aborted) setError(true);
        }
      },
      { minMs: POLL_MS },
    );
  }, [paused, clock]);

  return { ...data, error };
}
