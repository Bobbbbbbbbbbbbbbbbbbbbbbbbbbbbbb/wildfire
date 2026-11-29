"""A simulated wildfire sensor. Each heartbeat follows the payload of Dryad Silvanet's
MQTT sensor feed (docs.dryad.app, "MQTT Sensor Data Integration").

Air quality is an IAQ value (Bosch scale, higher is worse). It wanders around the
sensor's own clean-air level unless smoke is simulated, then rises steeply.

fireAlertStatus works roughly like the real sensor: it learns a baseline first
(calibration), then reports 2 when air quality has stayed well above that baseline
for the last 4 readings, and back to 0 once it drops again.

Simulate smoke on some sensors with SMOKE_DEVICES=device-4,device-5 and
SMOKE_AT=<seconds after start>.
"""
import datetime, json, os, random, signal, socket, sys, time
import paho.mqtt.client as mqtt

HOST = os.environ.get("BROKER_HOST", "localhost")
ID = os.environ.get("DEVICE_ID") or socket.gethostname()
EVERY = float(os.environ.get("HEARTBEAT", "5"))
SMOKE = ID in os.environ.get("SMOKE_DEVICES", "").split(",")
SMOKE_AT = float(os.environ.get("SMOKE_AT", "60"))
DRAIN_PER_MIN = float(os.environ.get("BATTERY_DRAIN", "0.1"))  # % per minute

SITE_ID = "6f1c2a7e-3b9d-4c55-9a1e-0d7b8e4f2c10"  # Mt Disappointment site
APP_ID = "wildfire-iot"

# Install positions, recorded when each sensor was mounted (sensors have no GPS).
INSTALLED_AT = {
    "device-0": (-37.401383, 145.102756),
    "device-1": (-37.404347, 145.102078),
    "device-2": (-37.403359, 145.106375),
    "device-3": (-37.420473, 145.131583),
    "device-4": (-37.423617, 145.131018),
    "device-5": (-37.421820, 145.127399),
    "device-6": (-37.439563, 145.157470),
    "device-7": (-37.442527, 145.154982),
}

CALIBRATION_READINGS = 12  # one minute at 5 s
ALERT_ABOVE_BASELINE = 50  # IAQ points
ALERT_READINGS = 4  # Silvanet looks at the last four scans

DEVICE_LOCATIONS = [
    {
        "state":"VIC",
        "suburb":"footscray",
        "postcode":"3011"
    },
    {
        "state":"SA",
        "suburb":"prospect",
        "postcode":"5082"
    }
]

# Random chosen location for the device
DEVICE_CHOSEN_LOCATION = random.choice(DEVICE_LOCATIONS)

c = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=ID)
c.will_set(f"devices/{ID}/status", "offline", qos=1, retain=True)
c.on_connect = lambda c, u, f, rc, p: c.publish(f"devices/{ID}/status", "online", qos=1, retain=True)
c.connect_async(HOST, 1883, keepalive=10)
c.loop_start()

signal.signal(signal.SIGTERM, lambda *a: sys.exit(0))


def now_iso():
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="microseconds").replace("+00:00", "Z")


lat, lon = INSTALLED_AT.get(ID, (None, None))
clean_air = random.uniform(30, 60)  # this spot's normal IAQ
air = clean_air
temperature = random.uniform(18, 24)
humidity = random.uniform(40, 60)
pressure = round(random.uniform(94_000, 94_400), 1)  # Pa, about 600 m up; fixed
battery = random.uniform(92, 100)

started = time.monotonic()
history = []  # recent air quality readings
baseline = None

while True:
    elapsed = time.monotonic() - started

    # Smoke builds up over about two minutes once it starts.
    smoke = min(max(0, elapsed - SMOKE_AT), 120) * 2.5 if SMOKE else 0
    air += 0.2 * (clean_air + smoke - air) + random.gauss(0, 2)
    air = max(0, air)
    temperature += random.gauss(0, 0.05) + (0.02 if smoke else 0)
    humidity = min(100, max(0, humidity + random.gauss(0, 0.2) - (0.1 if smoke else 0)))
    battery = max(0, battery - DRAIN_PER_MIN * EVERY / 60)

    history = (history + [air])[-CALIBRATION_READINGS:]
    if baseline is None and len(history) == CALIBRATION_READINGS:
        baseline = sum(history) / len(history)
    recent = history[-ALERT_READINGS:]
    fire = baseline is not None and all(a > baseline + ALERT_ABOVE_BASELINE for a in recent)

    c.publish(f"devices/{ID}/hb", json.dumps({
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
    }))
    time.sleep(EVERY)
