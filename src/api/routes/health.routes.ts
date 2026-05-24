import type { FastifyInstance } from 'fastify';
import type { WorkerPool } from '../../workers/worker-pool';
import type { JobRepository } from '../../repositories/job.repository';
import { checkConnection } from '../../db/client';

export function registerHealthRoutes(
  fastify: FastifyInstance,
  repository: JobRepository,
  workerPool: WorkerPool,
): void {
  fastify.get('/health', async (_request, reply) => {
    let dbOk = false;
    let queueDepth = 0;

    try {
      await checkConnection();
      dbOk = true;
      queueDepth = await repository.getQueueDepth();
    } catch {
      dbOk = false;
    }

    const status = dbOk ? 'ok' : 'degraded';
    const statusCode = dbOk ? 200 : 503;

    void reply.status(statusCode).send({
      status,
      db: dbOk ? 'connected' : 'unreachable',
      workers: {
        total: workerPool.totalWorkers(),
        active: workerPool.activeCount(),
        healthy: workerPool.isHealthy(),
      },
      queue: {
        depth: queueDepth,
      },
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
    });
  });
}
