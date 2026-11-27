import { useCallback, useEffect, useState } from "react";

const POLL_MS = 5000;

const byDevice = (a, b) => a.device.localeCompare(b.device, undefined, { numeric: true });

/**
 * Polls GET /locations: each device's latest network location or error.
 * check(device) asks the backend to locate one device now and merges the answer in.
 */
export default function useLocations(paused) {
  const [locations, setLocations] = useState([]);
  const [error, setError] = useState(false);
  const [checking, setChecking] = useState(() => new Set());

  useEffect(() => {
    if (paused) return;
    let alive = true;
    const load = () =>
      fetch("/api/locations")
        .then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.json();
        })
        .then((data) => {
          if (!alive) return;
          setLocations(data.sort(byDevice));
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

  return { locations, error, check, checking };
}
