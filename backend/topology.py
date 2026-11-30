"""How devices are grouped, from topology.json (mounted from the 'topology' ConfigMap).

A location is a postcode: each has one local mesh of sensors and one gateway that talks
to MQTT on their behalf. The backend reads the same file the devices and gateways do.
"""
import json
import os

PATH = os.environ.get("TOPOLOGY_FILE", "/etc/wildfire/topology.json")

with open(PATH) as f:
    CONFIG = json.load(f)
MESHES = CONFIG["meshes"]  # postcode -> mesh

GATEWAY_MESH = {m["gateway"]["id"]: pc for pc, m in MESHES.items()}
SENSOR_MESH = {s["id"]: pc for pc, m in MESHES.items() for s in m["sensors"]}


def label(mesh):
    """The key the Telstra outage results use, e.g. "Humevale, VIC 3757"."""
    return f'{mesh["suburb"].title()}, {mesh["state"]} {mesh["postcode"]}'
