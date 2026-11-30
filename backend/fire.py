"""Fire tracking: which way a fire front is moving, how fast, and where it reaches next,
worked out only from sensor alerts.

Inputs are what a real Silvanet deployment provides: the time each sensor first reported
fireAlertStatus 2, and its install position (carried in its heartbeat). Nothing here
reads the demo's fire replay (fire_sim.py).

Method: a front sweeping across the sensors reaches each one at a time that grows
roughly linearly with position, t = t0 + g . r. Fitting g by least squares gives the
direction of travel (g's direction) and speed (1 / |g|). Our sensors sit almost on one
line along the fire's path, so the fit only trusts directions the sensor spread
supports: along a direction with too little spread the slope is not estimated (it is
taken as zero) rather than invented from timing noise.
"""
import json
import math
import threading
import time

import topology

MIN_ALERTS = 3
MIN_SPREAD_KM = 0.5  # below this spread in a direction, don't estimate along it
RECENT = 12  # fit the latest alerts; enough of them that two places alerting together don't look like the fire moving between them
AHEAD_KM = 15  # only predict arrival for places this close to the front
MAX_EXTRAPOLATE_S = 10  # how long past the latest alert the front keeps moving on the map
MAX_EXTRAPOLATE_KM = 1.5  # and how far, so a fast estimate can't throw it far ahead of the fire



def _time_scale():
    """The demo's speed-up, only to show speeds and times in real-world units."""
    import fire_sim

    return float(fire_sim.CONFIG.get("timeScale", 1))


_lock = threading.Lock()
_alerts = {}  # sensor -> {"t", "lat", "lon"}: when its alert started
_status = {}  # sensor -> its last fireAlertStatus


def reset():
    """Start a new incident. Sensors already alerting don't count again until they clear
    and alert afresh, since their alert started before this incident."""
    with _lock:
        _alerts.clear()


def on_heartbeat(dev, payload):
    """Note when each sensor's fire alert starts: its status going from 0 to 2."""
    try:
        hb = json.loads(payload)
    except ValueError:
        return
    status = hb.get("fireAlertStatus")
    with _lock:
        before = _status.get(dev)
        _status[dev] = status
        if status != 2 or before != 0 or hb.get("latitude") is None or dev in _alerts:
            return
        _alerts[dev] = {"t": time.time(), "lat": hb["latitude"], "lon": hb["longitude"]}
    print("FIRE ALERT started at", dev, flush=True)


def _xy(lat, lon, lat0, lon0):
    return ((lon - lon0) * 111.32 * math.cos(math.radians(lat0)), (lat - lat0) * 111.32)


def _latlon(x, y, lat0, lon0):
    return lat0 + y / 111.32, lon0 + x / (111.32 * math.cos(math.radians(lat0)))


def _compass(deg):
    names = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"]
    return names[round(deg / 45) % 8]


def _fit(points):
    """Least-squares slowness g (seconds per km, east and north) for t = t0 + g . r,
    keeping only directions with enough sensor spread. Returns (g, t_mean, centre)."""
    n = len(points)
    mx = sum(p[0] for p in points) / n
    my = sum(p[1] for p in points) / n
    mt = sum(p[2] for p in points) / n
    sxx = sum((p[0] - mx) ** 2 for p in points) / n
    syy = sum((p[1] - my) ** 2 for p in points) / n
    sxy = sum((p[0] - mx) * (p[1] - my) for p in points) / n
    vx = sum((p[0] - mx) * (p[2] - mt) for p in points) / n
    vy = sum((p[1] - my) * (p[2] - mt) for p in points) / n

    # Eigen-decomposition of the 2x2 spread matrix, then g = sum (e.v / lambda) e over
    # the directions with enough spread.
    tr, det = sxx + syy, sxx * syy - sxy * sxy
    disc = math.sqrt(max(0.0, tr * tr / 4 - det))
    if disc < 1e-9:  # same spread every way: no preferred axes
        axes = [(sxx, (1.0, 0.0)), (syy, (0.0, 1.0))]
    else:
        axes = []
        for lam in (tr / 2 + disc, tr / 2 - disc):
            if abs(sxy) > 1e-12:
                axes.append((lam, (sxy, lam - sxx)))
            else:
                axes.append((lam, (1.0, 0.0) if abs(lam - sxx) <= abs(lam - syy) else (0.0, 1.0)))
    g = [0.0, 0.0]
    for lam, (ex, ey) in axes:
        if lam < MIN_SPREAD_KM ** 2:
            continue
        norm = math.hypot(ex, ey)
        ex, ey = ex / norm, ey / norm
        coef = (ex * vx + ey * vy) / lam
        g[0] += coef * ex
        g[1] += coef * ey
    return g, mt, (mx, my)


def estimate(now=None):
    """GET /fire: the tracked front, or why there isn't one yet."""
    now = now or time.time()
    with _lock:
        alerts = sorted(_alerts.items(), key=lambda kv: kv[1]["t"])
    base = {
        "alerts": [{"sensor": s, **a} for s, a in alerts],
        "timeScale": _time_scale(),
        "checkedAt": now,
    }
    if not alerts:
        return {**base, "status": "none"}
    recent = alerts[-RECENT:]
    lat0 = sum(a["lat"] for _, a in recent) / len(recent)
    lon0 = sum(a["lon"] for _, a in recent) / len(recent)
    points = [(*_xy(a["lat"], a["lon"], lat0, lon0), a["t"]) for _, a in recent]
    if len(points) < MIN_ALERTS:
        return {**base, "status": "insufficient", "need": MIN_ALERTS}

    g, t_mean, (cx, cy) = _fit(points)
    slow = math.hypot(*g)  # seconds per km, demo time
    if slow < 1e-6:
        return {**base, "status": "insufficient", "need": MIN_ALERTS, "reason": "alerts are too close together"}

    heading = math.degrees(math.atan2(g[0], g[1])) % 360
    speed_demo = 3600 / slow  # km/h, demo time
    # The front now: the latest alert, projected onto the direction of travel.
    ux, uy = g[0] / slow, g[1] / slow
    latest_x, latest_y, latest_t = points[-1]
    since = min(max(0.0, now - latest_t), MAX_EXTRAPOLATE_S, MAX_EXTRAPOLATE_KM * slow)  # stop guessing past this
    front_x = latest_x + ux * since / slow
    front_y = latest_y + uy * since / slow

    def predicted_arrival(lat, lon):
        x, y = _xy(lat, lon, lat0, lon0)
        return t_mean + g[0] * (x - cx) + g[1] * (y - cy)

    alerted_meshes = {topology.SENSOR_MESH.get(s) for s, _ in alerts}
    ahead = []
    for pc, m in topology.MESHES.items():
        if pc in alerted_meshes:
            continue
        gw = m["gateway"]
        x, y = _xy(gw["latitude"], gw["longitude"], lat0, lon0)
        # Only places in the fire's path: within 45 degrees of its heading from the front.
        dx, dy = x - front_x, y - front_y
        if math.hypot(dx, dy) < 1e-6:
            continue
        off = abs((math.degrees(math.atan2(dx, dy)) - heading + 180) % 360 - 180)
        eta = predicted_arrival(gw["latitude"], gw["longitude"]) - now
        if off > 45 or eta <= 0 or math.hypot(dx, dy) > AHEAD_KM:
            continue
        ahead.append({
            "postcode": pc,
            "suburb": m["suburb"],
            "label": topology.label(m),
            "gateway": gw["id"],
            "etaSeconds": round(eta),
            "etaRealMinutes": round(eta * _time_scale() / 60),
        })
    ahead.sort(key=lambda a: a["etaSeconds"])

    flat, flon = _latlon(front_x, front_y, lat0, lon0)
    return {
        **base,
        "status": "tracking",
        "headingDeg": round(heading),
        "compass": _compass(heading),
        "speedKmh": round(speed_demo / _time_scale(), 1),  # real-world equivalent
        "speedKmhDemo": round(speed_demo),
        "front": {"latitude": round(flat, 6), "longitude": round(flon, 6)},
        "basedOn": len(points),
        "ahead": ahead,
    }
