import type { JobStatus } from "../types/job.types";

export const JOB_STATUS: Record<string, JobStatus> = {
    PENDING: "pending",
    PROCESSING: "processing",
    COMPLETED: "completed",
    FAILED: "failed",
} as const;

export const JOB_TYPES = {
    WEBHOOK: "webhook",
} as const;

export type JobType = (typeof JOB_TYPES)[keyof typeof JOB_TYPES];

export const DEFAULT_MAX_RETRIES = 3;
export const BASE_RETRY_DELAY_SECONDS = 2;
export const STUCK_JOB_TIMEOUT_MINUTES = 5;
