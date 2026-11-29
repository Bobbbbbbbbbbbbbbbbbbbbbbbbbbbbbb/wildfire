import "leaflet/dist/leaflet.css";
import { useCallback, useEffect, useMemo, useRef } from "react";
import L from "leaflet";
import { meshState } from "../lib/mesh";
import { Circle, CircleMarker, MapContainer, Marker, Polygon, Polyline, TileLayer, Tooltip, useMap } from "react-leaflet";

const VICTORIA = [-37.4, 144.6];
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
export default function LocationMap({ locations, meshes = [], selectedId, activeGateway, silentIds, onSelect }) {
  const gateways = useMemo(() => locations.filter((l) => l.kind === "gateway"), [locations]);
  const sensors = useMemo(() => locations.filter((l) => l.kind === "sensor" && l.position), [locations]);
  const meshOfGateway = useMemo(() => Object.fromEntries(meshes.map((m) => [m.gateway.id, m.classification])), [meshes]);
  const gatewayAt = useMemo(() => Object.fromEntries(gateways.map((g) => [g.device, g.position])), [gateways]);
  const corners = useMemo(
    () => [
      ...gateways.flatMap((g) => (g.area ? areaCorners(g.area) : [ll(g.position)])),
      ...sensors.map((s) => ll(s.position)),
    ],
    [gateways, sensors],
  );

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
