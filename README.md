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

## Tests

```
cd web
npm test
```
