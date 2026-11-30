import { useCallback, useEffect, useState } from "react";

const POLL_MS = 2000;

async function getJson(url, options) {
  const res = await fetch(url, options);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/**
 * The fire front tracked from sensor alerts (GET /fire) and the demo replay's state
 * (GET /simulation/fire). start(), reset() and setSpeed() control the replay; start and
 * reset also clear all the dashboard's data.
 */
export default function useFire(paused) {
  const [fire, setFire] = useState(null);
  const [replay, setReplay] = useState(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (paused) return;
    let alive = true;
    const load = () =>
      Promise.all([getJson("/api/fire"), getJson("/api/simulation/fire")])
        .then(([f, r]) => {
          if (!alive) return;
          setFire(f);
          setReplay(r);
        })
        .catch(() => {});
    load();
    const id = setInterval(load, POLL_MS);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [paused, tick]);

  const control = useCallback(
    (action) =>
      getJson(`/api/simulation/fire/${action}`, { method: "POST" })
        .then(setReplay)
        .finally(() => setTick((n) => n + 1)),
    [],
  );

  const setSpeed = useCallback(
    (timeScale) =>
      getJson("/api/simulation/fire/speed", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ timeScale }),
      })
        .then(setReplay)
        .finally(() => setTick((n) => n + 1)),
    [],
  );

  return { fire, replay, start: () => control("start"), reset: () => control("reset"), setSpeed };
}
