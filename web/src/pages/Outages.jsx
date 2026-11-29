import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";

const POLL_MS = 60_000; // outages change slowly, so poll far less often than heartbeats
const BUCKETS = [
  { key: "current", label: "Current" },
  { key: "near_future", label: "Near future" },
  { key: "far_future", label: "Far future" },
  { key: "past", label: "Past" },
];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-11-29 14:25:49 Australia/Melbourne" -> "29 Nov, 14:25" (local to the outage; year shown if not this year). */
function fmtStamp(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})/.exec(s ?? "");
  if (!m) return s ?? "—";
  const year = +m[1] === new Date().getFullYear() ? "" : ` ${m[1]}`;
  return `${+m[3]} ${MONTHS[+m[2] - 1]}${year}, ${m[4]}:${m[5]}`;
}

function fmtDuration(seconds) {
  if (!Number.isFinite(seconds)) return "—";
  const total = Math.round(seconds / 60);
  const d = Math.floor(total / 1440);
  const h = Math.floor((total % 1440) / 60);
  const m = total % 60;
  if (d) return `${d} d ${h} h`;
  if (h) return m ? `${h} h ${m} min` : `${h} h`;
  return `${m} min`;
}

function fmtChecked(ms) {
  if (!ms) return "—";
  return new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Turns { "Suburb, ST 1234": { current: [], ... } } into a location list and one flat outage list. */
function flatten(raw) {
  const locations = [];
  const outages = [];
  for (const [name, loc] of Object.entries(raw ?? {})) {
    const counts = {};
    for (const { key } of BUCKETS) {
      const items = Array.isArray(loc?.[key]) ? loc[key] : [];
      counts[key] = items.length;
      for (const o of items) outages.push({ ...o, bucket: key, location: name });
    }
    locations.push({ name, status: loc?.status, checked: loc?.timestamp, counts });
  }
  // Timestamps are "YYYY-MM-DD HH:MM:SS <tz>", so string order is time order.
  outages.sort((a, b) =>
    a.bucket === "past"
      ? (b.start_timestamp ?? "").localeCompare(a.start_timestamp ?? "")
      : (a.start_timestamp ?? "").localeCompare(b.start_timestamp ?? "")
  );
  return { locations, outages };
}

function useOutages() {
  const [raw, setRaw] = useState(null); // null = first load still pending
  const [error, setError] = useState(false);
  const [lastGood, setLastGood] = useState(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch("/api/outages")
        .then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.json();
        })
        .then((data) => {
          if (!alive) return;
          setRaw(data);
          setError(false);
          setLastGood(Date.now() / 1000);
        })
        .catch(() => alive && setError(true));
    load();
    const id = setInterval(load, POLL_MS);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [attempt]);

  return { raw, error, lastGood, refresh: () => setAttempt((n) => n + 1) };
}

function Finding({ locations, outages }) {
  if (!locations.length) return "No locations are being monitored.";
  const current = outages.filter((o) => o.bucket === "current");
  if (current.length) {
    const places = new Set(current.map((o) => o.location)).size;
    const unplanned = current.filter((o) => !o.is_planned).length;
    return `${plural(current.length, "current outage")} at ${plural(places, "location")}${
      unplanned ? `, ${unplanned} unplanned` : ", all planned"
    }.`;
  }
  const soon = outages.filter((o) => o.bucket === "near_future").length;
  return `No current outages at ${plural(locations.length, "location")}${
    soon ? `. ${plural(soon, "planned outage")} coming up soon` : ""
  }.`;
}

function Kpis({ locations, outages }) {
  const by = (bucket) => outages.filter((o) => o.bucket === bucket);
  const current = by("current");
  const near = by("near_future");
  const far = by("far_future");
  const ok = locations.filter((l) => l.status === 200).length;
  const planned = (list) => list.filter((o) => o.is_planned).length;
  return (
    <section className="panel kpis" aria-label="Key figures">
      <div className="kpi kpi-lead">
        <span className="kpi-label">Current outages</span>
        <span className="kpi-value num">{current.length}</span>
        <span className="kpi-sub">{current.filter((o) => !o.is_planned).length} unplanned</span>
      </div>
      <div className="kpi">
        <span className="kpi-label">Near future</span>
        <span className="kpi-value num">{near.length}</span>
        <span className="kpi-sub">{planned(near)} planned</span>
      </div>
      <div className="kpi">
        <span className="kpi-label">Far future</span>
        <span className="kpi-value num">{far.length}</span>
        <span className="kpi-sub">{planned(far)} planned</span>
      </div>
      <div className="kpi">
        <span className="kpi-label">Locations monitored</span>
        <span className="kpi-value num">
          {ok}
          <span className="unit"> / {locations.length}</span>
        </span>
        <span className="kpi-sub">Responding without error</span>
      </div>
    </section>
  );
}

function OutageTable({ rows, bucketLabel }) {
  return (
    <div className="outage-scroll">
      <table className="table outage-table">
        <thead>
          <tr>
            <th scope="col">Outage</th>
            <th scope="col">Cause</th>
            <th scope="col" className="num">Starts</th>
            <th scope="col" className="num">Ends</th>
            <th scope="col" className="num">Duration</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((o, i) => (
            <tr key={`${o.location}-${o.bucket}-${o.start_timestamp}-${i}`}>
              <td className="outage-main">
                <div className="outage-title">
                  <span className="strong">{o.location}</span>
                  <span className={`pill ${o.is_planned ? "pill-neutral" : "pill-negative"}`}>
                    {o.is_planned ? "Planned" : "Unplanned"}
                  </span>
                  {o.technology && <span className="pill pill-neutral">{o.technology}</span>}
                </div>
                <p className="outage-desc muted">{o.description}</p>
              </td>
              <td className="muted outage-cause">{o.root_cause}</td>
              <td className="num muted" title={o.start_timestamp}>{fmtStamp(o.start_timestamp)}</td>
              <td className="num muted" title={o.end_timestamp}>{fmtStamp(o.end_timestamp)}</td>
              <td className="num muted">{fmtDuration(o.duration)}</td>
            </tr>
          ))}
          {!rows.length && (
            <tr>
              <td colSpan={5} className="empty-row">
                No {bucketLabel.toLowerCase()} outages.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function LocationList({ locations, selected, onSelect }) {
  return (
    <section className="panel" aria-labelledby="outage-locations-title">
      <header className="panel-head">
        <h2 id="outage-locations-title">Locations</h2>
        <span className="panel-meta num">{locations.length} monitored</span>
      </header>
      <ul className="loc-list">
        {locations.map((l) => {
          const upcoming = l.counts.near_future + l.counts.far_future;
          return (
            <li key={l.name} className={l.name === selected ? "is-selected" : ""}>
              <button
                type="button"
                className="loc-row"
                aria-pressed={l.name === selected}
                onClick={() => onSelect(l.name === selected ? null : l.name)}
              >
                <span className="loc-id">
                  <span className="strong id">{l.name}</span>
                  <span className="loc-sub">Checked {fmtChecked(l.checked)}</span>
                </span>
                <span className="loc-detail">
                  <span className="loc-main">
                    {l.status !== 200 && <span className="pill pill-negative">HTTP {l.status ?? "?"}</span>}
                    <span className="num strong">{l.counts.current} now</span>
                  </span>
                  <span className="loc-sub num">
                    {upcoming} upcoming · {l.counts.past} past
                  </span>
                </span>
              </button>
            </li>
          );
        })}
        {!locations.length && <li className="empty-row">No locations returned.</li>}
      </ul>
    </section>
  );
}

export default function Outages() {
  const { raw, error, lastGood, refresh } = useOutages();
  const [tab, setTab] = useState("current");
  // /outages?location=Humevale, VIC 3757 opens with that location selected (linked from the Devices table).
  const [params] = useSearchParams();
  const [picked, setPicked] = useState(() => params.get("location"));

  const { locations, outages } = useMemo(() => flatten(raw), [raw]);
  const selected = locations.find((l) => l.name === picked)?.name ?? null;
  const scoped = selected ? outages.filter((o) => o.location === selected) : outages;
  const rows = scoped.filter((o) => o.bucket === tab);
  const tabLabel = BUCKETS.find((b) => b.key === tab).label;
  const stampTime = lastGood
    ? new Date(lastGood * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })
    : null;

  return (
    <main className="canvas">
      <header className="title-row">
        <div>
          <p className="scope">Wildfire IoT · network</p>
          <h1>Outages</h1>
          <p className="finding">
            {raw ? <Finding locations={locations} outages={outages} /> : error ? "Could not load outages." : "Loading outages…"}
          </p>
        </div>
        <div className="title-actions">
          {error ? (
            <span className="stamp stamp-error" role="status">
              Backend unreachable{stampTime ? ` · last good ${stampTime}` : ""}
            </span>
          ) : (
            <span className="stamp num" role="status">
              {stampTime ? `Updated ${stampTime}` : "Loading…"}
            </span>
          )}
          <button type="button" className="button" onClick={refresh}>
            Refresh
          </button>
        </div>
      </header>

      {raw !== null && (
        <div className="grid">
          <Kpis locations={locations} outages={outages} />

          <section className="panel" aria-labelledby="outages-title">
            <header className="panel-head">
              <h2 id="outages-title">{selected ? `Outages, ${selected}` : "Outages, all locations"}</h2>
              {selected && (
                <button type="button" className="text-action" onClick={() => setPicked(null)}>
                  Show all locations
                </button>
              )}
            </header>
            <div className="outage-tabs" role="group" aria-label="Outage timing">
              {BUCKETS.map((b) => (
                <button
                  key={b.key}
                  type="button"
                  className="outage-tab"
                  aria-pressed={tab === b.key}
                  onClick={() => setTab(b.key)}
                >
                  <span className="outage-tab-label">{b.label}</span>
                  <span className="outage-tab-count num">{scoped.filter((o) => o.bucket === b.key).length}</span>
                </button>
              ))}
            </div>
            <OutageTable rows={rows} bucketLabel={tabLabel} />
          </section>

          <LocationList locations={locations} selected={selected} onSelect={setPicked} />
        </div>
      )}
    </main>
  );
}
