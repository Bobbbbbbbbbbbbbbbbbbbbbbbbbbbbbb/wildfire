import { useRef } from "react";
import useWidth from "./useWidth";
import { ALERT_SCORE, SILENT_AFTER_S, decimate, fmtTime, linePath, niceScale } from "../lib/telemetry";

export const MIN_SPAN = 15; // seconds: the narrowest slice
const H = 48;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * The whole history, flattened. The window between the two handles is the slice the
 * main chart shows: drag a handle to resize it, drag the window to move it, or press
 * anywhere on the strip to centre the window there. Handles take arrow keys (Shift = 30 s).
 */
export default function TimeSlice({ devices, selectedId, from, to, start, end, onChange, alertLevel = ALERT_SCORE }) {
  const [wrapRef, width] = useWidth();
  const drag = useRef(null);

  const span = Math.max(1, to - from);
  const x = (t) => ((t - from) / span) * width;
  // A loop, not Math.max(...scores): the whole history can outgrow the engine's argument limit.
  let peak = alertLevel;
  for (const d of devices) for (const r of d.rows) if (r.score > peak) peak = r.score;
  const { top } = niceScale(peak, 2);
  const y = (v) => H - 3 - (v / top) * (H - 6);
  // Hours of history in a few hundred pixels: keep each pixel's low and high, and only
  // break the line at gaps wider than a couple of pixels.
  const buckets = Math.max(1, width);
  const gap = Math.max(SILENT_AFTER_S, (2.5 * span) / buckets);
  const path = (rows) => linePath(decimate(rows, from, to, buckets), x, y, gap);

  // Keep a moved window whole and inside the history.
  const fit = (s, e) => {
    const len = e - s;
    if (s < from) [s, e] = [from, from + len];
    if (e > to) [s, e] = [to - len, to];
    return [Math.max(from, s), Math.min(to, e)];
  };

  function begin(mode, e, s0 = start, e0 = end) {
    e.stopPropagation();
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.focus?.({ preventScroll: true });
    drag.current = { mode, x0: e.clientX, s0, e0 };
    wrapRef.current.dataset.dragging = mode;
  }

  function onTrackDown(e) {
    if (!width) return;
    const rect = wrapRef.current.getBoundingClientRect();
    const t = from + ((e.clientX - rect.left) / width) * span;
    const half = (end - start) / 2;
    const [s, en] = fit(t - half, t + half);
    onChange(s, en);
    begin("pan", e, s, en);
  }

  function onMove(e) {
    const d = drag.current;
    if (!d) return;
    const dt = ((e.clientX - d.x0) / width) * span;
    if (d.mode === "start") onChange(clamp(d.s0 + dt, from, d.e0 - MIN_SPAN), d.e0);
    else if (d.mode === "end") onChange(d.s0, clamp(d.e0 + dt, d.s0 + MIN_SPAN, to));
    else onChange(...fit(d.s0 + dt, d.e0 + dt));
  }

  function onUp() {
    drag.current = null;
    if (wrapRef.current) delete wrapRef.current.dataset.dragging;
  }

  const onKey = (which) => (e) => {
    const stepS = e.shiftKey ? 30 : 5;
    const dir = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key];
    if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      if (which === "start") onChange(e.key === "Home" ? from : end - MIN_SPAN, end);
      else onChange(start, e.key === "End" ? to : start + MIN_SPAN);
      return;
    }
    if (!dir) return;
    e.preventDefault();
    if (which === "start") onChange(clamp(start + dir * stepS, from, end - MIN_SPAN), end);
    else onChange(start, clamp(end + dir * stepS, start + MIN_SPAN, to));
  };

  const xs = x(start);
  const xe = x(end);
  const selected = devices.find((d) => d.id === selectedId);

  return (
    <div
      ref={wrapRef}
      className="slice"
      onPointerDown={onTrackDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
    >
      {width > 0 && (
        <>
          <svg width={width} height={H} aria-hidden="true" className="slice-svg">
            {devices
              .filter((d) => d.id !== selectedId)
              .map((d) => (
                <path key={d.id} d={path(d.rows)} className="slice-line-other" />
              ))}
            {selected && <path d={path(selected.rows)} className="slice-line-selected" />}
            <rect x={0} y={0} width={Math.max(0, xs)} height={H} className="slice-shade" />
            <rect x={xe} y={0} width={Math.max(0, width - xe)} height={H} className="slice-shade" />
          </svg>

          <div
            className="slice-window"
            style={{ transform: `translateX(${xs}px)`, width: Math.max(2, xe - xs) }}
            onPointerDown={(e) => begin("pan", e)}
          />
          <div
            className="slice-handle"
            style={{ transform: `translateX(${xs - 12}px)` }}
            role="slider"
            tabIndex={0}
            aria-label="Slice start"
            aria-valuemin={Math.round(from)}
            aria-valuemax={Math.round(end - MIN_SPAN)}
            aria-valuenow={Math.round(start)}
            aria-valuetext={fmtTime(start)}
            onPointerDown={(e) => begin("start", e)}
            onKeyDown={onKey("start")}
          >
            <span className="slice-grip" />
          </div>
          <div
            className="slice-handle"
            style={{ transform: `translateX(${xe - 12}px)` }}
            role="slider"
            tabIndex={0}
            aria-label="Slice end"
            aria-valuemin={Math.round(start + MIN_SPAN)}
            aria-valuemax={Math.round(to)}
            aria-valuenow={Math.round(end)}
            aria-valuetext={fmtTime(end)}
            onPointerDown={(e) => begin("end", e)}
            onKeyDown={onKey("end")}
          >
            <span className="slice-grip" />
          </div>
        </>
      )}
    </div>
  );
}
