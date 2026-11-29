import os, time
import paho.mqtt.client as mqtt
import location

HOST = os.environ.get("BROKER_HOST", "localhost")
MISSED_AFTER = float(os.environ.get("MISSED_AFTER", "15"))

last_seen, missed = {}, set()
logs = []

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
