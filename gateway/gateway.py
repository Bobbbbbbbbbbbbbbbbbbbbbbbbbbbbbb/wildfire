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
from urllib.parse import urlencode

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


demo_round = 0  # bumped when the dashboard resets everything, so the fault replays


def run_demo(round_=0):
    scenario = mesh["gateway"].get("demoScenario")
    if not scenario:
        return
    # Start the demonstration only after MQTT is connected and a sensor is heard.
    while not c.is_connected() or not online:
        time.sleep(1)
    time.sleep(float(mesh["gateway"].get("demoAfterSeconds", 90)))
    if round_ != demo_round:
        return  # reset while waiting: a newer round has its own timer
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



def set_network(scenario):
    """Tell the network simulator (backend /connectivity/simulation) what happened to
    this gateway's cellular link. Returns False if the simulator is disabled."""
    body = json.dumps({"gateway": GATEWAY_ID, "scenario": scenario}).encode()
    url = os.environ.get("DEMO_CONTROL_URL", "http://backend:8080/connectivity/simulation")
    while True:
        try:
            req = Request(url, data=body, headers={"Content-Type": "application/json"}, method="POST")
            with urlopen(req, timeout=5) as response:
                if response.status == 202:
                    return True
        except (URLError, TimeoutError) as exc:
            if getattr(exc, "code", None) == 403:
                return False
            print("network simulator not ready:", exc, flush=True)
        time.sleep(2)


def fire_watch():
    """The demo fire (backend/fire_sim.py): if it reaches this gateway, the gateway loses
    power, like the 'power_failure' demo fault. It comes back if the replay is reset."""
    url = os.environ.get("WORLD_URL", "http://backend:8080/simulation/fire/at")
    gw = mesh["gateway"]
    query = urlencode({"lat": gw["latitude"], "lon": gw["longitude"]})
    global demo_round
    burnt = False
    cut = False  # offline because the dashboard cut this gateway's SIM
    generation = None
    sim_url = os.environ.get("DEMO_CONTROL_URL", "http://backend:8080/connectivity/simulation")
    while True:
        time.sleep(EVERY)
        try:
            with urlopen(f"{url}?{query}", timeout=2) as res:
                here = json.load(res)
        except Exception:
            continue
        # SIM cut from the dashboard: with no cellular link the gateway can't reach the
        # broker, so it goes quiet (and its Last Will fires); it comes back when restored.
        try:
            with urlopen(sim_url, timeout=2) as res:
                link = json.load(res).get(GATEWAY_ID, {})
        except Exception:
            link = None
        if link is not None:
            down = link.get("cellularState") == "disconnected"
            if down and not cut:
                if not failed.is_set():
                    with publish_lock:
                        failed.set()
                        c.publish(f"gateways/{GATEWAY_ID}/status", "offline", qos=1, retain=True)
                cut = True  # also covers a demo fault or fire that cut the link, so Restore works
                print("SIM cut:", GATEWAY_ID, link.get("scenario"), flush=True)
            elif cut and not down:
                failed.clear()
                publish(f"gateways/{GATEWAY_ID}/status", "online", qos=1, retain=True)
                cut = False
                print("SIM restored:", GATEWAY_ID, flush=True)
        now_burnt = bool(here.get("gatewayBurnt"))
        if generation is not None and here.get("generation") != generation:
            # The dashboard reset everything: come back up as if freshly started.
            failed.clear()
            burnt = cut = False
            with lock:
                online.clear()
                last_heard.clear()
            publish(f"gateways/{GATEWAY_ID}/status", "online", qos=1, retain=True)
            demo_round += 1
            threading.Thread(target=run_demo, args=(demo_round,), daemon=True).start()
            print("RESET:", GATEWAY_ID, "back up", flush=True)
        generation = here.get("generation")
        if now_burnt and not burnt and not failed.is_set():
            set_network("power_failure")
            with publish_lock:
                failed.set()
                c.publish(f"gateways/{GATEWAY_ID}/status", "offline", qos=1, retain=True)
            burnt = True
            print("FIRE destroyed", GATEWAY_ID, flush=True)
        elif burnt and not now_burnt:
            set_network("connected")
            failed.clear()
            publish(f"gateways/{GATEWAY_ID}/status", "online", qos=1, retain=True)
            burnt = False
            print("FIRE replay reset:", GATEWAY_ID, "back up", flush=True)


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
threading.Thread(target=fire_watch, daemon=True).start()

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
