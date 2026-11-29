// How the backend's mesh classification (GET /meshes, backend/logic.py) reads on screen.
// "ok" is the only calm state; the three problem states share the alert pill.
export const MESH_STATES = {
  ok: { label: "OK", pill: "pill-neutral", short: "" },
  waiting: { label: "Waiting", pill: "pill-neutral", short: "waiting" },
  "sensor-fault": { label: "Sensor fault", pill: "pill-negative", short: "sensor fault" },
  "sensors-lost": { label: "Sensors lost", pill: "pill-negative", short: "sensors lost" },
  "mesh-outage": { label: "Mesh outage", pill: "pill-negative", short: "mesh outage" },
};

export const meshState = (classification) => MESH_STATES[classification] ?? MESH_STATES.waiting;
