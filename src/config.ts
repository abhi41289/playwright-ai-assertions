import { AnthropicJudge } from './judges/anthropic.js';
import { OllamaJudge } from './judges/ollama.js';
import { OpenAICompatibleJudge } from './judges/openai.js';
import { withRetries } from './judges/retry.js';
import type { AiJudgeOptions, CacheMode, Judge } from './types.js';

export const DEFAULT_THRESHOLD = 0.7;
export const DEFAULT_CACHE_DIR = '.ai-judge-cache';
export const DEFAULT_RETRIES = 2;
export const MAX_SAMPLES = 9;
export const MAX_TEMPERATURE = 2;

const AI_JUDGE_OPTION_KEYS = [
  'provider',
  'model',
  'baseUrl',
  'apiKey',
  'judge',
  'threshold',
  'cache',
  'cacheDir',
  'requestTimeout',
  'retries',
  'retryBackoffMs',
  'onUnavailable',
  'samples',
  'temperature',
] as const satisfies readonly (keyof AiJudgeOptions)[];

type MissingAiJudgeKey = Exclude<keyof AiJudgeOptions, (typeof AI_JUDGE_OPTION_KEYS)[number]>;
const _aiJudgeKeysCovered: MissingAiJudgeKey extends never ? true : MissingAiJudgeKey = true;
void _aiJudgeKeysCovered;

/** Reject typos such as `treshold` before they are silently ignored. */
export function assertKnownAiJudgeOptions(options: object): void {
  const unknown = Object.keys(options).filter((key) => !(AI_JUDGE_OPTION_KEYS as readonly string[]).includes(key));
  if (unknown.length === 0) return;
  throw new Error(
    `Unknown aiJudge option(s): ${unknown.join(', ')}. Valid keys: ${AI_JUDGE_OPTION_KEYS.join(', ')}.`,
  );
}

function assertOnUnavailable(value: AiJudgeOptions['onUnavailable']): void {
  if (value === undefined || value === 'fail' || value === 'skip') return;
  throw new Error(`onUnavailable must be 'fail' or 'skip', got ${JSON.stringify(value)}`);
}

/**
 * Majority voting needs a clear winner, and each sample is a model call.
 * `where` names the option in the error, e.g. 'aiJudge.samples'.
 */
export function assertValidSamples(value: unknown, where = 'samples'): asserts value is number | undefined {
  if (value === undefined) return;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new Error(`${where} must be a positive odd integer (1, 3, 5, 7 or 9), got ${JSON.stringify(value)}.`);
  }
  if (value > MAX_SAMPLES) {
    throw new Error(
      `${where} must be at most ${MAX_SAMPLES}, got ${value}. Each sample is a separate judge call; ` +
        `more than ${MAX_SAMPLES} adds cost without making the vote much more stable.`,
    );
  }
  if (value % 2 === 0) {
    throw new Error(
      `${where} must be odd so the majority vote cannot tie, got ${value}. Use ${value - 1} or ${value + 1}.`,
    );
  }
}

export function assertValidTemperature(value: unknown, where = 'temperature'): asserts value is number | undefined {
  if (value === undefined) return;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > MAX_TEMPERATURE) {
    throw new Error(`${where} must be a number from 0 to ${MAX_TEMPERATURE}, got ${JSON.stringify(value)}.`);
  }
}

function assertValidOptions(options: AiJudgeOptions): void {
  assertKnownAiJudgeOptions(options);
  assertOnUnavailable(options.onUnavailable);
  assertValidSamples(options.samples, 'aiJudge.samples');
  assertValidTemperature(options.temperature, 'aiJudge.temperature');
}

/** Build a judge from options. A custom `judge` wins over `provider`. */
export function createJudge(options: AiJudgeOptions = {}): Judge {
  assertValidOptions(options);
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
    ...(options.temperature !== undefined && { temperature: options.temperature }),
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
  assertValidOptions(options);
  context.options = { ...options };
  context.judge = undefined; // built lazily, so a missing provider only fails when it is used
  warned.clear();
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

export function getOnUnavailable(): 'fail' | 'skip' {
  return context.options.onUnavailable ?? 'fail';
}

/** Samples for one assertion: the matcher's own value, else `aiJudge.samples`, else 1. */
export function getSamples(override?: number): number {
  if (override !== undefined) {
    assertValidSamples(override);
    return override;
  }
  return context.options.samples ?? 1;
}

/** Temperature for one assertion, or undefined for the judge's default. */
export function getTemperature(override?: number): number | undefined {
  if (override !== undefined) {
    assertValidTemperature(override);
    return override;
  }
  return context.options.temperature;
}

const warned = new Set<string>();

/** Print a warning once per worker (reset by `configureJudge`). */
export function warnOnce(message: string): void {
  if (warned.has(message)) return;
  warned.add(message);
  console.warn(`[playwright-ai-assertions] ${message}`);
}

/**
 * Warn about temperature settings that make majority voting misleading:
 * a temperature the judge ignores, or several samples at temperature 0 (all the same answer).
 * `configured` is the temperature from the assertion or `aiJudge`, if any.
 */
export function warnAboutTemperature(judge: Judge, samples: number, configured: number | undefined): void {
  if (configured !== undefined && judge.supportsTemperature !== true) {
    warnOnce(
      `Judge "${judge.id}" does not declare temperature support, so temperature ${configured} may be ignored. ` +
        `Custom judges can read request.temperature and set supportsTemperature: true.`,
    );
    return;
  }
  const effective = configured ?? judge.defaultTemperature;
  if (samples > 1 && judge.supportsTemperature === true && (effective ?? 0) === 0) {
    warnOnce(
      `samples is ${samples} but judge "${judge.id}" runs at temperature 0, so every sample is likely to give the same verdict. ` +
        `Set temperature (for example 0.7) on aiJudge or the assertion to get independent votes.`,
    );
  }
}
