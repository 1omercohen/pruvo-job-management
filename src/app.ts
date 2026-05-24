import Fastify from 'fastify';
import sensible from '@fastify/sensible';
import { requestIdHook } from './api/middleware/request-id';
import { errorHandler } from './api/middleware/error-handler';
import { registerJobRoutes } from './api/routes/jobs.routes';
import { registerHealthRoutes } from './api/routes/health.routes';
import { registerMetricsRoutes } from './api/routes/metrics.routes';
import type { JobsController } from './api/controllers/jobs.controller';
import type { WorkerPool } from './workers/worker-pool';
import type { JobRepository } from './repositories/job.repository';
import { env } from './config/env';

export function buildApp(
  controller: JobsController,
  repository: JobRepository,
  workerPool: WorkerPool,
) {
  const app = Fastify({
    logger: env.LOG_LEVEL !== 'silent' ? { level: env.LOG_LEVEL } : false,
    genReqId: () => '',
  });

  void app.register(sensible);

  app.addHook('onRequest', requestIdHook);

  app.setErrorHandler(errorHandler);

  registerJobRoutes(app, controller);
  registerHealthRoutes(app, repository, workerPool);
  registerMetricsRoutes(app);

  return app;
}
