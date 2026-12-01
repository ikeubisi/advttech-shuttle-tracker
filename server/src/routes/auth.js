import {
  ConfidentialClientApplication,
  CryptoProvider
} from "@azure/msal-node";

const guid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function resolveCompanyRole(roles) {
  if (!Array.isArray(roles)) return null;

  const driver = roles.includes("Shuttle.Driver");
  const passenger = roles.includes("Shuttle.Passenger");

  if (driver === passenger) return null;

  return driver ? "driver" : "passenger";
}

export function registerAuthRoutes(
  app,
  { auth, wrap, pool, hash, rateLimit, crypto }
) {
  const tenantId = process.env.ENTRA_TENANT_ID || "";
  const clientId = process.env.ENTRA_CLIENT_ID || "";
  const clientSecret = process.env.ENTRA_CLIENT_SECRET || "";
  const origin = process.env.APP_ORIGIN || "http://localhost:4001";
  const redirectUri = `${origin}/api/auth/callback`;
  const production = process.env.NODE_ENV === "production";

  const configured =
    guid.test(tenantId) &&
    guid.test(clientId) &&
    Boolean(clientSecret);

  if (production && (!configured || !origin.startsWith("https://"))) {
    throw new Error("Production Entra configuration is required");
  }

  const msal = configured
    ? new ConfidentialClientApplication({
        auth: {
          clientId,
          clientSecret,
          authority: `https://login.microsoftonline.com/${tenantId}`
        }
      })
    : null;

  const provider = new CryptoProvider();

  // Single-instance login transaction storage.
  const pending = new Map();

  const cookieOptions = {
    httpOnly: true,
    sameSite: "lax",
    secure: production,
    path: "/"
  };

  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: "draft-7",
    legacyHeaders: false
  });

  app.get("/api/auth/config", (req, res) => {
    res.json({ configured });
  });

  app.get("/api/auth/signin", limiter, wrap(async (req, res) => {
    if (!msal) {
      return res.status(503).json({
        error: "Company sign-in is awaiting IT configuration"
      });
    }

    for (const [key, value] of pending) {
      if (value.expiresAt <= Date.now()) pending.delete(key);
    }

    if (pending.size >= 1000) {
      return res.status(503).json({
        error: "Sign-in temporarily unavailable"
      });
    }

    const state = crypto.randomBytes(32).toString("hex");
    const nonce = crypto.randomBytes(32).toString("hex");
    const browser = crypto.randomBytes(32).toString("hex");
    const pkce = await provider.generatePkceCodes();

    const url = await msal.getAuthCodeUrl({
      scopes: ["openid", "profile", "email"],
      redirectUri,
      state,
      nonce,
      codeChallenge: pkce.challenge,
      codeChallengeMethod: "S256",
      responseMode: "query",
      prompt: "select_account"
    });

    pending.set(state, {
      nonce,
      browserHash: hash(browser),
      verifier: pkce.verifier,
      expiresAt: Date.now() + 600000
    });

    res.cookie("shuttle_oidc", browser, {
      ...cookieOptions,
      maxAge: 600000
    });

    res.redirect(url);
  }));

  app.get("/api/auth/callback", limiter, wrap(async (req, res) => {
    const deny = () => res.redirect("/?signin=denied");

    const state = req.query.state;
    const code = req.query.code;
    const browser = req.cookies.shuttle_oidc;

    if (!msal || typeof state !== "string") return deny();

    const transaction = pending.get(state);
    pending.delete(state);

    res.clearCookie("shuttle_oidc", cookieOptions);

    if (
      !transaction ||
      transaction.expiresAt <= Date.now() ||
      typeof browser !== "string" ||
      hash(browser) !== transaction.browserHash ||
      typeof code !== "string"
    ) {
      return deny();
    }

    let result;

    try {
      result = await msal.acquireTokenByCode({
        code,
        scopes: ["openid", "profile", "email"],
        redirectUri,
        codeVerifier: transaction.verifier
      });
    } catch {
      return deny();
    }

    const claims = result?.idTokenClaims;

    if (
      !claims ||
      claims.nonce !== transaction.nonce ||
      claims.aud !== clientId ||
      String(claims.tid).toLowerCase() !== tenantId.toLowerCase() ||
      claims.iss !== `https://login.microsoftonline.com/${tenantId}/v2.0` ||
      !guid.test(String(claims.oid || "")) ||
      !Number.isFinite(claims.exp) ||
      claims.exp <= Date.now() / 1000
    ) {
      return deny();
    }

    const role = resolveCompanyRole(claims.roles);

    if (!role) return deny();

    const email = String(
      claims.preferred_username || claims.email || ""
    ).trim().toLowerCase();

    const name = String(claims.name || email).slice(0, 200);

    if (!email || email.length > 320) return deny();

    const client = await pool.connect();
    const token = crypto.randomBytes(32).toString("hex");

    try {
      await client.query("BEGIN");

      const existing = await client.query(`
        SELECT id, role, is_active
        FROM dbo.users WITH (UPDLOCK, HOLDLOCK)
        WHERE entra_tenant_id=@p1
          AND entra_object_id=@p2
      `, [claims.tid, claims.oid]);

      let userId;

      if (existing.rowCount) {
        const user = existing.rows[0];

        if (!user.is_active) {
          await client.query("ROLLBACK");
          return deny();
        }

        userId = user.id;

        if (user.role !== role) {
          const active = await client.query(`
            SELECT id FROM dbo.shuttles WHERE driver_id=@p1
            UNION ALL
            SELECT id FROM dbo.passenger_boardings
            WHERE user_id=@p1 AND exited_at IS NULL
          `, [userId]);

          if (active.rowCount) {
            await client.query("ROLLBACK");
            return deny();
          }

          await client.query(
            "DELETE FROM dbo.sessions WHERE user_id=@p1",
            [userId]
          );
        }

        await client.query(`
          UPDATE dbo.users
          SET email=@p1, name=@p2, role=@p3,
              password_hash=NULL
          WHERE id=@p4
        `, [email, name, role, userId]);
      } else {
        // Never automatically link accounts by email.
        const collision = await client.query(`
          SELECT id FROM dbo.users WITH (UPDLOCK, HOLDLOCK)
          WHERE email=@p1
        `, [email]);

        if (collision.rowCount) {
          await client.query("ROLLBACK");
          return deny();
        }

        const inserted = await client.query(`
          INSERT INTO dbo.users
            (email,name,role,entra_tenant_id,entra_object_id)
          OUTPUT INSERTED.id
          VALUES(@p1,@p2,@p3,@p4,@p5)
        `, [email, name, role, claims.tid, claims.oid]);

        userId = inserted.rows[0].id;
      }

      await client.query(`
        INSERT INTO dbo.sessions
          (token_hash,user_id,expires_at)
        VALUES(@p1,@p2,DATEADD(minute,30,SYSUTCDATETIME()))
      `, [hash(token), userId]);

      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      await client.release();
    }

    res.cookie("shuttle_session", token, {
      ...cookieOptions,
      maxAge: 1800000
    });

    res.redirect("/");
  }));

  app.get("/api/auth/me", auth, (req, res) => {
    res.json({ user: req.user });
  });

  app.post("/api/auth/logout", wrap(async (req, res) => {
    const token = req.cookies.shuttle_session;

    if (typeof token === "string") {
      await pool.query(
        "DELETE FROM dbo.sessions WHERE token_hash=@p1",
        [hash(token)]
      );
    }

    res.clearCookie("shuttle_session", cookieOptions);
    res.json({ ok: true });
  }));
}