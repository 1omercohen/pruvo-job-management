export type JobStatus = 'pending' | 'processing' | 'completed' | 'failed';

export interface Job {
  id: string;
  idempotencyKey: string | null;
  type: string;
  status: JobStatus;
  payload: Record<string, unknown>;
  result: Record<string, unknown> | null;
  errorMessage: string | null;
  retryCount: number;
  maxRetries: number;
  nextRetryAt: Date | null;
  processingStartedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateJobInput {
  type: string;
  payload: Record<string, unknown>;
  idempotencyKey?: string;
  maxRetries?: number;
}

export interface JobResult {
  [key: string]: unknown;
}

export interface JobResponse {
  id: string;
  type: string;
  status: JobStatus;
  payload: Record<string, unknown>;
  result: Record<string, unknown> | null;
  errorMessage: string | null;
  retryCount: number;
  maxRetries: number;
  createdAt: string;
  updatedAt: string;
}

export interface WebhookPayload {
  url: string;
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  headers?: Record<string, string>;
  body?: unknown;
}

export interface WebhookResult {
  statusCode: number;
  body: string;
  durationMs: number;
}
