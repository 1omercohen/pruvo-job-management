import { JobWorker } from "./job-worker";
import { JobNotificationBus } from "../queue/notification-bus";
import type { PgQueue } from "../queue/pg-queue";
import type { JobRepository } from "../repositories/job.repository";
import type { ProcessorRegistry } from "../processors/registry";
import type { Logger } from "../observability/logger";
import { env } from "../config/env";

export class WorkerPool {
    private workers: JobWorker[] = [];
    private sweepInterval: NodeJS.Timeout | null = null;
    private readonly notificationBus = new JobNotificationBus();

    constructor(
        private readonly queue: PgQueue,
        private readonly repository: JobRepository,
        private readonly processorRegistry: ProcessorRegistry,
        private readonly log: Logger,
    ) {}

    async start(): Promise<void> {
        await this.runRecoverySweep();

        await this.notificationBus.connect();

        for (let i = 0; i < env.WORKER_CONCURRENCY; i++) {
            const worker = new JobWorker(
                `worker-${i}`,
                this.queue,
                this.repository,
                this.processorRegistry,
                this.log,
                this.notificationBus,
            );
            this.workers.push(worker);
            worker.start();
        }

        this.log.info({
            msg: "worker pool started",
            concurrency: env.WORKER_CONCURRENCY,
        });

        this.sweepInterval = setInterval(
            () => void this.runRecoverySweep(),
            env.RECOVERY_SWEEP_INTERVAL_MS,
        );
    }

    async stop(): Promise<void> {
        this.log.info({
            msg: "worker pool stopping — draining in-flight jobs",
        });

        if (this.sweepInterval) {
            clearInterval(this.sweepInterval);
            this.sweepInterval = null;
        }

        for (const worker of this.workers) {
            worker.stop();
        }

        await this.drainWorkers();
        await this.notificationBus.disconnect();

        this.workers = [];
        this.log.info({ msg: "worker pool stopped" });
    }

    isHealthy(): boolean {
        return this.workers.length > 0 && this.workers.some((w) => w.isRunning);
    }

    activeCount(): number {
        return this.workers.filter((w) => w.isBusy).length;
    }

    totalWorkers(): number {
        return this.workers.length;
    }

    private async drainWorkers(): Promise<void> {
        const DRAIN_POLL_MS = 100;
        const DRAIN_TIMEOUT_MS = 30_000;
        const deadline = Date.now() + DRAIN_TIMEOUT_MS;

        while (this.workers.some((w) => w.isBusy)) {
            if (Date.now() > deadline) {
                this.log.warn({
                    msg: "drain timeout exceeded — forcing shutdown",
                });
                break;
            }
            await new Promise((resolve) => setTimeout(resolve, DRAIN_POLL_MS));
        }
    }

    private async runRecoverySweep(): Promise<void> {
        try {
            const count = await this.repository.recoverStuckJobs(
                env.STUCK_JOB_TIMEOUT_MINUTES,
            );
            if (count > 0) {
                this.log.warn({
                    msg: "stuck job recovery completed",
                    recoveredCount: count,
                });
            }
        } catch (err) {
            this.log.error({
                msg: "stuck job recovery sweep failed",
                err: err instanceof Error ? err.message : String(err),
            });
        }
    }
}
