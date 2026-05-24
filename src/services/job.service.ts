import type { Job, CreateJobInput } from "../types/job.types";
import type { JobRepository } from "../repositories/job.repository";
import type { ProcessorRegistry } from "../processors/registry";
import { NotFoundError, ProcessorNotFoundError } from "../utils/errors";

export interface CreateJobResult {
    job: Job;
    isExisting: boolean;
}

export class JobService {
    constructor(
        private readonly repository: JobRepository,
        private readonly processorRegistry: ProcessorRegistry,
    ) {}

    async createJob(input: CreateJobInput): Promise<CreateJobResult> {
        if (!this.processorRegistry.has(input.type)) {
            throw new ProcessorNotFoundError(input.type);
        }

        const { job, isNew } = await this.repository.create(input);
        return { job, isExisting: !isNew };
    }

    async getJob(id: string): Promise<Job> {
        const job = await this.repository.findById(id);
        if (!job) {
            throw new NotFoundError("Job", id);
        }
        return job;
    }
}
