import { useLayoutEffect, useMemo, useRef } from "react";
import { fmtChange, fmtTime, shortId } from "../lib/telemetry";

/**
 * Change since each recent row's previous reading from the same device. Only the rows on
 * screen are looked up (walking back from each), so this costs a few rows, not the history.
 */
function recentChanges(readings, count) {
  const out = new Map();
  for (let i = readings.length - 1; i >= Math.max(0, readings.length - count); i--) {
    const r = readings[i];
    for (let j = i - 1; j >= 0; j--) {
      if (readings[j].device === r.device) {
        out.set(keyOf(r), r.score - readings[j].score);
        break;
      }
    }
  }
  return out;
}

const ROWS = 5;
// Rows already on screen move: a soft in-out. Arrivals enter: a strong ease-out.
const MOVE = { duration: 340, easing: "cubic-bezier(0.65, 0, 0.35, 1)" };
const ENTER = { duration: 340, easing: "cubic-bezier(0.23, 1, 0.32, 1)" };

const keyOf = (r) => `${r.device}-${r.t}`;

/**
 * The latest heartbeats. A new reading slides in at the top and pushes the rest down;
 * the oldest row slides out under the clip instead of vanishing (FLIP, transform/opacity only).
 */
export default function HeartbeatLog({ readings }) {
  // One extra row sits just below the clip so the oldest one has somewhere to go.
  const recent = readings.slice(-(ROWS + 1)).reverse();

  const changeOf = useMemo(() => recentChanges(readings, ROWS + 1), [readings]);

  const clipRef = useRef(null);
  const rowEls = useRef(new Map());
  const prevTops = useRef(null);

  useLayoutEffect(() => {
    const els = rowEls.current;
    const tops = new Map();
    els.forEach((el, key) => tops.set(key, el.offsetTop));

    // Clip exactly at the top of the extra row.
    const clip = clipRef.current;
    const extra = recent[ROWS] && els.get(keyOf(recent[ROWS]));
    if (clip) clip.style.height = extra ? `${extra.offsetTop}px` : "";

    const prev = prevTops.current;
    prevTops.current = tops;
    if (!prev) return; // first paint: nothing to animate from

    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    tops.forEach((top, key) => {
      const el = els.get(key);
      if (prev.has(key)) {
        const dy = prev.get(key) - top;
        if (dy && !reduce) {
          el.animate([{ transform: `translateY(${dy}px)` }, { transform: "translateY(0)" }], MOVE);
        }
        return;
      }
      // A reading that just arrived.
      el.animate(
        reduce
          ? [{ opacity: 0 }, { opacity: 1 }]
          : [
              { opacity: 0, transform: "translateY(-40%)" },
              { opacity: 1, transform: "translateY(0)" },
            ],
        ENTER
      );
      // A faint ember wash that settles, so the eye finds the new row.
      el.querySelectorAll("td").forEach((td) =>
        td.animate([{ backgroundColor: "rgba(255, 143, 69, 0.12)" }, { backgroundColor: "rgba(255, 143, 69, 0)" }], {
          duration: 1600,
          easing: "ease-out",
        })
      );
    });
  }, [recent]);

  return (
    <section className="panel log" aria-labelledby="log-title">
      <header className="panel-head">
        <h2 id="log-title">Latest heartbeats</h2>
        <span className="panel-meta num">{readings.length.toLocaleString()} received</span>
      </header>
      <div className="log-clip" ref={clipRef}>
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Time</th>
              <th scope="col">Device</th>
              <th scope="col" className="num">Air quality</th>
              <th scope="col" className="num">Change</th>
            </tr>
          </thead>
          <tbody>
            {recent.map((r, i) => {
              const key = keyOf(r);
              return (
                <tr
                  key={key}
                  className="log-row"
                  aria-hidden={i >= ROWS || undefined}
                  ref={(el) => {
                    if (el) rowEls.current.set(key, el);
                    else rowEls.current.delete(key);
                  }}
                >
                  <td className="mono muted">{fmtTime(r.t)}</td>
                  <td className="mono" title={r.device}>
                    {shortId(r.device)}
                  </td>
                  <td className="num strong">{r.score}</td>
                  <td className="num muted">{changeOf.has(key) ? fmtChange(changeOf.get(key)) : "new"}</td>
                </tr>
              );
            })}
            {!recent.length && (
              <tr>
                <td colSpan={4} className="empty-row">
                  No heartbeats received yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
