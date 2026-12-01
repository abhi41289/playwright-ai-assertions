import { AnthropicJudge } from './judges/anthropic.js';
import { OllamaJudge } from './judges/ollama.js';
import { OpenAICompatibleJudge } from './judges/openai.js';
import { withRetries } from './judges/retry.js';
import type { AiJudgeOptions, CacheMode, Judge } from './types.js';

export const DEFAULT_THRESHOLD = 0.7;
export const DEFAULT_CACHE_DIR = '.ai-judge-cache';
export const DEFAULT_RETRIES = 2;

/** Build a judge from options. A custom `judge` wins over `provider`. */
export function createJudge(options: AiJudgeOptions = {}): Judge {
  const base = options.judge ?? buildProviderJudge(options);
  const retries = options.retries ?? DEFAULT_RETRIES;
  if (retries === 0) return base;
  return withRetries(base, retries, options.retryBackoffMs ?? 150);
}

function buildProviderJudge(options: AiJudgeOptions): Judge {
  const common = {
    ...(options.model !== undefined && { model: options.model }),
    ...(options.baseUrl !== undefined && { baseUrl: options.baseUrl }),
    ...(options.requestTimeout !== undefined && { requestTimeout: options.requestTimeout }),
  };
  const provider = options.provider ?? 'ollama';
  switch (provider) {
    case 'ollama':
      return new OllamaJudge(common);
    case 'openai-compatible':
      return new OpenAICompatibleJudge({ ...common, ...(options.apiKey !== undefined && { apiKey: options.apiKey }) });
    case 'anthropic':
      return new AnthropicJudge({ ...common, ...(options.apiKey !== undefined && { apiKey: options.apiKey }) });
    default:
      throw new Error(`Unknown aiJudge provider "${String(provider)}". Use 'ollama', 'openai-compatible' or 'anthropic'.`);
  }
}

interface JudgeContext {
  options: AiJudgeOptions;
  judge: Judge | undefined;
}

// One Playwright worker is one process, so module state is per worker.
const context: JudgeContext = { options: {}, judge: undefined };

/**
 * Configure the judge for this worker. The `test` fixture calls this from the `aiJudge` option;
 * call it yourself if you register `aiMatchers` on your own `expect`.
 */
export function configureJudge(options: AiJudgeOptions = {}): void {
  context.options = { ...options };
  context.judge = undefined; // built lazily, so a missing provider only fails when it is used
}

/** Replace the judge directly, e.g. with a FakeJudge in tests. Keeps the other options. */
export function setJudge(judge: Judge): void {
  context.options = { ...context.options, judge };
  context.judge = judge;
}

export function getJudge(): Judge {
  context.judge ??= createJudge(context.options);
  return context.judge;
}

export function getThreshold(override?: number): number {
  const value = override ?? context.options.threshold ?? DEFAULT_THRESHOLD;
  if (!(value >= 0 && value <= 1)) throw new Error(`threshold must be between 0 and 1, got ${value}`);
  return value;
}

export function getCacheMode(override?: CacheMode): CacheMode {
  return override ?? context.options.cache ?? 'record';
}

export function getCacheDir(): string {
  return context.options.cacheDir ?? DEFAULT_CACHE_DIR;
}
