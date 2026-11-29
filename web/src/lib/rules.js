// Alert rules an operator can tune on the Alerts tab. They live in this browser until the
// backend can store them; every value is clamped so a bad edit can't break detection.

export const DEFAULT_RULES = {
  alertLevel: 50,
  clearLevel: 45,
  sustain: 3,
  riseRate: 25,
  riseSustain: 2,
  damageLevel: 40,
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
  { group: "Score", key: "alertLevel", label: "Alert level", unit: "score", min: 1, max: 255, step: 1 },
  { group: "Score", key: "clearLevel", label: "Clears below", unit: "score", min: 0, max: 255, step: 1, help: "Hysteresis: an alert ends only once the score drops below this." },
  { group: "Score", key: "sustain", label: "Sustained for", unit: "readings", min: 1, max: 60, step: 1, help: "Readings in a row at or above the alert level before it raises." },
  { group: "Score", key: "riseRate", label: "Rapid rise", unit: "per minute", min: 1, max: 255, step: 1 },
  { group: "Score", key: "riseSustain", label: "Rise sustained for", unit: "readings", min: 1, max: 60, step: 1 },
  { group: "Silence", key: "damageLevel", label: "Possible fire damage at", unit: "score", min: 0, max: 255, step: 1, help: "A sensor that goes quiet at or above this score, or while rising or beside a hot neighbour, is treated as possibly burnt." },
  { group: "Neighbours", key: "neighbourRadius", label: "Neighbour radius", unit: "m", min: 50, max: 10000, step: 50 },
  { group: "Neighbours", key: "corroborateMin", label: "Corroborated by", unit: "sensors", min: 1, max: 20, step: 1, help: "Sensors within the radius, including itself, that must be over the level or rising for an alert to be critical." },
  { group: "Data quality", key: "stuckReadings", label: "Stuck after", unit: "identical readings", min: 3, max: 1000, step: 1 },
  { group: "Data quality", key: "spikeJump", label: "Spike size", unit: "score", min: 1, max: 255, step: 1 },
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

/** Defaults filled in, numbers clamped to their field's range, clear level kept under the alert level. */
export function sanitizeRules(input) {
  const out = { ...DEFAULT_RULES };
  for (const f of RULE_FIELDS) {
    const v = Number(input?.[f.key]);
    if (Number.isFinite(v)) out[f.key] = clamp(v, f.min, f.max);
  }
  out.clearLevel = Math.min(out.clearLevel, out.alertLevel);
  if (typeof input?.escalateOnDangerDays === "boolean") out.escalateOnDangerDays = input.escalateOnDangerDays;
  if (DISTRICTS.includes(input?.district)) out.district = input.district;
  return out;
}
