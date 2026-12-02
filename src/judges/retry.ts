import type { Judge, JudgeRequest, JudgeVerdict } from '../types.js';

/** Thrown when the judge cannot produce a verdict after retries (network, timeout, 5xx, etc.). */
export class JudgeUnavailableError extends Error {
  readonly attempts: number;
  override readonly cause: unknown;

  constructor(message: string, options: { attempts: number; cause?: unknown }) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'JudgeUnavailableError';
    this.attempts = options.attempts;
    this.cause = options.cause;
  }
}

export function isRetryableJudgeError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  if (/HTTP 401|HTTP 403|needs an API key|Unknown aiJudge provider/i.test(message)) return false;
  if (/HTTP 404/i.test(message) && /not found|not pulled/i.test(message)) return false;
  return true;
}

/**
 * Wrap a judge so transient failures (timeouts, 5xx, malformed JSON) are retried.
 * Exhausted retries become a {@link JudgeUnavailableError}.
 */
export function withRetries(judge: Judge, retries: number, backoffMs = 150): Judge {
  if (retries < 0) throw new Error(`retries must be >= 0, got ${retries}`);
  if (retries === 0) return judge;

  return {
    id: judge.id,
    ...(judge.promptVersion !== undefined ? { promptVersion: judge.promptVersion } : {}),
    async evaluate(request: JudgeRequest): Promise<JudgeVerdict> {
      const attempts = retries + 1;
      let lastError: unknown;
      for (let attempt = 1; attempt <= attempts; attempt++) {
        try {
          return await judge.evaluate(request);
        } catch (error) {
          lastError = error;
          if (attempt < attempts && isRetryableJudgeError(error)) {
            await sleep(backoffMs * attempt);
            continue;
          }
          break;
        }
      }
      const detail = lastError instanceof Error ? lastError.message : String(lastError);
      throw new JudgeUnavailableError(
        `Judge unavailable (${judge.id}) after ${attempts} attempt(s): ${detail}`,
        { attempts, cause: lastError },
      );
    },
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
