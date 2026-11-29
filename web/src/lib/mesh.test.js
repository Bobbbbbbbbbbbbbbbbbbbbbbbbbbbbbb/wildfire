import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { darkGateways, meshFrom } from "./mesh.js";

const locations = [
  { kind: "gateway", device: "gateway-0", site: "NW", sensors: ["device-0", "device-1", "device-2"] },
  { kind: "gateway", device: "gateway-2", site: "SE", sensors: ["device-6", "device-7"] },
  { kind: "sensor", device: "device-0", gateway: "gateway-0" },
];

describe("meshFrom", () => {
  it("splits gateways from sensors", () => {
    const { gateways, sensors } = meshFrom(locations);
    assert.deepEqual(gateways.map((g) => g.device), ["gateway-0", "gateway-2"]);
    assert.deepEqual(sensors.map((s) => s.device), ["device-0"]);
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
