import { getMapJourney } from "../services/map-journey.js";
export function registerOverviewRoutes(
  app,
  { auth, wrap, pool, getBoardingOverview },
) {
  app.get(
    "/api/overview",
    auth,
    wrap(async (req, res) => {
      const [route, stops, departures, status, location] = await Promise.all([
        pool.query("SELECT TOP (1) * FROM routes ORDER BY id"),
        pool.query("SELECT * FROM stops ORDER BY stop_order"),
        pool.query("SELECT * FROM departures ORDER BY departure_time"),
        pool.query("SELECT status FROM shuttle_state WHERE id=1"),
        pool.query(
          `SELECT TOP (1) l.lat, l.lng, l.accuracy, l.created_at AS "updatedAt"
FROM locations l
JOIN shuttles s ON s.driver_id = l.user_id
WHERE s.id = (
  SELECT TOP (1) id FROM shuttles ORDER BY id
)
ORDER BY l.created_at DESC, l.id DESC
`,
        ),
      ]);
      const gps = location.rows[0] || null;
      const mapJourney = await getMapJourney(pool);
      res.json({
        route: route.rows[0] || null,
        stops: stops.rows,
        departures: departures.rows,
        status: status.rows[0]?.status || "At Stop",
        location:
          gps && Date.now() - new Date(gps.updatedAt).getTime() < 90000
            ? gps
            : null,
        lastGps: gps,
        ...mapJourney,
        ...(await getBoardingOverview(req.user)),
      });
    }),
  );
}
