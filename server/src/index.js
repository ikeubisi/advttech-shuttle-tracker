import { registerAuthRoutes } from "./routes/auth.js";
import { registerOverviewRoutes } from "./routes/overview.js";
import { registerDriverRoutes } from "./routes/driver.js";

import { getBoardingOverview } from "./services/boarding-overview.js";
import { boardingRouter } from "./boarding-routes.js";
import "dotenv/config";
import express from "express";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import rateLimit from "express-rate-limit";

import crypto from "node:crypto";
import { pool } from "./database/db.js";
import path from "node:path";
import { fileURLToPath } from "node:url";
const app = express();
app.set("trust proxy", 1);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "20kb" }));
app.use(cookieParser());

app.use("/api", (req, res, next) => {
  res.set("Cache-Control", "no-store");

  if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    const origin = process.env.APP_ORIGIN || "http://localhost:4001";

    if (req.get("origin") !== origin) {
      return res.status(403).json({
        error: "Request origin not permitted"
      });
    }
  }

  next();
});
const hash = (s) => crypto.createHash("sha256").update(s).digest("hex");
const wrap = (fn) => (req, res, next) =>
  Promise.resolve().then(() => fn(req, res, next)).catch(next);
const auth = wrap(async (req, res, next) => {
  const token = req.cookies.shuttle_session;
  if (!token) return res.status(401).json({ error: "Please sign in" });
  const q = await pool.query(
    'SELECT u.id,u.email AS username,u.name AS "displayName",u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=@p1 AND s.expires_at>SYSUTCDATETIME() AND u.is_active=1 AND u.entra_tenant_id=@p2 AND u.entra_object_id IS NOT NULL',
    [hash(token), process.env.ENTRA_TENANT_ID || "00000000-0000-0000-0000-000000000000"],
  );
  if (!q.rowCount) return res.status(401).json({ error: "Session expired" });
  if (!["driver", "passenger"].includes(q.rows[0].role)) {
    return res.status(403).json({
      error: "Access not assigned. Contact company IT."
    });
  }

  req.user = q.rows[0];
  next();
});
const role =
  (...roles) =>
  (req, res, next) =>
    roles.includes(req.user.role)
      ? next()
      : res.status(403).json({ error: "Access denied" });
registerAuthRoutes(app, { auth, wrap, pool, hash, rateLimit, crypto });
registerOverviewRoutes(app, { auth, wrap, pool, getBoardingOverview });
registerDriverRoutes(app, { auth, role, wrap, pool });
app.use("/api/passenger", auth, boardingRouter);
const clientDist = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../client/dist",
);

app.use(express.static(clientDist));

app.get("*", (req, res, next) => {
  if (req.path.startsWith("/api/")) return next();
  res.sendFile(path.join(clientDist, "index.html"));
});
app.use((err, req, res, next) => {
  console.error("API request failed:", err.code || err.name || "Unknown error");
  if (res.headersSent) return next(err);

  const unavailable = [
    "ETIMEOUT", "ESOCKET", "ECONNCLOSED",
    "ENOTOPEN", "ECONNREFUSED", "ELOGIN"
  ].includes(err.code);

  res.status(unavailable ? 503 : 500).json({
    error: unavailable
      ? "Database temporarily unavailable"
      : "Server error"
  });
});
const port = Number(process.env.PORT || 4000);

async function startServer() {
  try {
    const state = await pool.query(
      "SELECT id FROM dbo.shuttle_state WHERE id=1"
    );

    if (state.rowCount !== 1) {
      throw new Error(
        "Required shuttle state is missing. Apply database migrations."
      );
    }

    console.log("Shuttle status initialized");

    app.listen(port, process.env.NODE_ENV === "production" ? "0.0.0.0" : "127.0.0.1", () => {
      console.log(`ADvTECH API running on port ${port}`);
    });
  } catch (error) {
    console.error("Database initialization failed:", error);
    process.exitCode = 1;
    await pool.end();
  }
}

startServer();

