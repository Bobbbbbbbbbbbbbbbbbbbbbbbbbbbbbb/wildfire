import { useState } from "react";
import { fmtAge, fmtTime } from "../lib/telemetry";

const SEVERITY = {
  critical: "Critical",
  warning: "Warning",
  info: "Info",
};

/** Severity as an icon and a word, so it never rests on colour alone. */
export function SeverityBadge({ severity }) {
  return (
    <span className={`sev sev-${severity}`}>
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
        {severity === "info" ? (
          <>
            <circle cx="6" cy="6" r="5" fill="none" stroke="currentColor" strokeWidth="1.3" />
            <path d="M6 5.2v3.3M6 3.4v.1" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          </>
        ) : (
          <>
            <path
              d="M6 1.2 11.2 10.5H.8Z"
              fill={severity === "critical" ? "currentColor" : "none"}
              stroke="currentColor"
              strokeWidth="1.2"
              strokeLinejoin="round"
            />
            <path
              d="M6 4.6v2.6M6 8.7v.1"
              stroke={severity === "critical" ? "var(--surface)" : "currentColor"}
              strokeWidth="1.4"
              strokeLinecap="round"
            />
          </>
        )}
      </svg>
      {SEVERITY[severity]}
    </span>
  );
}

function statusText(status, alert, action, now) {
  const ack = action?.acknowledged;
  const res = action?.resolved;
  if (status === "resolved") return `Resolved by ${res.by} at ${fmtTime(res.at)}${res.note ? `: “${res.note}”` : ""}`;
  if (status === "cleared") {
    return `Cleared at ${fmtTime(alert.end)} after ${fmtAge(alert.end - alert.start)}${ack ? ` · acknowledged by ${ack.by}` : ""}`;
  }
  if (status === "acknowledged") return `Acknowledged by ${ack.by} at ${fmtTime(ack.at)} · ongoing ${fmtAge(now - alert.start)}`;
  return `Ongoing for ${fmtAge(Math.max(0, now - alert.start))}`;
}

/** Folded sub-alerts, e.g. each silent sensor behind a dark gateway. */
function Children({ items }) {
  return (
    <ul className="alert-children">
      {items.map((c) => (
        <li key={c.id}>
          <span className="mono">{c.subject}</span> {c.title.toLowerCase()} since {fmtTime(c.start)}
          {c.children?.length ? ` (${c.children.map((x) => x.subject).join(", ")})` : ""}
        </li>
      ))}
    </ul>
  );
}

/**
 * One alert: what, since when, the evidence, what it folds in, and what people did about it.
 * Acknowledge while it's active; resolve (with an optional note) once its condition clears.
 */
export default function AlertCard({ alert, status, action, now, selected, onSelect, onAct }) {
  const [resolving, setResolving] = useState(false);
  const [note, setNote] = useState("");

  return (
    <li className={`alert-card is-${alert.severity} is-${status} ${selected ? "is-selected" : ""}`}>
      <button type="button" className="alert-main" onClick={() => onSelect(alert.id)} aria-pressed={selected}>
        <span className="alert-top">
          <SeverityBadge severity={alert.severity} />
          <span className="alert-time num">{fmtTime(alert.start)}</span>
        </span>
        <span className="alert-title">{alert.title}</span>
        <span className="alert-detail">{alert.detail}</span>
      </button>
      {alert.evidence.length > 0 && (
        <ul className="alert-evidence">
          {alert.evidence.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}
      {alert.children.length > 0 && <Children items={alert.children} />}
      {alert.url && (
        <a className="text-action alert-link" href={alert.url} target="_blank" rel="noreferrer">
          Details from the source
        </a>
      )}
      <div className="alert-foot">
        <span className="alert-status">{statusText(status, alert, action, now)}</span>
        {status === "active" && (
          <button type="button" className="button button-sm" onClick={() => onAct(alert, "acknowledged")}>
            Acknowledge
          </button>
        )}
        {status === "cleared" && !resolving && (
          <button type="button" className="button button-sm" onClick={() => setResolving(true)}>
            Resolve
          </button>
        )}
      </div>
      {resolving && (
        <form
          className="alert-resolve"
          onSubmit={(e) => {
            e.preventDefault();
            if (onAct(alert, "resolved", note) !== false) setResolving(false);
          }}
        >
          <label>
            <span>What happened? (optional)</span>
            <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="e.g. replaced the gateway's battery" />
          </label>
          <div className="alert-resolve-actions">
            <button type="button" className="text-action" onClick={() => setResolving(false)}>
              Cancel
            </button>
            <button type="submit" className="button button-sm">
              Resolve
            </button>
          </div>
        </form>
      )}
    </li>
  );
}
