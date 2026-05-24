import { Pool, PoolClient, PoolConfig } from "pg";
import { env } from "../config/env";

const poolConfig: PoolConfig = {
    connectionString: env.DATABASE_URL,
    max: env.DB_POOL_MAX,
    idleTimeoutMillis: env.DB_POOL_IDLE_TIMEOUT_MS,
    connectionTimeoutMillis: env.DB_POOL_CONNECTION_TIMEOUT_MS,
};

let pool: Pool | null = null;

export function getPool(): Pool {
    if (!pool) {
        pool = new Pool(poolConfig);

        pool.on("error", (err) => {
            console.error({
                msg: "pg pool idle client error",
                err: err.message,
            });
        });
    }
    return pool;
}

export async function checkConnection(): Promise<void> {
    const client = await getPool().connect();
    try {
        await client.query("SELECT 1");
    } finally {
        client.release();
    }
}

export async function closePool(): Promise<void> {
    if (pool) {
        await pool.end();
        pool = null;
    }
}

export type { PoolClient };
