# Wildfire IoT

Devices -> MQTT Broker (Mosquitto) -> Backend -> Dashboard

LoRa sensors send a heartbeat with a risk score through their gateway; only gateways carry
SIMs. The backend keeps the heartbeat log, notices sensors that go silent, and asks the
network (Telstra Location Retrieval, mocked by default) where their gateway is.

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

Open http://localhost:5173. Vite proxies `/api` to http://localhost:8000, so keep
`./run.sh` (and its port-forward) running.
