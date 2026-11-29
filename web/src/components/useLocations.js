import { useCallback, useEffect, useState } from "react";
import { startPolling } from "../lib/poll";

const POLL_MS = 5000;

const byDevice = (a, b) => a.device.localeCompare(b.device, undefined, { numeric: true });

/**
 * Polls GET /locations: each device's latest network location or error, one request at a
 * time. check(device) asks the backend to locate one device now and merges the answer in.
 */
export default function useLocations(paused, clock) {
  const [locations, setLocations] = useState([]);
  const [loaded, setLoaded] = useState(false); // the gateway registry has arrived at least once
  const [error, setError] = useState(false);
  const [checking, setChecking] = useState(() => new Set());

  useEffect(() => {
    if (paused) return;
    return startPolling(
      async (signal) => {
        const sent = Date.now();
        try {
          const r = await fetch("/api/locations", { signal, cache: "no-store" });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          clock?.observe(r.headers.get("Date"), sent, Date.now());
          const data = await r.json();
          setLocations(data.sort(byDevice));
          setLoaded(true);
          setError(false);
        } catch {
          if (!signal.aborted) setError(true);
        }
      },
      { minMs: POLL_MS },
    );
  }, [paused, clock]);

  const check = useCallback((device) => {
    setChecking((s) => new Set(s).add(device));
    return fetch(`/api/locations/${encodeURIComponent(device)}/check`, { method: "POST" })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((result) => setLocations((ls) => [...ls.filter((l) => l.device !== device), result].sort(byDevice)))
      .catch(() => setError(true))
      .finally(() =>
        setChecking((s) => {
          const next = new Set(s);
          next.delete(device);
          return next;
        }),
      );
  }, []);

  return { locations, loaded, error, check, checking };
}
