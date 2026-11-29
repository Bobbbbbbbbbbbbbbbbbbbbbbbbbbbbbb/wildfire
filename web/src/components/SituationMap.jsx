import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { useEffect, useMemo, useRef } from "react";
import { Circle, CircleMarker, MapContainer, Marker, Polygon, Polyline, TileLayer, Tooltip, useMap } from "react-leaflet";
import { boundsAround, offsetPoint } from "../lib/geo";
import { meshState } from "../lib/mesh";
import { BANDS, HOTSPOT_COLOUR, WARNING_COLOURS, bandOf } from "../lib/risk";
import { fmtAge, fmtClock, fmtTime } from "../lib/telemetry";

const ACCENT = "#5b9bff";
const RING = "#f5f7fb";
const SURFACE = "#070d1a";
const NEUTRAL = "#8fa3c8";
const ll = (p) => [p.latitude, p.longitude];

// Hotspots fade with age: under 6 h, under 24 h, older.
const hotspotIcon = (opacity) =>
  L.divIcon({
    className: "hs-icon",
    iconSize: [14, 14],
    html: `<svg width="14" height="14" viewBox="0 0 14 14" style="opacity:${opacity}"><path d="M7 1.5 13 12.5H1Z" fill="${HOTSPOT_COLOUR}" stroke="${SURFACE}" stroke-width="1.5" stroke-linejoin="round"/></svg>`,
  });
const HOTSPOT_ICONS = [hotspotIcon(1), hotspotIcon(0.7), hotspotIcon(0.4)];
const hotspotAgeBucket = (ageS) => (ageS < 6 * 3600 ? 0 : ageS < 24 * 3600 ? 1 : 2);

// VicEmergency items: a lettered badge, so the level reads without colour.
const BADGES = {
  emergency: ["E", "Emergency Warning"],
  "watch-act": ["W", "Watch and Act"],
  advice: ["A", "Advice"],
  incident: ["F", "Fire incident"],
  "planned-burn": ["P", "Planned burn"],
};
const badgeIcon = (key) =>
  L.divIcon({ className: `inc-icon inc-${key}`, iconSize: [18, 18], html: `<span>${BADGES[key][0]}</span>` });
const BADGE_ICONS = Object.fromEntries(Object.keys(BADGES).map((k) => [k, badgeIcon(k)]));
const badgeKey = (item) => (item.kind === "warning" ? item.level ?? "advice" : item.kind === "planned-burn" ? "planned-burn" : "incident");
const WARNING_DASH = { emergency: null, "watch-act": "8 5", advice: "2 5" };

const GATEWAY_ICONS = {
  idle: L.divIcon({ className: "gw-icon", iconSize: [12, 12] }),
  down: L.divIcon({ className: "gw-icon is-down", iconSize: [14, 14] }),
};

// Text labels as icons, cached so re-renders hand Leaflet the same icon and it leaves the DOM alone.
const labelIcons = new Map();
function labelIcon(text, cls = "") {
  const key = `${cls}|${text}`;
  if (!labelIcons.has(key)) {
    if (labelIcons.size > 200) labelIcons.clear();
    labelIcons.set(key, L.divIcon({ className: `map-text ${cls}`, iconSize: null, html: `<span>${text}</span>` }));
  }
  return labelIcons.get(key);
}

/** GeoJSON polygons in a geometry, as Leaflet [lat, lon] rings. */
function polygonsOf(geometry) {
  if (!geometry) return [];
  if (geometry.type === "Polygon") return [geometry.coordinates.map((ring) => ring.map(([x, y]) => [y, x]))];
  if (geometry.type === "MultiPolygon") return geometry.coordinates.map((poly) => poly.map((ring) => ring.map(([x, y]) => [y, x])));
  if (geometry.type === "GeometryCollection") return geometry.geometries.flatMap(polygonsOf);
  return [];
}

/** Fits the mesh on first sight and when the panel resizes, until the user moves the map. */
function Fit({ bounds, command }) {
  const map = useMap();
  const moved = useRef(false);
  const fitting = useRef(false);
  // Polls hand over a new array every second; refit only when the points change.
  const key = bounds ? JSON.stringify(bounds) : null;

  useEffect(() => {
    if (!key) return;
    const target = JSON.parse(key);
    const fit = () => {
      map.invalidateSize();
      if (moved.current) return;
      fitting.current = true;
      map.fitBounds(target, { padding: [24, 24], maxZoom: 15, animate: false });
      fitting.current = false;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(map.getContainer());
    const mark = () => {
      if (!fitting.current) moved.current = true;
    };
    map.on("dragstart zoomstart", mark);
    return () => {
      ro.disconnect();
      map.off("dragstart zoomstart", mark);
    };
  }, [map, key]);

  // An explicit "fit" from the toolbar overrides the user's view once.
  useEffect(() => {
    if (!command?.bounds) return;
    fitting.current = true;
    map.fitBounds(command.bounds, { padding: [24, 24], maxZoom: 15 });
    fitting.current = false;
  }, [map, command]);
  return null;
}

/** Brings the selected alert into view: all of it when it spans several places, else its spot. */
function Focus({ focus }) {
  const map = useMap();
  const id = focus?.position || focus?.bounds ? focus.id : null;
  const lat = focus?.position?.latitude;
  const lon = focus?.position?.longitude;
  const boundsKey = focus?.bounds ? JSON.stringify(focus.bounds) : null;
  const want = focus?.zoom ?? 14;
  useEffect(() => {
    if (!id) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (boundsKey) {
      const opts = { padding: [40, 40], maxZoom: 15 };
      if (reduce) map.fitBounds(JSON.parse(boundsKey), opts);
      else map.flyToBounds(JSON.parse(boundsKey), { ...opts, duration: 0.6 });
      return;
    }
    const zoom = Math.max(map.getZoom(), want);
    if (reduce) map.setView([lat, lon], zoom);
    else map.flyTo([lat, lon], zoom, { duration: 0.6 });
  }, [map, id, lat, lon, boundsKey, want]);
  return null;
}

function Spread({ spread }) {
  const length = Math.min(4000, Math.max(600, spread.speed * 15 * 60)); // 15 minutes of travel
  const tip = offsetPoint(spread.origin, spread.bearing, length);
  const barbs = [spread.bearing + 155, spread.bearing - 155].map((b) => offsetPoint(tip, b, length * 0.18));
  const style = { color: "#f5f7fb", weight: 2.5, opacity: 0.95 };
  return (
    <>
      <Polyline positions={[ll(spread.origin), ll(tip)]} pathOptions={style} interactive={false} />
      <Polyline positions={[ll(barbs[0]), ll(tip), ll(barbs[1])]} pathOptions={style} interactive={false} />
      <Marker
        position={ll(tip)}
        icon={labelIcon(`${spread.compass} · ${spread.kmh.toFixed(1)} km/h`, "map-text-strong")}
        interactive={false}
        keyboard={false}
      />
      {spread.projections?.map((p) => (
        <Marker
          key={p.gateway}
          position={ll(offsetPoint(p.position, 180, 350))}
          icon={labelIcon(`front ~${fmtClock(p.t)}`, "map-text-warn")}
          interactive={false}
          keyboard={false}
        />
      ))}
    </>
  );
}

/**
 * The situation: the mesh coloured by risk, gateways the backend reports down, the estimated fire front, and
 * outside evidence (satellite hotspots, VicEmergency incidents and warnings) around it.
 */
export default function SituationMap({
  gateways,
  sensors,
  devices,
  risingIds = new Set(),
  meshes = [],
  suspectIds,
  hotspots,
  incidents,
  spread,
  layers,
  focus,
  fitCommand,
  now,
  onPickDevice,
}) {
  const byId = useMemo(() => new Map(devices.map((d) => [d.id, d])), [devices]);
  const stateOf = useMemo(() => new Map(meshes.map((m) => [m.gateway.id, m.classification])), [meshes]);
  const placed = sensors.filter((s) => s.position);
  const gatewayAt = useMemo(() => Object.fromEntries(gateways.map((g) => [g.device, g.position])), [gateways]);
  const meshPoints = [...gateways.map((g) => g.position).filter(Boolean), ...placed.map((s) => s.position)];
  const meshBounds = meshPoints.length ? boundsAround(meshPoints, 0.8) : null;
  const related = new Set(focus?.related ?? []);
  // Labels pinned for a handful of devices help; for a whole front they pile up.
  const pinLabels = related.size <= 3;

  return (
    <div className="map situation-map">
      <MapContainer
        center={[-37.42, 145.13]}
        zoom={12}
        scrollWheelZoom={false}
        className="map-canvas"
        attributionControl
      >
        <TileLayer
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors · Hotspots: <a href="https://hotspots.dea.ga.gov.au/">DEA</a> · Incidents: <a href="https://emergency.vic.gov.au/">VicEmergency</a>'
          maxZoom={19}
        />
        <Fit bounds={meshBounds} command={fitCommand} />
        <Focus focus={focus} />

        {layers.burnt &&
          incidents
            .filter((i) => i.kind === "burn-area")
            .flatMap((i) =>
              polygonsOf(i.geometry).map((rings, k) => (
                <Polygon
                  key={`${i.id}-${k}`}
                  positions={rings}
                  pathOptions={{ color: "#8492ab", weight: 1, fillColor: "#8492ab", fillOpacity: 0.12 }}
                >
                  <Tooltip className="map-label" sticky>
                    Burnt area · {i.title} · {i.created ? new Date(i.created * 1000).toLocaleDateString() : "date unknown"}
                  </Tooltip>
                </Polygon>
              ))
            )}

        {layers.incidents &&
          incidents
            .filter((i) => i.kind === "warning")
            .flatMap((i) =>
              polygonsOf(i.geometry).map((rings, k) => (
                <Polygon
                  key={`${i.id}-area-${k}`}
                  positions={rings}
                  interactive={false}
                  pathOptions={{
                    color: WARNING_COLOURS[i.level] ?? WARNING_COLOURS.advice,
                    weight: 1.5,
                    dashArray: WARNING_DASH[i.level] ?? WARNING_DASH.advice,
                    fillColor: WARNING_COLOURS[i.level] ?? WARNING_COLOURS.advice,
                    fillOpacity: 0.08,
                  }}
                />
              ))
            )}

        {layers.areas &&
          gateways
            .filter((g) => g.area)
            .map((g) =>
              g.area.areaType === "CIRCLE" ? (
                <Circle key={`${g.device}-area`} center={ll(g.area.center)} radius={g.area.radius} interactive={false} pathOptions={{ color: NEUTRAL, weight: 1, fillOpacity: 0.04 }} />
              ) : (
                <Polygon key={`${g.device}-area`} positions={g.area.boundary.map(ll)} interactive={false} pathOptions={{ color: NEUTRAL, weight: 1, fillOpacity: 0.04 }} />
              )
            )}

        {placed.map((s) => {
          const to = gatewayAt[s.gateway];
          return to ? (
            <Polyline
              key={`${s.device}-link`}
              positions={[ll(s.position), ll(to)]}
              interactive={false}
              pathOptions={{ color: NEUTRAL, weight: 1, opacity: 0.35, dashArray: byId.get(s.device)?.silent ? "3 4" : null }}
            />
          ) : null;
        })}

        {layers.hotspots &&
          hotspots.map((h) => (
            <Marker key={h.id} position={ll(h.position)} icon={HOTSPOT_ICONS[hotspotAgeBucket(now - h.time)]} keyboard={false}>
              <Tooltip className="map-label" direction="top" offset={[0, -6]}>
                Satellite hotspot · {fmtTime(h.time)} ({fmtAge(Math.max(0, now - h.time))} ago)
                <br />
                {[h.satellite, h.sensor].filter(Boolean).join(" ")}
                {h.confidence !== null ? ` · ${h.confidence}% confidence` : ""}
                {h.accuracy ? ` · ${h.accuracy}` : ""}
              </Tooltip>
            </Marker>
          ))}

        {layers.incidents &&
          incidents
            .filter((i) => i.kind !== "burn-area")
            .map((i) => (
              <Marker key={i.id} position={ll(i.anchor)} icon={BADGE_ICONS[badgeKey(i)]} keyboard={false}>
                <Tooltip className="map-label" direction="top" offset={[0, -8]}>
                  {BADGES[badgeKey(i)][1]}
                  {i.subcategory && i.subcategory !== i.category ? ` · ${i.subcategory}` : ""}
                  <br />
                  {[i.location ?? i.title, i.status].filter(Boolean).join(" · ")}
                </Tooltip>
              </Marker>
            ))}

        {placed.map((s) => {
          const d = byId.get(s.device);
          const band = d && !d.silent ? bandOf(d, risingIds.has(s.device)) : "normal";
          const colour = layers.risk ? BANDS[band].colour : NEUTRAL;
          const silent = !d || d.silent;
          const suspect = suspectIds.has(s.device);
          const isRelated = related.has(s.device);
          const label = !d
            ? `${s.device} · not heard yet`
            : d.silent
              ? `${s.device} · silent ${fmtAge(d.age)}${suspect ? " · possible fire damage" : ""}`
              : `${s.device} · air quality ${d.score} · ${BANDS[band].label}`;
          // Sensors sit 300-400 m apart, so only the selected alert's devices keep a label, a
          // short one; colour, size and the ring carry the rest, with the full label on hover.
          const pinned = isRelated && pinLabels;
          const short = !d ? s.device : d.silent ? `${s.device} · silent` : `${s.device} · ${d.score}`;
          return (
            <CircleMarker
              key={s.device}
              center={ll(s.position)}
              radius={layers.risk ? BANDS[band].radius : 5}
              pathOptions={{
                color: isRelated ? ACCENT : suspect ? BANDS.fire.colour : band === "fire" && layers.risk ? RING : SURFACE,
                weight: isRelated || suspect || (band === "fire" && layers.risk) ? 2.5 : 2,
                dashArray: silent ? "2 3" : null,
                fillColor: colour,
                fillOpacity: silent ? 0.15 : 1,
              }}
              eventHandlers={{ click: () => onPickDevice?.(s.device) }}
            >
              <Tooltip key={pinned ? "pinned" : "hover"} direction="right" offset={[8, 0]} permanent={pinned} className="map-label">
                {pinned ? short : label}
              </Tooltip>
            </CircleMarker>
          );
        })}

        {gateways
          .filter((g) => g.position)
          .map((g) => {
            const state = stateOf.get(g.device);
            return (
              <Marker key={g.device} position={ll(g.position)} icon={state === "mesh-outage" ? GATEWAY_ICONS.down : GATEWAY_ICONS.idle} keyboard={false}>
                <Tooltip direction="left" offset={[-8, 0]} permanent className="map-label map-label-gw">
                  {g.device}
                  {meshState(state).short && ` · ${meshState(state).short}`}
                </Tooltip>
              </Marker>
            );
          })}

        {layers.spread && spread?.ok && <Spread spread={spread} />}

        {focus?.position && !focus.related?.length && (
          <CircleMarker center={ll(focus.position)} radius={14} interactive={false} pathOptions={{ color: ACCENT, weight: 2, fill: false }} />
        )}
      </MapContainer>
    </div>
  );
}
