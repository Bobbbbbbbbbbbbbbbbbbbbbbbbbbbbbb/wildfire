import json, os, random, signal, socket, sys, time
import paho.mqtt.client as mqtt

HOST = os.environ.get("BROKER_HOST", "localhost")
ID = os.environ.get("DEVICE_ID") or socket.gethostname()
EVERY = float(os.environ.get("HEARTBEAT", "5"))

c = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=ID)
c.will_set(f"devices/{ID}/status", "offline", qos=1, retain=True)
c.on_connect = lambda c, u, f, rc, p: c.publish(f"devices/{ID}/status", "online", qos=1, retain=True)
c.connect_async(HOST, 1883, keepalive=10)
c.loop_start()

signal.signal(signal.SIGTERM, lambda *a: sys.exit(0))
score = 10
while True:
    score = max(0, min(255, score + random.randint(-3, 3)))
    c.publish(f"devices/{ID}/hb", json.dumps({"device": ID, "score": score}))
    time.sleep(EVERY)
