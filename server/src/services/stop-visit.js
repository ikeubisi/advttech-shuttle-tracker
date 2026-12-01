export async function startStopVisit(client, { shuttleId, stopId, arrivedAt, tripId = null }) {
  const shuttle = Number(shuttleId);
  const stop = Number(stopId);
  const arrival = new Date(arrivedAt);

  if (
    !Number.isSafeInteger(shuttle) ||
    shuttle <= 0 ||
    !Number.isSafeInteger(stop) ||
    stop <= 0 ||
    !Number.isFinite(arrival.getTime())
  ) {
    throw new Error("Invalid stop visit information");
  }

  // The caller must already have confirmed arrival using
  // fresh GPS readings from the assigned shuttle driver.
  // Lock the shuttle to serialize concurrent arrival updates.
  const locked = await client.query(
    "SELECT id, route_id FROM shuttles WITH (UPDLOCK, HOLDLOCK) WHERE id=@p1",
    [shuttle],
  );

  if (!locked.rowCount) {
    throw new Error("Shuttle not found");
  }

  const stopResult = await client.query(
    "SELECT id FROM stops WHERE id=@p1 AND route_id=@p2",
    [stop, locked.rows[0].route_id],
  );

  if (!stopResult.rowCount) {
    throw new Error("Stop does not belong to shuttle route");
  }

  const existing = await client.query(
    `SELECT TOP (1) *
     FROM shuttle_stop_visits WITH (UPDLOCK, HOLDLOCK)
     WHERE shuttle_id=@p1 AND completed_at IS NULL`,
    [shuttle],
  );

  if (existing.rowCount) {
    return {
      created: false,
      visit: existing.rows[0],
    };
  }

  const inserted = await client.query(
    `INSERT INTO shuttle_stop_visits (
       shuttle_id, stop_id, arrived_at, trip_id
     )
     OUTPUT INSERTED.* VALUES (@p1, @p2, @p3, @p4)`,
    [shuttle, stop, arrival, tripId],
  );

  return {
    created: true,
    visit: inserted.rows[0],
  };
}
