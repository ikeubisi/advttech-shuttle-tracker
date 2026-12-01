export async function linkTripToActiveVisit(
  client,
  { shuttleId, stopId, tripId },
) {
  const shuttle = Number(shuttleId);
  const stop = Number(stopId);
  const trip = Number(tripId);

  if (
    !Number.isSafeInteger(shuttle) ||
    shuttle <= 0 ||
    !Number.isSafeInteger(stop) ||
    stop <= 0 ||
    !Number.isSafeInteger(trip) ||
    trip <= 0
  ) {
    throw new Error("Invalid trip-to-visit information");
  }

  const result = await client.query(
    `UPDATE shuttle_stop_visits
     SET trip_id=@p3
     OUTPUT INSERTED.id, INSERTED.shuttle_id, INSERTED.stop_id, INSERTED.trip_id
     WHERE shuttle_id=@p1
       AND stop_id=@p2
       AND completed_at IS NULL
       AND departed_at IS NULL
       AND (
         trip_id IS NULL
         OR trip_id=@p3
         OR EXISTS (
           SELECT 1
           FROM trips previous_trip
           WHERE previous_trip.id=shuttle_stop_visits.trip_id
             AND previous_trip.ended_at IS NOT NULL
             AND previous_trip.destination_stop_id=@p2
             AND previous_trip.shuttle_id=@p1
         )
       )`,
    [shuttle, stop, trip],
  );

  if (!result.rowCount) {
    return {
      linked: false,
      reason: "No compatible active stop visit",
    };
  }

  return {
    linked: true,
    visit: result.rows[0],
  };
}
