// Geometry for the areas the Location Retrieval API returns (CIRCLE or POLYGON), and for
// placing sensors, satellite hotspots and incidents relative to each other.

export const M_PER_DEG_LAT = 111_320;
const EARTH_RADIUS_M = 6_371_000;
const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;

export function areaCentre(area) {
  if (area.areaType === "CIRCLE") return [area.center.latitude, area.center.longitude];
  const pts = area.boundary;
  return [
    pts.reduce((s, p) => s + p.latitude, 0) / pts.length,
    pts.reduce((s, p) => s + p.longitude, 0) / pts.length,
  ];
}

/** "670 × 530 m area" for a polygon's extent, "800 m radius" for a circle. */
export function areaSize(area) {
  if (area.areaType === "CIRCLE") return `${fmtMetres(area.radius)} radius`;
  const lats = area.boundary.map((p) => p.latitude);
  const lons = area.boundary.map((p) => p.longitude);
  const midLat = (Math.max(...lats) + Math.min(...lats)) / 2;
  const ns = (Math.max(...lats) - Math.min(...lats)) * M_PER_DEG_LAT;
  const ew = (Math.max(...lons) - Math.min(...lons)) * M_PER_DEG_LAT * Math.cos((midLat * Math.PI) / 180);
  return `${fmtMetres(ns)} × ${fmtMetres(ew)} area`;
}

export function fmtMetres(m) {
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 10) * 10} m`;
}

/** Great-circle distance in metres between two { latitude, longitude } points. */
export function distanceM(a, b) {
  const dLat = rad(b.latitude - a.latitude);
  const dLon = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Initial bearing from a to b in degrees: 0 = north, 90 = east. */
export function bearingDeg(a, b) {
  const y = Math.sin(rad(b.longitude - a.longitude)) * Math.cos(rad(b.latitude));
  const x =
    Math.cos(rad(a.latitude)) * Math.sin(rad(b.latitude)) -
    Math.sin(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.cos(rad(b.longitude - a.longitude));
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

const COMPASS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];

/** 135 -> "SE". */
export function compass(bearing) {
  return COMPASS[Math.round((((bearing % 360) + 360) % 360) / 22.5) % 16];
}

/** Mean position of a list of points. */
export function centroid(points) {
  return {
    latitude: points.reduce((s, p) => s + p.latitude, 0) / points.length,
    longitude: points.reduce((s, p) => s + p.longitude, 0) / points.length,
  };
}

/**
 * A flat local frame around `origin`: metres east (x) and north (y). Accurate to well under
 * a percent across the tens of kilometres a mesh and its surroundings cover.
 */
export function projector(origin) {
  const kx = M_PER_DEG_LAT * Math.cos(rad(origin.latitude));
  return {
    toXY: (p) => [(p.longitude - origin.longitude) * kx, (p.latitude - origin.latitude) * M_PER_DEG_LAT],
    toLatLon: ([x, y]) => ({ latitude: origin.latitude + y / M_PER_DEG_LAT, longitude: origin.longitude + x / kx }),
  };
}

/** The point `metres` from p along `bearing`. */
export function offsetPoint(p, bearing, metres) {
  const { toLatLon } = projector(p);
  return toLatLon([Math.sin(rad(bearing)) * metres, Math.cos(rad(bearing)) * metres]);
}

/** [[south, west], [north, east]] around the points, grown by `km` on every side. */
export function boundsAround(points, km = 0) {
  const lats = points.map((p) => p.latitude);
  const lons = points.map((p) => p.longitude);
  const s = Math.min(...lats);
  const n = Math.max(...lats);
  const dLat = (km * 1000) / M_PER_DEG_LAT;
  const dLon = (km * 1000) / (M_PER_DEG_LAT * Math.cos(rad((s + n) / 2)));
  return [
    [s - dLat, Math.min(...lons) - dLon],
    [n + dLat, Math.max(...lons) + dLon],
  ];
}

// GeoJSON positions are [longitude, latitude].
const asPoint = ([longitude, latitude]) => ({ latitude, longitude });

function inRing(xy, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > xy[1] !== yj > xy[1] && xy[0] < ((xj - xi) * (xy[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function segmentDistance([px, py], [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const k = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  return Math.hypot(px - (ax + k * dx), py - (ay + k * dy));
}

/**
 * Metres from p to a GeoJSON geometry: 0 inside a polygon, otherwise to the nearest edge or
 * point. Worked in a flat frame around p, which is accurate at the distances that matter here.
 */
export function distanceToGeometry(p, geometry) {
  if (!geometry) return Infinity;
  const { toXY } = projector(p);
  const at = (c) => toXY(asPoint(c));
  const toLine = (coords) => {
    if (coords.length === 1) return Math.hypot(...at(coords[0]));
    let best = Infinity;
    for (let i = 1; i < coords.length; i++) best = Math.min(best, segmentDistance([0, 0], at(coords[i - 1]), at(coords[i])));
    return best;
  };
  const toPolygon = (rings) => (inRing([0, 0], rings[0].map(at)) ? 0 : Math.min(...rings.map(toLine)));
  switch (geometry.type) {
    case "Point":
      return Math.hypot(...at(geometry.coordinates));
    case "MultiPoint":
    case "LineString":
      return geometry.type === "LineString" ? toLine(geometry.coordinates) : Math.min(...geometry.coordinates.map((c) => Math.hypot(...at(c))));
    case "MultiLineString":
      return Math.min(...geometry.coordinates.map(toLine));
    case "Polygon":
      return toPolygon(geometry.coordinates);
    case "MultiPolygon":
      return Math.min(...geometry.coordinates.map(toPolygon));
    case "GeometryCollection":
      return Math.min(Infinity, ...geometry.geometries.map((g) => distanceToGeometry(p, g)));
    default:
      return Infinity;
  }
}

/** A representative point for a geometry: the point itself, or the mean of its vertices. */
export function geometryAnchor(geometry) {
  if (!geometry) return null;
  if (geometry.type === "Point") return asPoint(geometry.coordinates);
  if (geometry.type === "GeometryCollection") {
    const point = geometry.geometries.find((g) => g.type === "Point");
    return geometryAnchor(point ?? geometry.geometries[0]);
  }
  const flat = [];
  const walk = (c) => (typeof c[0] === "number" ? flat.push(c) : c.forEach(walk));
  walk(geometry.coordinates);
  return flat.length ? centroid(flat.map(asPoint)) : null;
}
