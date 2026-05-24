import type { PgQueue } from '../queue/pg-queue';
import type { JobRepository } from '../repositories/job.repository';
import type { ProcessorRegistry } from '../processors/registry';
import type { Logger } from '../observability/logger';
import type { JobNotificationBus } from '../queue/notification-bus';
import {
  jobsTotal,
  jobProcessingDuration,
  activeWorkersGauge,
  workerErrorsTotal,
} from '../observability/metrics';
import { env } from '../config/env';

export class JobWorker {
  private running = false;
  private busy = false;
  private readonly id: string;

  constructor(
    id: string,
    private readonly queue: PgQueue,
    private readonly repository: JobRepository,
    private readonly processorRegistry: ProcessorRegistry,
    private readonly log: Logger,
    private readonly notificationBus: JobNotificationBus,
  ) {
    this.id = id;
  }

  get isRunning(): boolean {
    return this.running;
  }

  get isBusy(): boolean {
    return this.busy;
  }

  start(): void {
    this.running = true;
    void this.loop();
  }

  stop(): void {
    this.running = false;
  }

  private async loop(): Promise<void> {
    while (this.running) {
      try {
        const job = await this.queue.dequeue();

        if (!job) {
          await this.notificationBus.waitForWakeup(env.POLL_INTERVAL_MS);
          continue;
        }

        this.busy = true;
        activeWorkersGauge.inc();

        const startedAt = Date.now();
        const log = this.log.child({ jobId: job.id, jobType: job.type, workerId: this.id });

        log.info({ msg: 'job claimed', status: 'processing' });

        try {
          const processor = this.processorRegistry.get(job.type);
          const result = await processor.process(job);
          const durationMs = Date.now() - startedAt;

          await this.repository.markCompleted(job.id, result);

          jobsTotal.inc({ status: 'completed', type: job.type });
          jobProcessingDuration.observe({ type: job.type, status: 'completed' }, durationMs / 1000);

          log.info({ msg: 'job completed', durationMs });
        } catch (processingError) {
          const durationMs = Date.now() - startedAt;
          const errorMessage =
            processingError instanceof Error ? processingError.message : String(processingError);

          log.warn({ msg: 'job processing failed', errorMessage, durationMs, retryCount: job.retryCount });

          if (job.retryCount < job.maxRetries) {
            await this.repository.scheduleRetry(
              job.id,
              job.retryCount,
              errorMessage,
              env.BASE_RETRY_DELAY_SECONDS,
            );
            log.info({ msg: 'job scheduled for retry', nextAttempt: job.retryCount + 1 });
          } else {
            await this.repository.markFailed(job.id, errorMessage);
            jobsTotal.inc({ status: 'failed', type: job.type });
            jobProcessingDuration.observe({ type: job.type, status: 'failed' }, durationMs / 1000);
            log.error({ msg: 'job permanently failed', errorMessage });
          }
        } finally {
          this.busy = false;
          activeWorkersGauge.dec();
        }
      } catch (workerError) {
        workerErrorsTotal.inc();
        this.log.error({
          msg: 'worker infrastructure error',
          workerId: this.id,
          err: workerError instanceof Error ? workerError.message : String(workerError),
        });
        await this.notificationBus.waitForWakeup(env.POLL_INTERVAL_MS * 2);
      }
    }
  }
}
