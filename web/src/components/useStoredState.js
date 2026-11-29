import { useEffect, useState } from "react";

function read(key, initial, sanitize) {
  try {
    const raw = window.localStorage.getItem(key);
    return raw === null ? initial : sanitize(JSON.parse(raw));
  } catch {
    return initial; // private mode, blocked storage, or a value that no longer parses
  }
}

/**
 * useState that survives a reload in this browser, and follows changes made in another tab.
 * Storage can be unavailable (private windows, blocked site data): then it's plain state.
 */
export default function useStoredState(key, initial, sanitize = (v) => v) {
  const [value, setValue] = useState(() => read(key, initial, sanitize));

  useEffect(() => {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Not saved; the value still works for this session.
    }
  }, [key, value]);

  useEffect(() => {
    const onStorage = (e) => {
      if (e.key !== key || e.newValue === null) return;
      try {
        setValue(sanitize(JSON.parse(e.newValue)));
      } catch {
        // Another tab wrote something unreadable; keep ours.
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [key, sanitize]);

  return [value, setValue];
}
