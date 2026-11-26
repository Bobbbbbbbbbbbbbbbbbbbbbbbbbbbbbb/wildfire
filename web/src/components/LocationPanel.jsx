import LocationMap from "./LocationMap";
import { areaSize } from "../lib/geo";
import { fmtTime } from "../lib/telemetry";

const ERROR_TEXT = {
  "LOCATION_RETRIEVAL.UNABLE_TO_LOCATE": "Network can't locate it",
  IDENTIFIER_NOT_FOUND: "SIM not on an account",
  REQUEST_FAILED: "Request failed",
};

function Detail({ l }) {
  if (l.status === "located") {
    return (
      <>
        <span className="loc-main">{areaSize(l.area)}</span>
        <span className="loc-sub num">
          {l.area.areaType === "CIRCLE" ? "Circle" : "Polygon"} · seen {fmtTime(Date.parse(l.lastLocationTime) / 1000)}
        </span>
      </>
    );
  }
  if (l.status === "no-sim") {
    return (
      <>
        <span className="loc-main muted">No SIM registered</span>
        <span className="loc-sub">Not in the SIM table</span>
      </>
    );
  }
  return (
    <>
      <span className="loc-main">
        <span className="pill pill-negative">{l.error?.status ?? "—"}</span>
        {ERROR_TEXT[l.error?.code] ?? "Location unavailable"}
      </span>
      {/* CAMARA codes carry an API prefix ("LOCATION_RETRIEVAL."); the full code stays in the tooltip. */}
      <span className="loc-sub" title={l.error?.code}>
        {l.error?.code?.split(".").pop() ?? "No error code"}
      </span>
    </>
  );
}

const REASON_TEXT = {
  "first-seen": "when first seen",
  silent: "after it went silent",
  manual: "on request",
};

export default function LocationPanel({ locations, error, selectedId, silentIds, onSelect, onCheck, checking }) {
  const source = locations[0]?.source;
  return (
    <section className="panel locations" aria-labelledby="loc-title">
      <header className="panel-head">
        <h2 id="loc-title">Network location</h2>
        <span className="panel-meta">
          {error
            ? "Couldn't load locations"
            : `Area size from Telstra ${source === "sandbox" ? "sandbox" : "sandbox responses (saved)"} · positions simulated`}
        </span>
      </header>
      <div className="locations-body">
        <LocationMap locations={locations} selectedId={selectedId} silentIds={silentIds} onSelect={onSelect} />
        <ul className="loc-list">
          {locations.map((l) => (
            <li key={l.device} className={l.device === selectedId ? "is-selected" : ""}>
              <button type="button" className="loc-row" onClick={() => onSelect(l.device)} aria-pressed={l.device === selectedId}>
                <span className="loc-id">
                  <span className="mono id">{l.device}</span>
                  <span className="loc-site">{l.site ?? "—"}</span>
                </span>
                <span className="loc-detail">
                  <Detail l={l} />
                </span>
              </button>
              <span className="loc-checked">
                <span className="num">
                  Checked {fmtTime(l.checkedAt)}, {REASON_TEXT[l.reason] ?? l.reason}
                </span>
                <button
                  type="button"
                  className="text-action"
                  onClick={() => onCheck(l.device)}
                  disabled={checking.has(l.device)}
                  aria-label={`Check ${l.device}'s location now`}
                >
                  {checking.has(l.device) ? "Checking…" : "Check now"}
                </button>
              </span>
            </li>
          ))}
          {!locations.length && <li className="empty-row">No device has been located yet.</li>}
        </ul>
      </div>
    </section>
  );
}
