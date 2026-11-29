import { useEffect, useRef, useState } from "react";
import { startPolling } from "../lib/poll";
import { appendLogs } from "../lib/telemetry";

const POLL_MS = 1000;

/**
 * Polls GET /logs. The log only grows, so each poll parses just the new rows.
 *
 * `now` is the server's time at the last good poll (see lib/clock.js). It stops while the
 * backend is unreachable: with no data we can't say a device went silent, so a dead
 * connection no longer turns every device silent.
 */
export default function useHeartbeats(paused, clock) {
  const store = useRef(null);
  const [state, setState] = useState(() => ({ readings: null, error: false, lastGood: null, now: clock.now() }));
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (paused) return;
    return startPolling(
      async (signal) => {
        const sent = Date.now();
        try {
          const r = await fetch("/api/logs", { signal, cache: "no-store" });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          clock.observe(r.headers.get("Date"), sent, Date.now());
          store.current = appendLogs(store.current, await r.json());
          const t = clock.now();
          setState({ readings: store.current.readings, error: false, lastGood: t, now: t });
        } catch {
          if (!signal.aborted) setState((s) => ({ ...s, error: true }));
        }
      },
      { minMs: POLL_MS },
    );
  }, [paused, attempt, clock]);

  return { ...state, retry: () => setAttempt((n) => n + 1) };
}
