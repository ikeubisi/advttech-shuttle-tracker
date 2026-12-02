import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pool } from "../src/database/db.js";
import { getDepartureState } from "../src/services/departure-state.js";
import { recordVerifiedDeparture } from "../src/services/record-departure.js";
import { linkTripToActiveVisit } from "../src/services/link-trip-to-visit.js";

let client;

try {
    const db = await pool.query("SELECT DB_NAME() AS name");
    assert.equal(db.rows[0].name, "ADvTECH_Shuttle_Azure");

    client = await pool.connect();
    await client.query("BEGIN");

    const shuttle = await client.query(`
        SELECT driver_id FROM dbo.shuttles
        WITH (UPDLOCK, HOLDLOCK) WHERE id=1
    `);

    assert.equal(shuttle.rowCount, 1);
    assert.equal(shuttle.rows[0].driver_id, null);

    async function createUser(role) {
        const result = await client.query(`
            INSERT INTO dbo.users (email,name,role,is_active)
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

    await client.query(`
        UPDATE dbo.shuttles SET driver_id=@p1 WHERE id=1
    `, [driverId]);

    const visit = await client.query(`
        INSERT INTO dbo.shuttle_stop_visits
        (shuttle_id,stop_id,arrived_at)
        OUTPUT INSERTED.id
        VALUES (1,1,DATEADD(minute,-5,SYSUTCDATETIME()))
    `);

    const visitId = visit.rows[0].id;

    const trip = await client.query(`
        INSERT INTO dbo.trips
        (shuttle_id,driver_id,origin_stop_id,destination_stop_id)
        OUTPUT INSERTED.id
        VALUES (1,@p1,1,2)
    `, [driverId]);

    const tripId = trip.rows[0].id;

    const linked = await linkTripToActiveVisit(client, {
        shuttleId: 1,
        stopId: 1,
        tripId
    });

    assert.equal(linked.linked, true);
    console.log("PASS: Trip linked to stop visit");

    async function board(count) {
        for (let i=0; i<count; i++) {
            const passengerId = await createUser("passenger");

            await client.query(`
                INSERT INTO dbo.passenger_boardings
                (user_id,origin_stop_id,destination_stop_id,trip_key)
                VALUES (@p1,1,2,@p2)
            `, [passengerId, `trip-${tripId}`]);
        }
    }

    await board(5);

    let state = await getDepartureState(client, 1);

    assert.equal(state.passengerCount, 5);
    assert.equal(state.ready, false);
    console.log("PASS: Five passengers remain waiting");

    await board(8);

    state = await getDepartureState(client, 1);

    assert.equal(state.passengerCount, 13);
    assert.equal(state.ready, true);
    assert.equal(state.readyReason, "passenger_threshold");
    console.log("PASS: 13 passengers trigger readiness");

    const blocked = await recordVerifiedDeparture(client, {
        visitId
    });

    assert.equal(blocked.updated, false);
    assert.match(blocked.reason, /confirmation required/i);
    console.log("PASS: Departure blocked without confirmation");

    await client.query(`
        UPDATE dbo.shuttle_stop_visits
        SET driver_confirmed_at=SYSUTCDATETIME()
        WHERE id=@p1
    `, [visitId]);

    state = await getDepartureState(client, 1);

    assert.equal(state.status, "Awaiting GPS Departure");
    console.log("PASS: Driver confirmation recorded");

    console.log("Waiting 8 seconds...");
    await new Promise(resolve => setTimeout(resolve, 8000));

    const stop = { lat: -26.1076, lng: 28.0567 };
    const now = Date.now();

    const previousGps = {
        lat: stop.lat + 0.005,
        lng: stop.lng,
        accuracy: 5,
        updatedAt: new Date(now - 6000).toISOString()
    };

    const currentGps = {
        lat: stop.lat + 0.006,
        lng: stop.lng,
        accuracy: 5,
        updatedAt: new Date(now).toISOString()
    };

    const departure = await recordVerifiedDeparture(client, {
        visitId, previousGps, currentGps, stop
    });

    assert.equal(departure.updated, true);
    console.log("PASS: GPS departure recorded");

    const duplicate = await recordVerifiedDeparture(client, {
        visitId, previousGps, currentGps, stop
    });

    assert.equal(duplicate.updated, false);
    console.log("PASS: Duplicate departure prevented");

    state = await getDepartureState(client, 1);

    assert.equal(state.status, "Departed");
    console.log("PASS: Departure status verified");

    await client.query(`
        UPDATE dbo.shuttle_stop_visits
        SET completed_at=SYSUTCDATETIME()
        WHERE id=@p1
    `, [visitId]);

    await client.query(`
        INSERT INTO dbo.shuttle_stop_visits
        (shuttle_id,stop_id,arrived_at)
        VALUES (1,1,DATEADD(minute,-16,SYSUTCDATETIME()))
    `);

    const timeout = await getDepartureState(client, 1);

    assert.equal(timeout.ready, true);
    assert.equal(timeout.readyReason, "waiting_timeout");
    console.log("PASS: 15-minute timeout verified");

    await client.query("ROLLBACK");

    const remaining = await pool.query(`
        SELECT
        (SELECT COUNT(*) FROM dbo.users) AS users,
        (SELECT COUNT(*) FROM dbo.trips) AS trips,
        (SELECT COUNT(*) FROM dbo.passenger_boardings) AS boardings,
        (SELECT COUNT(*) FROM dbo.shuttle_stop_visits) AS visits,
        (SELECT driver_id FROM dbo.shuttles WHERE id=1) AS driver
    `);

    console.table(remaining.rows);

    assert.equal(remaining.rows[0].users, 0);
    assert.equal(remaining.rows[0].trips, 0);
    assert.equal(remaining.rows[0].boardings, 0);
    assert.equal(remaining.rows[0].visits, 0);
    assert.equal(remaining.rows[0].driver, null);

    console.log("PASS: Temporary records rolled back");
    console.log("ALL REAL SQL DEPARTURE TESTS PASSED");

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
