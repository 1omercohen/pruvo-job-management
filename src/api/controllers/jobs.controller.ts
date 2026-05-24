import type { FastifyRequest, FastifyReply } from 'fastify';
import type { JobService } from '../../services/job.service';
import type { CreateJobInput, JobResponse } from '../../types/job.types';
import type { Job } from '../../types/job.types';

function toJobResponse(job: Job): JobResponse {
  return {
    id: job.id,
    type: job.type,
    status: job.status,
    payload: job.payload,
    result: job.result,
    errorMessage: job.errorMessage,
    retryCount: job.retryCount,
    maxRetries: job.maxRetries,
    createdAt: job.createdAt.toISOString(),
    updatedAt: job.updatedAt.toISOString(),
  };
}

export class JobsController {
  constructor(private readonly jobService: JobService) {}

  async createJob(
    request: FastifyRequest<{ Body: CreateJobInput }>,
    reply: FastifyReply,
  ): Promise<void> {
    const { job, isExisting } = await this.jobService.createJob(request.body);
    const statusCode = isExisting ? 200 : 201;
    void reply.status(statusCode).send(toJobResponse(job));
  }

  async getJob(
    request: FastifyRequest<{ Params: { id: string } }>,
    reply: FastifyReply,
  ): Promise<void> {
    const job = await this.jobService.getJob(request.params.id);
    void reply.status(200).send(toJobResponse(job));
  }
}
