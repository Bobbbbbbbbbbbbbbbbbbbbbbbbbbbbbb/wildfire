import { useEffect, useRef } from "react";
import { severityRank } from "../lib/alerts";

const WARM_UP_S = 20;

let audio = null;

/** Starts (or resumes) the audio context; call from a click so the browser allows sound. */
export function unlockSound() {
  try {
    audio ??= new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === "suspended") audio.resume();
    return true;
  } catch {
    return false;
  }
}

/** Two short descending tones: noticeable without being an air raid siren. */
export function playChime() {
  if (!audio) return;
  const t = audio.currentTime;
  [880, 660].forEach((hz, i) => {
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.frequency.value = hz;
    gain.gain.setValueAtTime(0.0001, t + i * 0.18);
    gain.gain.exponentialRampToValueAtTime(0.18, t + i * 0.18 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.18 + 0.16);
    osc.connect(gain).connect(audio.destination);
    osc.start(t + i * 0.18);
    osc.stop(t + i * 0.18 + 0.17);
  });
}

export const notificationsSupported = () => typeof window !== "undefined" && "Notification" in window;

/**
 * Tells the operator about alerts that become active after the page loaded: a desktop
 * notification and/or a chime, for alerts at or above the chosen severity. Alerts already
 * active when the page opens are on screen, so they don't fire. It only works while a
 * dashboard tab is open; SMS and email need the backend.
 */
export default function useNotifications(alerts, statusFor, settings, onOpen, { ready, now }) {
  const seen = useRef(new Set());
  const since = useRef(null);
  const open = useRef(onOpen);

  useEffect(() => {
    open.current = onOpen;
  }, [onOpen]);

  useEffect(() => {
    if (!ready) return;
    const eligible = alerts.filter(
      (a) => statusFor(a) === "active" && severityRank(a.severity) <= severityRank(settings.minSeverity)
    );
    // Whatever shows up while the page is still loading its data and outside feeds was
    // already going on: it's on screen, not news.
    // Keyed by severity too, so an alert that escalates (silence -> possible fire damage) notifies again.
    const key = (a) => `${a.id}|${a.severity}`;
    since.current ??= now;
    if (now - since.current < WARM_UP_S) {
      for (const a of eligible) seen.current.add(key(a));
      return;
    }
    const fresh = eligible.filter((a) => !seen.current.has(key(a)));
    for (const a of fresh) seen.current.add(key(a));
    if (!fresh.length) return;

    if (settings.sound) playChime();
    if (settings.desktop && notificationsSupported() && Notification.permission === "granted") {
      for (const a of fresh.slice(0, 3)) {
        try {
          const n = new Notification(`${a.severity === "critical" ? "Critical: " : ""}${a.title}`, {
            body: a.detail,
            tag: a.id,
            requireInteraction: a.severity === "critical",
          });
          n.onclick = () => {
            window.focus();
            open.current?.(a.id);
            n.close();
          };
        } catch {
          // Some browsers only allow notifications from a service worker.
        }
      }
    }
  }, [alerts, statusFor, settings, ready, now]);
}

const TITLES = { "/": "Sensor overview", "/alerts": "Alerts", "/outages": "Outages" };

/** "(3) Alerts · Wildfire IoT": the count of alerts nobody has acknowledged, in the tab title. */
export function useTitle(pathname, activeCount) {
  useEffect(() => {
    const base = `${TITLES[pathname] ?? "Sensor overview"} · Wildfire IoT`;
    document.title = activeCount ? `(${activeCount}) ${base}` : base;
  }, [pathname, activeCount]);
}
