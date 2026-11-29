import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { createArchive } from "../lib/archive";
import useStoredState from "./useStoredState";

const KEY = "wildfire.alert-actions.v1";
const LOG_MAX = 500;
const EMPTY = { operator: "", actions: {}, log: [] };

const sanitize = (v) =>
  v && typeof v === "object"
    ? {
        operator: typeof v.operator === "string" ? v.operator : "",
        actions: v.actions && typeof v.actions === "object" ? v.actions : {},
        log: Array.isArray(v.log) ? v.log : [],
      }
    : EMPTY;

/**
 * Where an alert stands. Its condition decides active vs cleared; people decide the rest:
 * acknowledging an active alert says someone is on it, and resolving closes a cleared one.
 * An alert can't be resolved while its condition holds, so an ongoing fire can't be filed away.
 */
export function statusOf(alert, actions) {
  const a = actions[alert.id];
  if (a?.resolved) return "resolved";
  if (alert.end !== null && alert.end !== undefined) return "cleared";
  return a?.acknowledged ? "acknowledged" : "active";
}

/**
 * Who acknowledged and resolved what, and the history of every alert seen. Both live in this
 * browser (localStorage) until the backend can keep them.
 */
export default function useAlertState(alerts, now, clock, ready) {
  const [state, setState] = useStoredState(KEY, EMPTY, sanitize);
  const [archive] = useState(() => createArchive());
  const history = useSyncExternalStore(archive.subscribe, archive.get);

  // Until the data is in, an empty list means "not loaded", not "everything ended".
  useEffect(() => {
    if (ready) archive.merge(alerts, now);
  }, [archive, alerts, now, ready]);

  const setOperator = useCallback((operator) => setState((s) => ({ ...s, operator: operator.slice(0, 60) })), [setState]);

  /** action: "acknowledged" | "resolved". Needs an operator name, so the log says who. */
  const act = useCallback(
    (alert, action, note = "") =>
      setState((s) => {
        if (!s.operator.trim()) return s;
        const at = clock.now();
        const entry = { by: s.operator.trim(), at, ...(note.trim() ? { note: note.trim() } : {}) };
        return {
          ...s,
          actions: { ...s.actions, [alert.id]: { ...s.actions[alert.id], [action]: entry } },
          log: [{ ...entry, action, id: alert.id, title: alert.title, subject: alert.subject }, ...s.log].slice(0, LOG_MAX),
        };
      }),
    [setState, clock]
  );

  const clearHistory = useCallback(() => {
    archive.clear();
    setState((s) => ({ ...s, log: [] }));
  }, [archive, setState]);

  return { ...state, history, setOperator, act, clearHistory };
}
