import json, os, time
import uuid
import requests
import paho.mqtt.client as mqtt
import location
import connectivity
import fire
import topology

HOST = os.environ.get("BROKER_HOST", "localhost")
MISSED_AFTER = float(os.environ.get("MISSED_AFTER", "15"))

# Time interval to call the API to check for outages
TELSTRA_CHECK_INTERVAL = float(os.environ.get("TELSTRA_CHECK_INTERVAL", "3600"))

if TELSTRA_CHECK_INTERVAL <= 0:
    raise ValueError("TELSTRA_CHECK_INTERVAL must be greater than zero")

# One mesh per postcode
DEVICE_LOCATIONS = [
    {"state": m["state"], "suburb": m["suburb"], "postcode": m["postcode"]}
    for m in topology.MESHES.values()
]

# Base URL for calling the API
TELSTRA_BASE_URL = (
    "https://prod.okapi.ogw.evolve.okapi.telstra.com"
    "/telstradev/v1/sandbox/network-availability/v1/status"
)

last_seen, missed = {}, set()
logs = []
outages = {}
gateways = {}    # gateway: {"status": "online"/"offline"/None, "seen": time, "heard": sensors it listens to}
mesh_state = {}  # postcode: last classification


def reset():
    """Forget every heartbeat and state (the fire replay's Reset). Telstra outage results stay."""
    logs.clear()
    last_seen.clear()
    missed.clear()
    gateways.clear()
    mesh_state.clear()


# Periodically check telstra's network availability API to check for any outages
def check_telstra_api():
    # Please set the env value with your API token in wildfire.yaml first
    token = os.environ.get("TELSTRA_API_TOKEN")
    if not token:
        raise RuntimeError("Set the TELSTRA_API_TOKEN environment variable first.")

    results = {}

    for loc in DEVICE_LOCATIONS:
        headers = {
            "Accept": "application/json",
            "Content-Type": "application/json",
            "Authorization": f"Bearer {token}",
            "Accept-Charset": "utf-8",
            "Correlation-Id": str(uuid.uuid4()),  # fresh ID per request
            "Content-Language": "en-au",
        }
        params = {
            "suburb": loc["suburb"],
            "state": loc["state"],
            "postcode": loc["postcode"],
        }
        label = f'{loc["suburb"].title()}, {loc["state"]} {loc["postcode"]}'

        try:
            resp = requests.get(TELSTRA_BASE_URL, headers=headers, params=params, timeout=15)
            resp.raise_for_status()
            data = resp.json()
            results[label] = data
            print(f"[OK] {label}: {data}")
        except requests.HTTPError as e:
            status = e.response.status_code
            if status in (401, 403):
                print(f"[AUTH ERROR] {label}: token invalid or expired ({status})")
            else:
                print(f"[HTTP ERROR] {label}: {status} {e.response.text[:200]}")
            results[label] = None
        except (requests.RequestException, ValueError) as e:
            print(f"[ERROR] {label}: {e}")
            results[label] = None

    return results

def telstra_check_loop():
    global outages

    while True:
        try:
            outages = check_telstra_api()
        except Exception as exc:
            print("Telstra API check failed:", exc)
        time.sleep(TELSTRA_CHECK_INTERVAL)

def on_gateway(gw, kind, payload):
    g = gateways.setdefault(gw, {"status": None, "seen": None, "heard": None})
    g["seen"] = time.time()
    if kind == "status":
        g["status"] = payload
        print("gateway", gw, payload)
    elif kind == "hb":
        g["status"] = "online"
        try:
            g["heard"] = json.loads(payload)["sensorsHeard"]
        except (ValueError, KeyError, TypeError):
            pass


def on_message(c, u, msg):
    root, dev, kind = msg.topic.split("/")
    if root == "gateways":
        on_gateway(dev, kind, msg.payload.decode())
        return
    if kind == "hb":
        payload = msg.payload.decode()
        location.set_position(dev, payload)
        fire.on_heartbeat(dev, payload)

        if dev not in last_seen:
            location.locate_async(dev, "first-seen")
        last_seen[dev] = time.time()

        logs.append({
            "device": dev,
            "timestamp": time.time(),
            "payload": payload
        })

        print("hb", dev, payload)

        if dev in missed:
            missed.discard(dev)
            print("RECOVERED", dev)
    else:
        # A sensor's retained status is not used: after its gateway dies it stays
        # "online". Sensor state comes from heartbeat age, see classify().
        print("status", dev, msg.payload.decode())


# --- Mesh state -------------------------------------------------------------------
#
# A silent sensor means different things depending on what else is silent:
#   sensor-fault  some sensors silent, the gateway still hears the rest
#   sensors-lost  every sensor silent but the gateway is up: the area, not the link
#   mesh-outage   the gateway itself is down (or unreachable): one cluster cut off
# Several meshes in mesh-outage at once is a wider outage.

def sensor_state(dev, now):
    t = last_seen.get(dev)
    if t is None:
        return "waiting"
    return "reporting" if now - t <= MISSED_AFTER else "silent"


def gateway_state(gw, now):
    g = gateways.get(gw)
    if not g or g["seen"] is None:
        return "unknown"
    if g["status"] == "offline" or now - g["seen"] > MISSED_AFTER:
        return "down"
    return "up"


def classify(mesh, now):
    states = [sensor_state(s["id"], now) for s in mesh["sensors"]]
    gw = gateway_state(mesh["gateway"]["id"], now)
    if gw == "down":
        return "mesh-outage"
    if all(st == "waiting" for st in states):
        return "waiting"
    silent = states.count("silent")
    if silent == len(states):
        return "sensors-lost"
    return "sensor-fault" if silent else "ok"


def mesh_snapshot(now=None):
    """Every mesh with its gateway, sensors, classification and Telstra outage, for GET /meshes."""
    now = now or time.time()
    meshes = []
    for pc, m in topology.MESHES.items():
        gw_id = m["gateway"]["id"]
        g = gateways.get(gw_id) or {}
        meshes.append({
            "id": pc,  # topology key; usually the postcode, unique when two meshes share one
            "postcode": m["postcode"],
            "name": m["name"],
            "suburb": m["suburb"],
            "state": m["state"],
            "label": topology.label(m),
            "classification": classify(m, now),
            "gateway": {
                "id": gw_id,
                "state": gateway_state(gw_id, now),
                "lastSeen": g.get("seen"),
                "sensorsHeard": g.get("heard"),
                "lossOfConnectivity": connectivity.gateway_evidence(gw_id),
            },
            "sensors": [
                {"id": s["id"], "state": sensor_state(s["id"], now), "lastSeen": last_seen.get(s["id"])}
                for s in m["sensors"]
            ],
            "outage": outages.get(topology.label(m)),
        })
    down = [m["postcode"] for m in meshes if m["classification"] == "mesh-outage"]
    return {"checkedAt": now, "widerOutage": len(down) > 1, "meshesDown": down, "meshes": meshes}


def check_meshes(now):
    """Log each mesh's change of state, and ask the network where its gateway is the
    first time the mesh as a whole is in trouble (once per mesh, not once per sensor)."""
    for pc, m in topology.MESHES.items():
        new = classify(m, now)
        old = mesh_state.get(pc)
        mesh_state[pc] = new
        if new == old:
            continue
        print("MESH", pc, old, "->", new)
        if old is not None and new in ("mesh-outage", "sensors-lost"):
            silent = [s["id"] for s in m["sensors"] if sensor_state(s["id"], now) == "silent"]
            location.locate_gateway_async(m["gateway"]["id"], "silent", silent[0] if silent else None)
    down = [pc for pc, st in mesh_state.items() if st == "mesh-outage"]
    if len(down) > 1:
        print("WIDER OUTAGE", down)


def start():
    c = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id="backend")
    c.on_connect = lambda c, u, f, rc, p: [
        c.subscribe("devices/+/hb"), c.subscribe("devices/+/status"),
        c.subscribe("gateways/+/hb"), c.subscribe("gateways/+/status"),
    ]
    c.on_message = on_message
    c.connect_async(HOST, 1883)
    c.loop_start()

    while True:
        time.sleep(2)
        now = time.time()
        for dev, t in list(last_seen.items()):
            if dev not in missed and now - t > MISSED_AFTER:
                missed.add(dev)
                print("MISSED", dev)
                location.locate_async(dev, "silent")  # records the sensor; the gateway is looked up per mesh
        check_meshes(now)
