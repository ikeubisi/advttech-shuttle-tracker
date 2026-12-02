import assert from "node:assert/strict";
import { pool } from "../src/database/mssql-adapter.js";

try {
  const result = await pool.query(`
    SELECT
      DB_NAME() AS database_name,
      SYSTEM_USER AS login_name,
      IS_ROLEMEMBER('advttech_runtime') AS runtime_role,
      IS_ROLEMEMBER('db_owner') AS database_owner
  `);

  const info = result.rows[0];

  console.log(info);

  assert.equal(info.database_name, "ADvTECH_Shuttle_API_Test");
  assert.equal(info.login_name, "advttech_app");
  assert.equal(info.runtime_role, 1);
  assert.equal(info.database_owner, 0);

  console.log("PASS: Correct isolated testing database");
  console.log("PASS: Restricted application login");
  console.log("PASS: Runtime permissions verified");
  console.log("PASS: Application is not database owner");

  const counts = await pool.query(`
    SELECT
      (SELECT COUNT(*) FROM dbo.users) AS users,
      (SELECT COUNT(*) FROM dbo.routes) AS routes,
      (SELECT COUNT(*) FROM dbo.stops) AS stops,
      (SELECT COUNT(*) FROM dbo.shuttles) AS shuttles,
      (SELECT COUNT(*) FROM dbo.trips) AS trips,
      (SELECT COUNT(*) FROM dbo.passenger_boardings) AS boardings
  `);

  console.table(counts.rows);

  assert.equal(counts.rows[0].users, 0);
  assert.equal(counts.rows[0].trips, 0);
  assert.equal(counts.rows[0].boardings, 0);

  console.log("PASS: Clean API testing database");
} finally {
  await pool.end();
}
