/**
 * The backend stamps heartbeats with its own clock, and "silent" compares those stamps
 * with now. The browser's clock can be seconds off (a VM that slept, a viewer on another
 * machine), which made healthy devices look silent. Every response's Date header says
 * what time the server thinks it is; the median of recent estimates is the offset to add
 * to Date.now().
 *
 * Date has whole-second resolution, so each estimate assumes the middle of that second and
 * of the request's round trip: good to about half a second, plenty against a 15 s threshold.
 */
export function createClock({ samples = 15, maxRoundTripMs = 3000 } = {}) {
  const offsets = [];
  let offset = 0;
  return {
    /** dateHeader from a response; sent/received are Date.now() around the request. */
    observe(dateHeader, sent, received) {
      const server = Date.parse(dateHeader ?? "");
      if (!Number.isFinite(server) || received - sent > maxRoundTripMs) return;
      offsets.push(server + 500 - (sent + received) / 2);
      if (offsets.length > samples) offsets.shift();
      const sorted = [...offsets].sort((a, b) => a - b);
      offset = sorted[sorted.length >> 1];
    },
    /** The server's time now, in seconds. */
    now: () => (Date.now() + offset) / 1000,
    /** Milliseconds to add to the browser's clock. */
    offset: () => offset,
  };
}
