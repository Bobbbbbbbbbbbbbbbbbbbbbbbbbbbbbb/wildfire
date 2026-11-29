import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { darkGateways, meshFrom, splitByRegistry } from "./mesh.js";

const locations = [
  { kind: "gateway", device: "gateway-0", site: "NW", sensors: ["device-0", "device-1", "device-2"] },
  { kind: "gateway", device: "gateway-2", site: "SE", sensors: ["device-6", "device-7"] },
  { kind: "sensor", device: "device-0", gateway: "gateway-0" },
];

describe("meshFrom", () => {
  it("collects the registered sensor names from the gateways", () => {
    const { gateways, registry } = meshFrom(locations);
    assert.equal(gateways.length, 2);
    assert.deepEqual([...registry].sort(), ["device-0", "device-1", "device-2", "device-6", "device-7"]);
  });

  it("has no registry before any gateway is known", () => {
    assert.equal(meshFrom([]).registry, null);
  });
});

describe("splitByRegistry", () => {
  const readings = [
    { device: "device-0", t: 1, score: 5 },
    { device: "intruder", t: 2, score: 250 },
    { device: "intruder", t: 3, score: 240 },
  ];

  it("accepts everything until the registry is known", () => {
    assert.equal(splitByRegistry(readings, null).accepted, readings);
  });

  it("keeps unknown devices out and reports them", () => {
    const { accepted, unregistered } = splitByRegistry(readings, meshFrom(locations).registry);
    assert.deepEqual(accepted.map((r) => r.device), ["device-0"]);
    assert.deepEqual(unregistered, [{ id: "intruder", count: 2, first: 2, lastSeen: 3, peak: 250 }]);
  });
});

describe("darkGateways", () => {
  const { gateways } = meshFrom(locations);
  const device = (id, silent) => ({ id, silent });

  it("flags a gateway when every heard sensor is silent", () => {
    const dark = darkGateways(gateways, [device("device-0", false), device("device-6", true), device("device-7", true)]);
    assert.deepEqual(dark, [{ gateway: "gateway-2", site: "SE", sensors: ["device-6", "device-7"] }]);
  });

  it("needs at least two heard sensors and none reporting", () => {
    assert.deepEqual(darkGateways(gateways, [device("device-6", true)]), []);
    assert.deepEqual(darkGateways(gateways, [device("device-0", true), device("device-1", false)]), []);
  });
});
