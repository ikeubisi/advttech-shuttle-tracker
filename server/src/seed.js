import { pool } from "./database/mssql-adapter.js";
import bcrypt from "bcryptjs";
import "dotenv/config";

const username = String(
    process.env.SEED_ADMIN_USERNAME || ""
).trim().toLowerCase();

const password = process.env.SEED_ADMIN_PASSWORD;

if (
    !username ||
    username.length > 320 ||
    !password ||
    password.length < 12 ||
    Buffer.byteLength(password, "utf8") > 72 ||
    password.toLowerCase() === "replace_with_a_strong_password"
) {
    throw new Error(
        "Provide a valid admin username and a unique strong password"
    );
}

try {
    const hash = await bcrypt.hash(password, 12);

    await pool.query(`
        INSERT INTO dbo.users
            (email, name, password_hash, role)
        SELECT @p1, @p2, @p3, @p4
        WHERE NOT EXISTS (
            SELECT 1 FROM dbo.users WITH (UPDLOCK, HOLDLOCK)
            WHERE email = @p1
        )
    `, [
        username,
        "Shuttle Administrator",
        hash,
        "admin"
    ]);

    console.log("Admin account created if not already present");

} finally {
    await pool.end();
}
