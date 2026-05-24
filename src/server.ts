import { Pool } from "pg";
import { env } from "./config/env";
import { getPool, closePool } from "./db/client";
import { logger } from "./observability/logger";
import { JobRepository } from "./repositories/job.repository";
import { PgQueue } from "./queue/pg-queue";
import { ProcessorRegistry } from "./processors/registry";
import { WebhookProcessor } from "./processors/webhook.processor";
import { JobService } from "./services/job.service";
import { JobsController } from "./api/controllers/jobs.controller";
import { WorkerPool } from "./workers/worker-pool";
import { buildApp } from "./app";
import { JOB_TYPES } from "./utils/constants";

async function verifySchema(pool: Pool): Promise<void> {
    const { rows } = await pool.query(`
    SELECT EXISTS (
      SELECT FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = 'jobs'
    ) AS exists
  `);
    if (!(rows[0] as { exists: boolean }).exists) {
        throw new Error(
            'Database schema not found. Run "npm run migrate" before starting the server.',
        );
    }
}

async function main(): Promise<void> {
    logger.info({ msg: "starting pruvo job service", env: env.NODE_ENV });

    const pool = getPool();

    await verifySchema(pool);
    logger.info({ msg: "schema verified" });

    const repository = new JobRepository(pool);
    const queue = new PgQueue(repository);

    const processorRegistry = new ProcessorRegistry();
    processorRegistry.register(JOB_TYPES.WEBHOOK, new WebhookProcessor());

    const jobService = new JobService(repository, processorRegistry);
    const controller = new JobsController(jobService);

    const workerPool = new WorkerPool(
        queue,
        repository,
        processorRegistry,
        logger,
    );
    await workerPool.start();

    const app = buildApp(controller, repository, workerPool);

    await app.listen({ port: env.PORT, host: "0.0.0.0" });
    logger.info({ msg: "server listening", port: env.PORT });

    async function shutdown(signal: string): Promise<void> {
        logger.info({ msg: "shutdown signal received", signal });
        await app.close();
        await workerPool.stop();
        await closePool();
        logger.info({ msg: "shutdown complete" });
        process.exit(0);
    }

    process.on("SIGTERM", () => void shutdown("SIGTERM"));
    process.on("SIGINT", () => void shutdown("SIGINT"));

    process.on("uncaughtException", (err) => {
        logger.fatal({
            msg: "uncaught exception — exiting",
            err: err.message,
            stack: err.stack,
        });
        process.exit(1);
    });

    process.on("unhandledRejection", (reason) => {
        logger.fatal({
            msg: "unhandled rejection — exiting",
            reason: String(reason),
        });
        process.exit(1);
    });
}

main().catch((err) => {
    logger.error({
        msg: "startup failed",
        err: err instanceof Error ? err.message : String(err),
    });
    process.exit(1);
});
