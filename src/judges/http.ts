/** Shared across the ESM and CJS builds, which each have their own copy of these classes. */
const transportBrand = Symbol.for('playwright-ai-assertions.JudgeTransportError');
const httpBrand = Symbol.for('playwright-ai-assertions.JudgeHttpError');
const configBrand = Symbol.for('playwright-ai-assertions.JudgeConfigError');

/**
 * The judge could not be reached (network, timeout, or a response body that never arrived).
 * Throw this from a custom judge so `onUnavailable: 'skip'` can tell an outage from a bad reply.
 */
export class JudgeTransportError extends Error {
  readonly [transportBrand] = true;

  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'JudgeTransportError';
  }
}

/** HTTP failure from a judge endpoint. Carries the status and an optional Retry-After delay. */
export class JudgeHttpError extends Error {
  readonly [httpBrand] = true;
  readonly status: number;
  readonly retryAfterMs?: number;

  constructor(serviceName: string, status: number, body: string, retryAfterMs?: number) {
    super(`${serviceName} judge returned HTTP ${status}: ${body.slice(0, 300)}`);
    this.name = 'JudgeHttpError';
    this.status = status;
    if (retryAfterMs !== undefined) this.retryAfterMs = retryAfterMs;
  }
}

/** A judge setting the service would reject (e.g. an out-of-range temperature). Never retried. */
export class JudgeConfigError extends Error {
  readonly [configBrand] = true;

  constructor(message: string) {
    super(message);
    this.name = 'JudgeConfigError';
  }
}

function hasBrand(error: unknown, brand: symbol): boolean {
  return typeof error === 'object' && error !== null && (error as Record<symbol, unknown>)[brand] === true;
}

export function isJudgeTransportError(error: unknown): error is JudgeTransportError {
  return error instanceof JudgeTransportError || hasBrand(error, transportBrand);
}

export function isJudgeConfigError(error: unknown): error is JudgeConfigError {
  return error instanceof JudgeConfigError || hasBrand(error, configBrand);
}

export function isJudgeHttpError(error: unknown): error is JudgeHttpError {
  return error instanceof JudgeHttpError || hasBrand(error, httpBrand);
}

/** Rejects a missing scheme, a non-http(s) scheme, and a URL that cannot be parsed. */
export function assertAbsoluteHttpUrl(url: string, label: string): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`${label} must be an absolute http(s) URL, got ${JSON.stringify(url)}.`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`${label} must be an absolute http(s) URL, got ${JSON.stringify(url)}.`);
  }
}

/** `Retry-After` as a delay in milliseconds, or undefined when the header is absent or unusable. */
export function parseRetryAfter(header: string | null, nowMs = Date.now()): number | undefined {
  if (!header) return undefined;
  const trimmed = header.trim();
  if (/^\d+(\.\d+)?$/.test(trimmed)) return Math.round(Number(trimmed) * 1000);
  const when = Date.parse(trimmed);
  if (Number.isNaN(when)) return undefined;
  return Math.max(0, when - nowMs);
}

/** Small fetch wrapper with a timeout and readable errors. No SDK dependencies. */
export async function postJson(
  url: string,
  body: unknown,
  headers: Record<string, string>,
  timeoutMs: number,
  serviceName: string,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (error) {
      if (isInvalidUrlError(error)) {
        throw new Error(`${serviceName} judge URL must be an absolute http(s) URL, got ${JSON.stringify(url)}.`);
      }
      const reason = controller.signal.aborted
        ? `timed out after ${timeoutMs} ms`
        : (error as Error).message;
      throw new JudgeTransportError(`Could not reach the ${serviceName} judge at ${url}: ${reason}`, { cause: error });
    }

    // The status is known at the headers. Keep the same deadline for the body so a
    // stalled 408, 429, or 5xx body still becomes an outage instead of hanging.
    let text: string;
    try {
      text = await response.text();
    } catch (error) {
      const reason = controller.signal.aborted
        ? `response body timed out after ${timeoutMs} ms`
        : 'response body could not be read';
      if (!response.ok) {
        throw new JudgeHttpError(
          serviceName,
          response.status,
          reason,
          parseRetryAfter(response.headers.get('retry-after')),
        );
      }
      const detail = error instanceof Error ? error.message : String(error);
      throw new JudgeTransportError(
        `Could not reach the ${serviceName} judge at ${url}: ${reason} (${detail})`,
        { cause: error },
      );
    }
    if (!response.ok) {
      throw new JudgeHttpError(serviceName, response.status, text, parseRetryAfter(response.headers.get('retry-after')));
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`${serviceName} judge returned a non-JSON response: ${text.slice(0, 300)}`);
    }
  } finally {
    clearTimeout(timer);
  }
}

function isInvalidUrlError(error: unknown): boolean {
  const coded = error as { code?: string; cause?: { code?: string } } | null;
  return coded?.code === 'ERR_INVALID_URL' || coded?.cause?.code === 'ERR_INVALID_URL';
}
