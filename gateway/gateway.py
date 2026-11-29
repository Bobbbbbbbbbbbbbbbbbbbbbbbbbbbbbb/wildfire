"""A mesh gateway. It hears the sensors of one location (postcode) over the local radio
link and talks to Mosquitto on their behalf. Sensors never touch MQTT.

The radio link is a concept here: LoRa is stood in for by UDP datagrams, one JSON
heartbeat per datagram. (Sensors in a mesh could also relay for each other over LoRa;
that is not simulated.)

Topics, all published by the gateway:
  devices/<id>/hb          each sensor heartbeat, with gatewayId and meshId added
  devices/<id>/status      "online" when a sensor is first heard (or heard again),
                           "offline" once it has been silent for SENSOR_TIMEOUT seconds
  gateways/<gw>/status     "online" / "offline" (the broker publishes offline if we die)
  gateways/<gw>/hb         the gateway's own heartbeat, with how many sensors it hears
"""
import json, os, signal, socket, sys, threading, time
import paho.mqtt.client as mqtt
from urllib.request import Request, urlopen
from urllib.error import URLError

HOST = os.environ.get("BROKER_HOST", "localhost")
GATEWAY_ID = os.environ["GATEWAY_ID"]
PORT = int(os.environ.get("LISTEN_PORT", "9000"))
SENSOR_TIMEOUT = float(os.environ.get("SENSOR_TIMEOUT", "12"))
EVERY = float(os.environ.get("HEARTBEAT", "5"))
TOPOLOGY = os.environ.get("TOPOLOGY_FILE", "/etc/wildfire/topology.json")

with open(TOPOLOGY) as f:
    meshes = json.load(f)["meshes"]
mesh_id, mesh = next(((k, m) for k, m in meshes.items() if m["gateway"]["id"] == GATEWAY_ID), (None, None))
if mesh is None:
    sys.exit(f"{GATEWAY_ID} is not a gateway in {TOPOLOGY}")
members = {s["id"] for s in mesh["sensors"]}

c = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=GATEWAY_ID)
c.will_set(f"gateways/{GATEWAY_ID}/status", "offline", qos=1, retain=True)


signal.signal(signal.SIGTERM, lambda *a: sys.exit(0))

last_heard = {}  # sensor -> time of its last datagram
online = set()   # sensors we have told the broker are online
lock = threading.Lock()
# Demo fault harness: the cellular control channel is out-of-band, not a
# message sent by the failed cellular modem. Existing gateways have no scenario.
failed = threading.Event()
publish_lock = threading.Lock()

def publish(topic, payload, **kwargs):
    with publish_lock:
        if not failed.is_set():
            c.publish(topic, payload, **kwargs)


def run_demo():
    scenario = mesh["gateway"].get("demoScenario")
    if not scenario:
        return
    # Start the demonstration only after MQTT is connected and a sensor is heard.
    while not c.is_connected() or not online:
        time.sleep(1)
    time.sleep(float(mesh["gateway"].get("demoAfterSeconds", 90)))
    # Send the independent network-simulator input before cutting telemetry.
    # Retry if the backend is still starting; never infer this input from MQTT.
    body = json.dumps({"gateway": GATEWAY_ID, "scenario": scenario}).encode()
    url = os.environ.get("DEMO_CONTROL_URL", "http://backend:8080/connectivity/simulation")
    while True:
        try:
            req = Request(url, data=body, headers={"Content-Type": "application/json"}, method="POST")
            with urlopen(req, timeout=5) as response:
                if response.status == 202:
                    break
        except (URLError, TimeoutError) as exc:
            # Sandbox mode intentionally disables the mock control endpoint.
            if getattr(exc, "code", None) == 403:
                print("DEMO disabled: backend is not in mock mode", flush=True)
                return
            print("DEMO control not ready:", exc, flush=True)
        time.sleep(2)
    with publish_lock:
        # Stop application telemetry without killing the simulator container.
        failed.set()
        c.publish(f"gateways/{GATEWAY_ID}/status", "offline", qos=1, retain=True)
    print("DEMO fault active:", GATEWAY_ID, scenario, flush=True)



def watchdog():
    """A sensor with no status of its own: the gateway says when it has gone quiet."""
    while True:
        time.sleep(1)
        now = time.time()
        with lock:
            gone = [s for s in online if now - last_heard[s] > SENSOR_TIMEOUT]
            online.difference_update(gone)
        for s in gone:
            publish(f"devices/{s}/status", "offline", qos=1, retain=True)
            print("LOST", s, flush=True)


def beat():
    while True:
        with lock:
            heard = len(online)
        publish(f"gateways/{GATEWAY_ID}/hb", json.dumps({
            "gatewayId": GATEWAY_ID,
            "meshId": mesh_id,
            "time": time.time(),
            "sensorsHeard": heard,
            "sensorsInMesh": len(members),
        }))
        time.sleep(EVERY)


c.on_connect = lambda c, u, f, rc, p: publish(f"gateways/{GATEWAY_ID}/status", "online", qos=1, retain=True)
c.connect_async(HOST, 1883, keepalive=10)
c.loop_start()

threading.Thread(target=watchdog, daemon=True).start()
threading.Thread(target=beat, daemon=True).start()
threading.Thread(target=run_demo, daemon=True).start()

sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
sock.bind(("0.0.0.0", PORT))
print(f"{GATEWAY_ID} listening on udp/{PORT} for mesh {mesh_id} ({mesh['suburb']}): {sorted(members)}", flush=True)

while True:
    data, addr = sock.recvfrom(4096)
    try:
        hb = json.loads(data)
        sensor = hb["sensorNSId"]
    except (ValueError, KeyError, TypeError):
        print("DROP malformed datagram from", addr[0], flush=True)
        continue
    if failed.is_set():
        continue
    if sensor not in members:  # not in this mesh, so out of this gateway's radio range
        print("DROP", sensor, "is not in mesh", mesh_id, flush=True)
        continue
    hb["gatewayId"] = GATEWAY_ID
    hb["meshId"] = mesh_id
    with lock:
        last_heard[sensor] = time.time()
        first = sensor not in online
        online.add(sensor)
    if first:
        publish(f"devices/{sensor}/status", "online", qos=1, retain=True)
    publish(f"devices/{sensor}/hb", json.dumps(hb))
