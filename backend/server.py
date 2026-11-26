from flask import Flask, jsonify
import logic
import location

app = Flask(__name__)


@app.route("/logs", methods=["GET"])
def get_logs():
    return jsonify(logic.logs)


@app.route("/locations", methods=["GET"])
def get_locations():
    return jsonify(list(location.locations.values()))


@app.route("/locations/<device>/check", methods=["POST"])
def check_location(device):
    """Locate one device now, on request. In mock mode (the default) this serves the
    saved sandbox response with a fresh timestamp; no real API call is made."""
    if device not in location.SIMS and device not in location.locations:
        return jsonify({"message": f"Unknown device {device}"}), 404
    return jsonify(location.locate(device, "manual"))


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=8080)