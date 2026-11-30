import type { Locator } from '@playwright/test';

export function isLocator(value: unknown): value is Locator {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Locator).innerText === 'function' &&
    typeof (value as Locator).waitFor === 'function'
  );
}

export interface ResolveTextOptions {
  /** How long the text must stay unchanged. Default 500 ms. */
  settle: number;
  /** Total time allowed. */
  timeout: number;
  /** Poll interval. Default 100 ms. */
  interval?: number;
}

/**
 * Turn the matcher's subject into text.
 * - string: used as is.
 * - Locator: waits for the element, then for its text to be non-empty and unchanged for `settle` ms,
 *   so a streamed chatbot reply is judged once it has finished, not halfway through.
 */
export async function resolveText(subject: unknown, options: ResolveTextOptions): Promise<string> {
  if (typeof subject === 'string') return subject;
  if (!isLocator(subject)) {
    throw new Error(`Expected a string or a Playwright Locator, got ${describe(subject)}`);
  }

  const deadline = Date.now() + options.timeout;
  const interval = options.interval ?? 100;
  try {
    await subject.waitFor({ state: 'attached', timeout: options.timeout });
  } catch {
    throw new Error(`Element not found within ${options.timeout} ms: ${String(subject)}`);
  }

  let last = '';
  let stableSince = Date.now();
  for (;;) {
    const remaining = deadline - Date.now();
    const current = (await subject.innerText({ timeout: Math.max(remaining, 1) })).trim();
    if (current !== last) {
      last = current;
      stableSince = Date.now();
    } else if (current !== '' && Date.now() - stableSince >= options.settle) {
      return current;
    }
    if (Date.now() + interval > deadline) {
      if (last !== '') {
        throw new Error(
          `Text did not stop changing within ${options.timeout} ms (needed ${options.settle} ms without changes). Last text: "${truncate(last)}"`,
        );
      }
      throw new Error(`Element stayed empty for ${options.timeout} ms.`);
    }
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
}

function describe(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'an array';
  return typeof value;
}

export function truncate(text: string, max = 200): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}
