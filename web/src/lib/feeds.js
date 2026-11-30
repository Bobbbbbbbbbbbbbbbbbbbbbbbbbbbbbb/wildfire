// Outside data for the map overlays and alerts. The browser reads both feeds through the
// dashboard's own server (nginx, or Vite in development; see web/default.conf.template):
// VicEmergency's CDN doesn't send CORS headers reliably.

import { geometryAnchor } from "./geo.js";

/** Digital Earth Australia Hotspots: satellite fire detections from the last three days. */
export const DEA_HOTSPOTS_WFS = "/feeds/hotspots"; // -> https://hotspots.dea.ga.gov.au/geoserver/public/wfs
export const DEA_HOTSPOTS_ABOUT = "https://hotspots.dea.ga.gov.au/";

/** VicEmergency: incidents, warnings and burnt areas, plus fire danger ratings and total fire bans. */
export const VICEMERGENCY_FEED = "/feeds/vicemergency"; // -> https://emergency.vic.gov.au/public/osom-geojson.json
export const VICEMERGENCY_ABOUT = "https://emergency.vic.gov.au/respond/";

/**
 * WFS GetFeature for hotspots inside bounds ([[south, west], [north, east]]). This server
 * reads an EPSG:4326 bbox as longitude,latitude; the whole-country file is ~85 MB.
 */
export function hotspotsUrl([[south, west], [north, east]]) {
  const q = new URLSearchParams({
    service: "WFS",
    version: "1.1.0",
    request: "GetFeature",
    typeName: "public:hotspots_three_days",
    outputFormat: "application/json",
    srsName: "EPSG:4326",
    bbox: [west, south, east, north].map((v) => v.toFixed(4)).join(",") + ",EPSG:4326",
  });
  return `${DEA_HOTSPOTS_WFS}?${q}`;
}

const seconds = (iso) => {
  const t = Date.parse(iso ?? "");
  return Number.isFinite(t) ? t / 1000 : null;
};

/** GeoJSON from the WFS -> [{ id, position, time, satellite, sensor, confidence, power, accuracy }]. */
export function parseHotspots(geojson) {
  const out = [];
  for (const f of geojson?.features ?? []) {
    const p = f.properties ?? {};
    const [longitude, latitude] = f.geometry?.coordinates ?? [p.longitude, p.latitude];
    const time = seconds(p.datetime);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || time === null) continue;
    out.push({
      id: String(p.id ?? f.id),
      position: { latitude, longitude },
      time,
      satellite: p.satellite ?? null,
      sensor: p.sensor ?? null,
      confidence: Number.isFinite(p.confidence) ? p.confidence : null,
      power: Number.isFinite(p.power) ? p.power : null,
      accuracy: p.accuracy ?? null,
    });
  }
  return out.sort((a, b) => b.time - a.time);
}

const WARNING_LEVELS = {
  "Emergency Warning": "emergency",
  "Watch and Act": "watch-act",
  Advice: "advice",
};

/** Bushfires, grass and scrub fires, planned burns, burnt areas and fire warnings. */
function isFire(p) {
  const text = [p.category1, p.category2, p.cap?.event, p.cap?.category].filter(Boolean).join(" ");
  return /fire|burn/i.test(text);
}

/** Fires that are about buildings or vehicles rather than the landscape. */
function isStructureFire(p) {
  return /structure|building|car|vehicle|rubbish|chimney/i.test(p.category2 ?? "");
}

function kindOf(p) {
  if (p.feedType === "warning") return "warning";
  if (p.feedType === "burn-area") return "burn-area";
  if (/planned burn/i.test(p.category1 ?? "")) return "planned-burn";
  return "incident";
}

/** The VicEmergency feed -> { items, conditions }. */
export function parseVicEmergency(geojson) {
  const items = [];
  for (const f of geojson?.features ?? []) {
    const p = f.properties ?? {};
    const anchor = geometryAnchor(f.geometry);
    if (!anchor) continue;
    items.push({
      id: String(p.id ?? p.sourceId),
      kind: kindOf(p),
      level: WARNING_LEVELS[p.category1] ?? null,
      category: p.category1 ?? null,
      subcategory: p.category2 ?? null,
      title: p.sourceTitle ?? p.name ?? p.category1 ?? "Incident",
      location: p.location ?? null,
      status: p.status ?? null,
      action: p.action ?? null,
      size: p.sizeFmt ?? null,
      url: p.url ?? null,
      created: seconds(p.created),
      updated: seconds(p.updated ?? p.created),
      fire: isFire(p),
      landscapeFire: isFire(p) && !isStructureFire(p),
      geometry: f.geometry,
      anchor,
    });
  }
  const c = geojson?.properties?.conditions ?? {};
  return {
    items,
    conditions: {
      fdr: c.fdr ?? {},
      tfb: c.tfb ?? {},
      dayStart: seconds(c.forecasts?.[0]?.date),
      updated: seconds(geojson?.properties?.lastUpdated),
    },
  };
}

const DANGER_ORDER = ["NO FORECAST", "LOW-MODERATE", "MODERATE", "HIGH", "EXTREME", "CATASTROPHIC"];

/**
 * Today's official fire danger for a district, and whether a total fire ban is in force.
 * `escalate` is true on Extreme and Catastrophic days and total fire ban days.
 */
export function dangerFor(conditions, district) {
  if (!conditions) return null;
  const rating = String(conditions.fdr?.[district] ?? "").toUpperCase() || null;
  const tfbText = String(conditions.tfb?.[district] ?? "");
  const ban = /^yes/i.test(tfbText);
  if (!rating && !tfbText) return null;
  const rank = DANGER_ORDER.indexOf(rating);
  return {
    district,
    rating,
    ban,
    banText: tfbText || null,
    extreme: rank >= DANGER_ORDER.indexOf("EXTREME"),
    catastrophic: rating === "CATASTROPHIC",
    escalate: ban || rank >= DANGER_ORDER.indexOf("EXTREME"),
    dayStart: conditions.dayStart,
  };
}
