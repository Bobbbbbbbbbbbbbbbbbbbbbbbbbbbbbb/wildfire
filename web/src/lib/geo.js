// Geometry for the areas the Location Retrieval API returns (CIRCLE or POLYGON).

const M_PER_DEG_LAT = 111_320;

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

function fmtMetres(m) {
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 10) * 10} m`;
}
