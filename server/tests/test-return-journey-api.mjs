import assert from "node:assert/strict";
import express from "express";
import { randomUUID } from "node:crypto";
import { pool } from "../src/database/mssql-adapter.js";
import { boardingRouter } from "../src/boarding-routes.js";

import { registerDriverRoutes } from "../src/routes/driver.js";

assert.equal(process.env.SQL_SERVER, "127.0.0.1");
assert.equal(process.env.SQL_DATABASE, "ADvTECH_Shuttle_API_Test");

import { processStopArrival } from "../src/services/process-stop-arrival.js";
import { recordVerifiedDeparture } from "../src/services/record-departure.js";

let server;
let fixturesStarted = false;
const identities = new Map();

try {
  const info = await pool.query(`
    SELECT DB_NAME() AS database_name
  `);

  assert.equal(
    info.rows[0].database_name,
    "ADvTECH_Shuttle_API_Test"
  );

  const baseline = await pool.query(`
    SELECT
      (SELECT COUNT(*) FROM dbo.users) AS users,
      (SELECT COUNT(*) FROM dbo.trips) AS trips,
      (SELECT COUNT(*) FROM dbo.passenger_boardings) AS boardings,
      (SELECT COUNT(*) FROM dbo.locations) AS locations,
      (SELECT COUNT(*) FROM dbo.shuttle_stop_visits) AS visits,
      (SELECT COUNT(*) FROM dbo.sessions) AS sessions
  `);

  for (const count of Object.values(baseline.rows[0])) {
    assert.equal(count, 0, "Testing database must be clean");
  }

  const shuttle = await pool.query(`
    SELECT id, driver_id, status
    FROM dbo.shuttles
    WHERE id=1
  `);

  assert.equal(shuttle.rowCount, 1);
  assert.equal(shuttle.rows[0].driver_id, null);
  assert.equal(shuttle.rows[0].status, "At Stop");

  fixturesStarted = true;

  async function createUser(role) {
    const result = await pool.query(`
      INSERT INTO dbo.users(email,name,role)
      OUTPUT INSERTED.id
      VALUES(@p1,@p2,@p3)
    `, [
      `${randomUUID()}@example.invalid`,
      `API Test ${role}`,
      role
    ]);

    const user = {
      id: result.rows[0].id,
      role
    };

    const token = randomUUID();
    identities.set(token, user);

    return { ...user, token };
  }

  const driver = await createUser("driver");
  const passenger = await createUser("passenger");
  const passenger2 = await createUser("passenger");

  await pool.query(`
    UPDATE dbo.shuttles
    SET driver_id=@p1
    WHERE id=1
  `, [driver.id]);

  const stopResult = await pool.query(`
    SELECT id,lat,lng FROM dbo.stops WHERE id=1
  `);

  const stop = stopResult.rows[0];

  await pool.query(`
    INSERT INTO dbo.locations(user_id,lat,lng,accuracy)
    VALUES(@p1,@p2,@p3,5)
  `, [driver.id, stop.lat, stop.lng]);

  // Establish an active stop visit for the boarding test.
  await pool.query(`
    INSERT INTO dbo.shuttle_stop_visits(
      shuttle_id,
      stop_id,
      arrived_at
    )
    VALUES(1,@p1,SYSUTCDATETIME())
  `, [stop.id]);

  console.log("PASS: Active shuttle stop visit created");

  const app = express();

  app.use(express.json({ limit: "20kb" }));

  // Authentication simulation exists only in this test.
  app.use("/api/passenger", (req,res,next) => {
    const user = identities.get(req.get("x-test-token"));

    if (!user) {
      return res.status(401).json({
        error: "Please sign in"
      });
    }

    req.user = user;
    next();
  }, boardingRouter);

  const auth = (req,res,next) => {
    const user = identities.get(req.get("x-test-token"));

    if (!user) {
      return res.status(401).json({ error: "Please sign in" });
    }

    req.user = user;
    next();
  };

  const role = (...roles) => (req,res,next) => {
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: "Access denied" });
    }

    next();
  };

  const wrap = handler => (req,res,next) => {
    Promise.resolve()
      .then(() => handler(req,res,next))
      .catch(next);
  };

  registerDriverRoutes(app, { auth, role, wrap, pool });

  app.use((error,req,res,next) => {
    console.error(error);
    res.status(500).json({ error: "Server error" });
  });

  await new Promise((resolve,reject) => {
    server = app.listen(0, "127.0.0.1", resolve);
    server.once("error", reject);
  });

  const base = `http://127.0.0.1:${server.address().port}`;

  async function board(token, overrides = {}) {
    const response = await fetch(`${base}/api/passenger/board`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-test-token": token || ""
      },
      body: JSON.stringify({
        stopId: stop.id,
        lat: stop.lat,
        lng: stop.lng,
        accuracy: 5,
        timestamp: Date.now(),
        ...overrides
      }),
      signal: AbortSignal.timeout(40000)
    });

    return {
      status: response.status,
      body: await response.json()
    };
  }

  const unauthenticated = await board("");

  assert.equal(unauthenticated.status, 401);
  console.log("PASS: Unauthenticated request blocked");

  const forbidden = await board(driver.token);

  assert.equal(forbidden.status, 403);
  console.log("PASS: Driver cannot use passenger boarding");

  const invalid = await board(passenger.token, {
    lat: 999
  });

  assert.equal(invalid.status, 400);
  console.log("PASS: Invalid GPS coordinates rejected");

  const results = await Promise.all([
    board(passenger.token),
    board(passenger.token)
  ]);

  console.log("Concurrent boarding responses:", results);

  assert.deepEqual(
    results.map(r => r.status).sort((a,b) => a-b),
    [201,409]
  );

  console.log("PASS: Duplicate concurrent boarding prevented");

  async function post(endpoint, token, body) {
    const response = await fetch(`${base}${endpoint}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-test-token": token
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(40000)
    });

    return {
      status: response.status,
      body: await response.json()
    };
  }

  const gps = {
    lat: stop.lat,
    lng: stop.lng,
    accuracy: 5
  };

  const forbiddenGps = await post(
    "/api/driver/location",
    passenger.token,
    gps
  );

  assert.equal(forbiddenGps.status, 403);
  console.log("PASS: Passenger cannot submit driver GPS");

  const concurrent = await Promise.all([
    post("/api/driver/location", driver.token, gps),
    board(passenger2.token)
  ]);

  console.log("Concurrent GPS and boarding:", concurrent);

  assert.equal(concurrent[0].status, 200);

  console.log("PASS: Concurrent driver GPS update accepted");

  const second = concurrent[1];

  assert.equal(second.status, 201);
  console.log("PASS: Second passenger can board");

  const counts = await pool.query(`
    SELECT
      (SELECT COUNT(*) FROM dbo.trips
       WHERE ended_at IS NULL) AS trips,
      (SELECT COUNT(*) FROM dbo.passenger_boardings
       WHERE exited_at IS NULL) AS boardings
  `);

  assert.equal(counts.rows[0].trips, 1);
  assert.equal(counts.rows[0].boardings, 2);

  console.log("PASS: Exactly one active trip");
  console.log("PASS: Exactly two active passenger boardings");

  const visits = await pool.query(`
    SELECT COUNT(*) AS count
    FROM dbo.shuttle_stop_visits
    WHERE shuttle_id=1 AND completed_at IS NULL
  `);

  assert.equal(visits.rows[0].count, 1);

  console.log("PASS: Concurrent GPS did not duplicate stop visit");

  const earlyExit = await post(
    "/api/passenger/exit",
    passenger.token,
    { ...gps, timestamp: Date.now() }
  );

  assert.equal(earlyExit.status, 409);

  console.log("PASS: Exit at incorrect destination blocked");

  const tripResult = await pool.query(`
    SELECT id, ended_at
    FROM dbo.trips
    WHERE shuttle_id=1 AND ended_at IS NULL
  `);

  assert.equal(tripResult.rowCount, 1);

  const tripId = tripResult.rows[0].id;

  // Simulate the 15-minute waiting period.
  await pool.query(`
    UPDATE dbo.shuttle_stop_visits
    SET arrived_at=DATEADD(minute,-16,SYSUTCDATETIME())
    WHERE shuttle_id=1 AND completed_at IS NULL
  `);

  const confirmation = await post(
    "/api/driver/confirm-departure",
    driver.token,
    {}
  );

  assert.equal(confirmation.status, 200);

  console.log("PASS: Driver confirmed departure");

  const visitResult = await pool.query(`
    SELECT id
    FROM dbo.shuttle_stop_visits
    WHERE shuttle_id=1 AND completed_at IS NULL
  `);

  assert.equal(visitResult.rowCount, 1);

  const visitId = visitResult.rows[0].id;

  console.log("Waiting 8 seconds for departure verification...");

  await new Promise(resolve => setTimeout(resolve, 8000));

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

  const client = await pool.connect();

  let destination;

  try {
    await client.query("BEGIN");

    const departure = await recordVerifiedDeparture(client, {
      visitId,
      previousGps,
      currentGps,
      stop
    });

    assert.equal(departure.updated, true);

    await client.query(`
      UPDATE dbo.shuttle_stop_visits
      SET completed_at=departed_at
      WHERE id=@p1
    `, [visitId]);

    console.log("PASS: GPS departure verified");

    console.log("Waiting for post-departure GPS readings...");

    await new Promise(resolve => setTimeout(resolve, 10000));

    const destinationResult = await client.query(`
      SELECT id,lat,lng
      FROM dbo.stops
      WHERE id=2
    `);

    destination = destinationResult.rows[0];

    for (const offset of [8000,1000]) {
      await client.query(`
        INSERT INTO dbo.locations
        (user_id,lat,lng,accuracy,created_at)
        VALUES(@p1,@p2,@p3,5,@p4)
      `, [
        driver.id,
        destination.lat,
        destination.lng,
        new Date(Date.now() - offset)
      ]);
    }

    // Commit valid destination GPS without confirming arrival.
    await client.query("COMMIT");

    const prematureExit = await post(
      "/api/passenger/exit",
      passenger.token,
      {
        lat: destination.lat,
        lng: destination.lng,
        accuracy: 5,
        timestamp: Date.now()
      }
    );

    assert.equal(prematureExit.status, 409);

    assert.equal(
      prematureExit.body.error,
      "Destination arrival has not been confirmed"
    );

    const stillOnboard = await pool.query(`
      SELECT COUNT(*) AS count
      FROM dbo.passenger_boardings
      WHERE trip_key=@p1 AND exited_at IS NULL
    `, [`trip-${tripId}`]);

    assert.equal(Number(stillOnboard.rows[0].count), 2);

    console.log("PASS: Exit blocked before verified arrival");
    console.log("PASS: Both passenger records preserved");

    await client.query("BEGIN");

    const arrival = await processStopArrival(client, 1);

    console.log("Destination arrival:", arrival);

    assert.equal(arrival.arrived, true);
    assert.equal(Number(arrival.stopId), 2);

    assert.equal(
      Number(arrival.visit.visit.trip_id),
      Number(tripId)
    );

    console.log("PASS: Destination visit linked to correct trip");

    await client.query("COMMIT");

    console.log("PASS: Destination arrival confirmed");

  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    await client.release();
  }

  async function exitPassenger(token) {
    return post(
      "/api/passenger/exit",
      token,
      {
        lat: destination.lat,
        lng: destination.lng,
        accuracy: 5,
        timestamp: Date.now()
      }
    );
  }

  const exits = await Promise.all([
    exitPassenger(passenger.token),
    exitPassenger(passenger2.token)
  ]);

  console.log("Simultaneous passenger exits:", exits);

  assert.deepEqual(
    exits.map(r => r.status).sort((a,b) => a-b),
    [200,200]
  );

  console.log("PASS: Both simultaneous passenger exits accepted");

  const remaining = await pool.query(`
    SELECT COUNT(*) AS count
    FROM dbo.passenger_boardings
    WHERE trip_key=@p1 AND exited_at IS NULL
  `, [`trip-${tripId}`]);

  assert.equal(remaining.rows[0].count, 0);

  console.log("PASS: No passengers remain onboard");

  const finished = await pool.query(`
    SELECT ended_at
    FROM dbo.trips
    WHERE id=@p1
  `, [tripId]);

  assert.equal(finished.rowCount, 1);
  assert.ok(finished.rows[0].ended_at);

  const completedAt = new Date(
    finished.rows[0].ended_at
  ).getTime();

  console.log("PASS: Trip completed after simultaneous exits");

  const repeated = await Promise.all([
    exitPassenger(passenger.token),
    exitPassenger(passenger2.token)
  ]);

  assert.deepEqual(
    repeated.map(r => r.status).sort((a,b) => a-b),
    [409,409]
  );

  console.log("PASS: Both repeated exits rejected");

  const finalTrip = await pool.query(`
    SELECT ended_at
    FROM dbo.trips
    WHERE id=@p1
  `, [tripId]);

  assert.equal(
    new Date(finalTrip.rows[0].ended_at).getTime(),
    completedAt
  );

  console.log("PASS: Trip completion timestamp unchanged");

  console.log("STARTING RETURN JOURNEY");

  const returnBoardings = await Promise.all([
    board(passenger.token, {
      stopId: destination.id,
      lat: destination.lat,
      lng: destination.lng
    }),
    board(passenger2.token, {
      stopId: destination.id,
      lat: destination.lat,
      lng: destination.lng
    })
  ]);

  console.log("Return boarding responses:", returnBoardings);

  assert.deepEqual(
    returnBoardings.map(r => r.status),
    [201,201]
  );

  console.log("PASS: Both passengers boarded return shuttle");

  const returnTripResult = await pool.query(`
    SELECT id,origin_stop_id,destination_stop_id
    FROM dbo.trips
    WHERE shuttle_id=1 AND ended_at IS NULL
  `);

  assert.equal(returnTripResult.rowCount,1);

  const returnTrip = returnTripResult.rows[0];

  assert.notEqual(returnTrip.id,tripId);
  assert.equal(Number(returnTrip.origin_stop_id),2);
  assert.equal(Number(returnTrip.destination_stop_id),1);

  console.log("PASS: New return trip created");
  console.log("PASS: Return direction correctly reversed");

  const returnVisitResult = await pool.query(`
    SELECT id,trip_id,stop_id,ready_at,
           driver_confirmed_at,departed_at
    FROM dbo.shuttle_stop_visits
    WHERE shuttle_id=1 AND completed_at IS NULL
  `);

  assert.equal(returnVisitResult.rowCount,1);

  const returnVisit = returnVisitResult.rows[0];

  assert.equal(Number(returnVisit.trip_id),Number(returnTrip.id));
  assert.equal(Number(returnVisit.stop_id),2);
  assert.equal(returnVisit.ready_at,null);
  assert.equal(returnVisit.driver_confirmed_at,null);
  assert.equal(returnVisit.departed_at,null);

  console.log("PASS: Stop visit linked to return trip");

  const premature = await post(
    "/api/driver/confirm-departure",
    driver.token,
    {}
  );

  assert.equal(premature.status,409);

  console.log("PASS: Premature return departure blocked");

  await pool.query(`
    UPDATE dbo.shuttle_stop_visits
    SET arrived_at=DATEADD(minute,-16,SYSUTCDATETIME())
    WHERE id=@p1
  `,[returnVisit.id]);

  const returnConfirmation = await post(
    "/api/driver/confirm-departure",
    driver.token,
    {}
  );

  assert.equal(returnConfirmation.status,200);

  console.log("PASS: Return departure confirmed");

  await new Promise(resolve => setTimeout(resolve,8000));

  const returnNow = Date.now();
  const returnClient = await pool.connect();

  try {
    await returnClient.query("BEGIN");

    const returnDeparture = await recordVerifiedDeparture(
      returnClient,
      {
        visitId:returnVisit.id,
        previousGps:{
          lat:destination.lat+0.005,
          lng:destination.lng,
          accuracy:5,
          updatedAt:new Date(returnNow-6000).toISOString()
        },
        currentGps:{
          lat:destination.lat+0.006,
          lng:destination.lng,
          accuracy:5,
          updatedAt:new Date(returnNow).toISOString()
        },
        stop:destination
      }
    );

    assert.equal(returnDeparture.updated,true);

    await returnClient.query(`
      UPDATE dbo.shuttle_stop_visits
      SET completed_at=departed_at
      WHERE id=@p1
    `,[returnVisit.id]);

    console.log("PASS: Return GPS departure verified");

    await new Promise(resolve => setTimeout(resolve,10000));

    for (const offset of [8000,1000]) {
      await returnClient.query(`
        INSERT INTO dbo.locations
        (user_id,lat,lng,accuracy,created_at)
        VALUES(@p1,@p2,@p3,5,@p4)
      `,[
        driver.id,
        stop.lat,
        stop.lng,
        new Date(Date.now()-offset)
      ]);
    }

    const returnArrival = await processStopArrival(
      returnClient,1
    );

    assert.equal(returnArrival.arrived,true);
    assert.equal(Number(returnArrival.stopId),1);

    assert.equal(
      Number(returnArrival.visit.visit.trip_id),
      Number(returnTrip.id)
    );

    await returnClient.query("COMMIT");

    console.log("PASS: Return arrival at Sandton confirmed");

  } catch(error) {
    await returnClient.query("ROLLBACK");
    throw error;
  } finally {
    await returnClient.release();
  }

  const returnExits = await Promise.all([
    post("/api/passenger/exit",passenger.token,{
      ...gps,timestamp:Date.now()
    }),
    post("/api/passenger/exit",passenger2.token,{
      ...gps,timestamp:Date.now()
    })
  ]);

  assert.deepEqual(
    returnExits.map(r => r.status),
    [200,200]
  );

  console.log("PASS: Both return passengers exited");

  const history = await pool.query(`
    SELECT id,origin_stop_id,destination_stop_id,ended_at
    FROM dbo.trips
    WHERE shuttle_id=1
    ORDER BY id
  `);

  assert.equal(history.rowCount,2);
  assert.ok(history.rows.every(t => t.ended_at));

  assert.equal(
    new Date(history.rows[0].ended_at).getTime(),
    completedAt
  );

  const activeBoardings = await pool.query(`
    SELECT COUNT(*) AS count
    FROM dbo.passenger_boardings
    WHERE exited_at IS NULL
  `);

  assert.equal(activeBoardings.rows[0].count,0);

  console.log("PASS: Both trips completed independently");
  console.log("PASS: Original trip completion preserved");
  console.log("PASS: No passengers remain onboard");
  console.log("COMPLETE RETURN JOURNEY PASSED");

} finally {
  try {
    if (server) {
      await new Promise(resolve => server.close(resolve));
    }

    if (fixturesStarted) {
      await pool.query(`
        SET XACT_ABORT ON;
        BEGIN TRANSACTION;

        DELETE FROM dbo.passenger_boardings;
        DELETE FROM dbo.shuttle_stop_visits;
        DELETE FROM dbo.trips;
        DELETE FROM dbo.locations;
        DELETE FROM dbo.sessions;

        UPDATE dbo.shuttles
        SET driver_id=NULL,status='At Stop'
        WHERE id=1;

        DELETE FROM dbo.users;

        COMMIT TRANSACTION;
      `);

      console.log("PASS: Temporary test records removed");
    }
  } finally {
    await pool.end();
  }
}
