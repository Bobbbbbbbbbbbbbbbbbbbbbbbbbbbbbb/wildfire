import { BrowserRouter, Navigate, Outlet, Route, Routes } from "react-router-dom";
import Rail from "./components/Rail";
import Home from "./pages/Home";
import Outages from "./pages/Outages";

// Shared page chrome: the side rail stays put while the routed page swaps in.
function Layout() {
  return (
    <div className="shell">
      <Rail />
      <Outlet />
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
          {/* Add new pages here, e.g. <Route path="devices" element={<Devices />} /> */}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
