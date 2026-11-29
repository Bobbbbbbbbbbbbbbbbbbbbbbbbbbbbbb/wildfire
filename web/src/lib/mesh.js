// The mesh as GET /locations describes it: gateways and the sensors that relay through each.

/** Gateways and sensors, as /locations lists them. */
export function meshFrom(locations) {
  const gateways = locations.filter((l) => l.kind === "gateway");
  const sensors = locations.filter((l) => l.kind === "sensor");
  return { gateways, sensors };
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
