import { JobService } from '../../../src/services/job.service';
import type { JobRepository } from '../../../src/repositories/job.repository';
import { ProcessorRegistry } from '../../../src/processors/registry';
import { makeJob } from '../../helpers/fixtures';
import { NotFoundError, ProcessorNotFoundError } from '../../../src/utils/errors';

function makeRepositoryMock(): jest.Mocked<JobRepository> {
  return {
    findById: jest.fn(),
    create: jest.fn(),
    pollNext: jest.fn(),
    markCompleted: jest.fn(),
    markFailed: jest.fn(),
    scheduleRetry: jest.fn(),
    recoverStuckJobs: jest.fn(),
    getQueueDepth: jest.fn(),
  } as unknown as jest.Mocked<JobRepository>;
}

describe('JobService', () => {
  let repository: jest.Mocked<JobRepository>;
  let registry: ProcessorRegistry;
  let service: JobService;

  beforeEach(() => {
    repository = makeRepositoryMock();
    registry = new ProcessorRegistry();
    registry.register('webhook', { process: jest.fn() });
    service = new JobService(repository, registry);
  });

  describe('createJob', () => {
    it('creates a new job and returns isExisting: false', async () => {
      const job = makeJob();
      repository.create.mockResolvedValue({ job, isNew: true });

      const result = await service.createJob({ type: 'webhook', payload: {} });

      expect(repository.create).toHaveBeenCalledTimes(1);
      expect(result.isExisting).toBe(false);
      expect(result.job).toEqual(job);
    });

    it('returns isExisting: true when repository signals idempotency hit (isNew: false)', async () => {
      const existing = makeJob({ idempotencyKey: 'key-abc' });
      repository.create.mockResolvedValue({ job: existing, isNew: false });

      const result = await service.createJob({
        type: 'webhook',
        payload: {},
        idempotencyKey: 'key-abc',
      });

      expect(repository.create).toHaveBeenCalledTimes(1);
      expect(result.isExisting).toBe(true);
      expect(result.job).toEqual(existing);
    });

    it('returns isExisting: false when idempotency key is new (isNew: true)', async () => {
      const job = makeJob({ idempotencyKey: 'new-key' });
      repository.create.mockResolvedValue({ job, isNew: true });

      const result = await service.createJob({
        type: 'webhook',
        payload: {},
        idempotencyKey: 'new-key',
      });

      expect(repository.create).toHaveBeenCalledTimes(1);
      expect(result.isExisting).toBe(false);
    });

    it('throws ProcessorNotFoundError for unknown job type without calling repository', async () => {
      await expect(
        service.createJob({ type: 'unknown_type', payload: {} }),
      ).rejects.toThrow(ProcessorNotFoundError);
      expect(repository.create).not.toHaveBeenCalled();
    });

    it('passes idempotencyKey and maxRetries through to repository', async () => {
      const job = makeJob();
      repository.create.mockResolvedValue({ job, isNew: true });

      await service.createJob({
        type: 'webhook',
        payload: { url: 'https://example.com' },
        idempotencyKey: 'my-key',
        maxRetries: 5,
      });

      expect(repository.create).toHaveBeenCalledWith({
        type: 'webhook',
        payload: { url: 'https://example.com' },
        idempotencyKey: 'my-key',
        maxRetries: 5,
      });
    });
  });

  describe('getJob', () => {
    it('returns job when found', async () => {
      const job = makeJob({ id: 'job-xyz' });
      repository.findById.mockResolvedValue(job);

      const result = await service.getJob('job-xyz');

      expect(repository.findById).toHaveBeenCalledWith('job-xyz');
      expect(result).toEqual(job);
    });

    it('throws NotFoundError when job does not exist', async () => {
      repository.findById.mockResolvedValue(null);

      await expect(service.getJob('missing-id')).rejects.toThrow(NotFoundError);
    });
  });
});
