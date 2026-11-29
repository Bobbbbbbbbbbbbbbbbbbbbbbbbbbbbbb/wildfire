import os, time
import uuid
import requests
import paho.mqtt.client as mqtt
import location

HOST = os.environ.get("BROKER_HOST", "localhost")
MISSED_AFTER = float(os.environ.get("MISSED_AFTER", "15"))

# Time interval to call the API to check for outages
TELSTRA_CHECK_INTERVAL = float(os.environ.get("TELSTRA_CHECK_INTERVAL", "3600"))

if TELSTRA_CHECK_INTERVAL <= 0:
    raise ValueError("TELSTRA_CHECK_INTERVAL must be greater than zero")

# If we plant the devices in certain areas, we must know the location and have data of it
# This is for checking outages in a list of areas where devices are planted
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

# Base URL for calling the API
TELSTRA_BASE_URL = (
    "https://prod.okapi.ogw.evolve.okapi.telstra.com"
    "/telstradev/v1/sandbox/network-availability/v1/status"
)

last_seen, missed = {}, set()
logs = []
outages = {}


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

def on_message(c, u, msg):
    _, dev, kind = msg.topic.split("/")
    if kind == "hb":
        payload = msg.payload.decode()
        location.set_position(dev, payload)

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
        print("status", dev, msg.payload.decode())

def start():
    c = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id="backend")
    c.on_connect = lambda c, u, f, rc, p: [c.subscribe("devices/+/hb"), c.subscribe("devices/+/status")]
    c.on_message = on_message
    c.connect_async(HOST, 1883)
    c.loop_start()

    while True:
        time.sleep(2)
        for dev, t in list(last_seen.items()):
            if dev not in missed and time.time() - t > MISSED_AFTER:
                missed.add(dev)
                print("MISSED", dev)
                # Where the network last saw it: this places the outage.
                location.locate_async(dev, "silent")
