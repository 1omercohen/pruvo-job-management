import type { Job, JobResult } from '../types/job.types';

export interface IProcessor {
  process(job: Job): Promise<JobResult>;
}
