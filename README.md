## ApiNet - Wildfire Detection System Using IoT

A wildfire detection system that involves the use of IoT devices, such as sensors, connected to a local mesh in different areas through LoRa, a low-power, long-range wireless radio link. The meshes are created in locations to be monitored for wildfire detection, and each mesh has a gateway that communicates with a server, that is connected to all the meshes, through a broker using the MQTT protocol. When the IoT devices experience an outage, it is difficult to tell whether it is caused by the fire or by a network outage, which may cause cases of false positives. The goal of our system is for it to still be able to detect and enable early responses to wildfires regardless of outages, whether that would be caused by planned network outages or by the result of the fire.

The scope of our prototype is limited to focusing on the server, which is more to how the system responds to planned outages from Telstra's Network Availability API and other device outages, as well as how the system interprets data sent by the devices. Our prototype involves several identical simulations of IoT devices that are grouped into clusters by the postcode for each location they are assigned to. These simulated devices are programmed to send heartbeat signals to the gateway, which then sends that signal to the server using MQTT protocol, to notify the server that the device is still running. If a device has not sent a heartbeat signal for a certain amount of time, the gateway sends a last will on behalf of the device, telling the server that the device has gone offline. Aside from that, the system also takes the network outages into account, ignoring the last will to prevent false positives. All the information about the status of devices and any outages are monitored through a web application connected to the server.

In addition, our system also uses Telstra's Loss of Connectivity and Location Retrieval APIs for the gateways. The Loss of Connectivity API is used to check if the gateway itself is disconnected. This is used as additional information to determine what caused devices to go offline. However, due to using a simulated gateway, we used mock SIM numbers for our gateways. Next, the Location Retrieval API is used to determine the location of the gateway. However, to vary the locations of the gateways, our implementation did not use the sandbox API from Telstra. Instead, we created custom responses that follow the structure of the responses from Telstra's Location Retrieval API.

# System Architecture
<img src="imgs/architecture.png" alt="System Architecture Diagram">

# Setup to run the program

```
# 0. Make sure your Docker daemon is running.

# 1. Start your cluster (e.g. minikube)
minikube start

# 2. Add your Telstra sandbox API token (only Network Availability Token is needed)
kubectl create secret generic telstra --from-literal=token=<your token>

# 3. Run run script
./run.sh

# 4. Open dashboard at https://localhost:8000

# 5. Play around!
# Try out the fire simulator with "Start fire replay"
# We're using mock data for the location and connectivity APIs, which you can test out with "Check now" and "Cut/Restore SIM" respectively
# Outage data pulls from the Network Availability sandbox and is available at http://localhost:8000/outages
```
note: when testing fire, it will take some time to establish a proper baseline.

Run script assumes minikube is used. It builds the images, deploys everything to the cluster and forwards the dashboard to `localhost:8000`.
