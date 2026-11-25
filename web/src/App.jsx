
import { useState, useEffect } from "react";

export default function App() {
  const [lines, setLines] = useState([]);
  const [error, setError] = useState(false);

  useEffect(() => {
    const load = () => {
      fetch("/api/logs")
        .then((r) => {
          if (!r.ok) throw new Error("Failed to fetch logs");
          return r.json();
        })
        .then((data) => {
          setLines(data);
          setError(false);
        })
        .catch(() => setError(true));
    };

    load();
    const t = setInterval(load, 1000);

    return () => clearInterval(t);
  }, []);

  return (
  <div>
    <h3>Backend logs</h3>
    {lines
      .slice()
      .reverse()
      .map((l, i) => (
        <div key={{i}}>
          {l.payload} - {new Date(l.timestamp * 1000).toLocaleTimeString()}
        </div>
      ))}
  </div>
  );
}