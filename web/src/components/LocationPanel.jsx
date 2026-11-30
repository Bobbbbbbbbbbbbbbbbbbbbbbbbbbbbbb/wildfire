import { useEffect, useState } from "react";
import LocationMap from "./LocationMap";
import { fmtClock } from "../lib/telemetry";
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
        <span className="loc-main">Located by network</span>
        <span className="loc-sub num">seen {fmtClock(Date.parse(g.lastLocationTime) / 1000)}</span>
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
    </>
  );
}

/**
 * Each gateway's simulated cellular link (GET /connectivity/simulation, mock mode only),
 * and setLink() to cut or restore a SIM. Cutting it makes Telstra's Loss of Connectivity
 * API report the SIM gone (after its detection delay) and takes the gateway offline.
 */
function useLinks() {
  const [links, setLinks] = useState(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch("/api/connectivity/simulation")
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => alive && setLinks(d))
        .catch(() => {});
    load();
    const id = setInterval(load, 3000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [tick]);
  const setLink = (gateway, scenario) =>
    fetch("/api/connectivity/simulation", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ gateway, scenario }),
    }).finally(() => setTick((n) => n + 1));
  return { links, setLink };
}

function reasonText(g) {
  if (g.reason === "silent") return `after ${g.trigger ?? "a sensor"} went silent`;
  if (g.reason === "manual") return "on request";
  if (g.reason === "startup") return "at startup";
  return g.reason;
}

export default function LocationPanel({
  locations,
  meshes = [],
  error,
  selectedId,
  selectedGateway,
  silentIds,
  onSelect,
  onCheck,
  checking,
  fire,
}) {
  const { links, setLink } = useLinks();
  const gateways = locations.filter((l) => l.kind === "gateway");
  const meshAt = new Map(meshes.map((m) => [m.id ?? m.postcode, m]));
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
            : `Locations of installed devices`}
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
          fire={fire}
        />
        <div className="loc-side">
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
                <span className="loc-checked">
                  <span className="num">
                    Checked {fmtClock(g.checkedAt)}, {reasonText(g)}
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
                  {links?.[g.device] &&
                    (links[g.device].cellularState === "disconnected" ? (
                      <button
                        type="button"
                        className="text-action"
                        onClick={() => setLink(g.device, "connected")}
                        title="Bring this gateway's SIM back on the network"
                      >
                        Restore SIM
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="text-action is-danger"
                        onClick={() => setLink(g.device, "cellular_outage")}
                        title="Simulate this gateway's SIM losing the network: Telstra sends a Loss of Connectivity event about 20 s later"
                      >
                        Cut SIM
                      </button>
                    ))}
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
