import { describe, expect, it, vi } from 'vitest';
import { FakeJudge } from '../src/judges/fake.js';
import { JudgeUnavailableError, isRetryableJudgeError, withRetries } from '../src/judges/retry.js';
import type { Judge, JudgeRequest } from '../src/types.js';

const request: JudgeRequest = { task: 'meaning', actual: 'hi', reference: 'hello' };

describe('isRetryableJudgeError', () => {
  it('skips auth and missing-model errors', () => {
    expect(isRetryableJudgeError(new Error('Anthropic judge needs an API key'))).toBe(false);
    expect(isRetryableJudgeError(new Error('OpenAI-compatible judge returned HTTP 401: unauthorized'))).toBe(false);
    expect(isRetryableJudgeError(new Error('Ollama judge returned HTTP 404: model "x" not found'))).toBe(false);
  });

  it('retries timeouts, 5xx and malformed replies', () => {
    expect(isRetryableJudgeError(new Error('Could not reach the Ollama judge: timed out after 20 ms'))).toBe(true);
    expect(isRetryableJudgeError(new Error('Ollama judge returned HTTP 503: busy'))).toBe(true);
    expect(isRetryableJudgeError(new Error('Judge did not return JSON. Raw reply: nope'))).toBe(true);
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

  it('preserves promptVersion on the wrapped judge', () => {
    const wrapped = withRetries(
      { id: 'ollama:x', promptVersion: 'abc123def456', evaluate: async () => ({ score: 1, reasoning: 'ok' }) },
      1,
      1,
    );
    expect(wrapped.promptVersion).toBe('abc123def456');
  });
});
