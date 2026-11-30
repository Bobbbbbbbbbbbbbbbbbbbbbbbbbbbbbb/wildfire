import { Link, NavLink } from "react-router-dom";

function Mark() {
  // A flame drawn as one stroke: the product's mark.
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M12 2.5c.6 3.2 4.8 5.6 4.8 10.4A4.8 4.8 0 0 1 12 17.7a4.8 4.8 0 0 1-4.8-4.8c0-2 1-3.4 2.1-4.6.2 1.7.9 2.8 2 3.3-.5-3.5.1-6.4.7-9.1Z"
        fill="none"
        stroke="var(--data)"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path d="M8 21.5h8" stroke="var(--data)" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

export default function Rail({ attention = 0 }) {
  return (
    <nav className="rail" aria-label="Main">
      <Link className="rail-mark" to="/" aria-label="Wildfire IoT home" title="Wildfire IoT">
        <Mark />
      </Link>
      {/* NavLink sets aria-current="page" (and an "active" class) automatically. */}
      <NavLink className="rail-item" to="/" end aria-label="Sensor overview" title="Sensor overview">
        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5">
          <path d="M3 12h4l3-7 4 14 3-7h4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </NavLink>
      <NavLink className="rail-item" to="/outages" aria-label="Outages" title="Outages">
        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5">
          <path d="M12 4 3 20h18L12 4Z" strokeLinejoin="round" />
          <path d="M12 10v4M12 17h.01" strokeLinecap="round" />
        </svg>
      </NavLink>
      <NavLink
        className="rail-item"
        to="/alerts"
        aria-label={attention ? `Alerts, ${attention} need attention` : "Alerts"}
        title="Alerts"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5">
          <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15Z" strokeLinejoin="round" />
          <path d="M10 20.5a2 2 0 0 0 4 0" strokeLinecap="round" />
        </svg>
        {attention > 0 && (
          <span className="rail-badge num" aria-hidden="true">
            {attention > 99 ? "99+" : attention}
          </span>
        )}
      </NavLink>
    </nav>
  );
}