import { completeTripAtDestination } from "../services/trip-completion.js";
import { Router } from "express";
import { pool } from "../database/db.js";
import { verifyGps, validCoordinates, verifyPassengerStop } from "../services/boarding-gps.js";
import { linkTripToActiveVisit } from "../services/link-trip-to-visit.js";

export const boardingRouter = Router();

function asyncHandler(handler) {
  return (req, res, next) => {
    Promise.resolve()
      .then(() => handler(req, res, next))
      .catch(next);
  };
}

function passengerOnly(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: "Please sign in" });
  }

  if (req.user.role !== "passenger") {
    return res.status(403).json({ error: "Passenger access only" });
  }

  next();
}

function gpsInput(body) {
  const { lat, lng, accuracy, timestamp } = body || {};

  if (
    !validCoordinates(lat, lng) ||
    typeof accuracy !== "number" ||
    !Number.isFinite(accuracy) ||
    typeof timestamp !== "number" ||
    !Number.isFinite(timestamp)
  ) {
    return null;
  }

  return { lat, lng, accuracy, timestamp };
}

async function latestShuttleGps(client, driverId) {
  const result = await client.query(
    `
    SELECT TOP (1) lat, lng, accuracy, created_at AS "updatedAt"
    FROM locations
    WHERE user_id = @p1
    ORDER BY created_at DESC, id DESC
  `,
    [driverId],
  );

  const gps = result.rows[0];

  return gps
    ? {
        lat: Number(gps.lat),
        lng: Number(gps.lng),
        accuracy: gps.accuracy === null ? null : Number(gps.accuracy),
        updatedAt: gps.updatedAt,
      }
    : null;
}

async function stopById(client, stopId) {
  const result = await client.query(
    "SELECT id, route_id, lat, lng, stop_order FROM stops WHERE id=@p1",
    [stopId],
  );

  const stop = result.rows[0];

  return stop
    ? {
        ...stop,
        lat: Number(stop.lat),
        lng: Number(stop.lng),
      }
    : null;
}

boardingRouter.post("/board", passengerOnly, asyncHandler(async (req, res, next) => {
  const passenger = gpsInput(req.body);
  const stopId = Number(req.body?.stopId);

  if (!passenger || !Number.isSafeInteger(stopId) || stopId <= 0) {
    return res.status(400).json({ error: "Invalid boarding request" });
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const shuttleResult = await client.query(
      `
      SELECT TOP (1) id, route_id, driver_id, status
      FROM shuttles WITH (UPDLOCK, HOLDLOCK)
      WHERE route_id = (
        SELECT route_id FROM stops WHERE id=@p1
      )
      ORDER BY id
    `,
      [stopId],
    );

    const shuttle = shuttleResult.rows[0];

    if (!shuttle || !shuttle.driver_id) {
      await client.query("ROLLBACK");
      return res.status(409).json({ error: "No assigned shuttle available" });
    }

    if (shuttle.status === "Out of Service") {
      await client.query("ROLLBACK");
      return res.status(409).json({ error: "Shuttle is out of service" });
    }

    const stop = await stopById(client, stopId);
    const shuttleGps = await latestShuttleGps(client, shuttle.driver_id);

    if (!stop || !shuttleGps) {
      await client.query("ROLLBACK");
      return res.status(409).json({ error: "Stop or shuttle GPS unavailable" });
    }

    const verification = verifyGps({
      passenger,
      shuttle: shuttleGps,
      stop,
    });

    if (!verification.ok) {
      await client.query("ROLLBACK");
      return res.status(409).json({ error: verification.error });
    }

    await client.query(`
      SELECT id FROM dbo.users WITH (UPDLOCK, HOLDLOCK)
      WHERE id=@p1
    `, [req.user.id]);

const active = await client.query(
      `
      SELECT TOP (1) id FROM passenger_boardings
      WHERE user_id=@p1 AND exited_at IS NULL
    `,
      [req.user.id],
    );

    if (active.rowCount) {
      await client.query("ROLLBACK");
      return res.status(409).json({ error: "You are already onboard" });
    }

    const destinationResult = await client.query(
      `
      SELECT TOP (1) id FROM stops
      WHERE route_id=@p1 AND id<>@p2
      ORDER BY ABS(stop_order - @p3), stop_order
    `,
      [stop.route_id, stop.id, stop.stop_order],
    );

    if (!destinationResult.rowCount) {
      await client.query("ROLLBACK");
      return res.status(409).json({ error: "No destination stop configured" });
    }

    let trip = await client.query(
      `
      SELECT TOP (1) id, origin_stop_id, destination_stop_id
      FROM trips
      WHERE shuttle_id=@p1 AND ended_at IS NULL
      ORDER BY started_at DESC
    `,
      [shuttle.id],
    );

    if (trip.rowCount) {
      if (
        Number(trip.rows[0].origin_stop_id) !== Number(stop.id) ||
        Number(trip.rows[0].destination_stop_id) !==
          Number(destinationResult.rows[0].id)
      ) {
        await client.query("ROLLBACK");
        return res.status(409).json({
          error: "The shuttle has an active trip in another direction",
        });
      }
    } else {
      trip = await client.query(
        `
        INSERT INTO trips(
          shuttle_id,
          driver_id,
          origin_stop_id,
          destination_stop_id,
          started_at
        )
        OUTPUT INSERTED.id, INSERTED.origin_stop_id, INSERTED.destination_stop_id VALUES(@p1,@p2,@p3,@p4,SYSUTCDATETIME())
      `,
        [shuttle.id, shuttle.driver_id, stop.id, destinationResult.rows[0].id],
      );
    }

    const link = await linkTripToActiveVisit(client, {
      shuttleId: shuttle.id,
      stopId: stop.id,
      tripId: trip.rows[0].id,
    });

    if (!link.linked) {
      await client.query("ROLLBACK");
      return res.status(409).json({
        error: "No active stop visit available for boarding",
      });
    }

    const tripKey = `trip-${trip.rows[0].id}`;

    const boarding = await client.query(
      `
      INSERT INTO passenger_boardings(
        user_id, origin_stop_id, destination_stop_id, trip_key
      )
      OUTPUT INSERTED.id, INSERTED.boarded_at AS "boardedAt" VALUES(@p1,@p2,@p3,@p4)
    `,
      [req.user.id, stop.id, destinationResult.rows[0].id, tripKey],
    );

    await client.query(`
      DELETE FROM dbo.passenger_waiting
      WHERE user_id=@p1
    `, [req.user.id]);

await client.query("COMMIT");

    res.status(201).json({
      ok: true,
      message: "Boarding confirmed",
      boarding: boarding.rows[0],
      tripKey,
    });
  } catch (error) {
    await client.query("ROLLBACK");

    const sqlNumber =
      error.number ?? error.originalError?.info?.number;

    if (sqlNumber === 2601 || sqlNumber === 2627) {
      return res.status(409).json({
        error: "Conflicting boarding or trip record. Please retry",
      });
    }

    throw error;
  } finally {
    await client.release();
  }
}));

boardingRouter.post("/exit", passengerOnly, asyncHandler(async (req, res, next) => {
  const passenger = gpsInput(req.body);

  if (!passenger) {
    return res.status(400).json({ error: "Invalid GPS request" });
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    // Identify the shuttle before acquiring row locks.
    const shuttleLookup = await client.query(
      `SELECT DISTINCT t.shuttle_id
       FROM passenger_boardings b
       JOIN trips t ON b.trip_key = CONCAT('trip-', t.id)
       WHERE b.user_id=@p1 AND b.exited_at IS NULL`,
      [req.user.id],
    );

    if (shuttleLookup.rowCount !== 1) {
      await client.query("ROLLBACK");
      return res.status(409).json({
        error:
          shuttleLookup.rowCount === 0
            ? "You are not currently onboard"
            : "Multiple active shuttle boardings require review",
      });
    }

    // Use the same shuttle lock as boarding and trip completion.
    const shuttleLock = await client.query(
      `SELECT id FROM shuttles WITH (UPDLOCK, HOLDLOCK) WHERE id=@p1`,
      [shuttleLookup.rows[0].shuttle_id],
    );

    if (!shuttleLock.rowCount) {
      throw new Error("Boarding shuttle not found");
    }

    const active = await client.query(
      `
      SELECT TOP (1) b.id, b.destination_stop_id, b.trip_key,
             t.shuttle_id, s.driver_id
      FROM passenger_boardings b WITH (UPDLOCK, HOLDLOCK)
      JOIN trips t ON b.trip_key = CONCAT('trip-', t.id)
      JOIN shuttles s ON s.id=t.shuttle_id
      WHERE b.user_id=@p1 AND b.exited_at IS NULL
    `,
      [req.user.id],
    );

    if (!active.rowCount) {
      await client.query("ROLLBACK");
      return res.status(409).json({ error: "You are not currently onboard" });
    }

    const boarding = active.rows[0];

    if (
      Number(boarding.shuttle_id) !==
      Number(shuttleLookup.rows[0].shuttle_id)
    ) {
      await client.query("ROLLBACK");

      return res.status(409).json({
        error: "Boarding changed. Please retry your exit request",
      });
    }

    // Require a verified destination arrival for this exact trip.
    const arrival = await client.query(
      `SELECT TOP (1) v.id
       FROM dbo.shuttle_stop_visits v WITH (UPDLOCK, HOLDLOCK)
       JOIN dbo.trips t ON t.id=v.trip_id
       WHERE v.shuttle_id=@p1
         AND v.stop_id=@p2
         AND CONCAT('trip-',t.id)=@p3
         AND t.shuttle_id=v.shuttle_id
         AND t.destination_stop_id=v.stop_id
         AND t.ended_at IS NULL
         AND v.arrived_at >= t.started_at
         AND v.completed_at IS NULL
         AND v.departed_at IS NULL`,
      [
        boarding.shuttle_id,
        boarding.destination_stop_id,
        boarding.trip_key
      ]
    );

    if (arrival.rowCount !== 1) {
      await client.query("ROLLBACK");
      return res.status(409).json({
        error: "Destination arrival has not been confirmed"
      });
    }

    const stop = await stopById(client, boarding.destination_stop_id);
    const shuttleGps = await latestShuttleGps(client, boarding.driver_id);

    if (!stop || !shuttleGps) {
      await client.query("ROLLBACK");
      return res.status(409).json({ error: "Destination GPS unavailable" });
    }

    const verification = verifyGps({
      passenger,
      shuttle: shuttleGps,
      stop,
    });

    if (!verification.ok) {
      await client.query("ROLLBACK");
      return res.status(409).json({ error: verification.error });
    }

    await client.query(
      `
      UPDATE passenger_boardings
      SET exited_at=SYSUTCDATETIME()
      WHERE id=@p1
    `,
      [boarding.id],
    );

    const remaining = await client.query(
      `
      SELECT COUNT(*) AS count
      FROM passenger_boardings
      WHERE trip_key=@p1 AND exited_at IS NULL
    `,
      [boarding.trip_key],
    );

    // Complete the trip only after the final passenger exits
    // and the shuttle has a recorded arrival at the destination.
    if (Number(remaining.rows[0].count) === 0) {
      const completion = await completeTripAtDestination(
        client,
        boarding.shuttle_id
      );

      if (!completion.completed) {
        await client.query("ROLLBACK");

        return res.status(409).json({
          error: "Trip completion could not be verified. Please retry."
        });
      }
    }

    await client.query("COMMIT");

    res.json({
      ok: true,
      message: "Exit confirmed",
    });
  } catch (error) {
    await client.query("ROLLBACK");

    const sqlNumber =
      error.number ?? error.originalError?.info?.number;

    if (sqlNumber === 2601 || sqlNumber === 2627) {
      return res.status(409).json({
        error: "Conflicting boarding or trip record. Please retry",
      });
    }

    throw error;
  } finally {
    await client.release();
  }
}));


boardingRouter.post("/check-in", passengerOnly, asyncHandler(async (req, res) => {
  const passenger = gpsInput(req.body);
  const stopId = Number(req.body?.stopId);

  if (!passenger || ![1, 2].includes(stopId)) {
    return res.status(400).json({
      error: "Invalid check-in request"
    });
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const stop = await stopById(client, stopId);

    const verification = verifyPassengerStop({
      passenger,
      stop
    });

    if (!verification.ok) {
      await client.query("ROLLBACK");
      return res.status(409).json({
        error: verification.error
      });
    }

    await client.query(`
      SELECT id FROM dbo.users WITH (UPDLOCK, HOLDLOCK)
      WHERE id=@p1
    `, [req.user.id]);

    const onboard = await client.query(`
      SELECT TOP (1) id
      FROM dbo.passenger_boardings
      WHERE user_id=@p1 AND exited_at IS NULL
    `, [req.user.id]);

    if (onboard.rowCount) {
      await client.query("ROLLBACK");
      return res.status(409).json({
        error: "You are already onboard"
      });
    }

    await client.query(`
      DELETE FROM dbo.passenger_waiting
      WHERE user_id=@p1
    `, [req.user.id]);

    await client.query(`
      INSERT INTO dbo.passenger_waiting
        (user_id, stop_id)
      VALUES (@p1, @p2)
    `, [req.user.id, stopId]);

    await client.query("COMMIT");

    res.status(201).json({
      ok: true,
      message: "Check-in successful. You are waiting for the shuttle."
    });

  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    await client.release();
  }
}));
