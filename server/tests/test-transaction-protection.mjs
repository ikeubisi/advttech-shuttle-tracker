import assert from "node:assert/strict";
import { pool } from "../src/database/db.js";

let client;

try {
    const db = await pool.query(
        "SELECT DB_NAME() AS databaseName"
    );

    assert.equal(
        db.rows[0].databaseName,
        "ADvTECH_Shuttle_Azure"
    );

    client = await pool.connect();

    await client.query("BEGIN");

    await assert.rejects(
        () => client.query("THROW 51000, 'Intentional test error', 1;")
    );

    console.log("PASS: SQL error detected");

    await assert.rejects(
        () => client.query("SELECT 1 AS value"),
        /Transaction failed/
    );

    console.log("PASS: Failed transaction blocks further queries");

    await assert.rejects(
        () => client.query("COMMIT"),
        /Transaction failed/
    );

    console.log("PASS: Failed transaction cannot commit");

    await client.query("ROLLBACK");

    await client.query("BEGIN");

    const recovered = await client.query(
        "SELECT 1 AS value"
    );

    assert.equal(recovered.rows[0].value, 1);

    await client.query("COMMIT");

    console.log("PASS: Client recovers after rollback");

    await client.release();

    await assert.rejects(
        () => client.query("SELECT 1"),
        /already released/
    );

    console.log("PASS: Released client blocks queries");

    await pool.end();

    const reopened = await pool.query(
        "SELECT 1 AS value"
    );

    assert.equal(reopened.rows[0].value, 1);

    console.log("PASS: Connection pool reopens");

    console.log("\nLOCAL DATABASE CONTENTS");

    const counts = await pool.query(`
        SELECT 'Users' AS component, COUNT(*) AS total
        FROM dbo.users
        UNION ALL
        SELECT 'Routes', COUNT(*) FROM dbo.routes
        UNION ALL
        SELECT 'Stops', COUNT(*) FROM dbo.stops
        UNION ALL
        SELECT 'Shuttles', COUNT(*) FROM dbo.shuttles
        UNION ALL
        SELECT 'Trips', COUNT(*) FROM dbo.trips
        UNION ALL
        SELECT 'Passenger Boardings', COUNT(*)
        FROM dbo.passenger_boardings
        UNION ALL
        SELECT 'GPS Locations', COUNT(*) FROM dbo.locations
        UNION ALL
        SELECT 'Stop Visits', COUNT(*)
        FROM dbo.shuttle_stop_visits
    `);

    console.table(counts.rows);

    console.log("ALL TRANSACTION PROTECTION TESTS PASSED");

} catch (error) {
    console.error(error);
    process.exitCode = 1;
} finally {
    try {
        if (client) await client.release();
    } finally {
        await pool.end();
    }
}
