import {
  AppError,
  NotFoundError,
  ConflictError,
  ValidationError,
  ProcessorNotFoundError,
  isAppError,
} from '../../../src/utils/errors';

describe('AppError hierarchy', () => {
  it('NotFoundError has statusCode 404 and NOT_FOUND code', () => {
    const err = new NotFoundError('Job', 'abc-123');
    expect(err.statusCode).toBe(404);
    expect(err.code).toBe('NOT_FOUND');
    expect(err.message).toContain('abc-123');
    expect(err.isOperational).toBe(true);
    expect(err).toBeInstanceOf(AppError);
  });

  it('ConflictError has statusCode 409', () => {
    const err = new ConflictError('duplicate key');
    expect(err.statusCode).toBe(409);
    expect(err.code).toBe('CONFLICT');
  });

  it('ValidationError has statusCode 422', () => {
    const err = new ValidationError('field required');
    expect(err.statusCode).toBe(422);
    expect(err.code).toBe('VALIDATION_ERROR');
  });

  it('ProcessorNotFoundError has statusCode 422 and embeds job type', () => {
    const err = new ProcessorNotFoundError('image_resize');
    expect(err.statusCode).toBe(422);
    expect(err.message).toContain('image_resize');
  });

  it('isAppError returns true for AppError subclasses', () => {
    expect(isAppError(new NotFoundError('Job', 'x'))).toBe(true);
    expect(isAppError(new Error('plain'))).toBe(false);
    expect(isAppError('string')).toBe(false);
    expect(isAppError(null)).toBe(false);
  });

  it('preserves stack trace', () => {
    const err = new NotFoundError('Job', 'x');
    expect(err.stack).toBeDefined();
    expect(err.stack).toContain('NotFoundError');
  });
});
