import type { Job } from '../../src/types/job.types';

export function makeJob(overrides: Partial<Job> = {}): Job {
  return {
    id: 'test-job-id-' + Math.random().toString(36).slice(2),
    idempotencyKey: null,
    type: 'webhook',
    status: 'pending',
    payload: { url: 'https://httpbin.org/post', method: 'POST' },
    result: null,
    errorMessage: null,
    retryCount: 0,
    maxRetries: 3,
    nextRetryAt: null,
    processingStartedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}
