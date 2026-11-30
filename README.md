# Wildfire IoT

Devices -> (local mesh) -> Gateway -> MQTT Broker (Mosquitto) -> Backend -> Dashboard

Each location (postcode) has one mesh: its sensors and the gateway that carries them.
Sensors never touch MQTT; they send their heartbeat (air quality and the sensor's own fire
alert) to their gateway, which publishes it for them. Only gateways carry SIMs.
`topology.json` says which sensors belong to which gateway. The backend keeps the heartbeat
log, tells a sensor fault from a gateway outage (`GET /meshes`), asks the network (Telstra
Location Retrieval) where a gateway is, and listens for Telstra Loss of Connectivity events
for the gateways' SIMs. Both Telstra APIs are mocked by default.

## Run it

```
# 0. Make sure your Docker daemon is running.

# 1. Start your cluster
minikube start

# 2. Build the images, deploy, and port-forward the dashboard
./run.sh
```

Open http://localhost:8000. nginx in the cluster serves the built dashboard and proxies
`/api` to the backend; `run.sh` port-forwards it to port 8000.

The script assumes minikube. It stops if minikube isn't running, and restarts every
workload, including the `device` StatefulSet, so rebuilt images are picked up.

The demo meshes in `topology.json` (gateway-3 to gateway-6) fail on purpose about 90 s
after their sensor is first heard: an application failure, a cellular outage, a power
failure and an intermittent sensor.

## Work on the dashboard with hot reload

```
cd web
npm i
npm run dev
```

Open http://localhost:5173. Vite proxies `/api` to http://localhost:8000, so keep
`./run.sh` (and its port-forward) running.

## Alerts

The Alerts tab (`/alerts`) works out alerts in the browser from the heartbeat log, the
backend's mesh state (`GET /meshes`) and the mesh layout.

- **Fire alert**: the sensor's own (`fireAlertStatus` 2). Each sensor learns its clean air and
  alerts once several readings in a row are well above it, so the dashboard keeps no alert
  level of its own. The alert lasts until a heartbeat without it, never just until the sensor
  goes quiet.
- **Rapid rise**: air quality up 25 IAQ or more in a minute, twice in a row: an early warning
  before the sensor's own alert.
- **Silence**: no heartbeat for 15 s. A sensor that went quiet in a fire alert, while rising,
  or beside an alerting neighbour, and stays quiet for a minute, is treated as possible fire
  damage.
- **Dark cluster**: every sensor in a mesh silent. The backend says whether the gateway is down
  (the link, so the sensors may be fine) or still up (the trouble is in the area); after high
  readings the cluster may have burnt over. Its sensors' alerts fold into it. A gateway that's
  down is raised even when its sensors never reported.
- **Wider outage**: several gateways down at once, more likely the network than the field.
- **No heartbeats from any device**: more likely the backend or broker than the field.
- **Data quality**: stuck readings, one-reading spikes, duplicate heartbeats (another client
  publishing under a sensor's name), and devices that aren't in `topology.json`.

A sensor alert is critical when a neighbour within 800 m is also alerting or rising. Once
three sensors have raised fire alerts, a plane fitted to their alert times gives the front's
direction and speed, and the projected arrival at the next cluster.

Rules are set on the tab. Rules, acknowledgements (who and when), alert history and
notification settings are kept in the browser's localStorage until the backend can store
them, so each browser has its own. Notifications are desktop notifications and a chime from
an open tab; SMS and email need the backend.

## Tests

```
cd web
npm test
```
