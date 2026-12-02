import assert from "node:assert/strict";
import { pool } from "../src/database/db.js";

let first;
let second;
let pending;

try {
    const db = await pool.query("SELECT DB_NAME() AS name");

    assert.equal(db.rows[0].name, "ADvTECH_Shuttle_Azure");

    first = await pool.connect();
    second = await pool.connect();

    await first.query("BEGIN");
    await second.query("BEGIN");

    const lockSql = `
        SELECT id
        FROM dbo.shuttles WITH (UPDLOCK,HOLDLOCK)
        WHERE id=1
    `;

    const locked = await first.query(lockSql);

    assert.equal(locked.rowCount, 1);

    console.log("PASS: First transaction acquired shuttle lock");

    let secondFinished = false;

    pending = second.query(lockSql).then(
        result => {
            secondFinished = true;
            return { result };
        },
        error => {
            secondFinished = true;
            return { error };
        }
    );

    await new Promise(resolve => setTimeout(resolve, 1500));

    assert.equal(secondFinished, false);

    console.log("PASS: Second transaction waits for shuttle lock");

    await first.query("ROLLBACK");

    console.log("PASS: First transaction released shuttle lock");

    const outcome = await pending;

    if (outcome.error) throw outcome.error;

    assert.equal(outcome.result.rowCount, 1);

    console.log("PASS: Second transaction acquired released lock");

    await second.query("ROLLBACK");

    const indexes = await pool.query(`
        SELECT name, is_unique, has_filter,
               filter_definition, is_disabled
        FROM sys.indexes
        WHERE object_id=OBJECT_ID('dbo.passenger_boardings')
          AND name='UX_active_passenger_boarding'
    `);

    assert.equal(indexes.rowCount, 1);
    assert.ok(indexes.rows[0].is_unique);
    assert.ok(indexes.rows[0].has_filter);
    assert.equal(Boolean(indexes.rows[0].is_disabled), false);

    console.table(indexes.rows);

    console.log("PASS: Active boarding unique index enabled");
    console.log("ALL SQL CONCURRENCY LOCK TESTS PASSED");

} catch(error) {
    console.error(error);
    process.exitCode = 1;
} finally {
    try {
        if(first) await first.release();
    } finally {
        try {
            if(pending) await pending;
            if(second) await second.release();
        } finally {
            await pool.end();
        }
    }
}
