from flask import Flask, jsonify
import logic
import location

app = Flask(__name__)


@app.route("/logs", methods=["GET"])
def get_logs():
    return jsonify(logic.logs)

@app.route("/outages", methods=["GET"])
def get_outages():
    return jsonify(logic.outages)


@app.route("/locations", methods=["GET"])
def get_locations():
    return jsonify(list(location.locations.values()))


@app.route("/locations/<gateway>/check", methods=["POST"])
def check_location(gateway):
    """Locate one gateway now, on request. In mock mode (the default) this serves the
    saved sandbox response with a fresh timestamp; no real API call is made."""
    if gateway not in location.GATEWAYS:
        return jsonify({"message": f"{gateway} is not a gateway with a SIM"}), 404
    return jsonify(location.locate(gateway, "manual"))


@app.route("/locations", methods=["GET"])
def get_locations():
    return jsonify(list(location.locations.values()))


@app.route("/locations/<gateway>/check", methods=["POST"])
def check_location(gateway):
    """Locate one gateway now, on request. In mock mode (the default) this serves the
    saved sandbox response with a fresh timestamp; no real API call is made."""
    if gateway not in location.GATEWAYS:
        return jsonify({"message": f"{gateway} is not a gateway with a SIM"}), 404
    return jsonify(location.locate(gateway, "manual"))


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=8080)