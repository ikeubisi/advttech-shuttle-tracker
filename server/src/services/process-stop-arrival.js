import { getAssignedDriverGps } from "./driver-gps.js";
import { confirmStopArrival } from "./stop-arrival.js";
import { startStopVisit } from "./stop-visit.js";
import { checkTripSafety } from "./trip-safety.js";

export async function processStopArrival(client, shuttleId) {
  const shuttleResult = await client.query(
    `SELECT id, route_id
     FROM shuttles WITH (UPDLOCK, HOLDLOCK)
     WHERE id=@p1`,
    [shuttleId],
  );

  const shuttle = shuttleResult.rows[0];

  if (!shuttle) {
    throw new Error("Shuttle not found");
  }

  const activeResult = await client.query(
    `SELECT id, stop_id, arrived_at, departed_at
     FROM shuttle_stop_visits WITH (UPDLOCK, HOLDLOCK)
     WHERE shuttle_id=@p1 AND completed_at IS NULL`,
    [shuttle.id],
  );

  if (activeResult.rows.length) {
    return {
      arrived: false,
      reason: "Existing stop visit must be completed first",
      visit: activeResult.rows[0],
    };
  }

  const safety = await checkTripSafety(client, shuttle.id);

  if (!safety.safe) {
    return {
      arrived: false,
      reason: safety.reason,
      requiresReview: true,
    };
  }

  const { previousGps, currentGps } = await getAssignedDriverGps(
    client,
    shuttle.id,
  );

  if (!previousGps || !currentGps) {
    return {
      arrived: false,
      reason: "Two driver GPS readings required",
    };
  }

  const stopsResult = await client.query(
    `SELECT id, route_id, lat, lng
     FROM stops
     WHERE route_id=@p1
     ORDER BY stop_order`,
    [shuttle.route_id],
  );

  const lastVisitResult = await client.query(
    `SELECT TOP (1) stop_id, departed_at, completed_at
     FROM shuttle_stop_visits
     WHERE shuttle_id=@p1
       AND completed_at IS NOT NULL
     ORDER BY completed_at DESC, id DESC`,
    [shuttle.id],
  );

  const lastVisit = lastVisitResult.rows[0];
  const lastCompletedStopId = lastVisit?.stop_id;
  const activeTrip = safety.trips?.[0] ?? null;

  if (lastVisit) {
    const departedAt = new Date(lastVisit.departed_at).getTime();
    const previousTime = new Date(previousGps.updatedAt).getTime();
    const currentTime = new Date(currentGps.updatedAt).getTime();

    if (
      !lastVisit.departed_at ||
      !Number.isFinite(departedAt) ||
      !Number.isFinite(previousTime) ||
      !Number.isFinite(currentTime) ||
      previousTime <= departedAt ||
      currentTime <= departedAt
    ) {
      return {
        arrived: false,
        reason: "Arrival requires two GPS readings after previous departure",
      };
    }
  }

  for (const stop of stopsResult.rows) {
    if (
      lastCompletedStopId != null &&
      Number(stop.id) === Number(lastCompletedStopId)
    ) {
      continue;
    }

    if (
      activeTrip &&
      Number(stop.id) !== Number(activeTrip.destination_stop_id)
    ) {
      continue;
    }

    const confirmation = confirmStopArrival({
      previousGps,
      currentGps,
      stop,
    });

    if (!confirmation.confirmed) continue;

    const visit = await startStopVisit(client, {
      shuttleId: shuttle.id,
      stopId: stop.id,
      arrivedAt: confirmation.arrivedAt,
      tripId: activeTrip?.id ?? null,
    });

    return {
      arrived: true,
      stopId: stop.id,
      visit,
      reason: "GPS-confirmed stop arrival",
    };
  }

  return {
    arrived: false,
    reason: "Shuttle has not arrived at a route stop",
  };
}
