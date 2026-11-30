import LocationMap from "./LocationMap";
import { areaSize } from "../lib/geo";
import { fmtTime } from "../lib/telemetry";
import { meshState } from "../lib/mesh";

const ERROR_TEXT = {
  "LOCATION_RETRIEVAL.UNABLE_TO_LOCATE": "Network can't locate it",
  "LOCATION_RETRIEVAL.UNABLE_TO_FULFILL_MAX_AGE": "No recent enough fix",
  "LOCATION_RETRIEVAL.UNABLE_TO_FULFILL_MAX_SURFACE": "Area too large",
  IDENTIFIER_NOT_FOUND: "SIM not on an account",
  INVALID_ARGUMENT: "Bad request",
  UNAUTHENTICATED: "Token missing or expired",
  PERMISSION_DENIED: "Token lacks permission",
  SERVICE_NOT_APPLICABLE: "Not available for this SIM",
  MISSING_IDENTIFIER: "No SIM given",
  UNSUPPORTED_IDENTIFIER: "ID type not supported",
  UNNECESSARY_IDENTIFIER: "SIM already in token",
  REQUEST_FAILED: "Request failed",
};

function Detail({ g }) {
  if (g.status === "located") {
    return (
      <>
        <span className="loc-main">{areaSize(g.area)}</span>
        <span className="loc-sub num">
          {g.area.areaType === "CIRCLE" ? "Circle" : "Polygon"} · seen {fmtTime(Date.parse(g.lastLocationTime) / 1000)}
        </span>
      </>
    );
  }
  return (
    <>
      <span className="loc-main">
        <span className="pill pill-negative">{g.error?.status ?? "—"}</span>
        {ERROR_TEXT[g.error?.code] ?? "Location unavailable"}
      </span>
      {/* CAMARA codes carry an API prefix ("LOCATION_RETRIEVAL."); the full code stays in the tooltip. */}
      <span className="loc-sub" title={g.error?.code}>
        {g.error?.code?.split(".").pop() ?? "No error code"}
      </span>
      {g.lastKnownLocation && (
        <span className="loc-sub num">
          Last known location · {areaSize(g.lastKnownLocation.area)}
          {g.lastKnownLocation.lastLocationTime &&
            ` · seen ${fmtTime(Date.parse(g.lastKnownLocation.lastLocationTime) / 1000)}`}
        </span>
      )}
    </>
  );
}

function reasonText(g) {
  if (g.reason === "silent") return `after ${g.trigger ?? "a sensor"} went silent`;
  if (g.reason === "manual") return "on request";
  if (g.reason === "startup") return "at startup";
  return g.reason;
}

/**
 * Which of a gateway's sensors are silent, when not all are reporting. Whether the mesh as a
 * whole is cut off comes from the backend (the pill beside the gateway).
 */
function Health({ g, heard, silentIds }) {
  const sensors = g.sensors ?? [];
  const silent = sensors.filter((d) => silentIds.has(d));
  if (!silent.length) return null;
  const heardCount = sensors.filter((d) => heard.has(d)).length;
  return (
    <span className="loc-health">
      {silent.length} of {heardCount} {heardCount === 1 ? "sensor" : "sensors"} silent: {silent.join(", ")}
    </span>
  );
}

export default function LocationPanel({
  locations,
  meshes = [],
  error,
  selectedId,
  selectedGateway,
  silentIds,
  stalled = false,
  onSelect,
  onCheck,
  checking,
}) {
  const source = locations.find((l) => l.kind === "gateway")?.source;
  const gateways = locations.filter((l) => l.kind === "gateway");
  const meshAt = new Map(meshes.map((m) => [m.postcode, m]));
  const heard = new Set(locations.filter((l) => l.kind === "sensor").map((l) => l.device));
  // A picked gateway wins; otherwise the selected sensor's gateway is highlighted with it.
  const selectedSensor = selectedGateway ? null : selectedId;
  const activeGateway =
    selectedGateway ?? locations.find((l) => l.kind === "sensor" && l.device === selectedId)?.gateway;

  return (
    <section className="panel locations" aria-labelledby="loc-title">
      <header className="panel-head">
        <h2 id="loc-title">Network location</h2>
        <span className="panel-meta">
          {error
            ? "Couldn't load locations"
            : `Gateway areas from Telstra ${source === "sandbox" ? "sandbox" : "sandbox responses (saved)"} · install positions simulated`}
        </span>
      </header>
      <div className="locations-body">
        <LocationMap
          locations={locations}
          meshes={meshes}
          selectedId={selectedSensor}
          activeGateway={activeGateway}
          silentIds={silentIds}
          onSelect={onSelect}
        />
        <div className="loc-side">
          <p className="loc-note">
            Only gateways carry a SIM. Sensors relay to them over LoRa and keep the position recorded at install.
          </p>
          <ul className="loc-list">
            {gateways.map((g) => {
              const mesh = meshAt.get(g.mesh);
              const st = meshState(mesh?.classification);
              return (
              <li key={g.device} className={g.device === activeGateway ? "is-selected" : ""}>
                <button
                  type="button"
                  className="loc-row"
                  onClick={() => onSelect(g.device)}
                  aria-pressed={g.device === selectedGateway}
                >
                  <span className="loc-id">
                    <span className="loc-title">
                      <span className="mono id">{g.device}</span>
                      {mesh && <span className={`pill ${st.pill}`}>{st.label}</span>}
                    </span>
                    <span className="loc-site">
                      {g.site ?? "—"}
                      {mesh ? ` · ${mesh.postcode}` : ""}
                    </span>
                  </span>
                  <span className="loc-detail">
                    <Detail g={g} />
                  </span>
                </button>
                {!stalled && <Health g={g} heard={heard} silentIds={silentIds} />}
                <span className="loc-checked">
                  <span className="num loc-checked-text">
                    Checked {fmtTime(g.checkedAt)}, {reasonText(g)}
                  </span>
                  <button
                    type="button"
                    className="text-action"
                    onClick={() => onCheck(g.device)}
                    disabled={checking.has(g.device)}
                    aria-label={`Check ${g.device}'s location now`}
                  >
                    {checking.has(g.device) ? "Checking…" : "Check now"}
                  </button>
                </span>
                <span className="loc-sensors" aria-label={`Sensors relaying through ${g.device}`}>
                  {g.sensors.map((d) => {
                    const silent = silentIds.has(d);
                    const state = !heard.has(d) ? "not heard yet" : silent ? "silent" : null;
                    return (
                      <button
                        key={d}
                        type="button"
                        className={`sensor-chip mono ${silent ? "is-silent" : ""} ${d === selectedSensor ? "is-selected" : ""}`}
                        onClick={() => onSelect(d)}
                        aria-pressed={d === selectedSensor}
                        disabled={!heard.has(d)}
                        title={state ? `${d}, ${state}` : d}
                      >
                        {d}
                      </button>
                    );
                  })}
                </span>
              </li>
              );
            })}
            {!gateways.length && <li className="empty-row">No gateway has been located yet.</li>}
          </ul>
        </div>
      </div>
    </section>
  );
}
