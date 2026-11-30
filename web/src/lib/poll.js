/**
 * Calls load() now, then again a while after each call finishes, so there is never more
 * than one request in flight and responses can't land out of order. The wait is four
 * times what the last call took, kept within [minMs, maxMs]: a history big enough to take
 * 400 ms to fetch and parse is polled every 1.6 s instead of piling up every second.
 * Returns a function that stops polling and aborts the request in flight.
 */
export function startPolling(load, { minMs, maxMs = minMs * 10 }) {
  const controller = new AbortController();
  let timer = null;
  const tick = async () => {
    const started = performance.now();
    try {
      await load(controller.signal);
    } catch {
      // load() reports its own errors; stopping aborts it.
    }
    if (controller.signal.aborted) return;
    const took = performance.now() - started;
    timer = setTimeout(tick, Math.min(maxMs, Math.max(minMs, took * 4)));
  };
  tick();
  return () => {
    controller.abort();
    clearTimeout(timer);
  };
}
