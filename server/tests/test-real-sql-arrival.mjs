import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pool } from "../src/database/db.js";
import { processStopArrival } from "../src/services/process-stop-arrival.js";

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

    const shuttle = await client.query(`
        SELECT id, driver_id
        FROM dbo.shuttles WITH (UPDLOCK, HOLDLOCK)
        WHERE id = 1
    `);

    assert.equal(shuttle.rowCount, 1);
    assert.equal(shuttle.rows[0].driver_id, null);

    const driver = await client.query(`
        INSERT INTO dbo.users
            (email, name, role, is_active)
        OUTPUT INSERTED.id
        VALUES (@p1, @p2, 'driver', 1)
    `, [
        `test-${randomUUID()}@example.invalid`,
        "Temporary Test Driver"
    ]);

    const driverId = driver.rows[0].id;

    console.log("PASS: Temporary driver created");

    await client.query(`
        UPDATE dbo.shuttles
        SET driver_id = @p1
        WHERE id = 1
    `, [driverId]);

    console.log("PASS: Driver assigned to shuttle");

    const stop = await client.query(`
        SELECT lat, lng
        FROM dbo.stops
        WHERE id = 1
    `);

    assert.equal(stop.rowCount, 1);

    const { lat, lng } = stop.rows[0];

    for (const offset of [8000, 1000]) {
        await client.query(`
            INSERT INTO dbo.locations
                (user_id, lat, lng, accuracy, created_at)
            VALUES (@p1, @p2, @p3, @p4, @p5)
        `, [
            driverId,
            lat,
            lng,
            5,
            new Date(Date.now() - offset)
        ]);
    }

    console.log("PASS: Two GPS readings recorded");

    const arrival = await processStopArrival(client, 1);

    console.log("Arrival result:", arrival);

    assert.equal(arrival.arrived, true);

    console.log("PASS: Real SQL Server arrival detected");

    const visits = await client.query(`
        SELECT id, shuttle_id, stop_id, arrived_at
        FROM dbo.shuttle_stop_visits
        WHERE shuttle_id = 1
          AND completed_at IS NULL
    `);

    assert.equal(visits.rowCount, 1);
    assert.equal(visits.rows[0].stop_id, 1);

    console.table(visits.rows);

    console.log("PASS: Stop visit recorded correctly");

    await client.query("ROLLBACK");

    const restored = await pool.query(`
        SELECT driver_id
        FROM dbo.shuttles
        WHERE id = 1
    `);

    assert.equal(restored.rows[0].driver_id, null);

    const remaining = await pool.query(`
        SELECT
            (SELECT COUNT(*) FROM dbo.users
             WHERE id = @p1) AS users,
            (SELECT COUNT(*) FROM dbo.locations
             WHERE user_id = @p1) AS locations,
            (SELECT COUNT(*) FROM dbo.shuttle_stop_visits
             WHERE shuttle_id = 1) AS visits
    `, [driverId]);

    assert.equal(remaining.rows[0].users, 0);
    assert.equal(remaining.rows[0].locations, 0);
    assert.equal(remaining.rows[0].visits, 0);

    console.log("PASS: Temporary records rolled back");
    console.log("ALL REAL SQL ARRIVAL TESTS PASSED");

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
