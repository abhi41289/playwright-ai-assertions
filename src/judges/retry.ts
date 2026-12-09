import { isJudgeConfigError, isJudgeHttpError, isJudgeTransportError } from './http.js';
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

const MAX_BACKOFF_MS = 30_000;

function httpStatus(error: unknown): number | undefined {
  if (isJudgeHttpError(error)) return error.status;
  const message = error instanceof Error ? error.message : String(error);
  // Only our own HTTP error prefix. A malformed model reply may mention "HTTP 400".
  const match = /judge returned HTTP (\d{3})\b/i.exec(message);
  return match ? Number(match[1]) : undefined;
}

export function isRetryableJudgeError(error: unknown): boolean {
  if (isJudgeConfigError(error)) return false;
  const message = error instanceof Error ? error.message : String(error);
  if (/needs an API key|Unknown aiJudge provider|not pulled|must be an absolute http/i.test(message)) return false;

  const status = httpStatus(error);
  if (status === 408 || status === 429) return true;
  if (status !== undefined && status >= 400 && status < 500) return false;
  return true;
}

/**
 * Delay before the next attempt.
 * `attempt` is 1-based (the attempt that just failed).
 * Exponential base plus up to one `backoffMs` of jitter, unless the error carried Retry-After.
 */
export function backoffDelayMs(
  attempt: number,
  backoffMs: number,
  random: () => number = Math.random,
  retryAfterMs?: number,
): number {
  const raw = retryAfterMs !== undefined
    ? Math.max(0, retryAfterMs)
    : backoffMs * 2 ** (attempt - 1) + Math.floor(Math.max(0, random()) * backoffMs);
  return Math.min(raw, MAX_BACKOFF_MS);
}

/**
 * True when the judge was not reachable (network, timeout, 408, 429, 5xx).
 * Cache misses, bad matcher options, malformed replies, auth errors and a model
 * that is not pulled are not outages, even when they are retryable.
 */
const TRANSPORT_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EPIPE',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET',
]);

export function isAvailabilityFailure(error: unknown): boolean {
  const root = error instanceof JudgeUnavailableError ? error.cause : error;
  if (isJudgeTransportError(root)) return true;
  if (isJudgeHttpError(root)) {
    return root.status === 408 || root.status === 429 || root.status >= 500;
  }
  if (isNativeTransportError(root)) return true;
  const message = root instanceof Error ? root.message : '';
  return message.startsWith('Could not reach the ') && message.includes(' judge');
}

function isNativeTransportError(error: unknown, depth = 0): boolean {
  if (depth > 3 || !(error instanceof Error)) return false;
  if (error.name === 'AbortError' || error.name === 'TimeoutError') return true;
  if (error instanceof TypeError && /^fetch failed\b/.test(error.message)) return true;
  const code = (error as NodeJS.ErrnoException).code;
  if (code !== undefined && TRANSPORT_CODES.has(code)) return true;
  return isNativeTransportError((error as { cause?: unknown }).cause, depth + 1);
}

function retryAfterOf(error: unknown): number | undefined {
  return isJudgeHttpError(error) ? error.retryAfterMs : undefined;
}

/**
 * Wrap a judge so transient failures (timeouts, 408/429, 5xx, malformed JSON) are retried.
 * Exhausted retries become a {@link JudgeUnavailableError}.
 */
export function withRetries(
  judge: Judge,
  retries: number,
  backoffMs = 150,
  random: () => number = Math.random,
): Judge {
  if (retries < 0) throw new Error(`retries must be >= 0, got ${retries}`);
  if (retries === 0) return judge;

  return {
    id: judge.id,
    ...(judge.promptVersion !== undefined ? { promptVersion: judge.promptVersion } : {}),
    ...(judge.supportsTemperature !== undefined ? { supportsTemperature: judge.supportsTemperature } : {}),
    ...(judge.defaultTemperature !== undefined ? { defaultTemperature: judge.defaultTemperature } : {}),
    async evaluate(request: JudgeRequest): Promise<JudgeVerdict> {
      const attempts = retries + 1;
      let lastError: unknown;
      // A malformed reply followed by a 503 is not a pure outage: the judge did answer.
      let nonOutage: unknown;
      for (let attempt = 1; attempt <= attempts; attempt++) {
        try {
          return await judge.evaluate(request);
        } catch (error) {
          lastError = error;
          if (!isAvailabilityFailure(error)) nonOutage = error;
          if (attempt < attempts && isRetryableJudgeError(error)) {
            await sleep(backoffDelayMs(attempt, backoffMs, random, retryAfterOf(error)));
            continue;
          }
          break;
        }
      }
      const reported = nonOutage ?? lastError;
      const detail = reported instanceof Error ? reported.message : String(reported);
      throw new JudgeUnavailableError(
        `Judge unavailable (${judge.id}) after ${attempts} attempt(s): ${detail}`,
        { attempts, cause: reported },
      );
    },
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
