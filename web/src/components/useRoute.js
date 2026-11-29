import { useCallback, useEffect, useState } from "react";

export const PATHS = { overview: "/", alerts: "/alerts" };

const pageOf = (path) => Object.keys(PATHS).find((page) => PATHS[page] === (path.replace(/\/+$/, "") || "/")) ?? "overview";

/**
 * Which page the address bar points at, kept in step with back and forward. nginx and Vite
 * both serve index.html for unknown paths, so /alerts can be opened or reloaded directly.
 */
export default function useRoute() {
  const [page, setPage] = useState(() => pageOf(window.location.pathname));

  useEffect(() => {
    const onPop = () => setPage(pageOf(window.location.pathname));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const navigate = useCallback((page) => {
    const path = PATHS[page] ?? "/";
    if (window.location.pathname !== path) window.history.pushState(null, "", path);
    setPage(page);
    window.scrollTo(0, 0);
  }, []);

  return [page, navigate];
}
