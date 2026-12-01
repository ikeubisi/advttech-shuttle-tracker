import { getSqlPool, sql } from "./mssql.js";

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

        return {
            async query(statement, values = []) {
                const command = statement.trim().toUpperCase();

                if (command === "BEGIN") {
                    if (transaction) {
                        throw new Error("Transaction already active");
                    }

                    const next = new sql.Transaction(connection);
                    await next.begin(sql.ISOLATION_LEVEL.READ_COMMITTED);
                    transaction = next;
                    return { rows: [], rowCount: 0 };
                }

                if (command === "COMMIT") {
                    if (!transaction) {
                        throw new Error("No active transaction");
                    }

                    await transaction.commit();
                    transaction = null;
                    return { rows: [], rowCount: 0 };
                }

                if (command === "ROLLBACK") {
                    if (transaction) {
                        try {
                            await transaction.rollback();
                        } finally {
                            transaction = null;
                        }
                    }

                    return { rows: [], rowCount: 0 };
                }

                return execute(
                    transaction || connection,
                    statement,
                    values
                );
            },

            async release() {
                if (transaction) {
                    try {
                        await transaction.rollback();
                    } finally {
                        transaction = null;
                    }
                }
            }
        };
    },

    async end() {
        const connection = await getSqlPool();
        await connection.close();
    }
};
