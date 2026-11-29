// The mesh as the backend describes it. GET /locations gives the gateways, the sensors that
// relay through each, and so which device names are registered at all; GET /meshes gives
// each mesh's state (backend/logic.py).

/** Gateways, and the set of registered sensor names (null until the gateways are known). */
export function meshFrom(locations) {
  const gateways = locations.filter((l) => l.kind === "gateway");
  const sensors = locations.filter((l) => l.kind === "sensor");
  const registry = gateways.length ? new Set(gateways.flatMap((g) => g.sensors ?? [])) : null;
  return { gateways, sensors, registry };
}

/**
 * Readings from registered devices, and the devices publishing that the registry doesn't
 * know. The broker accepts anyone, so an unknown name could be a misconfigured or spoofed
 * device: its readings stay out of the figures and alerts. Until the registry is known,
 * everything is accepted.
 */
export function splitByRegistry(readings, registry) {
  if (!registry) return { accepted: readings, unregistered: [] };
  const accepted = [];
  const strangers = new Map();
  for (const r of readings) {
    if (registry.has(r.device)) {
      accepted.push(r);
      continue;
    }
    const s = strangers.get(r.device) ?? { id: r.device, count: 0, first: r.t, lastSeen: r.t, peak: r.score };
    s.count += 1;
    s.lastSeen = r.t;
    s.peak = Math.max(s.peak, r.score);
    strangers.set(r.device, s);
  }
  return { accepted, unregistered: [...strangers.values()] };
}

// How the backend's mesh classification reads on screen.
// "ok" is the only calm state; the three problem states share the alert pill.
export const MESH_STATES = {
  ok: { label: "OK", pill: "pill-neutral", short: "" },
  waiting: { label: "Waiting", pill: "pill-neutral", short: "waiting" },
  "sensor-fault": { label: "Sensor fault", pill: "pill-negative", short: "sensor fault" },
  "sensors-lost": { label: "Sensors lost", pill: "pill-negative", short: "sensors lost" },
  "mesh-outage": { label: "Mesh outage", pill: "pill-negative", short: "mesh outage" },
};

export const meshState = (classification) => MESH_STATES[classification] ?? MESH_STATES.waiting;
