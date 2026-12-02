import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pool } from "../src/database/db.js";
import { processStopArrival } from "../src/services/process-stop-arrival.js";
import { completeTripAtDestination } from "../src/services/trip-completion.js";

let client;

try {
    const db = await pool.query("SELECT DB_NAME() AS name");
    assert.equal(db.rows[0].name, "ADvTECH_Shuttle_Azure");

    client = await pool.connect();
    await client.query("BEGIN");

    const shuttle = await client.query(`
        SELECT driver_id FROM dbo.shuttles
        WITH (UPDLOCK,HOLDLOCK)
        WHERE id=1
    `);

    assert.equal(shuttle.rowCount, 1);
    assert.equal(shuttle.rows[0].driver_id, null);

    async function createUser(role) {
        const result = await client.query(`
            INSERT INTO dbo.users
            (email,name,role,is_active)
            OUTPUT INSERTED.id
            VALUES (@p1,@p2,@p3,1)
        `, [
            `test-${randomUUID()}@example.invalid`,
            `Temporary ${role}`,
            role
        ]);

        return result.rows[0].id;
    }

    const driverId = await createUser("driver");
    const passengerId = await createUser("passenger");

    await client.query(`
        UPDATE dbo.shuttles
        SET driver_id=@p1,status='On Route'
        WHERE id=1
    `, [driverId]);

    const trip = await client.query(`
        INSERT INTO dbo.trips
        (shuttle_id,driver_id,origin_stop_id,
         destination_stop_id,started_at)
        OUTPUT INSERTED.id
        VALUES (1,@p1,1,2,
                DATEADD(minute,-10,SYSUTCDATETIME()))
    `, [driverId]);

    const tripId = trip.rows[0].id;

    await client.query(`
        INSERT INTO dbo.passenger_boardings
        (user_id,origin_stop_id,destination_stop_id,
         trip_key,boarded_at)
        VALUES (@p1,1,2,@p2,
                DATEADD(minute,-9,SYSUTCDATETIME()))
    `, [passengerId, `trip-${tripId}`]);

    console.log("PASS: Active trip and passenger created");

    let result = await completeTripAtDestination(client, 1);

    assert.equal(result.completed, false);
    assert.match(result.reason, /destination arrival/i);

    console.log("PASS: Trip cannot complete before destination arrival");

    const stop = await client.query(`
        SELECT lat,lng FROM dbo.stops WHERE id=2
    `);

    const { lat, lng } = stop.rows[0];

    for (const offset of [8000,1000]) {
        await client.query(`
            INSERT INTO dbo.locations
            (user_id,lat,lng,accuracy,created_at)
            VALUES (@p1,@p2,@p3,@p4,@p5)
        `, [
            driverId,
            lat,
            lng,
            5,
            new Date(Date.now() - offset)
        ]);
    }

    const arrival = await processStopArrival(client, 1);

    console.log("Destination arrival:", arrival);

    assert.equal(arrival.arrived, true);
    assert.equal(Number(arrival.stopId), 2);

    console.log("PASS: GPS arrival at Waterstone confirmed");

    result = await completeTripAtDestination(client, 1);

    assert.equal(result.completed, false);
    assert.match(result.reason, /passengers are still onboard/i);

    console.log("PASS: Trip completion blocked while passenger onboard");

    await client.query(`
        UPDATE dbo.passenger_boardings
        SET exited_at=SYSUTCDATETIME()
        WHERE user_id=@p1
          AND trip_key=@p2
          AND exited_at IS NULL
    `, [passengerId, `trip-${tripId}`]);

    console.log("PASS: Passenger exit recorded");

    result = await completeTripAtDestination(client, 1);

    assert.equal(result.completed, true);

    console.log("PASS: Trip completed at destination");

    const finished = await client.query(`
        SELECT ended_at FROM dbo.trips WHERE id=@p1
    `, [tripId]);

    assert.ok(finished.rows[0].ended_at);

    console.log("PASS: Trip completion timestamp saved");

    result = await completeTripAtDestination(client, 1);

    assert.equal(result.completed, false);

    console.log("PASS: Duplicate trip completion prevented");

    await client.query("ROLLBACK");

    const remaining = await pool.query(`
        SELECT
        (SELECT COUNT(*) FROM dbo.users) AS users,
        (SELECT COUNT(*) FROM dbo.trips) AS trips,
        (SELECT COUNT(*) FROM dbo.passenger_boardings) AS boardings,
        (SELECT COUNT(*) FROM dbo.locations) AS locations,
        (SELECT COUNT(*) FROM dbo.shuttle_stop_visits) AS visits,
        (SELECT driver_id FROM dbo.shuttles WHERE id=1) AS driver,
        (SELECT status FROM dbo.shuttles WHERE id=1) AS status
    `);

    console.table(remaining.rows);

    const row = remaining.rows[0];

    assert.equal(row.users, 0);
    assert.equal(row.trips, 0);
    assert.equal(row.boardings, 0);
    assert.equal(row.locations, 0);
    assert.equal(row.visits, 0);
    assert.equal(row.driver, null);
    assert.equal(row.status, "At Stop");

    console.log("PASS: Database restored");
    console.log("ALL REAL SQL DESTINATION TESTS PASSED");

} catch(error) {
    console.error(error);
    process.exitCode = 1;
} finally {
    try {
        if(client) await client.release();
    } finally {
        await pool.end();
    }
}
