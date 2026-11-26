import "leaflet/dist/leaflet.css";
import { Fragment, useCallback, useEffect, useMemo, useRef } from "react";
import { Circle, CircleMarker, MapContainer, Polygon, TileLayer, Tooltip, useMap } from "react-leaflet";
import { areaCentre } from "../lib/geo";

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

// Keep the located areas (not just their centres) in view. Leaflet measures its box
// once, so re-measure and re-fit whenever the panel's size changes, until the user
// drags or zooms; after that the view is theirs.
function FitAreas({ areas }) {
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

  useEffect(() => {
    const hadNone = !corners.current.length;
    corners.current = areas.flatMap(areaCorners);
    if (hadNone) fit();
  }, [areas, fit]);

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

/**
 * Each detector's network location. The true area (polygon or circle, at its real size)
 * is drawn, plus a fixed-size dot for the detector's install position.
 * The selected device takes the data hue; a silent detector's area is dashed.
 */
export default function LocationMap({ locations, selectedId, silentIds, onSelect }) {
  const located = useMemo(() => locations.filter((l) => l.status === "located"), [locations]);
  const points = useMemo(() => located.map((l) => areaCentre(l.area)), [located]);
  const areas = useMemo(() => located.map((l) => l.area), [located]);

  return (
    <div className="map">
      <MapContainer center={VICTORIA} zoom={8} scrollWheelZoom={false} className="map-canvas" attributionControl>
        {/* OpenStreetMap's standard tiles, darkened in CSS (.map .leaflet-tile-pane) to sit on the blue theme. */}
        <TileLayer
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          maxZoom={19}
        />
        <FitAreas areas={areas} />
        {located.map((l, i) => {
          const selected = l.device === selectedId;
          const silent = silentIds.has(l.device);
          const colour = selected ? DATA : OTHER;
          const path = {
            color: colour,
            weight: selected ? 2 : 1.5,
            dashArray: silent ? "4 4" : null,
            fillColor: colour,
            fillOpacity: selected ? 0.18 : 0.08,
          };
          const events = { click: () => onSelect(l.device) };
          return (
            <Fragment key={l.device}>
              {l.area.areaType === "CIRCLE" ? (
                <Circle
                  center={[l.area.center.latitude, l.area.center.longitude]}
                  radius={l.area.radius}
                  pathOptions={path}
                  eventHandlers={events}
                />
              ) : (
                <Polygon
                  positions={l.area.boundary.map((p) => [p.latitude, p.longitude])}
                  pathOptions={path}
                  eventHandlers={events}
                />
              )}
              <CircleMarker
                center={points[i]}
                radius={selected ? 6 : 5}
                pathOptions={{ color: "#070d1a", weight: 2, fillColor: colour, fillOpacity: silent ? 0.45 : 1 }}
                eventHandlers={events}
              >
                {/* Nodes sit ~300 m apart, so only the selected one keeps its label; the rest show on hover. */}
                <Tooltip
                  key={selected ? "pinned" : "hover"}
                  direction="right"
                  offset={[8, 0]}
                  permanent={selected}
                  className="map-label"
                >
                  {l.device}
                  {silent ? " · silent" : ""}
                </Tooltip>
              </CircleMarker>
            </Fragment>
          );
        })}
      </MapContainer>
    </div>
  );
}
