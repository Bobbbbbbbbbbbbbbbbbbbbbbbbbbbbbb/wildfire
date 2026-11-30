import { BrowserRouter, Navigate, Outlet, Route, Routes } from "react-router-dom";
import Rail from "./components/Rail";
import useDashboard from "./components/useDashboard";
import { fmtTime } from "./lib/telemetry";
import Alerts from "./pages/Alerts";
import Home from "./pages/Home";
import Outages from "./pages/Outages";

function Stamp({ error, stalled, paused, lastGood, newest, onRetry }) {
  if (error) {
    return (
      <span className="stamp stamp-error" role="status">
        Backend unreachable{lastGood ? ` · last good ${fmtTime(lastGood)}` : ""}
        <button type="button" className="text-action" onClick={onRetry}>
          Retry
        </button>
      </span>
    );
  }
  if (stalled) {
    return (
      <span className="stamp stamp-warn num" role="status" title="The backend answers, but no device has reported">
        Stalled · last heartbeat {fmtTime(newest)}
      </span>
    );
  }
  return (
    <span className="stamp num" role="status">
      {paused ? "Paused" : "Live"}
      {lastGood ? ` · updated ${fmtTime(lastGood)}` : ""}
    </span>
  );
}

// Shared page chrome: the side rail stays put while the routed page swaps in. The dashboard's
// data and alerts live here too, above the pages, so they share one poll of the backend and
// the alerts (and their notifications) keep running whichever page is open.
function Layout() {
  const dash = useDashboard();
  const { data, paused, setPaused, stalled, summary } = dash;
  const header = (title, finding) => (
    <header className="title-row">
      <div>
        <p className="scope">Wildfire IoT · minikube</p>
        <h1>{title}</h1>
        <p className="finding">{finding}</p>
      </div>
      <div className="title-actions">
        <Stamp
          error={data.error}
          stalled={stalled}
          paused={paused}
          lastGood={data.lastGood}
          newest={summary.newest}
          onRetry={data.retry}
        />
        <button type="button" className="button" onClick={() => setPaused((p) => !p)} aria-pressed={paused}>
          {paused ? "Resume" : "Pause"}
        </button>
      </div>
    </header>
  );

  return (
    <div className="shell">
      <Rail attention={dash.attention.length} />
      <Outlet context={{ ...dash, header }} />
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Home />} />
          <Route path="outages" element={<Outages />} />
          <Route path="alerts" element={<Alerts />} />
          {/* Add new pages here, e.g. <Route path="devices" element={<Devices />} /> */}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
