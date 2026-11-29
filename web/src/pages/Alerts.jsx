import { useMemo, useRef, useState } from "react";
import { useOutletContext } from "react-router-dom";
import AlertCard, { SeverityBadge } from "../components/AlertCard";
import ErrorBoundary from "../components/ErrorBoundary";
import SituationMap from "../components/SituationMap";
import { notificationsSupported, playChime, unlockSound } from "../components/useNotifications";
import { severityRank } from "../lib/alerts";
import { DEA_HOTSPOTS_ABOUT, VICEMERGENCY_ABOUT } from "../lib/feeds";
import { boundsAround } from "../lib/geo";
import { BANDS, HOTSPOT_COLOUR, WARNING_COLOURS } from "../lib/risk";
import { DEFAULT_RULES, DISTRICTS, RULE_FIELDS } from "../lib/rules";
import { fmtAge, fmtTime } from "../lib/telemetry";

const SECTIONS = [
  ["active", "Needs attention"],
  ["acknowledged", "Acknowledged"],
  ["cleared", "Cleared, awaiting review"],
];

const FILTERS = [
  ["all", "All"],
  ["critical", "Critical"],
  ["warning", "Warning"],
  ["info", "Info"],
];

const LAYERS = [
  ["risk", "Risk colours"],
  ["spread", "Fire spread"],
  ["hotspots", "Hotspots"],
  ["incidents", "Incidents & warnings"],
  ["burnt", "Burnt areas"],
  ["areas", "Network areas"],
];

/** One sentence on what needs doing. */
function summaryText(counts, watching) {
  const { active, critical, acknowledged, cleared } = counts;
  if (!active && !acknowledged && !cleared) return `No alerts. Watching ${watching}.`;
  const parts = [];
  if (active) parts.push(`${active} ${active === 1 ? "alert needs" : "alerts need"} attention${critical ? `, ${critical} critical` : ""}`);
  if (acknowledged) parts.push(`${acknowledged} acknowledged`);
  if (cleared) parts.push(`${cleared} cleared and awaiting review`);
  return `${parts.join("; ").replace(/^./, (c) => c.toUpperCase())}.`;
}

function DangerStrip({ danger, vic }) {
  if (!danger) {
    return vic.status === "off" ? null : (
      <p className="danger-strip muted">
        {vic.status === "loading" ? "Loading today's fire danger from VicEmergency…" : "Today's fire danger isn't available right now."}
      </p>
    );
  }
  return (
    <p className={`danger-strip ${danger.escalate ? "is-raised" : ""}`}>
      <span>
        Fire danger today, {danger.district}: <strong>{danger.rating ?? "unknown"}</strong>
      </span>
      <span>{danger.ban ? <strong>Total fire ban in force</strong> : "No total fire ban"}</span>
      <span className="muted">VicEmergency{vic.updated ? ` · ${fmtTime(vic.updated)}` : ""}</span>
    </p>
  );
}

function Queue({ alerts, statusFor, actions, now, selectedId, onSelect, onAct, operator, setOperator, nameRef, nameHint }) {
  const [filter, setFilter] = useState("all");
  const shown = alerts.filter((a) => filter === "all" || a.severity === filter);
  const groups = SECTIONS.map(([status, title]) => [status, title, shown.filter((a) => statusFor(a) === status)]);
  const open = alerts.filter((a) => statusFor(a) !== "resolved").length;

  return (
    <section className="panel queue" aria-labelledby="queue-title">
      <header className="panel-head">
        <h2 id="queue-title">Alerts</h2>
        <span className="panel-meta num">{open} open</span>
      </header>
      <label className="operator">
        <span>Your name</span>
        <input
          ref={nameRef}
          value={operator}
          onChange={(e) => setOperator(e.target.value)}
          placeholder="Recorded when you acknowledge or resolve"
          autoComplete="name"
        />
      </label>
      {nameHint && <p className="operator-hint" role="alert">Add your name first, so the log says who did it.</p>}
      <div className="chips" role="group" aria-label="Show severity">
        {FILTERS.map(([key, label]) => (
          <button key={key} type="button" className="chip" aria-pressed={filter === key} onClick={() => setFilter(key)}>
            {label}
          </button>
        ))}
      </div>
      {groups.map(([status, title, items]) =>
        items.length ? (
          <div key={status} className="queue-group">
            <h3>
              {title} <span className="num muted">{items.length}</span>
            </h3>
            <ul className="alert-list">
              {items.map((a) => (
                <AlertCard
                  key={a.id}
                  alert={a}
                  status={status}
                  action={actions[a.id]}
                  now={now}
                  selected={a.id === selectedId}
                  onSelect={onSelect}
                  onAct={onAct}
                />
              ))}
            </ul>
          </div>
        ) : null
      )}
      {!groups.some(([, , items]) => items.length) && (
        <p className="empty-row queue-empty">{filter === "all" ? "Nothing open. New alerts appear here as they happen." : `No open ${filter} alerts.`}</p>
      )}
    </section>
  );
}

/** Devices with an open alert of this kind, folded ones included. */
function openSubjects(alerts, kind) {
  return new Set(alerts.flatMap((a) => [a, ...a.children]).filter((a) => a.kind === kind && a.end === null).map((a) => a.subject));
}

function Legend({ layers, spread }) {
  return (
    <div className="map-legend" aria-label="Map legend">
      {layers.risk &&
        Object.entries(BANDS).map(([key, b]) => (
          <span key={key} className="legend-item">
            <span className={`dot dot-${key}`} style={{ background: b.colour }} />
            {b.label}
          </span>
        ))}
      <span className="legend-item">
        <span className="dot dot-silent" />
        Silent
      </span>
      <span className="legend-item">
        <span className="square" />
        Gateway
      </span>
      {layers.hotspots && (
        <span className="legend-item">
          <svg width="12" height="12" viewBox="0 0 14 14" aria-hidden="true">
            <path d="M7 1.5 13 12.5H1Z" fill={HOTSPOT_COLOUR} />
          </svg>
          Satellite hotspot, fading with age
        </span>
      )}
      {layers.incidents && (
        <span className="legend-item">
          <span className="badge" style={{ background: WARNING_COLOURS.emergency }}>E</span>
          <span className="badge" style={{ background: WARNING_COLOURS["watch-act"] }}>W</span>
          <span className="badge" style={{ background: WARNING_COLOURS.advice }}>A</span>
          Warnings · <span className="badge badge-plain">F</span> fire · <span className="badge badge-plain">P</span> planned burn
        </span>
      )}
      {layers.spread && (
        <span className="legend-item">
          <span className="arrow" aria-hidden="true">→</span>
          {spread?.ok ? "Estimated front" : `No front estimate: ${spread?.reason ?? "no sensor has raised a fire alert"}`}
        </span>
      )}
    </div>
  );
}

function MapPanel({ mesh, summary, risingIds, darkIds, suspectIds, feeds, overlay, spread, layers, setLayers, focus, now, onPickDevice, overlayRadiusKm }) {
  const [fitCommand, setFitCommand] = useState(null);
  const meshPoints = [...mesh.gateways.map((g) => g.position).filter(Boolean), ...mesh.sensors.filter((s) => s.position).map((s) => s.position)];
  const fit = (kind) => {
    if (!meshPoints.length) return;
    const points = kind === "region" ? [...meshPoints, ...overlay.hotspots.map((h) => h.position), ...overlay.incidents.map((i) => i.anchor)] : meshPoints;
    setFitCommand({ bounds: boundsAround(points, kind === "region" ? 2 : 0.8), at: performance.now() });
  };

  return (
    <section className="panel situation" aria-labelledby="situation-title">
      <header className="panel-head">
        <h2 id="situation-title">Situation</h2>
        <span className="panel-meta">
          <button type="button" className="text-action" onClick={() => fit("mesh")}>
            Fit mesh
          </button>{" "}
          ·{" "}
          <button type="button" className="text-action" onClick={() => fit("region")}>
            Show {overlayRadiusKm} km around
          </button>
        </span>
      </header>
      <div className="chips" role="group" aria-label="Map layers">
        {LAYERS.map(([key, label]) => {
          const off = (key === "hotspots" && feeds.hotspots.status === "off") || ((key === "incidents" || key === "burnt") && feeds.vic.status === "off");
          return (
            <button
              key={key}
              type="button"
              className="chip"
              aria-pressed={layers[key] && !off}
              disabled={off}
              title={off ? "Switch the data source on under Data sources" : undefined}
              onClick={() => setLayers((l) => ({ ...l, [key]: !l[key] }))}
            >
              {label}
            </button>
          );
        })}
      </div>
      <SituationMap
        gateways={mesh.gateways}
        sensors={mesh.sensors}
        devices={summary.devices}
        risingIds={risingIds}
        darkIds={darkIds}
        suspectIds={suspectIds}
        hotspots={overlay.hotspots}
        incidents={overlay.incidents}
        spread={spread}
        layers={layers}
        focus={focus}
        fitCommand={fitCommand}
        now={now}
        onPickDevice={onPickDevice}
      />
      <Legend layers={layers} spread={spread} />
    </section>
  );
}

const OUTCOME = (entry, action) => {
  if (action?.resolved) return `Resolved by ${action.resolved.by} at ${fmtTime(action.resolved.at)}`;
  if (entry.gone) return "No longer in the data (backend restart or feed update)";
  if (entry.end === null) return action?.acknowledged ? `Ongoing · acknowledged by ${action.acknowledged.by}` : "Ongoing";
  return action?.acknowledged ? `Cleared · acknowledged by ${action.acknowledged.by}` : "Cleared";
};

const ACTION_WORDS = { acknowledged: "acknowledged", resolved: "resolved" };

function History({ history, actions, log, now, onSelect, onClear }) {
  const [limit, setLimit] = useState(25);
  const [confirming, setConfirming] = useState(false);
  const entries = useMemo(() => Object.values(history).sort((a, b) => b.start - a.start), [history]);

  return (
    <section className="panel history" aria-labelledby="history-title">
      <header className="panel-head">
        <h2 id="history-title">History</h2>
        <span className="panel-meta">Kept in this browser</span>
      </header>
      <div className="table-scroll">
        <table className="table history-table">
          <thead>
            <tr>
              <th scope="col">Started</th>
              <th scope="col">Alert</th>
              <th scope="col" className="num">Lasted</th>
              <th scope="col">Outcome</th>
            </tr>
          </thead>
          <tbody>
            {entries.slice(0, limit).map((e) => (
              <tr key={e.id} className={e.parent ? "is-child" : ""}>
                <td className="num muted history-time">{fmtTime(e.start)}</td>
                <td className="history-alert">
                  <button type="button" className="row-select" onClick={() => onSelect(e.parent ?? e.id)} title={e.detail}>
                    <SeverityBadge severity={e.severity} />
                    <span>{e.title}</span>
                    <span className="mono muted">{e.subject}</span>
                  </button>
                </td>
                <td className="num muted history-lasted">{fmtAge(Math.max(0, (e.end ?? now) - e.start))}</td>
                <td className="muted history-outcome">
                  {e.parent ? `Part of “${history[e.parent]?.title ?? "a larger alert"}”` : OUTCOME(e, actions[e.id])}
                </td>
              </tr>
            ))}
            {!entries.length && (
              <tr>
                <td colSpan={4} className="empty-row">
                  No alerts yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {entries.length > limit && (
        <button type="button" className="text-action history-more" onClick={() => setLimit((n) => n + 50)}>
          Show {Math.min(50, entries.length - limit)} more
        </button>
      )}

      <h3 className="subhead">Activity</h3>
      {log.length ? (
        <ol className="activity">
          {log.slice(0, 30).map((l) => (
            <li key={`${l.id}-${l.action}-${l.at}`}>
              <span className="num muted">{fmtTime(l.at)}</span> <strong>{l.by}</strong> {ACTION_WORDS[l.action] ?? l.action} “{l.title}”{" "}
              <span className="mono muted">{l.subject}</span>
              {l.note ? <span className="muted">: {l.note}</span> : null}
            </li>
          ))}
        </ol>
      ) : (
        <p className="empty-row">Nobody has acknowledged or resolved an alert yet.</p>
      )}
      <div className="history-foot">
        {confirming ? (
          <>
            <span className="muted">Clear the history and activity in this browser?</span>
            <button type="button" className="text-action" onClick={() => setConfirming(false)}>
              Keep it
            </button>
            <button
              type="button"
              className="text-action danger"
              onClick={() => {
                onClear();
                setConfirming(false);
              }}
            >
              Clear
            </button>
          </>
        ) : (
          <button type="button" className="text-action" onClick={() => setConfirming(true)}>
            Clear history
          </button>
        )}
      </div>
    </section>
  );
}

function Notifications({ notify, setNotify }) {
  const supported = notificationsSupported();
  const [permission, setPermission] = useState(supported ? Notification.permission : "unsupported");

  const toggleDesktop = async () => {
    if (notify.desktop) return setNotify((n) => ({ ...n, desktop: false }));
    if (!supported) return;
    const p = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
    setPermission(p);
    if (p === "granted") setNotify((n) => ({ ...n, desktop: true }));
  };
  const toggleSound = () => {
    if (!notify.sound && !unlockSound()) return;
    setNotify((n) => ({ ...n, sound: !n.sound }));
  };
  const test = () => {
    if (notify.sound && unlockSound()) playChime();
    if (notify.desktop && permission === "granted") new Notification("Test alert", { body: "Notifications from Wildfire IoT are working." });
  };

  return (
    <section className="panel settings" aria-labelledby="notify-title">
      <header className="panel-head">
        <h2 id="notify-title">Notifications</h2>
      </header>
      <label className="switch">
        <input type="checkbox" checked={notify.desktop} onChange={toggleDesktop} disabled={!supported || permission === "denied"} />
        <span>Desktop notifications</span>
      </label>
      {(!supported || permission === "denied") && (
        <p className="settings-note">
          {supported
            ? "Notifications are blocked for this site; allow them in the browser's site settings."
            : "This browser can't show notifications here (they need https or localhost)."}
        </p>
      )}
      <label className="switch">
        <input type="checkbox" checked={notify.sound} onChange={toggleSound} />
        <span>Play a chime</span>
      </label>
      <label className="field">
        <span>Notify for</span>
        <select value={notify.minSeverity} onChange={(e) => setNotify((n) => ({ ...n, minSeverity: e.target.value }))}>
          <option value="critical">Critical alerts</option>
          <option value="warning">Critical and warning alerts</option>
          <option value="info">Every alert</option>
        </select>
      </label>
      <p className="settings-note">
        Notifications come from this browser tab while it's open, for alerts that start after it opened. SMS and email
        need the backend.
      </p>
      <button type="button" className="text-action" onClick={test} disabled={!notify.desktop && !notify.sound}>
        Send a test
      </button>
    </section>
  );
}

function feedLine(feed, what, count) {
  if (feed.status === "off") return "Off";
  if (feed.status === "loading") return "Loading…";
  if (feed.status === "error") return `Couldn't reach it (${feed.error}); retrying`;
  return `${count} ${what} · updated ${fmtTime(feed.updated)}${feed.status === "stale" ? ` · last try failed (${feed.error})` : ""}`;
}

function Sources({ sources, setSources, feeds, overlay, rules, setRules, overlayRadiusKm }) {
  return (
    <section className="panel settings" aria-labelledby="sources-title">
      <header className="panel-head">
        <h2 id="sources-title">Data sources</h2>
      </header>
      <label className="switch">
        <input type="checkbox" checked={sources.hotspots} onChange={() => setSources((s) => ({ ...s, hotspots: !s.hotspots }))} />
        <span>
          Satellite hotspots ·{" "}
          <a className="text-action" href={DEA_HOTSPOTS_ABOUT} target="_blank" rel="noreferrer">
            DEA Hotspots
          </a>
        </span>
      </label>
      <p className="settings-note">{feedLine(feeds.hotspots, `within ${overlayRadiusKm} km`, overlay.hotspots.length)}</p>
      <label className="switch">
        <input type="checkbox" checked={sources.vic} onChange={() => setSources((s) => ({ ...s, vic: !s.vic }))} />
        <span>
          Incidents, warnings and fire danger ·{" "}
          <a className="text-action" href={VICEMERGENCY_ABOUT} target="_blank" rel="noreferrer">
            VicEmergency
          </a>
        </span>
      </label>
      <p className="settings-note">{feedLine(feeds.vic, `fire-related within ${overlayRadiusKm} km`, overlay.incidents.filter((i) => i.fire).length)}</p>
      <label className="field">
        <span>Fire district</span>
        <select value={rules.district} onChange={(e) => setRules((r) => ({ ...r, district: e.target.value }))}>
          {DISTRICTS.map((d) => (
            <option key={d}>{d}</option>
          ))}
        </select>
      </label>
      <p className="settings-note">
        Satellite positions are accurate to a few hundred metres and arrive after each pass. For official warnings use
        VicEmergency: this dashboard is not a warning service.
      </p>
    </section>
  );
}

/** A number field that commits on blur or Enter, so typing "50" doesn't briefly apply "5". */
function RuleField({ field, value, onCommit }) {
  const [draft, setDraft] = useState(String(value));
  const commit = () => {
    const v = Number(draft);
    if (draft.trim() === "" || !Number.isFinite(v)) setDraft(String(value));
    else onCommit(v);
  };
  return (
    <label className="field rule">
      <span title={field.help}>{field.label}</span>
      <span className="rule-input">
        <input
          type="number"
          inputMode="decimal"
          min={field.min}
          max={field.max}
          step={field.step}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === "Enter" && commit()}
        />
        <span className="unit">{field.unit}</span>
      </span>
    </label>
  );
}

function Rules({ rules, setRules }) {
  const groups = [...new Set(RULE_FIELDS.map((f) => f.group))];
  const changed = RULE_FIELDS.some((f) => rules[f.key] !== DEFAULT_RULES[f.key]) || rules.escalateOnDangerDays !== DEFAULT_RULES.escalateOnDangerDays;
  return (
    <section className="panel settings rules" aria-labelledby="rules-title">
      <header className="panel-head">
        <h2 id="rules-title">Rules</h2>
        {changed && (
          <button type="button" className="text-action" onClick={() => setRules((r) => ({ ...DEFAULT_RULES, district: r.district }))}>
            Reset to defaults
          </button>
        )}
      </header>
      {groups.map((g) => (
        <fieldset key={g}>
          <legend>{g}</legend>
          {RULE_FIELDS.filter((f) => f.group === g).map((f) => (
            <RuleField
              key={`${f.key}-${rules[f.key]}`}
              field={f}
              value={rules[f.key]}
              onCommit={(v) => setRules((r) => ({ ...r, [f.key]: v }))}
            />
          ))}
        </fieldset>
      ))}
      <label className="switch">
        <input
          type="checkbox"
          checked={rules.escalateOnDangerDays}
          onChange={() => setRules((r) => ({ ...r, escalateOnDangerDays: !r.escalateOnDangerDays }))}
        />
        <span>Raise sensor alerts a level on Extreme or Catastrophic days and total fire ban days</span>
      </label>
      <p className="settings-note">Saved in this browser. The backend doesn't know these rules yet.</p>
    </section>
  );
}

export default function Alerts() {
  const {
    header,
    data,
    alerts,
    spread,
    danger,
    statusFor,
    alertState,
    mesh,
    summary,
    darkIds,
    feeds,
    overlay,
    rules,
    setRules,
    sources,
    setSources,
    layers,
    setLayers,
    notify,
    setNotify,
    selectedAlertId: selectedId,
    setSelectedAlertId: setSelectedId,
  } = useOutletContext();
  const nameRef = useRef(null);
  const [nameHint, setNameHint] = useState(false);
  const { now } = data;

  const counts = useMemo(() => {
    const c = { active: 0, critical: 0, acknowledged: 0, cleared: 0 };
    for (const a of alerts) {
      const s = statusFor(a);
      if (s in c) c[s] += 1;
      if (s === "active" && a.severity === "critical") c.critical += 1;
    }
    return c;
  }, [alerts, statusFor]);

  const ordered = useMemo(
    () => [...alerts].sort((a, b) => severityRank(a.severity) - severityRank(b.severity) || b.start - a.start),
    [alerts]
  );
  const selected = alerts.find((a) => a.id === selectedId) ?? null;
  const suspectIds = useMemo(() => openSubjects(alerts, "fire-damage"), [alerts]);
  const risingIds = useMemo(() => openSubjects(alerts, "rapid-rise"), [alerts]);
  const focus = useMemo(() => {
    if (!selected) return null;
    const at = (id) => mesh.sensors.find((s) => s.device === id)?.position ?? mesh.gateways.find((g) => g.device === id)?.position;
    const points = [
      selected.position,
      ...selected.related.map(at),
      ...(selected.kind === "spread" ? (spread?.projections ?? []).map((p) => p.position) : []),
    ].filter(Boolean);
    return {
      id: selected.id,
      related: selected.related,
      position: selected.position ?? points[0] ?? null,
      bounds: points.length > 1 ? boundsAround(points, 0.3) : null,
      zoom: selected.subjectKind === "external" ? 12 : 14,
    };
  }, [selected, mesh, spread]);

  const act = (alert, action, note) => {
    if (!alertState.operator.trim()) {
      setNameHint(true);
      nameRef.current?.focus();
      return false;
    }
    setNameHint(false);
    alertState.act(alert, action, note);
    return true;
  };

  const pickDevice = (id) => {
    const a = ordered.find((x) => statusFor(x) !== "resolved" && (x.subject === id || x.related.includes(id)));
    if (a) setSelectedId(a.id);
  };

  const watching = `${mesh.sensors.length} sensors and ${mesh.gateways.length} gateways`;

  return (
    <main className="canvas">
      {header("Alerts", summaryText(counts, watching))}
      <DangerStrip danger={danger} vic={feeds.vic} />
      <div className="alerts-grid">
        <ErrorBoundary name="Alerts">
          <Queue
            alerts={ordered}
            statusFor={statusFor}
            actions={alertState.actions}
            now={now}
            selectedId={selectedId}
            onSelect={setSelectedId}
            onAct={act}
            operator={alertState.operator}
            setOperator={(v) => {
              alertState.setOperator(v);
              if (v.trim()) setNameHint(false);
            }}
            nameRef={nameRef}
            nameHint={nameHint}
          />
        </ErrorBoundary>
        <ErrorBoundary name="Situation map">
          <MapPanel
            mesh={mesh}
            summary={summary}
            risingIds={risingIds}
            darkIds={darkIds}
            suspectIds={suspectIds}
            feeds={feeds}
            overlay={overlay}
            spread={spread}
            layers={layers}
            setLayers={setLayers}
            focus={focus}
            now={now}
            onPickDevice={pickDevice}
            overlayRadiusKm={rules.overlayRadiusKm}
          />
        </ErrorBoundary>
        <ErrorBoundary name="History">
          <History
            history={alertState.history}
            actions={alertState.actions}
            log={alertState.log}
            now={now}
            onSelect={setSelectedId}
            onClear={alertState.clearHistory}
          />
        </ErrorBoundary>
        <div className="alerts-side">
          <ErrorBoundary name="Notifications">
            <Notifications notify={notify} setNotify={setNotify} />
          </ErrorBoundary>
          <ErrorBoundary name="Data sources">
            <Sources
              sources={sources}
              setSources={setSources}
              feeds={feeds}
              overlay={overlay}
              rules={rules}
              setRules={setRules}
              overlayRadiusKm={rules.overlayRadiusKm}
            />
          </ErrorBoundary>
          <ErrorBoundary name="Rules">
            <Rules rules={rules} setRules={setRules} />
          </ErrorBoundary>
        </div>
      </div>
    </main>
  );
}
