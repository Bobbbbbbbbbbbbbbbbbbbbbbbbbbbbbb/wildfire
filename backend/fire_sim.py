"""The simulated world for the demo: a wildfire in the Mt Disappointment forest, based on
the Kilmore East fire of Black Saturday (7 February 2009), sped up.

This stands in for the physical fire. Sensors ask it how much smoke there is at their
install position, and gateways ask whether the fire has reached them. The backend's
fire tracking (fire.py) never reads this; it only sees sensor alerts, like a real
deployment would.

The fire starts at `ignitionGateway` and grows outward as an ellipse, the standard
shape for a wind-driven fire: fastest downwind (the head, `speedKmh`), slower on the
flanks, slowest backing into the wind. `eccentricity` sets how elongated it is. The
wind direction starts at `headingDeg` and shifts by `headingDriftDegPerHour`, so the
fire bends as the wind moves round. Anything not reached within `maxRealHours` doesn't
burn. `timeScale` speeds it up for the demo: 30 means one real hour every two minutes.
The settings are under "fireReplay" in topology.json.
"""
import functools
import math
import threading
import time

from flask import Blueprint, jsonify, request

import topology

bp = Blueprint("fire_sim", __name__, url_prefix="/simulation/fire")

DEFAULTS = {
    "name": "Mt Disappointment fire (Black Saturday replay)",
    "ignitionGateway": "gateway-0",
    "headingDeg": 150,
    "headingDriftDegPerHour": -40,
    "speedKmh": 7,
    "eccentricity": 0.6,
    "maxRealHours": 2,
    "timeScale": 30,
    "smokeRampSeconds": 20,  # demo seconds for smoke to build once the front arrives
    "sensorBurnoutSeconds": 75,  # demo seconds after arrival before a sensor is destroyed
    "gatewayBurnoutSeconds": 90,  # gateways lose power a little after their sensors
}
CONFIG = {**DEFAULTS, **topology.CONFIG.get("fireReplay", {})}


def _ignition():
    gw = CONFIG.get("ignitionGateway")
    for m in topology.MESHES.values():
        if m["gateway"]["id"] == gw:
            return m["gateway"]["latitude"], m["gateway"]["longitude"]
    ig = CONFIG["ignition"]
    return ig["latitude"], ig["longitude"]


IGNITION = _ignition()
CONFIG["ignition"] = {"latitude": IGNITION[0], "longitude": IGNITION[1]}

_lock = threading.Lock()
_started = None  # time.time() when the replay started, or None
_generation = 0  # bumped on every reset; sensors and gateways reset themselves when it changes
SPEEDS = (15, 30, 60, 120)


def _km(lat, lon, lat0, lon0):
    """East and north offset in km of (lat, lon) from (lat0, lon0)."""
    north = (lat - lat0) * 111.32
    east = (lon - lon0) * 111.32 * math.cos(math.radians((lat + lat0) / 2))
    return east, north


@functools.lru_cache(maxsize=4096)
def _arrival_hours(lat, lon):
    east, north = _km(lat, lon, *IGNITION)
    dist = math.hypot(east, north)
    if dist < 0.05:
        return 0.0
    bearing = math.degrees(math.atan2(east, north))
    e, s = CONFIG["eccentricity"], CONFIG["speedKmh"]
    reached, t, dt = 0.0, 0.0, 0.005
    while t < CONFIG["maxRealHours"]:
        heading = CONFIG["headingDeg"] + CONFIG["headingDriftDegPerHour"] * t
        theta = math.radians(bearing - heading)
        reached += s * (1 - e) / (1 - e * math.cos(theta)) * dt  # elliptical spread rate this way
        t += dt
        if reached >= dist:
            return t
    return None


def arrival(lat, lon):
    """Demo seconds after the start when the fire reaches this point, or None if it
    doesn't burn."""
    h = _arrival_hours(round(lat, 5), round(lon, 5))
    return None if h is None else h * 3600 / CONFIG["timeScale"]


def elapsed(now=None):
    with _lock:
        started = _started
    return None if started is None else (now or time.time()) - started


def sample(lat, lon, now=None):
    """What a device at (lat, lon) experiences right now."""
    t = elapsed(now)
    at = arrival(lat, lon)
    if t is None or at is None or t < at:
        return {"smoke": 0.0, "sensorBurnt": False, "gatewayBurnt": False, "generation": _generation}
    since = t - at
    return {
        "smoke": round(min(1.0, since / CONFIG["smokeRampSeconds"]), 3),
        "sensorBurnt": since >= CONFIG["sensorBurnoutSeconds"],
        "gatewayBurnt": since >= CONFIG["gatewayBurnoutSeconds"],
        "generation": _generation,
    }


def status():
    t = elapsed()
    return {
        "running": t is not None,
        "elapsedSeconds": t,
        "realMinutes": None if t is None else t * CONFIG["timeScale"] / 60,
        "speeds": SPEEDS,
        "generation": _generation,
        "config": CONFIG,
    }


def _reset_everything():
    """Back to a clean start: the fire, the tracker, and all the backend's data. Sensors and
    gateways see the new generation on their next poll and reset themselves (clean air, back
    online, built-in demo faults rerun)."""
    global _started, _generation
    import connectivity, fire, location, logic  # imported here: they import this module's callers

    with _lock:
        _started = None
        _generation += 1
    fire.reset()
    logic.reset()
    connectivity.reset()
    location.reset()
    print("FIRE REPLAY reset everything, generation", _generation, flush=True)


@bp.post("/start")
def start():
    """Reset everything, then start the fire."""
    global _started
    _reset_everything()
    with _lock:
        _started = time.time()
    print("FIRE REPLAY started", flush=True)
    return jsonify(status()), 202


@bp.post("/reset")
def reset():
    _reset_everything()
    return jsonify(status()), 202


@bp.post("/speed")
def speed():
    """Change the replay speed. A running fire keeps its progress and carries on at the
    new speed."""
    global _started
    try:
        new = int((request.get_json(silent=True) or {})["timeScale"])
    except (KeyError, TypeError, ValueError):
        return jsonify(message="timeScale is required"), 400
    if new not in SPEEDS:
        return jsonify(message=f"timeScale must be one of {SPEEDS}"), 400
    with _lock:
        old = CONFIG["timeScale"]
        if _started is not None:
            done = time.time() - _started  # demo seconds so far at the old speed
            _started = time.time() - done * old / new
        CONFIG["timeScale"] = new
    print("FIRE REPLAY speed", old, "->", new, flush=True)
    return jsonify(status()), 202


@bp.get("")
def get_status():
    return jsonify(status())


@bp.get("/at")
def at():
    try:
        lat, lon = float(request.args["lat"]), float(request.args["lon"])
    except (KeyError, ValueError):
        return jsonify(message="lat and lon are required"), 400
    return jsonify(sample(lat, lon))
