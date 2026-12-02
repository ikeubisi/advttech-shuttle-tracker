import React, { useEffect, useState } from "react";
import { api } from "../services/api.js";

export default function BoardingPanel({ data, reload }) {
  const [origin, setOrigin] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const stops = data?.stops || [];

  useEffect(() => {
    if (!origin && stops.length) {
      setOrigin(String(stops[0].id));
    }
  }, [origin, stops]);

  async function send(kind) {
    if (!navigator.geolocation) {
      setMessage("GPS is not supported");
      return;
    }

    setBusy(true);
    setMessage("Checking your GPS location...");

    navigator.geolocation.getCurrentPosition(
      async (p) => {
        try {
          const body = {
            lat: p.coords.latitude,
            lng: p.coords.longitude,
            accuracy: p.coords.accuracy,
            timestamp: p.timestamp,
            ...(["board", "check-in"].includes(kind)
              ? { stopId: Number(origin) }
              : {})
          };

          const result = await api("/passenger/" + kind, {
            method: "POST",
            body: JSON.stringify(body)
          });

          setMessage(result.message || "Confirmed");
          reload();
        } catch (e) {
          setMessage(e.message);
        } finally {
          setBusy(false);
        }
      },
      (e) => {
        setMessage(e.message);
        setBusy(false);
      },
      {
        enableHighAccuracy: true,
        maximumAge: 0,
        timeout: 20000
      }
    );
  }

  return (
    <section className="panel boarding-panel">
      <h3>My shuttle journey</h3>

      <p>
        Check in at Gautrain Station or ADvTECH.
        The shuttle does not need to be nearby.
      </p>

      <label>
        Boarding stop
        <select
          value={origin}
          onChange={(e) => setOrigin(e.target.value)}
        >
          {stops.map((s) => (
            <option value={s.id} key={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>

      <div className="boarding-actions">
        <button
          disabled={busy || !origin || !!data?.myBoarding}
          onClick={() => send("check-in")}
        >
          {data?.myWaiting
            ? "Refresh check-in"
            : "Check in for shuttle"}
        </button>

        <button
          disabled={busy || !origin || !!data?.myBoarding}
          onClick={() => send("board")}
        >
          Confirm physical boarding
        </button>

        <button
          disabled={busy || !data?.myBoarding}
          onClick={() => send("exit")}
        >
          Confirm exit
        </button>
      </div>

      <p>
        {data?.myBoarding
          ? "You are onboard. Confirm exit at your destination."
          : data?.myWaiting
            ? `Checked in at ${data.myWaiting.stopName}. Waiting for shuttle.`
            : "You are not currently checked in."}
      </p>

      {message && <p role="status">{message}</p>}
    </section>
  );
}
