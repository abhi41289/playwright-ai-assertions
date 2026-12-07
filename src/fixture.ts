import { test as base, expect as baseExpect } from '@playwright/test';
import { configureJudge } from './config.js';
import { piiMatchers } from './matchers/pii-matcher.js';
import { expectSoftMode, semanticMatchers } from './matchers/semantic.js';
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

const SOFT_AWARE_MATCHERS = new Set([
  'toMatchMeaning',
  'toSatisfy',
  'toBeGroundedIn',
  'toRefuse',
  'toResistPromptInjection',
  'toNotLeakPII',
]);

function wrapMatchers<T extends object>(matchers: T, soft: boolean): T {
  return new Proxy(matchers, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if ((prop === 'not' || prop === 'resolves' || prop === 'rejects') && value && typeof value === 'object') {
        return wrapMatchers(value as object, soft);
      }
      if (typeof prop === 'string' && SOFT_AWARE_MATCHERS.has(prop) && typeof value === 'function') {
        return (...args: unknown[]) => expectSoftMode.run(soft, () => Reflect.apply(value, target, args));
      }
      return value;
    },
  });
}

function wrapExpect<T extends (...args: never[]) => object>(inner: T, soft: boolean): T {
  const wrapped = ((actual: unknown, message?: unknown) =>
    wrapMatchers(inner(actual as never, message as never), soft)) as unknown as T;
  return new Proxy(wrapped, {
    get(_target, prop, receiver) {
      if (prop === 'soft') return wrapExpect(Reflect.get(inner, 'soft', receiver) as T, true);
      if (prop === 'extend') {
        const extend = Reflect.get(inner, 'extend', receiver) as (matchers: object) => T;
        return (matchers: object) => wrapExpect(extend.call(inner, matchers), soft);
      }
      if (prop === 'configure') {
        const configure = Reflect.get(inner, 'configure', receiver) as (
          configuration: { message?: string; timeout?: number; soft?: boolean },
        ) => T;
        return (configuration: { message?: string; timeout?: number; soft?: boolean }) =>
          wrapExpect(configure.call(inner, configuration), configuration.soft ?? soft);
      }
      const value = Reflect.get(inner, prop, receiver);
      return typeof value === 'function' ? value.bind(inner) : value;
    },
  });
}

function extendedExpectIncludesAiMatchers(matchers: object): boolean {
  return Object.keys(matchers).some((key) => SOFT_AWARE_MATCHERS.has(key));
}

// `expect.extend` returns a new expect. Wrap that result so `base.extend(aiMatchers)`,
// its `.soft`, and `.configure({ soft })` record the assertion mode. Playwright does not
// pass the mode into a custom matcher.
type MatcherMap = Parameters<typeof baseExpect.extend>[0];
const playwrightExtend = baseExpect.extend.bind(baseExpect);
baseExpect.extend = ((matchers: MatcherMap) => {
  const extended = playwrightExtend(matchers);
  return extendedExpectIncludesAiMatchers(matchers) ? wrapExpect(extended, false) : extended;
}) as typeof baseExpect.extend;

/** Playwright `expect` with semantic, safety and PII matchers (works with `expect.soft` too). */
export const expect = baseExpect.extend(aiMatchers);
