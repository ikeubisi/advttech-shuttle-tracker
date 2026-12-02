import assert from "node:assert/strict";
import { pool } from "../src/database/mssql-adapter.js";

let client;

try {
    const result = await pool.query(
        "SELECT @p1 AS testValue", [123]
    );

    assert.equal(result.rows[0].testValue, 123);
    console.log("PASS: Parameterized queries");

    client = await pool.connect();

    await client.query("BEGIN");

    const original = await client.query(
        "SELECT status FROM dbo.shuttle_state WHERE id = 1"
    );

    const originalStatus = original.rows[0].status;
    const testStatus = "Adapter Test";

    await client.query(
        "UPDATE dbo.shuttle_state SET status = @p1 WHERE id = 1",
        [testStatus]
    );

    const changed = await client.query(
        "SELECT status FROM dbo.shuttle_state WHERE id = 1"
    );

    assert.equal(changed.rows[0].status, testStatus);
    console.log("PASS: Transaction queries");

    await client.query("ROLLBACK");

    const restored = await pool.query(
        "SELECT status FROM dbo.shuttle_state WHERE id = 1"
    );

    assert.equal(restored.rows[0].status, originalStatus);
    console.log("PASS: Rollback restored original data");

    await client.query("BEGIN");

    await client.query("SELECT 1 AS testValue");

    await client.query("COMMIT");

    console.log("PASS: Transaction commit");
    console.log("ALL ADAPTER TESTS PASSED");

} catch (error) {
    console.error("TEST FAILED:", error.message);
    process.exitCode = 1;
} finally {
    try {
        if (client) await client.release();
    } finally {
        await pool.end();
    }
}
