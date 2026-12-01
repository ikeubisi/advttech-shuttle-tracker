import React, { useEffect, useState } from "react";
import { api } from "./services/api.js";
import Login from "./pages/Login.jsx";
import Passenger from "./pages/passenger/Passenger.jsx";
import Driver from "./pages/driver/Driver.jsx";

import Topbar from "./components/Topbar.jsx";
export default function App() {
  const [user, setUser] = useState(undefined);
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api("/auth/me")
      .then((x) => setUser(x.user))
      .catch(() => setUser(null));
  }, []);
  async function reload() {
    try {
      setData(await api("/overview"));
      setError("");
    } catch (e) {
      setError(e.message);

      if (e.status === 401 || e.status === 403) {
        setData(null);
        setUser(null);
      }
    }
  }
  useEffect(() => {
    if (!user || !["driver", "passenger"].includes(user.role)) return;
    reload();
    const id = setInterval(reload, 5000);
    return () => clearInterval(id);
  }, [user]);
  async function logout() {
    try {
      await api("/auth/logout", { method: "POST" });
    } catch (e) {
      setError(e.message);
      return;
    }

    setData(null);
    setUser(null);
  }
  if (user === undefined)
    return <div className="loading">Loading Shuttle Tracker...</div>;
  if (!user) return <Login />;

  if (!["driver", "passenger"].includes(user.role)) {
    return (
      <div className="app">
        <Topbar user={user} onLogout={logout} />
        <p className="notice">Access not assigned. Contact company IT.</p>
      </div>
    );
  }
  return (
    <div className="app">
      <Topbar user={user} onLogout={logout} />
      {error && <p className="notice">{error}</p>}
      {user.role === "driver" ? (
        <Driver data={data} reload={reload} />
      ) : (
        <Passenger data={data} reload={reload} />
      )}
    </div>
  );
}
