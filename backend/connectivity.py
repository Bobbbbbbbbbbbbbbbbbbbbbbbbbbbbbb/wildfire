import copy
import os
import re
import time
import uuid
from collections import deque
from datetime import datetime, timezone
from threading import Lock, RLock, Thread
from urllib.parse import urlparse

import requests
from flask import Blueprint, jsonify, request

bp = Blueprint('connectivity', __name__, url_prefix='/connectivity')
MODE = os.getenv('CONNECTIVITY_MODE', 'mock')
URL = ('https://prod.okapi.ogw.evolve.okapi.telstra.com'
       '/telstradev/v1/sandbox/loss-of-connectivity/v0/subscriptions')
# Demo SIMs
MOCK_NUMBERS = {
    'gateway-0': '61412345678',
    'gateway-1': '61912345678',
    'gateway-2': '61412345679',
    'gateway-3': '61412345680',
    'gateway-4': '61412345681',
    'gateway-5': '61412345682',
    'gateway-6': '61412345683',
    'gateway-7': '61412345684',
    'gateway-8': '61412345685',
    'gateway-9': '61412345686',
}
# Illustrative network observations
MOCK_SCENARIOS = {
    'connected': None,
    'application_failure': None,
    'cellular_outage': 2,
    'power_failure': 7,
    'graceful_detach': 0,
    'registration_purged': 8,
}
MOCK_DETECTION_DELAY = float(os.getenv('LOC_MOCK_DETECTION_DELAY', '20'))
if not 0 <= MOCK_DETECTION_DELAY <= 3600:
    raise ValueError('LOC_MOCK_DETECTION_DELAY must be between 0 and 3600')
cellular = {}
REASONS = dict(enumerate([
    'UE_DETACHED_MME', 'UE_DETACHED_SGSN', 'MAX_DETECTION_TIME_EXPIRED_MME',
    'MAX_DETECTION_TIME_EXPIRED_SGSN', 'UE_PURGED_MME', 'UE_PURGED_SGSN',
    'DEREGISTERED (AMF)', 'MAX_DETECTION_TIME_EXPIRED (AMF)', 'PURGED (AMF)',
]))
EVENT_TEMPLATE = {'subscriptionId': '', 'monitoringEventReports': [{
    'monitoringType': 'LOSS_OF_CONNECTIVITY', 'msisdn': '',
    'lossOfConnectReason': 0, 'eventTime': '',
}]}
events = deque(maxlen=500)
lock = RLock()
subscription_lock = Lock()
subscriptions = {}
latest = {}
startup_status = {'state': 'not_started'}
_started = False


def reset():
    """Forget simulated faults and received events; the SIM subscriptions stay."""
    with lock:
        cellular.clear()
        latest.clear()
        events.clear()


def error(code, issue, field='body', action='Check the request and try again.'):
    return {'errors': [{'code': code, 'issue': issue, 'location': 'body',
                        'fieldName': field, 'suggested_action': action}]}


def valid_number(n):
    return isinstance(n, str) and re.fullmatch(r'61[49][0-9]{8}', n) is not None


def valid_destination(url):
    try:
        return isinstance(url, str) and urlparse(url).scheme == 'https' and bool(urlparse(url).hostname)
    except ValueError:
        return False


def _mock_post(payload, correlation_id):
    trigger = correlation_id.split('-')[0]
    if trigger in ('00000500', '00000503'):
        code = int(trigger)
        return {'errors': [{'code': 'UNKNOWN' if code == 500 else 'SERVICE_UNAVAILABLE',
                            'issue': 'Unknown' if code == 500 else 'The server is temporarily unable to handle the request.',
                            'location': 'service', 'suggested_action': 'Please try again later.'}]}, code
    created, errors = [], []
    for group in payload['subscriptions']:
        for n in group['msisdn']:
            dest = group['notificationDestination']
            suffix = n[-3:]
            if suffix in ('403', '409'):
                errors.append({'type': 'AUTHORIZATION_ERROR' if suffix == '403' else 'SUBSCRIPTION_EXISTS',
                               'message-content': ('You do not have access to this device - ' if suffix == '403' else 'A subscription already exists for this device - ') + n,
                               'status': int(suffix), 'msisdn': n, 'notificationDestination': dest})
            else:
                created.append({'subscriptionId': '00000000-0000-4000-8000-' + n.zfill(12),
                                'msisdn': n, 'status': 201, 'notificationDestination': dest})
    status = 207 if errors else 201
    result = {'correlation-id': correlation_id, 'status': status, 'timeStamp': int(time.time()*1000),
              'message': 'partial_success' if errors else 'successful', 'subscriptions': created}
    if errors:
        result['errors'] = errors
    return result, status


def create_subscription(payload, correlation_id=None):
    if not isinstance(payload, dict) or payload.get('monitoringType') != 'LOSS_OF_CONNECTIVITY':
        return error('FIELD_INVALID', 'Expected LOSS_OF_CONNECTIVITY', 'monitoringType'), 400
    groups = payload.get('subscriptions')
    if not isinstance(groups, list) or not groups:
        return error('FIELD_INVALID', 'Expected nonempty subscriptions array', 'subscriptions'), 400
    seen = set()
    for group in groups:
        if not isinstance(group, dict):
            return error('FIELD_INVALID', 'Expected subscription object', 'subscriptions'), 400
        numbers = group.get('msisdn')
        if not isinstance(numbers, list) or not numbers or not all(valid_number(n) for n in numbers):
            return error('FIELD_INVALID', 'Expected AU mobile numbers beginning 614 or 619', 'msisdn'), 400
        if len(set(numbers)) != len(numbers) or seen.intersection(numbers):
            return error('FIELD_INVALID', 'Duplicate MSISDN', 'msisdn'), 400
        seen.update(numbers)
        if not valid_destination(group.get('notificationDestination')):
            return error('FIELD_INVALID', 'Expected HTTPS callback URL', 'notificationDestination'), 400
    correlation_id = correlation_id or str(uuid.uuid4())
    if not re.fullmatch(r'[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-4[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}', correlation_id):
        return error('FIELD_INVALID', 'Expected UUID v4', 'correlation-id'), 400
    with subscription_lock:
        if MODE == 'mock':
            result, status = _mock_post(payload, correlation_id)
        elif MODE == 'sandbox':
            token = os.getenv('TELSTRA_API_TOKEN')
            if not token:
                return error('TOKEN_INVALID', 'TELSTRA_API_TOKEN is not configured'), 503
            headers = {'Accept': 'application/json', 'Content-Type': 'application/json',
                       'Authorization': f'Bearer {token}', 'Accept-Charset': 'utf-8',
                       'Content-Language': 'en-au', 'correlation-id': correlation_id}
            try:
                response = requests.post(URL, headers=headers, json=payload, timeout=15)
                result, status = response.json(), response.status_code
            except (requests.RequestException, ValueError):
                return error('UNKNOWN', 'Telstra sandbox request failed'), 502
        else:
            return error('UNKNOWN', 'Invalid CONNECTIVITY_MODE'), 503
        if status in (201, 207) and isinstance(result, dict):
            with lock:
                for item in result.get('subscriptions', []):
                    if item.get('status') == 201:
                        subscriptions[item['msisdn']] = item
        return result, status


@bp.post('/subscriptions')
def subscribe():
    data = request.get_json(silent=True)
    # Backwards compatibility with the old local convenience endpoint.
    if isinstance(data, dict) and 'msisdn' in data and 'subscriptions' not in data:
        data = {'monitoringType': 'LOSS_OF_CONNECTIVITY', 'subscriptions': [data]}
    result, status = create_subscription(data, request.headers.get('correlation-id'))
    return jsonify(result), status


def receive(payload, source):
    if not isinstance(payload, dict):
        raise ValueError('Expected JSON object')
    sid = payload.get('subscriptionId')
    try:
        uuid.UUID(sid)
    except (ValueError, TypeError, AttributeError):
        raise ValueError('Expected subscriptionId UUID')
    reports = payload.get('monitoringEventReports')
    if not isinstance(reports, list) or not reports:
        raise ValueError('Expected nonempty monitoringEventReports')
    parsed = []
    for report in reports:
        if not isinstance(report, dict) or report.get('monitoringType') != 'LOSS_OF_CONNECTIVITY':
            raise ValueError('Invalid monitoringType')
        n, reason = report.get('msisdn'), report.get('lossOfConnectReason')
        if not valid_number(n) or type(reason) is not int or reason not in REASONS:
            raise ValueError('Invalid msisdn or lossOfConnectReason')
        try:
            dt = datetime.fromisoformat(report.get('eventTime', '').replace('Z', '+00:00'))
            if dt.tzinfo is None:
                raise ValueError()
        except (ValueError, TypeError, AttributeError):
            raise ValueError('Expected timezone-aware eventTime')
        parsed.append((n, reason, dt.timestamp(), report))
    with lock:
        events.append({'timestamp': time.time(), 'source': source, 'payload': copy.deepcopy(payload)})
        for n, reason, stamp, report in parsed:
            sub = subscriptions.get(n)
            # Only the local mock generator is trusted for demo evidence. External
            # callbacks are retained but cannot alter diagnosis without authentication.
            if source != 'mock' or not sub or sub['subscriptionId'] != sid:
                continue
            if n not in latest or stamp >= latest[n]['eventEpoch']:
                latest[n] = {'subscriptionId': sid, **report, 'reason': REASONS[reason],
                             'eventEpoch': stamp, 'source': source}


@bp.post('/notifications')
def notify():
    try:
        receive(request.get_json(silent=True), 'unverified')
    except ValueError as exc:
        return jsonify(message=str(exc)), 400
    return '', 202


@bp.get('/notifications')
def get_notifications():
    with lock:
        return jsonify(list(events))


def set_scenario(gateway, scenario, now=None):
    """Explicit simulator input; never inferred from MQTT state."""
    if MODE != 'mock':
        raise ValueError('Simulation is only available in mock mode')
    if not isinstance(gateway, str) or gateway not in MOCK_NUMBERS:
        raise ValueError('Unknown gateway')
    if not isinstance(scenario, str) or scenario not in MOCK_SCENARIOS:
        raise ValueError('Unknown scenario')
    now = time.monotonic() if now is None else now
    with lock:
        previous = cellular.get(gateway, {})
        if previous.get('scenario') == scenario:
            return copy.deepcopy(previous)
        reason = MOCK_SCENARIOS[scenario]
        if reason is None:
            latest.pop(MOCK_NUMBERS[gateway], None)
        if reason is not None and previous.get('cellularState') == 'disconnected':
            # Changing the scenario label during the same loss is not a new loss.
            previous['scenario'] = scenario
            return copy.deepcopy(previous)
        state = {'scenario': scenario,
                 'cellularState': 'connected' if reason is None else 'disconnected',
                 'reasonCode': reason, 'due': None if reason is None else now + MOCK_DETECTION_DELAY,
                 'delivered': False}
        cellular[gateway] = state
        return copy.deepcopy(state)


def mock_cellular_disconnected(gateway):
    """Read the simulator's current state independently of its notification delay."""
    with lock:
        return MODE == 'mock' and cellular.get(gateway, {}).get('cellularState') == 'disconnected'


def process_mock_events(now=None):
    if MODE != 'mock':
        return
    now = time.monotonic() if now is None else now
    with lock:
        for gateway, state in cellular.items():
            if state['due'] is None or state['delivered'] or now < state['due']:
                continue
            n = MOCK_NUMBERS[gateway]
            sub = subscriptions.get(n)
            if not sub:
                continue
            payload = copy.deepcopy(EVENT_TEMPLATE)
            payload['subscriptionId'] = sub['subscriptionId']
            payload['monitoringEventReports'][0].update(
                msisdn=n, lossOfConnectReason=state['reasonCode'],
                eventTime=datetime.now(timezone.utc).isoformat())
            receive(payload, 'mock')
            state['delivered'] = True
            print('LOSS OF CONNECTIVITY mock:', gateway, payload, flush=True)


def mock_loop():
    while True:
        process_mock_events()
        time.sleep(0.25)


@bp.post('/simulation')
def simulate():
    if MODE != 'mock':
        return jsonify(message='Simulation disabled'), 403
    data = request.get_json(silent=True)
    try:
        if not isinstance(data, dict):
            raise ValueError('Expected JSON object')
        state = set_scenario(data.get('gateway'), data.get('scenario'))
    except ValueError as exc:
        return jsonify(message=str(exc)), 400
    return jsonify(state), 202


@bp.get('/simulation')
def simulation_status():
    if MODE != 'mock':
        return jsonify(message='Simulation disabled'), 403
    with lock:
        return jsonify({g: cellular.get(g, {'scenario': 'connected',
            'cellularState': 'connected', 'delivered': False}) for g in MOCK_NUMBERS})


def gateway_evidence(gateway, state=None):
    # MQTT state deliberately does not gate cellular evidence.
    if MODE != 'mock' or gateway not in MOCK_NUMBERS:
        return None
    with lock:
        return copy.deepcopy(latest.get(MOCK_NUMBERS[gateway]))


def _startup():
    numbers = (list(MOCK_NUMBERS.values()) if MODE == 'mock' else
               [n.strip() for n in os.getenv('LOC_MSISDN', '').split(',') if n.strip()])
    destination = os.getenv('LOC_NOTIFICATION_URL', 'https://example.com/notifications' if MODE == 'mock' else '')
    payload = {'monitoringType': 'LOSS_OF_CONNECTIVITY', 'subscriptions': [
        {'msisdn': numbers, 'notificationDestination': destination}]}
    result, code = create_subscription(payload)
    state = {201: 'subscribed', 207: 'partial_success' if result.get('subscriptions') else 'failed'}.get(code, 'failed')
    with lock:
        startup_status.update(state=state, httpStatus=code, mode=MODE, response=result)
    print('LOSS OF CONNECTIVITY startup:', state, code, MODE, flush=True)


def start():
    global _started
    with lock:
        if _started:
            return
        _started = True
    Thread(target=_startup, daemon=True).start()
    if MODE == 'mock':
        Thread(target=mock_loop, daemon=True).start()


@bp.get('/status')
def get_status():
    with lock:
        return jsonify({'mode': MODE, **startup_status})
