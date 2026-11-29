// Risk bands for colouring sensors on the map. Status colours (validated for separation on the
// dark map surface with the dataviz palette checker) always come with a label in the legend and
// tooltips, and over-alert sensors are also drawn larger with a ring: colour never stands alone.

export const BANDS = {
  low: { label: "Low", colour: "#8fa3c8", radius: 5 },
  elevated: { label: "Elevated", colour: "#f0b84d", radius: 6 },
  over: { label: "Over alert", colour: "#ff6b7d", radius: 8 },
};

/** Elevated from 60% of the alert level, over at the alert level. */
export function bandOf(score, alertLevel) {
  if (score >= alertLevel) return "over";
  if (score >= alertLevel * 0.6) return "elevated";
  return "low";
}

/** Australian Warning System colours for VicEmergency warnings, by level. */
export const WARNING_COLOURS = {
  emergency: "#ff6b7d",
  "watch-act": "#f18a59",
  advice: "#f0b84d",
};

export const HOTSPOT_COLOUR = "#ff8f45";
