import { Link, NavLink } from "react-router-dom";

function Mark() {
  // A small mesh drawn in one stroke: three nodes linked through a hub. The product's mark.
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="var(--data)" strokeWidth="1.6">
      <path d="M12 12 5.5 6.5M12 12l6.5-5.5M12 12v7" strokeLinecap="round" />
      <circle cx="12" cy="12" r="2.4" />
      <circle cx="5.5" cy="6.5" r="1.8" />
      <circle cx="18.5" cy="6.5" r="1.8" />
      <circle cx="12" cy="19.5" r="1.8" />
    </svg>
  );
}

export default function Rail() {
  return (
    <nav className="rail" aria-label="Main">
      <Link className="rail-mark" to="/" aria-label="ApiNet home" title="ApiNet">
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
    </nav>
  );
}