import client from 'prom-client';

export const registry = new client.Registry();

client.collectDefaultMetrics({ register: registry });

export const jobsTotal = new client.Counter({
  name: 'jobs_total',
  help: 'Total number of jobs by final status',
  labelNames: ['status', 'type'],
  registers: [registry],
});

export const jobProcessingDuration = new client.Histogram({
  name: 'job_processing_duration_seconds',
  help: 'Time spent processing a job from claim to completion',
  labelNames: ['type', 'status'],
  buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [registry],
});

export const queueDepthGauge = new client.Gauge({
  name: 'queue_depth',
  help: 'Number of jobs currently in pending state',
  registers: [registry],
});

export const workerErrorsTotal = new client.Counter({
  name: 'worker_errors_total',
  help: 'Total number of unhandled worker errors (distinct from job failures)',
  registers: [registry],
});

export const activeWorkersGauge = new client.Gauge({
  name: 'active_workers',
  help: 'Number of workers currently processing a job',
  registers: [registry],
});
