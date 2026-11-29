import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { dangerFor, hotspotsUrl, parseHotspots, parseVicEmergency } from "./feeds.js";
import { compass, distanceM, distanceToGeometry, offsetPoint } from "./geo.js";
import { DEFAULT_RULES, sanitizeRules } from "./rules.js";

// Trimmed from real responses (DEA Hotspots WFS and the VicEmergency feed).
const DEA = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      geometry: { type: "Point", coordinates: [146.24339294, -38.91260529] },
      properties: {
        id: 127565937,
        satellite: "NOAA 20",
        sensor: "VIIRS",
        datetime: "2026-11-26T04:19:33Z",
        confidence: 80,
        power: 3.6,
        accuracy: "± 0.375km",
      },
    },
    { type: "Feature", geometry: null, properties: { id: 2, datetime: "nonsense" } },
  ],
};

const VIC = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      geometry: { type: "Point", coordinates: [144.96, -37.81] },
      properties: {
        feedType: "incident",
        id: "ESTA:1",
        category1: "Fire",
        category2: "Structure Fire",
        sourceTitle: "Melbourne",
        status: "Responding",
        location: "Lonsdale St, Melbourne",
        created: "2026-11-29T00:30:36.000Z",
      },
    },
    {
      type: "Feature",
      geometry: {
        type: "GeometryCollection",
        geometries: [
          { type: "Point", coordinates: [145.2, -37.5] },
          { type: "Polygon", coordinates: [[[145.1, -37.4], [145.3, -37.4], [145.3, -37.6], [145.1, -37.6], [145.1, -37.4]]] },
        ],
      },
      properties: {
        feedType: "warning",
        id: "43773",
        category1: "Emergency Warning",
        category2: "Bushfire",
        sourceTitle: "Emergency Warning",
        action: "Leave now",
        location: "Kinglake",
        created: "2026-11-29T08:49:11+11:00",
      },
    },
    {
      type: "Feature",
      geometry: { type: "Polygon", coordinates: [[[146, -38], [146.1, -38], [146.1, -38.1], [146, -38]]] },
      properties: { feedType: "burn-area", id: "b1", category1: "Burn Area", category2: "Burn Area", sourceTitle: "Lilford Rd", created: "2026-11-10T00:00:00.000Z" },
    },
  ],
  properties: {
    lastUpdated: "2026-11-29T00:44:05.527Z",
    conditions: {
      fdr: { Central: "EXTREME", Mallee: "HIGH" },
      tfb: { Central: "YES - TOTAL FIRE BAN IN FORCE", Mallee: "NO - RESTRICTIONS MAY APPLY" },
      forecasts: [{ date: "2026-11-28T13:00:00.000Z" }],
    },
  },
};

describe("feeds", () => {
  it("asks the WFS for a longitude,latitude bbox", () => {
    const url = new URL(hotspotsUrl([[-38, 144.5], [-37, 145.5]]), "http://dashboard");
    assert.equal(url.pathname, "/feeds/hotspots");
    assert.equal(url.searchParams.get("bbox"), "144.5000,-38.0000,145.5000,-37.0000,EPSG:4326");
    assert.equal(url.searchParams.get("typeName"), "public:hotspots_three_days");
  });

  it("parses hotspots and skips broken ones", () => {
    const [h, ...rest] = parseHotspots(DEA);
    assert.equal(rest.length, 0);
    assert.equal(h.id, "127565937");
    assert.equal(h.time, Date.parse("2026-11-26T04:19:33Z") / 1000);
    assert.deepEqual(h.position, { latitude: -38.91260529, longitude: 146.24339294 });
  });

  it("classifies VicEmergency items", () => {
    const { items, conditions } = parseVicEmergency(VIC);
    const [structure, warning, burn] = items;
    assert.deepEqual([structure.kind, structure.fire, structure.landscapeFire], ["incident", true, false]);
    assert.deepEqual([warning.kind, warning.level, warning.landscapeFire], ["warning", "emergency", true]);
    assert.deepEqual(warning.anchor, { latitude: -37.5, longitude: 145.2 });
    assert.equal(burn.kind, "burn-area");
    assert.equal(conditions.dayStart, Date.parse("2026-11-28T13:00:00.000Z") / 1000);
  });

  it("reads the district's fire danger and total fire ban", () => {
    const { conditions } = parseVicEmergency(VIC);
    assert.deepEqual(
      { ...dangerFor(conditions, "Central"), dayStart: undefined, banText: undefined },
      { district: "Central", rating: "EXTREME", ban: true, banText: undefined, extreme: true, catastrophic: false, escalate: true, dayStart: undefined }
    );
    assert.equal(dangerFor(conditions, "Mallee").escalate, false);
  });
});

describe("geo", () => {
  it("measures distance and direction", () => {
    const p = { latitude: -37.4, longitude: 145.1 };
    assert.ok(Math.abs(distanceM(p, { latitude: -36.4, longitude: 145.1 }) - 111_195) < 200);
    const q = offsetPoint(p, 135, 2000);
    assert.ok(Math.abs(distanceM(p, q) - 2000) < 5);
    assert.equal(compass(135), "SE");
    assert.equal(compass(359), "N");
  });

  it("measures to geometries, zero inside polygons", () => {
    const square = { type: "Polygon", coordinates: [[[145, -37], [145.2, -37], [145.2, -37.2], [145, -37.2], [145, -37]]] };
    assert.equal(distanceToGeometry({ latitude: -37.1, longitude: 145.1 }, square), 0);
    const outside = distanceToGeometry({ latitude: -37.1, longitude: 145.3 }, square);
    assert.ok(Math.abs(outside - 8_880) < 150, `${outside}`); // 0.1° of longitude at 37°S
  });
});

describe("sanitizeRules", () => {
  it("fills defaults, clamps, and drops rules the tab no longer has", () => {
    const r = sanitizeRules({ riseRate: "70", riseSustain: -4, alertLevel: 50, district: "Nowhere", escalateOnDangerDays: false });
    assert.equal(r.riseRate, 70);
    assert.equal(r.riseSustain, 1);
    assert.equal("alertLevel" in r, false); // stored before alerts came from the sensors themselves
    assert.equal(r.district, DEFAULT_RULES.district);
    assert.equal(r.escalateOnDangerDays, false);
    assert.deepEqual(sanitizeRules(null), DEFAULT_RULES);
  });
});
