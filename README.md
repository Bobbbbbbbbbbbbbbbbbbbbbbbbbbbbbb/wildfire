# Wildfire IoT

Devices -> (local mesh) -> Gateway -> MQTT Broker (Mosquitto) -> Backend

```
# 0. Make sure your docker daemon is running.

# 1. Start your cluster (e.g. minikube)
minikube start

# 2. Run run script
./run.sh

# 3. Run frontend locally
cd web
npm i
npm run dev
```

Run script assumes minikube is used.

The run script exposes backend server's port 8080, and port forwards it to localhost port 8080. Frontend is run locally. Access it at `localhost:5173`. Setup this way for easy access to npm dev stuff like hot reloading.





