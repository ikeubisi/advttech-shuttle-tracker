import "dotenv/config";
import sql from "mssql";

const managedIdentity = process.env.SQL_AUTH_MODE === "managed-identity";
const production = process.env.NODE_ENV === "production";

if (production && !managedIdentity) {
  throw new Error("Production requires Azure SQL managed identity");
}

if (production && process.env.SQL_TRUST_CERTIFICATE === "true") {
  throw new Error("Production requires trusted SQL certificates");
}

const config = {
  server: process.env.SQL_SERVER || "127.0.0.1",
  port: Number(process.env.SQL_PORT || 1433),
  database: process.env.SQL_DATABASE,
  ...(managedIdentity
    ? {
        authentication: {
          type: "azure-active-directory-msi-app-service",
          options: {}
        }
      }
    : {
        user: process.env.SQL_USER,
        password: process.env.SQL_PASSWORD
      }),

  options: {
    encrypt: true,
    trustServerCertificate:
      process.env.SQL_TRUST_CERTIFICATE === "true",
    useUTC: true
  },

  pool: {
    max: 10,
    min: 0,
    idleTimeoutMillis: 30000
  },

  connectionTimeout: 15000,
  requestTimeout: 30000
};

let connectionPromise;

export function getSqlPool() {
  if (!connectionPromise) {
    connectionPromise = new sql.ConnectionPool(config)
      .connect()
      .catch(error => {
        connectionPromise = undefined;
        throw error;
      });
  }

  return connectionPromise;
}

export async function closeSqlPool() {
  const pending = connectionPromise;

  if (!pending) return;

  try {
    const connection = await pending;
    await connection.close();
  } finally {
    if (connectionPromise === pending) {
      connectionPromise = undefined;
    }
  }
}

export { sql };
