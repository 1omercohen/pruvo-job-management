import type { Job } from "../types/job.types";
import type { JobRepository } from "../repositories/job.repository";

export class PgQueue {
    constructor(private readonly repository: JobRepository) {}

    async dequeue(): Promise<Job | null> {
        return this.repository.pollNext();
    }
}
