import type { FastifyInstance } from 'fastify';
import { registry } from '../../observability/metrics';

export function registerMetricsRoutes(fastify: FastifyInstance): void {
  fastify.get('/metrics', async (_request, reply) => {
    const metrics = await registry.metrics();
    void reply
      .status(200)
      .header('Content-Type', registry.contentType)
      .send(metrics);
  });
}
