// Risk bands for colouring sensors on the map. Status colours (validated for separation on the
// dark map surface with the dataviz palette checker) always come with a label in the legend and
// tooltips, and sensors in fire alert are also drawn larger with a ring: colour never stands alone.

export const BANDS = {
  normal: { label: "Normal", colour: "#8fa3c8", radius: 5 },
  rising: { label: "Rising", colour: "#f0b84d", radius: 6 },
  fire: { label: "Fire alert", colour: "#ff6b7d", radius: 8 },
};

/**
 * No thresholds of the dashboard's own: a sensor is in fire alert when its own smoke
 * detection says so, rising while its air quality is climbing fast, and normal otherwise.
 */
export function bandOf(device, rising) {
  if (device?.fire) return "fire";
  if (rising) return "rising";
  return "normal";
}

/** Australian Warning System colours for VicEmergency warnings, by level. */
export const WARNING_COLOURS = {
  emergency: "#ff6b7d",
  "watch-act": "#f18a59",
  advice: "#f0b84d",
};

export const HOTSPOT_COLOUR = "#ff8f45";
