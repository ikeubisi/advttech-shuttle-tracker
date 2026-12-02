import assert from "node:assert/strict";
import { pool } from "../src/database/db.js";

let client;

try {
    const db = await pool.query(
        "SELECT DB_NAME() AS databaseName, SYSTEM_USER AS loginName"
    );

    console.table(db.rows);

    assert.equal(
        db.rows[0].databaseName,
        "ADvTECH_Shuttle_Azure"
    );

    console.log("PASS: Main database connection");

    const latitude = -26.107612345;
    const longitude = 28.056712345;
    const timestamp = new Date("2026-12-01T07:00:00.123Z");

    const precision = await pool.query(
        "SELECT @p1 AS latitude, @p2 AS longitude, @p3 AS recordedAt",
        [latitude, longitude, timestamp]
    );

    const row = precision.rows[0];

    assert.equal(row.latitude, latitude);
    assert.equal(row.longitude, longitude);
    assert.equal(
        row.recordedAt.toISOString(),
        timestamp.toISOString()
    );

    console.log("PASS: GPS and timestamp precision");

    const tables = await pool.query(
        "SELECT name FROM sys.tables ORDER BY name"
    );

    console.table(tables.rows);

    const required = [
        "users", "sessions", "routes", "stops",
        "departures", "locations", "shuttle_state",
        "shuttles", "trips", "passenger_boardings",
        "shuttle_stop_visits"
    ];

    for (const name of required) {
        assert.ok(
            tables.rows.some(row => row.name === name),
            `Missing table: ${name}`
        );
    }

    console.log("PASS: Required database tables");

    client = await pool.connect();

    await client.query("BEGIN");

    const original = await client.query(
        "SELECT status FROM dbo.shuttle_state WITH (UPDLOCK, HOLDLOCK) WHERE id=1"
    );

    assert.equal(original.rowCount, 1);

    await client.query(
        "UPDATE dbo.shuttle_state SET status=@p1 WHERE id=1",
        ["Integration Test"]
    );

    const changed = await client.query(
        "SELECT status FROM dbo.shuttle_state WHERE id=1"
    );

    assert.equal(changed.rows[0].status, "Integration Test");

    await client.query("ROLLBACK");

    const restored = await pool.query(
        "SELECT status FROM dbo.shuttle_state WHERE id=1"
    );

    assert.equal(
        restored.rows[0].status,
        original.rows[0].status
    );

    console.log("PASS: Transaction rollback");
    console.log("ALL DATABASE INTEGRATION TESTS PASSED");

} catch (error) {
    console.error(error);
    process.exitCode = 1;
} finally {
    if (client) await client.release();
    await pool.end();
}
