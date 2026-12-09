import { describe, expect, it, vi } from 'vitest';
import { FakeJudge } from '../src/judges/fake.js';
import { JudgeHttpError, JudgeTransportError } from '../src/judges/http.js';
import { JudgeConfigError } from '../src/judges/http.js';
import { JudgeUnavailableError, backoffDelayMs, isAvailabilityFailure, isRetryableJudgeError, withRetries } from '../src/judges/retry.js';
import type { Judge, JudgeRequest } from '../src/types.js';

const request: JudgeRequest = { task: 'meaning', actual: 'hi', reference: 'hello' };

describe('isRetryableJudgeError', () => {
  it('skips auth and missing-model errors', () => {
    expect(isRetryableJudgeError(new Error('Anthropic judge needs an API key'))).toBe(false);
    expect(isRetryableJudgeError(new JudgeConfigError('Anthropic judge temperature must be from 0 to 1, got 1.5.'))).toBe(false);
    // A malformed reply that happens to mention temperature is still retryable.
    expect(isRetryableJudgeError(new Error('Could not parse judge reply: temperature must be between 0 and 1'))).toBe(true);
    expect(isRetryableJudgeError(new Error('OpenAI-compatible judge returned HTTP 401: unauthorized'))).toBe(false);
    expect(isRetryableJudgeError(new Error('Ollama judge returned HTTP 404: model "x" not found'))).toBe(false);
  });

  it('retries timeouts, 408, 429, 5xx and malformed replies', () => {
    expect(isRetryableJudgeError(new Error('Could not reach the Ollama judge: timed out after 20 ms'))).toBe(true);
    expect(isRetryableJudgeError(new JudgeHttpError('Ollama', 408, 'timeout'))).toBe(true);
    expect(isRetryableJudgeError(new JudgeHttpError('Ollama', 429, 'slow down'))).toBe(true);
    expect(isRetryableJudgeError(new Error('Ollama judge returned HTTP 503: busy'))).toBe(true);
    expect(isRetryableJudgeError(new Error('Judge did not return JSON. Raw reply: nope'))).toBe(true);
  });

  it('does not retry other 4xx responses', () => {
    expect(isRetryableJudgeError(new JudgeHttpError('Ollama', 400, 'bad request'))).toBe(false);
    expect(isRetryableJudgeError(new Error('OpenAI-compatible judge returned HTTP 404: missing route'))).toBe(false);
  });

  it('still retries a malformed reply that happens to mention an HTTP code', () => {
    expect(isRetryableJudgeError(new Error('Judge did not return JSON. Raw reply: HTTP 400'))).toBe(true);
  });

  it('treats only provider outages as availability failures', () => {
    expect(isAvailabilityFailure(new Error('Could not reach the Ollama judge at http://127.0.0.1:9: timed out after 20 ms'))).toBe(true);
    const wrapped = new JudgeUnavailableError('down', {
      attempts: 1,
      cause: new Error('Could not reach the Ollama judge at http://127.0.0.1:9: connect ECONNREFUSED'),
    });
    expect(isAvailabilityFailure(wrapped)).toBe(true);
    expect(isAvailabilityFailure(new JudgeHttpError('Ollama', 503, 'busy'))).toBe(true);
    expect(isAvailabilityFailure(new JudgeHttpError('Ollama', 429, 'slow down'))).toBe(true);

    const auth = new JudgeUnavailableError('down', {
      attempts: 1,
      cause: new Error('Anthropic judge needs an API key'),
    });
    expect(isAvailabilityFailure(auth)).toBe(false);
    expect(isAvailabilityFailure(new JudgeHttpError('Ollama', 404, 'model "x" is not pulled'))).toBe(false);
    expect(isAvailabilityFailure(new Error('Judge did not return JSON. Raw reply: HTTP 400'))).toBe(false);
    expect(isAvailabilityFailure(new Error('No saved verdict for this assertion (cache mode "replay")'))).toBe(false);
    expect(isAvailabilityFailure(new Error('Could not read saved verdict /tmp/x.json: bad'))).toBe(false);
    expect(isAvailabilityFailure(new Error('samples must be a positive integer, got 0'))).toBe(false);
    expect(isAvailabilityFailure(new TypeError('fetch failed'))).toBe(true);
    expect(isAvailabilityFailure(new JudgeTransportError('custom judge could not connect'))).toBe(true);
    expect(isAvailabilityFailure(new TypeError("Cannot read properties of undefined (reading 'score')"))).toBe(false);
    const aborted = new Error('The operation was aborted');
    aborted.name = 'AbortError';
    expect(isAvailabilityFailure(aborted)).toBe(true);
    const refused = new TypeError('fetch failed');
    (refused as { cause?: unknown }).cause = Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
    expect(isAvailabilityFailure(new JudgeUnavailableError('down', { attempts: 1, cause: refused }))).toBe(true);
    const foreignTransport = Object.assign(new Error('down from the other build'), {
      [Symbol.for('playwright-ai-assertions.JudgeTransportError')]: true,
    });
    const foreignHttp = Object.assign(new Error('busy from the other build'), {
      [Symbol.for('playwright-ai-assertions.JudgeHttpError')]: true,
      status: 503,
    });
    const foreignMissing = Object.assign(new Error('missing from the other build'), {
      [Symbol.for('playwright-ai-assertions.JudgeHttpError')]: true,
      status: 404,
    });
    expect(isAvailabilityFailure(foreignTransport)).toBe(true);
    expect(isAvailabilityFailure(foreignHttp)).toBe(true);
    expect(isAvailabilityFailure(foreignMissing)).toBe(false);
    expect(isAvailabilityFailure(new Error('OpenAI-compatible baseUrl must be an absolute http(s) URL, got "not a url".'))).toBe(false);
  });
});

describe('backoffDelayMs', () => {
  it('grows exponentially and adds jitter', () => {
    expect(backoffDelayMs(1, 150, () => 0)).toBe(150);
    expect(backoffDelayMs(2, 150, () => 0)).toBe(300);
    expect(backoffDelayMs(3, 150, () => 0)).toBe(600);
    expect(backoffDelayMs(1, 150, () => 0.5)).toBe(225);
  });

  it('honours Retry-After over the computed delay and caps a long wait', () => {
    expect(backoffDelayMs(3, 150, () => 0, 5_000)).toBe(5_000);
    expect(backoffDelayMs(1, 150, () => 0, 120_000)).toBe(30_000);
  });
});

describe('withRetries', () => {
  it('returns on the first success', async () => {
    const judge = new FakeJudge({ score: 0.9, reasoning: 'ok' });
    const wrapped = withRetries(judge, 2, 1);
    await expect(wrapped.evaluate(request)).resolves.toMatchObject({ score: 0.9 });
    expect(judge.calls).toHaveLength(1);
  });

  it('retries transient failures then succeeds', async () => {
    let attempts = 0;
    const flaky: Judge = {
      id: 'flaky',
      async evaluate() {
        attempts++;
        if (attempts < 3) throw new Error('timed out after 10 ms');
        return { score: 1, reasoning: 'recovered' };
      },
    };
    const wrapped = withRetries(flaky, 2, 1);
    await expect(wrapped.evaluate(request)).resolves.toEqual({ score: 1, reasoning: 'recovered' });
    expect(attempts).toBe(3);
  });

  it('surfaces JudgeUnavailableError after exhausting retries', async () => {
    const down: Judge = {
      id: 'down',
      async evaluate() {
        throw new Error('Could not reach the Ollama judge at http://127.0.0.1:9/api/chat: fetch failed');
      },
    };
    const wrapped = withRetries(down, 2, 1);
    const error = await wrapped.evaluate(request).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(JudgeUnavailableError);
    expect((error as JudgeUnavailableError).message).toMatch(/Judge unavailable \(down\) after 3 attempt\(s\)/);
    expect((error as JudgeUnavailableError).attempts).toBe(3);
  });

  it('does not retry non-retryable errors', async () => {
    const evaluate = vi.fn(async () => {
      throw new Error('Anthropic judge needs an API key');
    });
    const wrapped = withRetries({ id: 'anthropic:x', evaluate }, 3, 1);
    await expect(wrapped.evaluate(request)).rejects.toBeInstanceOf(JudgeUnavailableError);
    expect(evaluate).toHaveBeenCalledTimes(1);
  });

  it('waits out Retry-After before the next attempt', async () => {
    vi.useFakeTimers();
    try {
      const evaluate = vi
        .fn()
        .mockRejectedValueOnce(new JudgeHttpError('Ollama', 429, 'slow down', 250))
        .mockResolvedValueOnce({ score: 1, reasoning: 'ok' });
      const pending = withRetries({ id: 'limited', evaluate }, 1, 10_000, () => 0).evaluate(request);
      await vi.advanceTimersByTimeAsync(249);
      expect(evaluate).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      await expect(pending).resolves.toEqual({ score: 1, reasoning: 'ok' });
      expect(evaluate).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('waits for Retry-After and then succeeds', async () => {
    let attempts = 0;
    const limited: Judge = {
      id: 'limited',
      async evaluate() {
        attempts++;
        if (attempts === 1) throw new JudgeHttpError('OpenAI-compatible', 429, 'slow down', 0);
        return { score: 1, reasoning: 'after retry-after' };
      },
    };
    const wrapped = withRetries(limited, 1, 10_000, () => 0);
    await expect(wrapped.evaluate(request)).resolves.toEqual({ score: 1, reasoning: 'after retry-after' });
    expect(attempts).toBe(2);
  });

  it('does not call an outage a pure outage when an earlier attempt returned a bad verdict', async () => {
    let attempts = 0;
    const mixed: Judge = {
      id: 'mixed',
      async evaluate() {
        attempts++;
        if (attempts === 1) throw new Error('Judge did not return JSON. Raw reply: nope');
        throw new JudgeHttpError('Ollama', 503, 'busy');
      },
    };
    const error = await withRetries(mixed, 1, 0).evaluate(request).then(
      () => undefined,
      (caught: unknown) => caught,
    );
    expect(isAvailabilityFailure(error)).toBe(false);
    expect((error as Error).message).toMatch(/did not return JSON/);
  });

  it('stays an outage when every attempt failed to reach the judge', async () => {
    const down: Judge = {
      id: 'down',
      async evaluate() {
        throw new TypeError('fetch failed');
      },
    };
    const error = await withRetries(down, 1, 0).evaluate(request).then(
      () => undefined,
      (caught: unknown) => caught,
    );
    expect(isAvailabilityFailure(error)).toBe(true);
  });

  it('preserves promptVersion on the wrapped judge', () => {
    const wrapped = withRetries(
      { id: 'ollama:x', promptVersion: 'abc123def456', evaluate: async () => ({ score: 1, reasoning: 'ok' }) },
      1,
      1,
    );
    expect(wrapped.promptVersion).toBe('abc123def456');
  });
});
