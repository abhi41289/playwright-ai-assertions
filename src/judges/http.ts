/**
 * The judge could not be reached (network, timeout, or a response body that never arrived).
 * Throw this from a custom judge so `onUnavailable: 'skip'` can tell an outage from a bad reply.
 */
export class JudgeTransportError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'JudgeTransportError';
  }
}

/** HTTP failure from a judge endpoint. Carries the status and an optional Retry-After delay. */
export class JudgeHttpError extends Error {
  readonly status: number;
  readonly retryAfterMs?: number;

  constructor(serviceName: string, status: number, body: string, retryAfterMs?: number) {
    super(`${serviceName} judge returned HTTP ${status}: ${body.slice(0, 300)}`);
    this.name = 'JudgeHttpError';
    this.status = status;
    if (retryAfterMs !== undefined) this.retryAfterMs = retryAfterMs;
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
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (error) {
    const reason = controller.signal.aborted
      ? `timed out after ${timeoutMs} ms`
      : (error as Error).message;
    throw new JudgeTransportError(`Could not reach the ${serviceName} judge at ${url}: ${reason}`, { cause: error });
  } finally {
    clearTimeout(timer);
  }

  let text: string;
  try {
    text = await response.text();
  } catch (error) {
    // A 4xx with an unreadable body is still that status, not an outage.
    if (!response.ok) {
      throw new JudgeHttpError(
        serviceName,
        response.status,
        'response body could not be read',
        parseRetryAfter(response.headers.get('retry-after')),
      );
    }
    const reason = error instanceof Error ? error.message : String(error);
    throw new JudgeTransportError(
      `Could not reach the ${serviceName} judge at ${url}: response body could not be read (${reason})`,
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
}
