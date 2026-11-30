import { useEffect, useRef, useState } from "react";
import { startPolling } from "../lib/poll";
import { appendLogs } from "../lib/telemetry";

const POLL_MS = 1000;

/**
 * Polls GET /logs, one request at a time (see lib/poll.js). The log only grows, so each
 * poll parses just the new rows.
 */
export default function useHeartbeats(paused) {
  const store = useRef(null);
  const [state, setState] = useState(() => ({ readings: null, error: false, lastGood: null, now: Date.now() / 1000 }));
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (paused) return;
    return startPolling(
      async (signal) => {
        try {
          const r = await fetch("/api/logs", { signal, cache: "no-store" });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          store.current = appendLogs(store.current, await r.json());
          const t = Date.now() / 1000;
          setState({ readings: store.current.readings, error: false, lastGood: t, now: t });
        } catch {
          if (!signal.aborted) setState((s) => ({ ...s, error: true, now: Date.now() / 1000 }));
        }
      },
      { minMs: POLL_MS },
    );
  }, [paused, attempt]);

  return { ...state, retry: () => setAttempt((n) => n + 1) };
}
