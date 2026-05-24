process.env.NODE_ENV = 'test';

import { JobRepository } from '../../../src/repositories/job.repository';
import { ProcessorRegistry } from '../../../src/processors/registry';
import { PgQueue } from '../../../src/queue/pg-queue';
import { WorkerPool } from '../../../src/workers/worker-pool';
import { logger } from '../../../src/observability/logger';
import { JOB_TYPES } from '../../../src/utils/constants';
import type { IProcessor } from '../../../src/processors/processor.interface';
import type { Job, JobResult } from '../../../src/types/job.types';
import { getTestPool, setupTestDb, teardownTestDb, clearJobs } from '../../helpers/test-db';
import { env } from '../../../src/config/env';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('WorkerPool (integration)', () => {
  let repository: JobRepository;
  let processorRegistry: ProcessorRegistry;
  let pool: ReturnType<typeof getTestPool>;

  beforeAll(async () => {
    await setupTestDb();
    pool = getTestPool();
    repository = new JobRepository(pool);
  });

  afterAll(async () => {
    await teardownTestDb();
  });

  afterEach(async () => {
    await clearJobs();
  });

  it('processes a pending job to completed', async () => {
    const successProcessor: IProcessor = {
      process: async (_job: Job): Promise<JobResult> => ({ delivered: true }),
    };

    processorRegistry = new ProcessorRegistry();
    processorRegistry.register(JOB_TYPES.WEBHOOK, successProcessor);

    const queue = new PgQueue(repository);
    const workerPool = new WorkerPool(queue, repository, processorRegistry, logger);

    const { job } = await repository.create({
      type: JOB_TYPES.WEBHOOK,
      payload: { url: 'https://example.com/hook' },
    });

    await workerPool.start();

    let finalJob = await repository.findById(job.id);
    const deadline = Date.now() + 5000;
    while (finalJob?.status === 'pending' || finalJob?.status === 'processing') {
      if (Date.now() > deadline) throw new Error('Timed out waiting for job completion');
      await sleep(100);
      finalJob = await repository.findById(job.id);
    }

    await workerPool.stop();

    expect(finalJob?.status).toBe('completed');
    expect(finalJob?.result).toMatchObject({ delivered: true });
  });

  it('retries a failing job up to max_retries then marks failed', async () => {
    const attempts: string[] = [];
    const failingProcessor: IProcessor = {
      process: async (job: Job): Promise<JobResult> => {
        attempts.push(job.id);
        throw new Error('simulated failure');
      },
    };

    processorRegistry = new ProcessorRegistry();
    processorRegistry.register(JOB_TYPES.WEBHOOK, failingProcessor);

    const queue = new PgQueue(repository);
    const workerPool = new WorkerPool(queue, repository, processorRegistry, logger);

    const { job } = await repository.create({
      type: JOB_TYPES.WEBHOOK,
      payload: { url: 'https://example.com/hook' },
      maxRetries: 1,
    });

    await workerPool.start();

    let finalJob = await repository.findById(job.id);
    const deadline = Date.now() + 10_000;
    while (finalJob?.status !== 'failed' && finalJob?.status !== 'completed') {
      if (Date.now() > deadline) throw new Error('Timed out waiting for terminal state');
      await sleep(200);
      finalJob = await repository.findById(job.id);
    }

    await workerPool.stop();

    expect(finalJob?.status).toBe('failed');
    expect(finalJob?.retryCount).toBeGreaterThanOrEqual(1);
  });

  it('processes a job within POLL_INTERVAL_MS after pg_notify (not after full poll timeout)', async () => {
    const successProcessor: IProcessor = {
      process: async (_job: Job): Promise<JobResult> => ({ delivered: true }),
    };

    processorRegistry = new ProcessorRegistry();
    processorRegistry.register(JOB_TYPES.WEBHOOK, successProcessor);

    const queue = new PgQueue(repository);
    const workerPool = new WorkerPool(queue, repository, processorRegistry, logger);

    await workerPool.start();

    await sleep(50);

    const insertedAt = Date.now();
    const { job } = await repository.create({
      type: JOB_TYPES.WEBHOOK,
      payload: { url: 'https://example.com/hook' },
    });

    let finalJob = await repository.findById(job.id);
    const deadline = Date.now() + 5000;
    while (finalJob?.status === 'pending' || finalJob?.status === 'processing') {
      if (Date.now() > deadline) throw new Error('Timed out waiting for job completion');
      await sleep(50);
      finalJob = await repository.findById(job.id);
    }

    await workerPool.stop();

    const totalMs = Date.now() - insertedAt;
    expect(finalJob?.status).toBe('completed');
    expect(totalMs).toBeLessThan(env.POLL_INTERVAL_MS);
  });
});
