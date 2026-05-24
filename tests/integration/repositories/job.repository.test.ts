process.env.NODE_ENV = 'test';

import { JobRepository } from '../../../src/repositories/job.repository';
import { getTestPool, setupTestDb, teardownTestDb, clearJobs } from '../../helpers/test-db';

describe('JobRepository (integration)', () => {
  let repository: JobRepository;

  beforeAll(async () => {
    await setupTestDb();
    repository = new JobRepository(getTestPool());
  });

  afterAll(async () => {
    await teardownTestDb();
  });

  afterEach(async () => {
    await clearJobs();
  });

  describe('create', () => {
    it('inserts a new job and returns isNew: true', async () => {
      const { job, isNew } = await repository.create({
        type: 'webhook',
        payload: { url: 'https://example.com' },
      });

      expect(isNew).toBe(true);
      expect(job.id).toBeDefined();
      expect(job.status).toBe('pending');
      expect(job.retryCount).toBe(0);
    });

    it('returns the existing job and isNew: false on idempotency key conflict', async () => {
      const { job: first } = await repository.create({
        type: 'webhook',
        payload: { url: 'https://example.com' },
        idempotencyKey: 'idempotency-key-1',
      });

      const { job: second, isNew } = await repository.create({
        type: 'webhook',
        payload: { url: 'https://different.com' },
        idempotencyKey: 'idempotency-key-1',
      });

      expect(isNew).toBe(false);
      expect(second.id).toBe(first.id);
    });

    it('creates distinct jobs when no idempotency key', async () => {
      const { job: first } = await repository.create({ type: 'webhook', payload: {} });
      const { job: second } = await repository.create({ type: 'webhook', payload: {} });

      expect(first.id).not.toBe(second.id);
    });
  });

  describe('pollNext', () => {
    it('returns null when queue is empty', async () => {
      const result = await repository.pollNext();
      expect(result).toBeNull();
    });

    it('claims a pending job and transitions it to processing', async () => {
      const { job: created } = await repository.create({
        type: 'webhook',
        payload: { url: 'https://example.com' },
      });

      const claimed = await repository.pollNext();

      expect(claimed).not.toBeNull();
      expect(claimed!.id).toBe(created.id);
      expect(claimed!.status).toBe('processing');
      expect(claimed!.processingStartedAt).not.toBeNull();
    });

    it('does not claim the same job twice concurrently (SKIP LOCKED)', async () => {
      await repository.create({ type: 'webhook', payload: {} });

      const [first, second] = await Promise.all([
        repository.pollNext(),
        repository.pollNext(),
      ]);

      const claimed = [first, second].filter(Boolean);
      expect(claimed).toHaveLength(1);
    });
  });

  describe('markCompleted', () => {
    it('sets status to completed and stores result', async () => {
      const { job } = await repository.create({ type: 'webhook', payload: {} });
      await repository.pollNext();
      await repository.markCompleted(job.id, { delivered: true });

      const updated = await repository.findById(job.id);
      expect(updated!.status).toBe('completed');
      expect(updated!.result).toEqual({ delivered: true });
    });
  });

  describe('markFailed', () => {
    it('sets status to failed and stores error message', async () => {
      const { job } = await repository.create({ type: 'webhook', payload: {} });
      await repository.pollNext();
      await repository.markFailed(job.id, 'something broke');

      const updated = await repository.findById(job.id);
      expect(updated!.status).toBe('failed');
      expect(updated!.errorMessage).toBe('something broke');
    });
  });

  describe('scheduleRetry', () => {
    it('resets job to pending with incremented retry count and future next_retry_at', async () => {
      const { job } = await repository.create({ type: 'webhook', payload: {}, maxRetries: 3 });
      await repository.pollNext();

      const before = new Date();
      await repository.scheduleRetry(job.id, 0, 'transient error', 2);

      const updated = await repository.findById(job.id);
      expect(updated!.status).toBe('pending');
      expect(updated!.retryCount).toBe(1);
      expect(updated!.errorMessage).toBe('transient error');
      expect(updated!.nextRetryAt).not.toBeNull();
      expect(updated!.nextRetryAt!.getTime()).toBeGreaterThan(before.getTime());
    });

    it('applies exponential backoff — higher retry count means longer delay', async () => {
      const [{ job: job0 }, { job: job1 }] = await Promise.all([
        repository.create({ type: 'webhook', payload: {}, maxRetries: 5 }),
        repository.create({ type: 'webhook', payload: {}, maxRetries: 5 }),
      ]);

      await repository.pollNext();
      await repository.scheduleRetry(job0.id, 0, 'err', 2);

      await repository.pollNext();
      await repository.scheduleRetry(job1.id, 2, 'err', 2);

      const [r0, r1] = await Promise.all([
        repository.findById(job0.id),
        repository.findById(job1.id),
      ]);

      expect(r1!.nextRetryAt!.getTime()).toBeGreaterThan(r0!.nextRetryAt!.getTime());
    });
  });

  describe('recoverStuckJobs', () => {
    it('re-queues jobs stuck in processing beyond the timeout threshold', async () => {
      const { job } = await repository.create({ type: 'webhook', payload: {}, maxRetries: 3 });
      await repository.pollNext();

      await getTestPool().query(
        `UPDATE jobs SET processing_started_at = NOW() - INTERVAL '10 minutes' WHERE id = $1`,
        [job.id],
      );

      const count = await repository.recoverStuckJobs(5);
      expect(count).toBe(1);

      const recovered = await repository.findById(job.id);
      expect(recovered!.status).toBe('pending');
      expect(recovered!.retryCount).toBe(1);
    });

    it('marks as failed when retry limit is exhausted during recovery', async () => {
      const { job } = await repository.create({ type: 'webhook', payload: {}, maxRetries: 0 });
      await repository.pollNext();

      await getTestPool().query(
        `UPDATE jobs SET processing_started_at = NOW() - INTERVAL '10 minutes' WHERE id = $1`,
        [job.id],
      );

      const count = await repository.recoverStuckJobs(5);
      expect(count).toBe(1);

      const failed = await repository.findById(job.id);
      expect(failed!.status).toBe('failed');
    });

    it('does not touch jobs within the timeout window', async () => {
      await repository.create({ type: 'webhook', payload: {} });
      await repository.pollNext();

      const count = await repository.recoverStuckJobs(5);
      expect(count).toBe(0);
    });
  });

  describe('getQueueDepth', () => {
    it('returns 0 when queue is empty', async () => {
      expect(await repository.getQueueDepth()).toBe(0);
    });

    it('counts only pending jobs with no future next_retry_at', async () => {
      await repository.create({ type: 'webhook', payload: {} });
      await repository.create({ type: 'webhook', payload: {} });
      await repository.create({ type: 'webhook', payload: {} });

      const claimed = await repository.pollNext();
      await repository.markCompleted(claimed!.id, {});

      expect(await repository.getQueueDepth()).toBe(2);
    });
  });
});
