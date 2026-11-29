import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { meshFrom, meshState, splitByRegistry } from "./mesh.js";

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

describe("meshState", () => {
  it("reads the backend's classification, and treats an unknown one as waiting", () => {
    assert.equal(meshState("mesh-outage").label, "Mesh outage");
    assert.equal(meshState("sensors-lost").pill, "pill-negative");
    assert.equal(meshState(undefined).label, "Waiting");
  });
});
