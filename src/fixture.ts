import { test as base, expect as baseExpect } from '@playwright/test';
import { configureJudge } from './config.js';
import { piiMatchers } from './matchers/pii-matcher.js';
import { semanticMatchers } from './matchers/semantic.js';
import type { AiJudgeOptions } from './types.js';

/** All matchers, for registering on your own `expect` with `expect.extend(aiMatchers)`. */
export const aiMatchers = { ...semanticMatchers, ...piiMatchers };

export interface AiJudgeWorkerOptions {
  /** Judge settings. Set them in `playwright.config.ts` under `use`. */
  aiJudge: AiJudgeOptions;
}

/**
 * Playwright `test` with an `aiJudge` option.
 *
 * ```ts
 * // playwright.config.ts
 * export default defineConfig<AiJudgeWorkerOptions>({ use: { aiJudge: { provider: 'ollama', model: 'llama3.1:8b' } } });
 * ```
 */
export const test = base.extend<object, AiJudgeWorkerOptions & { _aiJudgeSetup: void }>({
  aiJudge: [{}, { option: true, scope: 'worker' }],
  _aiJudgeSetup: [
    async ({ aiJudge }, use) => {
      configureJudge(aiJudge);
      await use();
    },
    { scope: 'worker', auto: true },
  ],
});

/** Playwright `expect` with semantic, safety and PII matchers (works with `expect.soft` too). */
export const expect = baseExpect.extend(aiMatchers);
