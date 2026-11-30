import "leaflet/dist/leaflet.css";
import { useCallback, useEffect, useMemo, useRef } from "react";
import L from "leaflet";
import { meshState } from "../lib/mesh";
import { Circle, CircleMarker, MapContainer, Marker, Polygon, Polyline, TileLayer, Tooltip, useMap } from "react-leaflet";

const VICTORIA = [-37.4, 144.6];
const FIRE = "#ff4d5e";
const NEXT_30 = "#ff8f45";
const NEXT_60 = "#ffc25e";
const BURNT_RADIUS_KM = 0.8; // around each alerted sensor
const FORECAST_SPREAD_DEG = 12; // how fast the forecast widens either side
const FIT_WITHIN_KM = 50; // keeps Footscray in view, leaves Prospect (SA) out

// A point `km` along `bearing` (degrees from north) from [lat, lon].
function offset([lat, lon], bearing, km) {
  const r = (bearing * Math.PI) / 180;
  const dLat = (km * Math.cos(r)) / 111.32;
  const dLon = (km * Math.sin(r)) / (111.32 * Math.cos((lat * Math.PI) / 180));
  return [lat + dLat, lon + dLon];
}

// Convex hull of [x, y] points (monotone chain), for the burnt area.
function hull(points) {
  const pts = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list) => {
    const out = [];
    for (const p of list) {
      while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop();
      out.push(p);
    }
    out.pop();
    return out;
  };
  return [...half(pts), ...half([...pts].reverse())];
}

/**
 * The tracked fire, the way fire-spread maps show it.
 * - Burnt area: everywhere a sensor has alerted, from where the fire started. It only
 *   grows, following the path the fire took, whichever way it is heading now.
 * - Forecast: the front now, and where it should be in 30 min and 1 h at the tracked
 *   speed and direction. This part turns when the fire changes direction.
 */
function FireSpread({ fire }) {
  const ref = [fire.front.latitude, fire.front.longitude];
  const h = fire.headingDeg;
  const kmLon = 111.32 * Math.cos((ref[0] * Math.PI) / 180);
  const ux = Math.sin((h * Math.PI) / 180);
  const uy = Math.cos((h * Math.PI) / 180);

  // Each burnt sensor's position along the direction of travel and across it (positive =
  // right-hand side looking the way the fire is going).
  const placed = fire.alerts.map((a) => {
    const x = (a.lon - ref[1]) * kmLon;
    const y = (a.lat - ref[0]) * 111.32;
    return { along: x * ux + y * uy, across: x * uy - y * ux };
  });
  // The front line sits at the leading edge of the burnt sensors and spans exactly the
  // burnt width: from the outermost sensor on one side to the outermost on the other.
  const lead = Math.max(...placed.map((p) => p.along)) + BURNT_RADIUS_KM;
  const lo = Math.min(...placed.map((p) => p.across)) - BURNT_RADIUS_KM;
  const hi = Math.max(...placed.map((p) => p.across)) + BURNT_RADIUS_KM;

  // Forecast lines ahead of it, widening gently.
  const spread = Math.tan((FORECAST_SPREAD_DEG * Math.PI) / 180);
  const at = (along, across) => offset(offset(ref, h, along), h + 90, across);
  const ends = (d) => [at(lead + d, lo - d * spread), at(lead + d, hi + d * spread)];
  const line = (d) => ends(d);
  const band = (d1, d2) => [...ends(d1), ...ends(d2).reverse()];
  const in30 = fire.speedKmh * 0.5;
  const in60 = fire.speedKmh;

  // Burnt area: a hull around every alerted sensor (each given a small radius) and the
  // front line, so it fills up to the front.
  const toKm = ([lat, lon]) => [lon * kmLon, lat * 111.32];
  const points = [
    ...fire.alerts.flatMap((a) =>
      Array.from({ length: 16 }, (_, i) => {
        const t = (i / 16) * 2 * Math.PI;
        const [x, y] = toKm([a.lat, a.lon]);
        return [x + BURNT_RADIUS_KM * Math.cos(t), y + BURNT_RADIUS_KM * Math.sin(t)];
      }),
    ),
    ...line(0).map(toKm),
  ];
  const burnt = fire.alerts.length ? hull(points).map(([x, y]) => [y / 111.32, x / kmLon]) : [];

  // Labels sit at the right-hand end of each line (looking along the direction of travel).
  const label = (d, text, cls = "") => (
    <Tooltip position={ends(d)[1]} direction="right" offset={[6, 0]} permanent className={`map-label map-label-fire ${cls}`}>
      {text}
    </Tooltip>
  );
  const fill = (positions, colour, opacity) => (
    <Polygon positions={positions} interactive={false} pathOptions={{ stroke: false, fillColor: colour, fillOpacity: opacity }} />
  );

  return (
    <>
      {burnt.length > 2 && (
        <Polygon
          positions={burnt}
          interactive={false}
          pathOptions={{ color: FIRE, weight: 1, opacity: 0.6, fillColor: FIRE, fillOpacity: 0.22 }}
        />
      )}
      {fill(band(0, in30), NEXT_30, 0.16)}
      {fill(band(in30, in60), NEXT_60, 0.09)}
      <Polyline positions={line(in60)} interactive={false} pathOptions={{ color: NEXT_60, weight: 1.5, dashArray: "4 5", opacity: 0.9 }} />
      <Polyline positions={line(in30)} interactive={false} pathOptions={{ color: NEXT_30, weight: 1.5, dashArray: "4 5", opacity: 0.9 }} />
      <Polyline positions={line(0)} interactive={false} pathOptions={{ color: FIRE, weight: 3, opacity: 0.95, lineCap: "round" }} />
      {label(in60, "+1 h", "is-forecast")}
      {label(in30, "+30 min", "is-forecast")}
      {label(0, `Front now · ${fire.compass} ~${fire.speedKmh} km/h`)}
    </>
  );
}
const DATA = "#ff8f45";
const OTHER = "#8fa3c8";

function areaCorners(a) {
  if (a.areaType !== "CIRCLE") return a.boundary.map((p) => [p.latitude, p.longitude]);
  const dLat = a.radius / 111_320;
  const dLon = dLat / Math.cos((a.center.latitude * Math.PI) / 180);
  return [
    [a.center.latitude - dLat, a.center.longitude - dLon],
    [a.center.latitude + dLat, a.center.longitude + dLon],
  ];
}

// Keep the gateway areas and every install position in view. Leaflet measures its box
// once, so re-measure and re-fit whenever the panel's size changes, until the user
// drags or zooms; after that the view is theirs.
function FitAreas({ corners: next }) {
  const map = useMap();
  const corners = useRef([]);
  const userMoved = useRef(false);
  const fitting = useRef(false);

  const fit = useCallback(() => {
    map.invalidateSize();
    if (userMoved.current || !corners.current.length) return;
    fitting.current = true;
    map.fitBounds(corners.current, { padding: [16, 16], maxZoom: 16, animate: false });
    fitting.current = false;
  }, [map]);

  // Polls hand over a new array every few seconds; refit only when the points change.
  const key = JSON.stringify(next);
  useEffect(() => {
    corners.current = JSON.parse(key);
    fit();
  }, [key, fit]);

  useEffect(() => {
    const ro = new ResizeObserver(fit);
    ro.observe(map.getContainer());
    const mark = () => {
      if (!fitting.current) userMoved.current = true;
    };
    map.on("dragstart zoomstart", mark);
    return () => {
      ro.disconnect();
      map.off("dragstart zoomstart", mark);
    };
  }, [map, fit]);
  return null;
}

const GATEWAY_ICON = {
  idle: L.divIcon({ className: "gw-icon", iconSize: [12, 12] }),
  active: L.divIcon({ className: "gw-icon is-active", iconSize: [14, 14] }),
  down: L.divIcon({ className: "gw-icon is-down", iconSize: [14, 14] }),
};

const ll = (p) => [p.latitude, p.longitude];

function AreaShape({ area, pathOptions }) {
  return area.areaType === "CIRCLE" ? (
    <Circle center={ll(area.center)} radius={area.radius} pathOptions={pathOptions} interactive={false} />
  ) : (
    <Polygon positions={area.boundary.map(ll)} pathOptions={pathOptions} interactive={false} />
  );
}

/**
 * The mesh. Each gateway (square) carries the SIM, so its network area, at its true
 * size, is drawn around it; sensors (dots) sit at their install positions with a line
 * to the gateway they relay through. The selected sensor and its gateway take the data
 * hue (or a picked gateway on its own); a silent sensor is faded with a dashed link.
 * A gateway whose mesh is in outage turns red and says so in its label.
 */
export default function LocationMap({ locations, meshes = [], selectedId, activeGateway, silentIds, onSelect, fire }) {
  const gateways = useMemo(() => locations.filter((l) => l.kind === "gateway"), [locations]);
  const sensors = useMemo(() => locations.filter((l) => l.kind === "sensor" && l.position), [locations]);
  const meshOfGateway = useMemo(() => Object.fromEntries(meshes.map((m) => [m.gateway.id, m.classification])), [meshes]);
  const gatewayAt = useMemo(() => Object.fromEntries(gateways.map((g) => [g.device, g.position])), [gateways]);
  // Fit the main group of sites; a far-off test site (another city or state) would
  // otherwise zoom the map out until the fire area is a dot. Those stay reachable by panning.
  const corners = useMemo(() => {
    const all = [
      ...gateways.flatMap((g) => (g.area ? areaCorners(g.area) : [ll(g.position)])),
      ...sensors.map((s) => ll(s.position)),
    ];
    if (!all.length) return all;
    const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
    const mid = [median(all.map((p) => p[0])), median(all.map((p) => p[1]))];
    const km = (p) => Math.hypot((p[0] - mid[0]) * 111.32, (p[1] - mid[1]) * 111.32 * Math.cos((mid[0] * Math.PI) / 180));
    return all.filter((p) => km(p) <= FIT_WITHIN_KM);
  }, [gateways, sensors]);

  return (
    <div className="map">
      <MapContainer center={VICTORIA} zoom={8} scrollWheelZoom={false} className="map-canvas" attributionControl>
        {/* OpenStreetMap's standard tiles, darkened in CSS (.map .leaflet-tile-pane) to sit on the blue theme. */}
        <TileLayer
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          maxZoom={19}
        />
        <FitAreas corners={corners} />

        {/* Sensors that have reported a fire alert, ringed in red. */}
        {(fire?.alerts ?? []).map((a) => (
          <CircleMarker
            key={`${a.sensor}-fire`}
            center={[a.lat, a.lon]}
            radius={11}
            interactive={false}
            pathOptions={{ color: FIRE, weight: 2, fill: false, opacity: 0.9 }}
          />
        ))}
        {fire?.status === "tracking" && <FireSpread fire={fire} />}

        {gateways.map((g) => {
          if (!g.area) return null;
          const active = g.device === activeGateway;
          const colour = active ? DATA : OTHER;
          return (
            <AreaShape
              key={`${g.device}-area`}
              area={g.area}
              pathOptions={{ color: colour, weight: active ? 2 : 1.5, fillColor: colour, fillOpacity: active ? 0.14 : 0.06 }}
            />
          );
        })}

        {sensors.map((s) => {
          const to = gatewayAt[s.gateway];
          if (!to) return null;
          const selected = s.device === selectedId;
          return (
            <Polyline
              key={`${s.device}-link`}
              positions={[ll(s.position), ll(to)]}
              interactive={false}
              pathOptions={{
                color: selected ? DATA : OTHER,
                weight: 1,
                opacity: selected ? 0.9 : 0.5,
                dashArray: silentIds.has(s.device) ? "3 4" : null,
              }}
            />
          );
        })}

        {sensors.map((s) => {
          const selected = s.device === selectedId;
          const silent = silentIds.has(s.device);
          const colour = selected ? DATA : OTHER;
          return (
            <CircleMarker
              key={s.device}
              center={ll(s.position)}
              radius={selected ? 6 : 5}
              pathOptions={{ color: "#070d1a", weight: 2, fillColor: colour, fillOpacity: silent ? 0.4 : 1 }}
              eventHandlers={{ click: () => onSelect(s.device) }}
            >
              {/* Sensors sit 300-400 m apart, so only the selected one keeps its label; the rest show on hover. */}
              <Tooltip
                key={selected ? "pinned" : "hover"}
                direction="right"
                offset={[8, 0]}
                permanent={selected}
                className="map-label"
              >
                {s.device}
                {silent ? " · silent" : ""}
              </Tooltip>
            </CircleMarker>
          );
        })}

        {gateways.map((g) => (
          <Marker
            key={g.device}
            position={ll(g.position)}
            icon={
              meshOfGateway[g.device] === "mesh-outage"
                ? GATEWAY_ICON.down
                : g.device === activeGateway
                  ? GATEWAY_ICON.active
                  : GATEWAY_ICON.idle
            }
            keyboard={false}
            eventHandlers={{ click: () => onSelect(g.device) }}
          >
            <Tooltip direction="left" offset={[-8, 0]} permanent className="map-label map-label-gw">
              {g.device}
              {meshState(meshOfGateway[g.device]).short && ` · ${meshState(meshOfGateway[g.device]).short}`}
              {g.status === "located" ? "" : ` · ${g.error?.status ?? "no fix"}`}
            </Tooltip>
          </Marker>
        ))}
      </MapContainer>
    </div>
  );
}
