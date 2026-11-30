// Alert rules an operator can tune on the Alerts tab. They live in this browser until the
// backend can store them; every value is clamped so a bad edit can't break detection.

// Fire alerts themselves are the sensors' own (fireAlertStatus): each learns its clean air
// and alerts well above it, so the dashboard keeps no alert level of its own.
export const DEFAULT_RULES = {
  riseRate: 25,
  riseSustain: 2,
  neighbourRadius: 800,
  corroborateMin: 2,
  stuckReadings: 24,
  spikeJump: 20,
  duplicateGap: 1,
  hotspotRadiusKm: 10,
  hotspotMaxAgeH: 24,
  incidentRadiusKm: 20,
  overlayRadiusKm: 50,
  spreadWindowMin: 60,
  escalateOnDangerDays: true,
  district: "Central",
};

/** The form on the Alerts tab, in order. Numbers only; booleans and the district are separate. */
export const RULE_FIELDS = [
  { group: "Air quality", key: "riseRate", label: "Rapid rise", unit: "IAQ per minute", min: 1, max: 500, step: 1, help: "An early warning: the sensor's own fire alert waits for several readings well above its clean air." },
  { group: "Air quality", key: "riseSustain", label: "Rise sustained for", unit: "readings", min: 1, max: 60, step: 1 },
  { group: "Neighbours", key: "neighbourRadius", label: "Neighbour radius", unit: "m", min: 50, max: 10000, step: 50 },
  { group: "Neighbours", key: "corroborateMin", label: "Corroborated by", unit: "sensors", min: 1, max: 20, step: 1, help: "Sensors within the radius, including itself, that must be in fire alert or rising for an alert to be critical." },
  { group: "Data quality", key: "stuckReadings", label: "Stuck after", unit: "identical readings", min: 3, max: 1000, step: 1 },
  { group: "Data quality", key: "spikeJump", label: "Spike size", unit: "IAQ", min: 1, max: 500, step: 1 },
  { group: "Data quality", key: "duplicateGap", label: "Duplicate if closer than", unit: "s", min: 0.1, max: 5, step: 0.1 },
  { group: "Outside data", key: "hotspotRadiusKm", label: "Hotspots within", unit: "km", min: 1, max: 200, step: 1 },
  { group: "Outside data", key: "hotspotMaxAgeH", label: "Hotspots newer than", unit: "h", min: 1, max: 72, step: 1 },
  { group: "Outside data", key: "incidentRadiusKm", label: "Incidents within", unit: "km", min: 1, max: 200, step: 1 },
  { group: "Outside data", key: "overlayRadiusKm", label: "Map overlays within", unit: "km", min: 5, max: 300, step: 5 },
  { group: "Spread", key: "spreadWindowMin", label: "Spread estimate looks back", unit: "min", min: 10, max: 720, step: 5 },
];

export const DISTRICTS = [
  "Central",
  "North Central",
  "North East",
  "Northern Country",
  "East Gippsland",
  "West and South Gippsland",
  "South West",
  "Wimmera",
  "Mallee",
];

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Defaults filled in and numbers clamped to their field's range. Unknown keys (rules this tab no longer has) are dropped. */
export function sanitizeRules(input) {
  const out = { ...DEFAULT_RULES };
  for (const f of RULE_FIELDS) {
    const v = Number(input?.[f.key]);
    if (Number.isFinite(v)) out[f.key] = clamp(v, f.min, f.max);
  }
  if (typeof input?.escalateOnDangerDays === "boolean") out.escalateOnDangerDays = input.escalateOnDangerDays;
  if (DISTRICTS.includes(input?.district)) out.district = input.district;
  return out;
}
