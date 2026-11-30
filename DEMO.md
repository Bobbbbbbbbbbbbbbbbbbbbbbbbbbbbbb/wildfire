# Demo script (about 4 minutes)

The story: commercial wildfire sensors (modelled on Dryad Silvanet) tell you *that* there is
smoke. We add *where*, *which way it's going*, and *why* parts of the network have gone quiet,
using three Telstra APIs.

## Before you start

1. Run `run.sh` and open http://localhost:8000.
2. Wait about 2 minutes. The built-in network faults fire about 90 s after the gateways
   start, and each sensor needs a minute to learn its normal air quality.

## 1. The network (0:00 to 1:00)

Point at the map and the device list.

- 12 sensors, no SIMs: they talk LoRa to one gateway per postcode. Only the 7 gateways carry
  Telstra SIMs. Sensor payloads follow Dryad Silvanet's MQTT format, including the sensor's
  own `fireAlertStatus`.
- Three gateways are down, each for a different reason, and the dashboard tells them apart:
  - **Wandong**: the gateway's Last Will fired but there is no Loss of Connectivity event, so
    its SIM is still on the network: a gateway software fault, not a network problem.
  - **Wallan**: **Loss of Connectivity API** event, reason 2: a cellular outage.
  - **Kilmore**: Loss of Connectivity event, reason 7: the gateway lost power.
  - More than one location down at once raises **Wider outage**.
- **Location Retrieval API**: each gateway's network-reported area is on the map, which
  places an outage without trusting the device (and fails cleanly when the SIM is offline).
- **Network Availability API**: planned and unplanned Telstra outages per postcode on the
  Outages page.
- Wollert's sensor drops in and out: a single flaky sensor shows as "sensors lost", not an
  outage.

## 2. The fire (1:00 to 4:00)

Press **Start fire replay**. It replays the Kilmore East fire on Black Saturday
(7 February 2009) at 60x speed, one real hour per minute: the south-east run, then the
evening wind change that turned the fire north-east.

- About 2.5 min in: Strath Creek's sensors report smoke (`fireAlertStatus: 2`), ringed red
  on the map. Wandong's sensor smells it first, but its gateway is already down, so that
  alert never arrives. Point this out: a broken link costs early warning.
- About 3 min in: Humevale alerts. With alerts from spread-out sensors, the backend works
  out the front: **"Front moving SE at about 7 km/h."** The map shows it the way
  fire-spread tools do: the burnt area, the front now, and where it should be in 30 min
  and 1 h.
- Say clearly: the direction is calculated **only from sensor alert times and install
  positions**, exactly what a real deployment has. It never reads the replay. It would work
  the same on real alerts or a Spark simulation.
- About 3.5 to 4 min in: **the wind change**. Kinglake West, north-east of Humevale, starts
  alerting, and the tracker turns: **"Front moving NE"**, and the bands swing round. It
  only fits the latest alerts, so it follows a fire that changes direction.
- Then Kinglake catches from the flank, sensors in the burnt area go silent, and gateways
  lose power (Loss of Connectivity, power failure). The network going dark follows the
  fire, which is how you tell fire damage from an ordinary outage.

**Reset fire** puts everything back for the next run.

## If something goes wrong

- Dashboard empty or stale: `kubectl get pods`, then run `run.sh` again.
- Port 8000 not answering: `kubectl port-forward svc/web 8000:80`.
- The direction looks wrong right after starting: wait for the third location's alerts.
  The first ones all sit close together, so there's no direction to read yet.
