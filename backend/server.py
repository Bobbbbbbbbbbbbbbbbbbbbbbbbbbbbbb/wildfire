from flask import Flask, jsonify
import logic
import location
import connectivity
import fire
import fire_sim

app = Flask(__name__)
app.register_blueprint(connectivity.bp)
app.register_blueprint(fire_sim.bp)


@app.route("/logs", methods=["GET"])
def get_logs():
    return jsonify(logic.logs)

@app.route("/meshes", methods=["GET"])
def get_meshes():
    return jsonify(logic.mesh_snapshot())

@app.route("/fire", methods=["GET"])
def get_fire():
    """The fire front tracked from sensor alerts: direction, speed, what it reaches next."""
    return jsonify(fire.estimate())


@app.route("/outages", methods=["GET"])
def get_outages():
    return jsonify(logic.outages)


@app.route("/locations", methods=["GET"])
def get_locations():
    return jsonify(location.snapshot())


@app.route("/locations/<gateway>/check", methods=["POST"])
def check_location(gateway):
    """Locate one gateway now, using simulated cellular state in mock mode."""
    if gateway not in location.GATEWAYS:
        return jsonify({"message": f"{gateway} is not a gateway with a SIM"}), 404
    return jsonify(location.locate(gateway, "manual"))


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=8080)
