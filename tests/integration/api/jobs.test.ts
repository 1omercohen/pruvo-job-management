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
import { getTestPool, setupTestDb, teardownTestDb, clearJobs } from '../../helpers/test-db';

describe('Jobs API (integration)', () => {
  let app: ReturnType<typeof buildApp>;
  let repository: JobRepository;

  beforeAll(async () => {
    await setupTestDb();

    const pool = getTestPool();
    repository = new JobRepository(pool);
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

  afterEach(async () => {
    await clearJobs();
  });

  describe('POST /jobs', () => {
    it('creates a job and returns 201', async () => {
      const response = await supertest(app.server)
        .post('/jobs')
        .send({ type: 'webhook', payload: { url: 'https://example.com/hook' } });

      expect(response.status).toBe(201);
      expect(response.body.id).toBeDefined();
      expect(response.body.status).toBe('pending');
      expect(response.body.type).toBe('webhook');
    });

    it('returns 200 on idempotency key hit', async () => {
      const body = {
        type: 'webhook',
        payload: { url: 'https://example.com/hook' },
        idempotencyKey: 'idem-key-1',
      };

      const first = await supertest(app.server).post('/jobs').send(body);
      const second = await supertest(app.server).post('/jobs').send(body);

      expect(first.status).toBe(201);
      expect(second.status).toBe(200);
      expect(second.body.id).toBe(first.body.id);
    });

    it('creates two distinct jobs when no idempotency key', async () => {
      const body = { type: 'webhook', payload: { url: 'https://example.com/hook' } };

      const first = await supertest(app.server).post('/jobs').send(body);
      const second = await supertest(app.server).post('/jobs').send(body);

      expect(first.status).toBe(201);
      expect(second.status).toBe(201);
      expect(first.body.id).not.toBe(second.body.id);
    });

    it('returns 422 for unknown job type', async () => {
      const response = await supertest(app.server)
        .post('/jobs')
        .send({ type: 'unknown_type', payload: {} });

      expect(response.status).toBe(422);
      expect(response.body.error).toBe('PROCESSOR_NOT_FOUND');
    });

    it('returns 400 when body is missing required fields', async () => {
      const response = await supertest(app.server)
        .post('/jobs')
        .send({ type: 'webhook' }); // missing payload

      expect(response.status).toBe(400);
    });
  });

  describe('GET /jobs/:id', () => {
    it('returns job by id', async () => {
      const createResponse = await supertest(app.server)
        .post('/jobs')
        .send({ type: 'webhook', payload: { url: 'https://example.com/hook' } });

      const jobId = createResponse.body.id as string;

      const getResponse = await supertest(app.server).get(`/jobs/${jobId}`);

      expect(getResponse.status).toBe(200);
      expect(getResponse.body.id).toBe(jobId);
      expect(getResponse.body.status).toBe('pending');
    });

    it('returns 404 for non-existent id', async () => {
      const response = await supertest(app.server).get(
        '/jobs/00000000-0000-0000-0000-000000000000',
      );
      expect(response.status).toBe(404);
    });

    it('returns 400 for non-UUID id', async () => {
      const response = await supertest(app.server).get('/jobs/not-a-uuid');
      expect(response.status).toBe(400);
    });
  });
});
