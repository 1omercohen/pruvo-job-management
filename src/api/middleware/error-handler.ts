import type { FastifyError, FastifyRequest, FastifyReply } from 'fastify';
import { isAppError } from '../../utils/errors';
import { logger } from '../../observability/logger';

export function errorHandler(
  error: FastifyError | Error,
  request: FastifyRequest,
  reply: FastifyReply,
): void {
  if (isAppError(error)) {
    if (error.statusCode >= 500) {
      logger.error({ requestId: request.id, msg: error.message, code: error.code });
    } else {
      logger.warn({ requestId: request.id, msg: error.message, code: error.code });
    }

    void reply.status(error.statusCode).send({
      error: error.code,
      message: error.message,
    });
    return;
  }

  const fastifyError = error as FastifyError;
  if (fastifyError.statusCode === 400 || fastifyError.validation) {
    void reply.status(400).send({
      error: 'VALIDATION_ERROR',
      message: fastifyError.message,
    });
    return;
  }

  logger.error({
    requestId: request.id,
    msg: 'Unhandled error',
    err: error.message,
    stack: error.stack,
  });

  void reply.status(500).send({
    error: 'INTERNAL_SERVER_ERROR',
    message: 'An unexpected error occurred',
  });
}
