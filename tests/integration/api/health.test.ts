process.env.NODE_ENV = 'test';

import supertest from 'supertest';
import { buildApp } from '../../../src/app';
import { JobRepository } from '../../../src/repositories/job.repository';
import { ProcessorRegistry } from '../../../src/processors/registry';
import { WebhookProcessor } from '../../../src/processors/webhook.processor';
import { JobService } from '../../../src/services/job.service';
import { JobsController } from '../../../src/api/controllers/jobs.controller';
import { WorkerPool } from '../../../src/workers/worker-pool';
import { PgQueue } from '../../../src/queue/pg-queue';
import { logger } from '../../../src/observability/logger';
import { JOB_TYPES } from '../../../src/utils/constants';
import { getTestPool, setupTestDb, teardownTestDb } from '../../helpers/test-db';

describe('Health endpoint (integration)', () => {
  let app: ReturnType<typeof buildApp>;

  beforeAll(async () => {
    await setupTestDb();

    const pool = getTestPool();
    const repository = new JobRepository(pool);
    const queue = new PgQueue(repository);
    const processorRegistry = new ProcessorRegistry();
    processorRegistry.register(JOB_TYPES.WEBHOOK, new WebhookProcessor());
    const jobService = new JobService(repository, processorRegistry);
    const controller = new JobsController(jobService);
    const workerPool = new WorkerPool(queue, repository, processorRegistry, logger);

    app = buildApp(controller, repository, workerPool);
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  it('returns 200 with status ok when DB is reachable', async () => {
    const response = await supertest(app.server).get('/health');

    expect(response.status).toBe(200);
    expect(response.body.status).toBe('ok');
    expect(response.body.db).toBe('connected');
    expect(response.body.workers).toBeDefined();
    expect(response.body.queue).toBeDefined();
    expect(typeof response.body.uptime).toBe('number');
  });
});
