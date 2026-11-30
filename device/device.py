"""A simulated wildfire sensor. Each heartbeat follows the payload of Dryad Silvanet's
MQTT sensor feed (docs.dryad.app, "MQTT Sensor Data Integration"). The sensor sends it to
its mesh gateway over a radio-link stand-in (UDP); the gateway publishes it to MQTT.

Air quality is an IAQ value (Bosch scale, higher is worse). It wanders around the
sensor's own clean-air level unless smoke is simulated, then rises steeply.

fireAlertStatus works roughly like the real sensor: it learns a baseline first
(calibration), then reports 2 when air quality has stayed well above that baseline
for the last 4 readings, and back to 0 once it drops again.

Smoke comes from the demo's simulated fire (the Black Saturday replay in
backend/fire_sim.py): each reading, the sensor asks how much smoke there is at its
install position, and stops transmitting once the fire has destroyed it. You can also
force smoke on some sensors with SMOKE_DEVICES=device-4,device-5 and SMOKE_AT=<seconds>.
"""
import datetime, json, os, random, signal, socket, sys, time
from urllib.parse import urlencode
from urllib.request import urlopen

ID = os.environ.get("DEVICE_ID") or socket.gethostname()
EVERY = float(os.environ.get("HEARTBEAT", "5"))
SMOKE = ID in os.environ.get("SMOKE_DEVICES", "").split(",")
SMOKE_AT = float(os.environ.get("SMOKE_AT", "60"))
DRAIN_PER_MIN = float(os.environ.get("BATTERY_DRAIN", "0.1"))  # % per minute

SITE_ID = "6f1c2a7e-3b9d-4c55-9a1e-0d7b8e4f2c10"  # Mt Disappointment site
APP_ID = "wildfire-iot"

TOPOLOGY = os.environ.get("TOPOLOGY_FILE", "/etc/wildfire/topology.json")
GATEWAY_PORT = int(os.environ.get("GATEWAY_PORT", "9000"))
WORLD_URL = os.environ.get("WORLD_URL", "http://backend:8080/simulation/fire/at")
FIRE_SMOKE_IAQ = 320  # how far a full smoke plume pushes air quality up

# Which mesh (location) this sensor belongs to, and its install position, come from
# topology.json. Sensors have no GPS: the position is recorded when each one is mounted.
with open(TOPOLOGY) as f:
    _meshes = json.load(f)["meshes"]
MESH_ID, MESH, SENSOR = next(
    ((k, m, s) for k, m in _meshes.items() for s in m["sensors"] if s["id"] == ID),
    (None, None, None),
)
if SENSOR is None:
    sys.exit(f"{ID} is not a sensor in {TOPOLOGY}")
GATEWAY_HOST = os.environ.get("GATEWAY_HOST") or MESH["gateway"]["id"]  # the gateway's Service name

CALIBRATION_READINGS = 12  # one minute at 5 s
ALERT_ABOVE_BASELINE = 50  # IAQ points
ALERT_READINGS = 4  # Silvanet looks at the last four scans

# The radio link to the mesh gateway. LoRa is a concept here, stood in for by UDP:
# one fire-and-forget datagram per heartbeat, no connection, no acknowledgement. The
# sensor never talks to MQTT; the gateway does that on its behalf. (Sensors in a mesh
# could also relay for each other over LoRa; that is not simulated.)
radio = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)

signal.signal(signal.SIGTERM, lambda *a: sys.exit(0))


def now_iso():
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="microseconds").replace("+00:00", "Z")


lat, lon = SENSOR["latitude"], SENSOR["longitude"]
clean_air = random.uniform(30, 60)  # this spot's normal IAQ
air = clean_air
temperature = random.uniform(18, 24)
humidity = random.uniform(40, 60)
pressure = round(random.uniform(94_000, 94_400), 1)  # Pa, about 600 m up; fixed
battery = random.uniform(92, 100)

started = time.monotonic()
history = []  # recent air quality readings
clean = []  # readings taken in clean air, for learning the baseline
baseline = None
generation = None  # the fire replay's; it changes when the dashboard resets everything

def world():
    """The simulated fire at this sensor's position: {"smoke": 0-1, "sensorBurnt": bool}."""
    try:
        with urlopen(f"{WORLD_URL}?{urlencode({'lat': lat, 'lon': lon})}", timeout=1) as res:
            return json.load(res)
    except Exception:
        return {}


def radio_available(elapsed, config):
    if not config or elapsed < config["afterSeconds"]:
        return True

    phase = (elapsed - config["afterSeconds"]) % (
        config["offlineSeconds"] +
        config["onlineSeconds"]
    )

    return phase >= config["offlineSeconds"]

while True:
    elapsed = time.monotonic() - started

    # Smoke builds up over about two minutes once it starts.
    smoke = min(max(0, elapsed - SMOKE_AT), 120) * 2.5 if SMOKE else 0
    here = world()
    if generation is not None and here.get("generation") not in (None, generation):
        # Reset from the dashboard: clean air again (the learned baseline is kept).
        air, history = clean_air, []
        print("RESET: back to clean air", flush=True)
    generation = here.get("generation", generation)
    smoke += here.get("smoke", 0) * FIRE_SMOKE_IAQ
    air += 0.2 * (clean_air + smoke - air) + random.gauss(0, 2)
    air = max(0, air)
    temperature += random.gauss(0, 0.05) + (0.02 if smoke else 0)
    humidity = min(100, max(0, humidity + random.gauss(0, 0.2) - (0.1 if smoke else 0)))
    battery = max(0, battery - DRAIN_PER_MIN * EVERY / 60)

    history = (history + [air])[-CALIBRATION_READINGS:]
    # Learn the normal level from clean air only. If smoke arrives before calibration is
    # done, settle on what has been learnt so far rather than learning the smoke as normal.
    if baseline is None:
        if not smoke:
            clean.append(air)
        if len(clean) >= CALIBRATION_READINGS or (smoke and clean):
            baseline = sum(clean) / len(clean)
        elif smoke:
            baseline = clean_air
    recent = history[-ALERT_READINGS:]
    fire = baseline is not None and len(recent) == ALERT_READINGS and all(a > baseline + ALERT_ABOVE_BASELINE for a in recent)

    heartbeat = json.dumps({
        "siteId": SITE_ID,
        "applicationNSId": APP_ID,
        "sensorNSId": ID,
        "time": now_iso(),
        "fireAlertStatus": 2 if fire else 0,
        "temperature": round(temperature, 1),
        "humidity": round(humidity),
        "airPressure": pressure,
        "latitude": lat,
        "longitude": lon,
        "batteryPct": round(battery),
        "airQuality": round(air, 1),
    }).encode()
    if here.get("sensorBurnt"):
        pass  # destroyed by the fire: nothing more is transmitted
    elif radio_available(elapsed, SENSOR.get("demoIntermittent")):
        try:
            radio.sendto(heartbeat, (GATEWAY_HOST, GATEWAY_PORT))
        except OSError as e:
            print("no link to", GATEWAY_HOST, e, flush=True)
    time.sleep(EVERY)
