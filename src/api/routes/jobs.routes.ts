import type { FastifyInstance } from 'fastify';
import type { JobsController } from '../controllers/jobs.controller';
import type { CreateJobInput } from '../../types/job.types';

const createJobSchema = {
  body: {
    type: 'object',
    required: ['type', 'payload'],
    properties: {
      type: { type: 'string', minLength: 1 },
      payload: { type: 'object' },
      idempotencyKey: { type: 'string', minLength: 1 },
      maxRetries: { type: 'integer', minimum: 0, maximum: 10 },
    },
    additionalProperties: false,
  },
} as const;

const getJobSchema = {
  params: {
    type: 'object',
    required: ['id'],
    properties: {
      id: { type: 'string', format: 'uuid' },
    },
  },
} as const;

export function registerJobRoutes(
  fastify: FastifyInstance,
  controller: JobsController,
): void {
  fastify.post<{ Body: CreateJobInput }>(
    '/jobs',
    { schema: createJobSchema },
    (req, reply) => controller.createJob(req, reply),
  );

  fastify.get<{ Params: { id: string } }>(
    '/jobs/:id',
    { schema: getJobSchema },
    (req, reply) => controller.getJob(req, reply),
  );
}
