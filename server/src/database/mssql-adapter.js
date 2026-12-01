import { getSqlPool, closeSqlPool, sql } from "./mssql.js";

async function execute(connection, statement, values = []) {
    const request = new sql.Request(connection);

    values.forEach((value, index) => {
        const name = `p${index + 1}`;

        if (value instanceof Date) {
            request.input(name, sql.DateTime2(3), value);
        } else if (typeof value === "number") {
            if (!Number.isFinite(value)) {
                throw new Error("Invalid numeric SQL parameter");
            }

            if (Number.isSafeInteger(value)) {
                if (value >= -2147483648 && value <= 2147483647) {
                    request.input(name, sql.Int, value);
                } else {
                    request.input(name, sql.BigInt, value);
                }
            } else {
                request.input(name, sql.Float, value);
            }
        } else {
            request.input(name, value);
        }
    });

    const result = await request.query(statement);

    return {
        rows: result.recordset || [],
        rowCount: result.recordset
            ? result.recordset.length
            : (result.rowsAffected || [])
                .reduce((a, b) => a + b, 0)
    };
}

export const pool = {
    async query(statement, values = []) {
        const connection = await getSqlPool();
        return execute(connection, statement, values);
    },

    async connect() {
        const connection = await getSqlPool();

        let transaction = null;
        let state = "idle";
        let released = false;

        const empty = () => ({ rows: [], rowCount: 0 });

        async function rollback() {
            if (transaction && state !== "aborted") {
                try {
                    await transaction.rollback();
                } catch (error) {
                    if (
                        state !== "aborted" &&
                        error.code !== "ENOTBEGUN" &&
                        error.code !== "EABORT"
                    ) {
                        state = "failed";
                        throw error;
                    }
                }
            }

            transaction = null;
            state = "idle";
            return empty();
        }

        return {
            async query(statement, values = []) {
                if (released) {
                    throw new Error("Database client already released");
                }

                const command = statement.trim().toUpperCase();

                if (command === "BEGIN") {
                    if (state !== "idle") {
                        throw new Error("Transaction already active or failed");
                    }

                    const next = new sql.Transaction(connection);

                    next.on("rollback", () => {
                        if (transaction === next) {
                            state = "aborted";
                        }
                    });

                    transaction = next;

                    try {
                        await next.begin(
                            sql.ISOLATION_LEVEL.READ_COMMITTED
                        );

                        state = "active";
                    } catch (error) {
                        transaction = null;
                        state = "idle";
                        throw error;
                    }

                    return empty();
                }

                if (command === "ROLLBACK") {
                    return rollback();
                }

                if (state === "failed" || state === "aborted") {
                    throw new Error(
                        "Transaction failed. Rollback required."
                    );
                }

                if (command === "COMMIT") {
                    if (state !== "active" || !transaction) {
                        throw new Error("No active transaction");
                    }

                    try {
                        await transaction.commit();
                        transaction = null;
                        state = "idle";
                    } catch (error) {
                        if (state !== "aborted") {
                            state = "failed";
                        }
                        throw error;
                    }

                    return empty();
                }

                try {
                    return await execute(
                        transaction || connection,
                        statement,
                        values
                    );
                } catch (error) {
                    if (state === "active") {
                        state = "failed";
                    }

                    throw error;
                }
            },

            async release() {
                if (released) return;

                try {
                    await rollback();
                } finally {
                    released = true;
                }
            }
        };
    },

    async end() {
        await closeSqlPool();
    }
};