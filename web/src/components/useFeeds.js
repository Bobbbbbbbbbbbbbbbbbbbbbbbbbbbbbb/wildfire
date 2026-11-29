import { useEffect, useState } from "react";
import { VICEMERGENCY_FEED, hotspotsUrl, parseHotspots, parseVicEmergency } from "../lib/feeds";
import { startPolling } from "../lib/poll";

const HOTSPOTS_MS = 10 * 60_000; // satellites pass a few times a day; DEA updates within minutes
const VIC_MS = 2 * 60_000;

async function getJson(url, signal) {
  const r = await fetch(url, { signal, cache: "no-cache", credentials: "omit", referrerPolicy: "no-referrer" });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

const EMPTY = { items: [], updated: null, error: null };

/**
 * Satellite hotspots (DEA) inside `bounds`, and VicEmergency's incidents, warnings and fire
 * danger. Each is fetched straight from its public service, only while switched on; a feed
 * that fails reports its error and the rest of the dashboard carries on.
 */
export default function useFeeds({ bounds, hotspots, vic, paused, clock }) {
  const [hot, setHot] = useState(EMPTY);
  const [emv, setEmv] = useState({ ...EMPTY, conditions: null });
  const boundsKey = bounds ? bounds.flat().map((v) => v.toFixed(3)).join(",") : null;

  useEffect(() => {
    if (!hotspots || !boundsKey || paused) return;
    const [s, w, n, e] = boundsKey.split(",").map(Number);
    const url = hotspotsUrl([
      [s, w],
      [n, e],
    ]);
    return startPolling(
      async (signal) => {
        try {
          const items = parseHotspots(await getJson(url, signal));
          setHot({ items, updated: clock.now(), error: null, bounds: boundsKey });
        } catch (err) {
          if (!signal.aborted) setHot((x) => ({ ...x, error: err.message }));
        }
      },
      { minMs: HOTSPOTS_MS, maxMs: HOTSPOTS_MS }
    );
  }, [hotspots, boundsKey, paused, clock]);

  useEffect(() => {
    if (!vic || paused) return;
    return startPolling(
      async (signal) => {
        try {
          const { items, conditions } = parseVicEmergency(await getJson(VICEMERGENCY_FEED, signal));
          setEmv({ items, conditions, updated: clock.now(), error: null });
        } catch (err) {
          if (!signal.aborted) setEmv((x) => ({ ...x, error: err.message }));
        }
      },
      { minMs: VIC_MS, maxMs: VIC_MS }
    );
  }, [vic, paused, clock]);

  // A feed that's switched off contributes nothing, even if it has data from before.
  return {
    hotspots: hotspots ? { ...hot, status: hot.updated ? (hot.error ? "stale" : "ok") : hot.error ? "error" : "loading" } : { ...EMPTY, status: "off" },
    vic: vic ? { ...emv, status: emv.updated ? (emv.error ? "stale" : "ok") : emv.error ? "error" : "loading" } : { ...EMPTY, conditions: null, status: "off" },
  };
}
