import { useState } from "react";
import useWidth from "./useWidth";
import {
  SILENT_AFTER_S,
  decimate,
  fmtClock,
  fmtTime,
  linePath,
  niceRange,
  readingNear,
  shortId,
  sliceRows,
  timeTicks,
} from "../lib/telemetry";

const PAD = { top: 12, right: 8, bottom: 26, left: 36 };
const TIP_W = 176;

/**
 * Air quality over [start, end] for every sensor. The selected one is orange, the rest
 * grey; any stretch where a sensor reported a fire alert (fireAlertStatus 2) turns red.
 * Hovering reads out each sensor at that moment, highest first.
 */
export default function RiskChart({ devices, selectedId, start, end, height = 208 }) {
  const [wrapRef, width] = useWidth();
  const [pointer, setPointer] = useState(null); // { px, py }

  const span = Math.max(1, end - start);
  const visible = devices.map((d) => ({ ...d, pts: sliceRows(d.rows, start, end) })).filter((d) => d.pts.length);
  // Loops, not Math.min/max(...scores): a slice over the whole history can hold too many
  // values to spread.
  let low = Infinity;
  let high = -Infinity;
  for (const d of visible) {
    for (const p of d.pts) {
      if (p.t < start || p.t > end) continue;
      if (p.score < low) low = p.score;
      if (p.score > high) high = p.score;
    }
  }
  const { lo, hi, values } = high >= low ? niceRange(Math.max(0, low - 5), high + 5) : niceRange(0, 100);

  const w = Math.max(0, width - PAD.left - PAD.right);
  const h = height - PAD.top - PAD.bottom;
  const x = (t) => PAD.left + ((t - start) / span) * w;
  const y = (v) => PAD.top + h - ((v - lo) / Math.max(1, hi - lo)) * h;

  const { step, ticks } = timeTicks(start, end, Math.max(3, Math.min(8, Math.floor(w / 110))));
  const fmtTick = step < 60 ? fmtTime : fmtClock;
  const labels = ticks.filter((t) => x(t) > PAD.left + 18 && x(t) < PAD.left + w - 18);

  // Wide slices hold more readings than pixels: keep each pixel's low and high. Silent
  // spells longer than that break the line instead of being bridged.
  const buckets = Math.max(1, w);
  const gap = Math.max(SILENT_AFTER_S, (2.5 * span) / buckets);
  const at = (p) => `${x(p.t).toFixed(1)},${y(p.score).toFixed(1)}`;
  const path = (pts) => linePath(decimate(pts, start, end, buckets), x, y, gap);
  // Only the stretches leading into a fire-alert reading, and never across a silent spell.
  const firePath = (pts) => {
    const kept = decimate(pts, start, end, buckets);
    let d = "";
    for (let i = 1; i < kept.length; i++) {
      if (kept[i].fire && kept[i].t - kept[i - 1].t <= gap) d += `M${at(kept[i - 1])}L${at(kept[i])}`;
    }
    return d;
  };

  const selected = visible.find((d) => d.id === selectedId);
  const others = visible.filter((d) => d.id !== selectedId);

  const hover =
    pointer && w > 0 && pointer.px >= PAD.left && pointer.px <= PAD.left + w
      ? { ...pointer, t: start + ((pointer.px - PAD.left) / w) * span }
      : null;
  const tolerance = Math.max(3, (span / Math.max(1, w)) * 6);
  const readout = hover
    ? visible
        .map((d) => ({ id: d.id, r: readingNear(d.rows, hover.t, tolerance) }))
        .filter((d) => d.r)
        .sort((a, b) => b.r.score - a.r.score || (a.id === selectedId ? -1 : 1))
    : [];

  function onMove(e) {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    setPointer(px < PAD.left || px > PAD.left + w || py < 0 || py > height ? null : { px, py });
  }

  const tipLeft = hover ? (hover.px + 16 + TIP_W > width ? hover.px - 16 - TIP_W : hover.px + 16) : 0;
  const tipTop = hover ? Math.min(Math.max(0, hover.py - 24), height - 40 - readout.length * 22) : 0;

  return (
    <div ref={wrapRef} className="chart" style={{ minHeight: height }}>
      {width > 0 && (
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={`Air quality by sensor from ${fmtTime(start)} to ${fmtTime(end)}`}
          onPointerMove={onMove}
          onPointerLeave={() => setPointer(null)}
        >
          <defs>
            <clipPath id="plot-clip">
              <rect x={PAD.left} y={0} width={w} height={height} />
            </clipPath>
          </defs>

          {values.map((v) => (
            <g key={v}>
              <line x1={PAD.left} x2={PAD.left + w} y1={y(v)} y2={y(v)} className={v === lo ? "chart-base" : "chart-grid"} />
              <text x={PAD.left - 8} y={y(v)} dy="0.32em" textAnchor="end" className="chart-tick num">
                {v}
              </text>
            </g>
          ))}
          {labels.map((t) => (
            <text key={t} x={x(t)} y={height - 6} textAnchor="middle" className="chart-tick num">
              {fmtTick(t)}
            </text>
          ))}

          <g clipPath="url(#plot-clip)">
            {others.map((d) => (
              <path key={d.id} d={path(d.pts)} className="chart-line-other" />
            ))}
            {others.map((d) => (
              <path key={`${d.id}-fire`} d={firePath(d.pts)} className="chart-line-fire" />
            ))}
            {selected && <path d={path(selected.pts)} className="chart-line-selected" />}
            {selected && <path d={firePath(selected.pts)} className="chart-line-fire is-selected" />}
            {selected && !hover && selected.pts.at(-1).t <= end && (
              <circle
                cx={x(selected.pts.at(-1).t)}
                cy={y(selected.pts.at(-1).score)}
                r="3.5"
                className={selected.pts.at(-1).fire ? "chart-dot is-fire" : "chart-dot"}
              />
            )}
          </g>

          {hover && (
            <g className="crosshair" pointerEvents="none">
              <line x1={hover.px} x2={hover.px} y1={PAD.top} y2={PAD.top + h} className="crosshair-line" />
              {readout.map(({ id, r }) => (
                <circle
                  key={id}
                  cx={x(r.t)}
                  cy={y(r.score)}
                  r={id === selectedId ? 4 : 3}
                  className={`crosshair-dot ${id === selectedId ? "is-selected" : ""} ${r.fire ? "is-fire" : ""}`}
                />
              ))}
            </g>
          )}
        </svg>
      )}

      {hover && (
        <div className="chart-tip" style={{ left: tipLeft, top: tipTop, width: TIP_W }} aria-hidden="true">
          <div className="chart-tip-time num">{fmtTime(hover.t)}</div>
          {readout.length ? (
            readout.map(({ id, r }) => (
              <div
                key={id}
                className={`chart-tip-row ${id === selectedId ? "is-selected" : ""} ${r.fire ? "is-fire" : ""}`}
              >
                <span className="chart-tip-swatch" />
                <span className="mono">{shortId(id)}</span>
                <span className="num strong">{r.score}</span>
              </div>
            ))
          ) : (
            <div className="chart-tip-empty">No reading here</div>
          )}
        </div>
      )}

      {!visible.length && <p className="chart-empty">No heartbeats in this slice.</p>}
    </div>
  );
}
