import { WebhookProcessor } from '../../../src/processors/webhook.processor';
import { makeJob } from '../../helpers/fixtures';
import { ValidationError } from '../../../src/utils/errors';

const mockFetch = jest.fn();
global.fetch = mockFetch as unknown as typeof fetch;

describe('WebhookProcessor', () => {
  let processor: WebhookProcessor;

  beforeEach(() => {
    processor = new WebhookProcessor();
    mockFetch.mockReset();
  });

  it('returns statusCode, body and durationMs on 2xx response', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => '{"ok":true}',
    });

    const job = makeJob({
      payload: { url: 'https://example.com/hook', method: 'POST', body: { foo: 'bar' } },
    });

    const result = await processor.process(job);

    expect((result as { statusCode: number }).statusCode).toBe(200);
    expect((result as { body: string }).body).toBe('{"ok":true}');
    expect(typeof (result as { durationMs: number }).durationMs).toBe('number');
  });

  it('sets X-Job-Id header on the outgoing request', async () => {
    mockFetch.mockResolvedValue({ ok: true, status: 200, text: async () => '' });

    const job = makeJob({ id: 'my-job-id', payload: { url: 'https://example.com/hook' } });
    await processor.process(job);

    const [, initArg] = mockFetch.mock.calls[0] as [string, RequestInit];
    const headers = initArg.headers as Record<string, string>;
    expect(headers['X-Job-Id']).toBe('my-job-id');
  });

  it('throws on non-2xx response', async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 500,
      text: async () => 'Internal Server Error',
    });

    const job = makeJob({ payload: { url: 'https://example.com/hook' } });

    await expect(processor.process(job)).rejects.toThrow('HTTP 500');
  });

  it('throws ValidationError when url is missing', async () => {
    const job = makeJob({ payload: { method: 'POST' } });

    await expect(processor.process(job)).rejects.toThrow(ValidationError);
  });

  it('throws ValidationError when url is not a valid URL', async () => {
    const job = makeJob({ payload: { url: 'not-a-url' } });

    await expect(processor.process(job)).rejects.toThrow(ValidationError);
  });

  it('does not send a body on GET requests', async () => {
    mockFetch.mockResolvedValue({ ok: true, status: 200, text: async () => '' });

    const job = makeJob({ payload: { url: 'https://example.com/hook', method: 'GET' } });
    await processor.process(job);

    const [, initArg] = mockFetch.mock.calls[0] as [string, RequestInit];
    expect(initArg.body).toBeUndefined();
  });

  it('propagates network errors (ECONNREFUSED) as-is', async () => {
    const networkError = new Error('ECONNREFUSED');
    mockFetch.mockRejectedValue(networkError);

    const job = makeJob({ payload: { url: 'https://example.com/hook' } });

    await expect(processor.process(job)).rejects.toThrow('ECONNREFUSED');
  });
});
