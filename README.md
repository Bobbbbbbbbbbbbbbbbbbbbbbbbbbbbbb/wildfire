# Wildfire IoT

Devices -> (local mesh) -> Gateway -> MQTT Broker (Mosquitto) -> Backend -> Dashboard

Each location (postcode) has one mesh: its sensors and the gateway that carries them.
Sensors never touch MQTT; they send their heartbeat (air quality and the sensor's own fire
alert) to their gateway, which publishes it for them. Only gateways carry SIMs.
`topology.json` says which sensors belong to which gateway. The backend keeps the heartbeat
log, tells a sensor fault from a gateway outage (`GET /meshes`), and asks the network
(Telstra Location Retrieval, mocked by default) where a gateway is.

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

## Work on the dashboard with hot reload

```
cd web
npm i
npm run dev
```

Open http://localhost:5173. Vite proxies `/api` and `/feeds` to http://localhost:8000, so
keep `./run.sh` (and its port-forward) running.

## Alerts and map overlays

The Alerts tab (`/alerts`) works out alerts in the browser from the heartbeat log, the mesh
layout and two public feeds; the backend is unchanged.

- **Over alert level**: a score at or above the alert level for 3 readings in a row. It clears
  only below the clear level (hysteresis), never just because the sensor went quiet.
- **Rapid rise**: 25 or more in a minute, twice in a row.
- **Silence**: no heartbeat for 15 s. A sensor that went quiet while high, rising, or beside a
  hot neighbour, and stays quiet for a minute, is treated as possible fire damage.
- **Dark cluster**: every sensor behind a gateway silent, so the gateway or its uplink may be
  down, or the cluster burnt over if readings were high. Its sensors' alerts fold into it.
- **No heartbeats from any device**: more likely the backend or broker than the field.
- **Data quality**: stuck readings, one-reading spikes, duplicate heartbeats (another client
  publishing under a sensor's name), and devices that aren't in the gateway registry.
- **Outside data**: satellite hotspots and VicEmergency fire incidents and warnings near the
  mesh, and an Extreme or Catastrophic fire danger rating or total fire ban in your district.

A sensor alert is critical when a neighbour within 800 m agrees or a satellite hotspot is
within 3 km, and on Extreme, Catastrophic and total fire ban days. Once three sensors have
crossed the alert level, a plane fitted to their crossing times gives the front's direction
and speed; the map draws it and the projected arrival at the next cluster.

Thresholds, the fire district (default Central) and map layers are set on the tab. Rules,
acknowledgements (who and when), alert history and notification settings are kept in the
browser's localStorage until the backend can store them, so each browser has its own.
Notifications are desktop notifications and a chime from an open tab; SMS and email need the
backend.

### Outside data

- Satellite hotspots from [DEA Hotspots](https://hotspots.dea.ga.gov.au/) (Geoscience
  Australia), last three days.
- Incidents, warnings, burnt areas, fire danger ratings and total fire bans from
  [VicEmergency](https://emergency.vic.gov.au/).

The browser fetches both through nginx at `/feeds/hotspots` and `/feeds/vicemergency`
(`web/default.conf.template`), because VicEmergency's CDN doesn't send CORS headers reliably.
nginx looks the hosts up per request, so without internet the dashboard still runs and only
the feeds fail; responses are cached for a minute so open dashboards share one request.

This dashboard is not a warning service. For official warnings, use VicEmergency.

## Tests

```
cd web
npm test
```
