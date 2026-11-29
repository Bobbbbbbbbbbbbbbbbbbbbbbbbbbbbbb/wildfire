// A record of every alert this browser has seen, so history survives page reloads and backend
// restarts (which wipe the heartbeat log the alerts are computed from). It is an external
// store for useSyncExternalStore: merge() runs after each poll and notifies subscribers.

const KEY = "wildfire.alert-archive.v1";

function load(key) {
  try {
    const v = JSON.parse(window.localStorage.getItem(key) ?? "{}");
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

export function createArchive({ key = KEY, max = 400, storage = true } = {}) {
  let data = storage ? load(key) : {};
  const listeners = new Set();

  const snapshot = (a, parent) => ({
    id: a.id,
    kind: a.kind,
    severity: a.severity,
    title: a.title,
    subject: a.subject,
    detail: a.detail,
    start: a.start,
    end: a.end ?? null,
    parent: parent ?? null,
  });

  return {
    get: () => data,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    /**
     * Records new and changed alerts. One that was ongoing and is no longer computed (its data
     * went with a backend restart, or a feed dropped it) is closed at `now` and marked gone.
     */
    merge(alerts, now) {
      const next = { ...data };
      let changed = false;
      const live = new Set();
      const visit = (a, parent) => {
        live.add(a.id);
        const s = snapshot(a, parent);
        const prev = next[a.id];
        if (!prev || prev.end !== s.end || prev.severity !== s.severity || prev.title !== s.title || prev.parent !== s.parent) {
          next[a.id] = s;
          changed = true;
        }
        for (const c of a.children ?? []) visit(c, a.id);
      };
      for (const a of alerts) visit(a, null);
      for (const [id, a] of Object.entries(next)) {
        if (!live.has(id) && a.end === null) {
          next[id] = { ...a, end: now, gone: true };
          changed = true;
        }
      }
      if (!changed) return;
      const ids = Object.keys(next);
      if (ids.length > max) {
        ids.sort((x, y) => next[x].start - next[y].start);
        for (const id of ids.slice(0, ids.length - max)) delete next[id];
      }
      data = next;
      if (storage) {
        try {
          window.localStorage.setItem(key, JSON.stringify(data));
        } catch {
          // Kept in memory for this session.
        }
      }
      listeners.forEach((fn) => fn());
    },
    clear() {
      data = {};
      if (storage) {
        try {
          window.localStorage.removeItem(key);
        } catch {
          // Nothing stored.
        }
      }
      listeners.forEach((fn) => fn());
    },
  };
}
