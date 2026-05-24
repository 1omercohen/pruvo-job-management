import { Pool } from "pg";
import type { Job, JobStatus, CreateJobInput } from "../types/job.types";
import { env } from "../config/env";

function rowToJob(row: Record<string, unknown>): Job {
    return {
        id: row["id"] as string,
        idempotencyKey: row["idempotency_key"] as string | null,
        type: row["type"] as string,
        status: row["status"] as JobStatus,
        payload: row["payload"] as Record<string, unknown>,
        result: row["result"] as Record<string, unknown> | null,
        errorMessage: row["error_message"] as string | null,
        retryCount: row["retry_count"] as number,
        maxRetries: row["max_retries"] as number,
        nextRetryAt: row["next_retry_at"]
            ? new Date(row["next_retry_at"] as string)
            : null,
        processingStartedAt: row["processing_started_at"]
            ? new Date(row["processing_started_at"] as string)
            : null,
        createdAt: new Date(row["created_at"] as string),
        updatedAt: new Date(row["updated_at"] as string),
    };
}

export class JobRepository {
    constructor(private readonly pool: Pool) {}

    async findById(id: string): Promise<Job | null> {
        const result = await this.pool.query(
            `SELECT * FROM jobs WHERE id = $1`,
            [id],
        );
        return result.rows.length > 0 ? rowToJob(result.rows[0]) : null;
    }

    async create(input: CreateJobInput): Promise<{ job: Job; isNew: boolean }> {
        const maxRetries = input.maxRetries ?? env.DEFAULT_MAX_RETRIES;

        if (!input.idempotencyKey) {
            const result = await this.pool.query(
                `INSERT INTO jobs (type, payload, max_retries)
                 VALUES ($1, $2, $3)
                 RETURNING *`,
                [input.type, JSON.stringify(input.payload), maxRetries],
            );
            const job = rowToJob(result.rows[0]);
            await this.notifyJobCreated(job.id);
            return { job, isNew: true };
        }

        const result = await this.pool.query(
            `WITH ins AS (
               INSERT INTO jobs (type, payload, idempotency_key, max_retries)
               VALUES ($1, $2, $3, $4)
               ON CONFLICT (idempotency_key) DO NOTHING
               RETURNING *
             )
             SELECT *, true  AS is_new FROM ins
             UNION ALL
             SELECT *, false AS is_new FROM jobs
             WHERE idempotency_key = $3
               AND NOT EXISTS (SELECT 1 FROM ins)
             LIMIT 1`,
            [
                input.type,
                JSON.stringify(input.payload),
                input.idempotencyKey,
                maxRetries,
            ],
        );

        const row = result.rows[0] as Record<string, unknown>;
        const isNew = row["is_new"] as boolean;
        const job = rowToJob(row);
        if (isNew) await this.notifyJobCreated(job.id);
        return { job, isNew };
    }

    private async notifyJobCreated(jobId: string): Promise<void> {
        await this.pool.query("SELECT pg_notify('job_created', $1)", [jobId]);
    }

    async pollNext(): Promise<Job | null> {
        const client = await this.pool.connect();
        try {
            await client.query("BEGIN");

            const selectResult = await client.query(
                `SELECT * FROM jobs
         WHERE status = 'pending'
           AND (next_retry_at IS NULL OR next_retry_at <= NOW())
         ORDER BY next_retry_at ASC NULLS FIRST, created_at ASC
         LIMIT 1
         FOR UPDATE SKIP LOCKED`,
            );

            if (selectResult.rows.length === 0) {
                await client.query("ROLLBACK");
                return null;
            }

            const job = rowToJob(selectResult.rows[0]);

            await client.query(
                `UPDATE jobs
         SET status = 'processing',
             processing_started_at = NOW()
         WHERE id = $1`,
                [job.id],
            );

            await client.query("COMMIT");
            return {
                ...job,
                status: "processing",
                processingStartedAt: new Date(),
            };
        } catch (err) {
            await client.query("ROLLBACK");
            throw err;
        } finally {
            client.release();
        }
    }

    async markCompleted(
        id: string,
        result: Record<string, unknown>,
    ): Promise<void> {
        await this.pool.query(
            `UPDATE jobs
       SET status = 'completed',
           result = $2
       WHERE id = $1`,
            [id, JSON.stringify(result)],
        );
    }

    async markFailed(id: string, errorMessage: string): Promise<void> {
        await this.pool.query(
            `UPDATE jobs
       SET status = 'failed',
           error_message = $2
       WHERE id = $1`,
            [id, errorMessage],
        );
    }

    async scheduleRetry(
        id: string,
        retryCount: number,
        errorMessage: string,
        baseDelaySeconds: number,
    ): Promise<void> {
        const delaySeconds = Math.pow(baseDelaySeconds, retryCount + 1);
        await this.pool.query(
            `UPDATE jobs
       SET status = 'pending',
           retry_count = $2,
           error_message = $3,
           next_retry_at = NOW() + ($4 * INTERVAL '1 second'),
           processing_started_at = NULL
       WHERE id = $1`,
            [id, retryCount + 1, errorMessage, delaySeconds],
        );
    }

    async recoverStuckJobs(timeoutMinutes: number): Promise<number> {
        const result = await this.pool.query(
            `WITH stuck AS (
         SELECT id, retry_count, max_retries FROM jobs
         WHERE status = 'processing'
           AND processing_started_at < NOW() - ($1 * INTERVAL '1 minute')
       ),
       recovered AS (
         UPDATE jobs
         SET status = 'pending',
             retry_count = jobs.retry_count + 1,
             error_message = 'Recovered: worker crash or timeout',
             processing_started_at = NULL,
             next_retry_at = NOW() + '10 seconds'::INTERVAL
         FROM stuck
         WHERE jobs.id = stuck.id
           AND stuck.retry_count < stuck.max_retries
         RETURNING jobs.id
       ),
       exhausted AS (
         UPDATE jobs
         SET status = 'failed',
             error_message = 'Failed: exceeded max retries after crash recovery'
         FROM stuck
         WHERE jobs.id = stuck.id
           AND stuck.retry_count >= stuck.max_retries
         RETURNING jobs.id
       )
       SELECT
         (SELECT COUNT(*) FROM recovered) AS recovered_count,
         (SELECT COUNT(*) FROM exhausted) AS exhausted_count`,
            [timeoutMinutes],
        );

        const row = result.rows[0];
        return Number(row["recovered_count"]) + Number(row["exhausted_count"]);
    }

    async getQueueDepth(): Promise<number> {
        const result = await this.pool.query(
            `SELECT COUNT(*) AS depth FROM jobs
       WHERE status = 'pending'
         AND (next_retry_at IS NULL OR next_retry_at <= NOW())`,
        );
        return Number(result.rows[0]["depth"]);
    }
}
