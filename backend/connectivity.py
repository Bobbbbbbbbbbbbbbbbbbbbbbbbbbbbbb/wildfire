import os
import time
import uuid
from collections import deque
from threading import Lock, Thread
from urllib.parse import urlparse

import requests
from flask import Blueprint, jsonify, request

bp = Blueprint('connectivity', __name__, url_prefix='/connectivity')
URL = ('https://prod.okapi.ogw.evolve.okapi.telstra.com'
       '/telstradev/v1/sandbox/loss-of-connectivity/v0/subscriptions')
events = deque(maxlen=500)
lock = Lock()
subscription_lock = Lock()
successful = {}
startup_status = {"state": "not_started"}
_started = False


@bp.post('/subscriptions')
def subscribe():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify(message='Expected a JSON object'), 400
    result, status = create_subscription(data.get('msisdn'), data.get('notificationDestination'))
    return jsonify(result), status


def create_subscription(numbers, destination):
    if not isinstance(numbers, list) or not numbers or not all(
        isinstance(n, str) and n.isascii() and n.isdigit() for n in numbers
    ):
        return {'message': 'msisdn must be a nonempty list of digit strings'}, 400
    if not isinstance(destination, str) or urlparse(destination).scheme != 'https' or not urlparse(destination).hostname:
        return {'message': 'notificationDestination must be an HTTPS URL'}, 400
    token = os.getenv('TELSTRA_API_TOKEN')
    if not token:
        return {'message': 'TELSTRA_API_TOKEN is not configured'}, 503
    numbers = sorted(set(numbers))
    key = (tuple(numbers), destination)
    with subscription_lock:
        if key in successful:
            return successful[key], 200
        result, status = _post_subscription(numbers, destination, token)
        if 200 <= status < 300:
            successful[key] = result
        return result, status


def _post_subscription(numbers, destination, token):
    headers = {
        'Accept': 'application/json', 'Content-Type': 'application/json',
        'Authorization': f'Bearer {token}', 'Accept-Charset': 'utf-8',
        'Content-Language': 'en-au', 'correlation-id': str(uuid.uuid4()),
    }
    payload = {'monitoringType': 'LOSS_OF_CONNECTIVITY', 'subscriptions': [
        {'msisdn': numbers, 'notificationDestination': destination}
    ]}
    try:
        response = requests.post(URL, headers=headers, json=payload, timeout=15)
    except requests.RequestException:
        return {'message': 'Telstra sandbox request failed'}, 502
    try:
        result = response.json()
    except ValueError:
        return {'message': 'Non-JSON response from Telstra', 'upstreamStatus': response.status_code}, 502
    return result, response.status_code


@bp.post('/notifications')
def notify():
    # Placeholder
    payload = request.get_json(silent=True)
    if not isinstance(payload, (dict, list)):
        return jsonify(message='Expected a JSON object or array'), 400
    with lock:
        events.append({'timestamp': time.time(), 'source': 'unverified', 'payload': payload})
    return '', 204


@bp.get('/notifications')
def get_notifications():
    with lock:
        return jsonify(list(events))


def _startup():
    numbers = [n.strip() for n in os.getenv('LOC_MSISDN', '').split(',') if n.strip()]
    destination = os.getenv('LOC_NOTIFICATION_URL', '').strip()
    if not numbers or not destination:
        status = {'state': 'not_configured', 'message': 'Set LOC_MSISDN and LOC_NOTIFICATION_URL'}
    else:
        with lock:
            startup_status.update(state='subscribing')
        _, code = create_subscription(numbers, destination)
        status = {'state': 'subscribed' if 200 <= code < 300 else 'failed', 'httpStatus': code}
    with lock:
        startup_status.clear()
        startup_status.update(status)
    print('LOSS OF CONNECTIVITY startup:', status, flush=True)


def start():
    global _started
    with lock:
        if _started:
            return
        _started = True
    Thread(target=_startup, daemon=True).start()


@bp.get('/status')
def get_status():
    with lock:
        return jsonify(dict(startup_status))
