from flask import Flask, jsonify
import logic

app = Flask(__name__)


@app.route("/logs", methods=["GET"])
def get_logs():
    return jsonify(logic.logs)

@app.route("/outages", methods=["GET"])
def get_outages():
    return jsonify(logic.outages)


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=8080)