import type { FastifyRequest, FastifyReply, HookHandlerDoneFunction } from 'fastify';
import { randomUUID } from 'crypto';

export function requestIdHook(
  request: FastifyRequest,
  _reply: FastifyReply,
  done: HookHandlerDoneFunction,
): void {
  const incoming = request.headers['x-request-id'];
  request.id = typeof incoming === 'string' && incoming.length > 0 ? incoming : randomUUID();
  done();
}
