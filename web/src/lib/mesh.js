// The mesh as GET /locations describes it: gateways, the sensors that relay through each,
// and so which device names are registered at all.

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

/**
 * Gateways that have gone dark: at least two of their sensors have reported before and
 * none is reporting now. Sensors failing all at once points at the gateway or its uplink.
 */
export function darkGateways(gateways, devices) {
  const byId = new Map(devices.map((d) => [d.id, d]));
  const out = [];
  for (const g of gateways) {
    const heard = (g.sensors ?? []).map((id) => byId.get(id)).filter(Boolean);
    if (heard.length >= 2 && heard.every((d) => d.silent)) {
      out.push({ gateway: g.device, site: g.site, sensors: heard.map((d) => d.id) });
    }
  }
  return out;
}
