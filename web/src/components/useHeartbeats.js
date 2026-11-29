import { useEffect, useState } from "react";
import { startPolling } from "../lib/poll";

const POLL_MS = 1000;

/** Polls GET /logs, one request at a time (see lib/poll.js). */
export default function useHeartbeats(paused) {
  const [state, setState] = useState(() => ({ raw: null, error: false, lastGood: null, now: Date.now() / 1000 }));
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (paused) return;
    return startPolling(
      async (signal) => {
        try {
          const r = await fetch("/api/logs", { signal, cache: "no-store" });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const raw = await r.json();
          const t = Date.now() / 1000;
          setState({ raw, error: false, lastGood: t, now: t });
        } catch {
          if (!signal.aborted) setState((s) => ({ ...s, error: true, now: Date.now() / 1000 }));
        }
      },
      { minMs: POLL_MS },
    );
  }, [paused, attempt]);

  return { ...state, retry: () => setAttempt((n) => n + 1) };
}
