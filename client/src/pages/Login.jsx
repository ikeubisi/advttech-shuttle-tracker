import React, { useEffect, useState } from "react";
import Brand from "../components/Brand.jsx";
import { api } from "../services/api.js";

export default function Login() {
  const [configured, setConfigured] = useState(null);

  const denied =
    new URLSearchParams(window.location.search)
      .get("signin") === "denied";

  useEffect(() => {
    api("/auth/config")
      .then(result => setConfigured(result.configured))
      .catch(() => setConfigured(false));
  }, []);

  return (
    <div className="login-page">
      <div className="login-overlay">
        <Brand />
        <div className="login-card">
          <h2>Company Sign In</h2>
          <p>ADvTECH Shuttle Tracker</p>

          <p>
            Use your authorized company Microsoft account
            to access the shuttle service.
          </p>

          {denied && (
            <p className="error">
              Sign-in was unsuccessful. Contact company IT.
            </p>
          )}

          <button
            className="primary"
            disabled={configured !== true}
            onClick={() => {
              window.location.assign("/api/auth/signin");
            }}
          >
            Sign in with Microsoft
          </button>

          {configured === false && (
            <p className="notice">
              Company sign-in is awaiting IT configuration.
            </p>
          )}

          <p className="signup">
            Account access is managed by company IT.
          </p>
        </div>
      </div>
    </div>
  );
}