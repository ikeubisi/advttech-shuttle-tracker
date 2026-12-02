export async function getMapJourney(pool) {
  const result = await pool.query(`
    SELECT TOP (1)
      v.id AS journeyId,
      v.stop_id AS originStopId,
      v.departed_at AS departedAt,
      s.driver_id AS driverId,
      o.name AS originName,
      d.id AS destinationStopId,
      d.name AS destinationName
    FROM dbo.shuttle_stop_visits v
    JOIN dbo.shuttles s ON s.id = v.shuttle_id
    JOIN dbo.stops o ON o.id = v.stop_id
    JOIN dbo.stops d
      ON d.route_id = o.route_id
      AND d.id <> o.id
    WHERE v.shuttle_id = (
      SELECT TOP (1) id FROM dbo.shuttles ORDER BY id
    )
    AND v.departed_at IS NOT NULL
    AND NOT EXISTS (
      SELECT 1
      FROM dbo.shuttle_stop_visits a
      WHERE a.shuttle_id = v.shuttle_id
      AND a.arrived_at > v.departed_at
    )
    ORDER BY v.departed_at DESC, v.id DESC
  `);

  const journey = result.rows[0];

  if (!journey) {
    return { journey: null, trail: [] };
  }

  const hour = Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Africa/Johannesburg",
      hour: "2-digit",
      hourCycle: "h23"
    }).format(new Date(journey.departedAt))
  );

  const morning = hour < 12;
  const toOffice = Number(journey.destinationStopId) === 2;

  const color = morning === toOffice
    ? "#dc2626"
    : "#2563eb";

  const history = await pool.query(`
    SELECT TOP (2000)
      lat, lng, accuracy,
      created_at AS updatedAt
    FROM dbo.locations
    WHERE user_id = @p1
      AND created_at >= @p2
    ORDER BY created_at DESC, id DESC
  `, [
    journey.driverId,
    journey.departedAt
  ]);

  return {
    journey: {
      id: journey.journeyId,
      origin: journey.originName,
      destination: journey.destinationName,
      period: morning ? "Morning" : "Afternoon",
      color,
      departedAt: journey.departedAt
    },
    trail: history.rows
  };
}
