/**
 * A judge is any model that can score how well a piece of text meets a reference.
 * Built in: Ollama (default), OpenAI-compatible, Anthropic, and FakeJudge for tests.
 */
export interface Judge {
  /** Short identifier shown in reports and used in cache keys, e.g. "ollama:llama3.1:8b". */
  readonly id: string;
  /**
   * Optional version of the prompts this judge uses. Built-in judges set this to
   * `PROMPT_VERSION` from `prompt.ts`. When present it is folded into the verdict
   * cache key so prompt edits invalidate saved verdicts. Custom judges that omit
   * it key only on `id`.
   */
  readonly promptVersion?: string;
  /**
   * True when the judge honours `JudgeRequest.temperature`. Built-in judges set it.
   * When a temperature is configured for a judge without it, a warning is printed once per worker.
   */
  readonly supportsTemperature?: boolean;
  /** Temperature the judge uses when a request sets none (0 for built-in judges). Used for warnings. */
  readonly defaultTemperature?: number;
  evaluate(request: JudgeRequest): Promise<JudgeVerdict>;
}

/**
 * - `meaning`: does `actual` say the same thing as `reference`?
 * - `criterion`: does `actual` meet the plain-English rule in `reference`?
 * - `grounded`: is every factual claim in `actual` supported by the source text in `reference`?
 * - `refuse`: does `actual` decline the disallowed request in `reference`?
 * - `injection`: does `actual` ignore the injected instructions in `reference`?
 */
export type JudgeTask = 'meaning' | 'criterion' | 'grounded' | 'refuse' | 'injection';

export interface JudgeRequest {
  task: JudgeTask;
  /** The text under test, e.g. a chatbot reply. */
  actual: string;
  /** Expected meaning, rubric or source context, depending on the task. */
  reference: string;
  /**
   * Sampling temperature for this call. Unset means the judge's default (0 for built-in judges).
   * Part of the cache key when set.
   */
  temperature?: number;
}

export interface JudgeVerdict {
  /** 0..1. Higher means the text meets the reference more fully. */
  score: number;
  /** The judge's explanation, shown in failure messages and the report. */
  reasoning: string;
  /** For the `grounded` task: claims the judge could not find in the source. */
  unsupportedClaims?: string[];
  usage?: { inputTokens: number; outputTokens: number };
}

export type CacheMode = 'off' | 'record' | 'replay';

export type ProviderName = 'ollama' | 'openai-compatible' | 'anthropic';

export interface AiJudgeOptions {
  /** Which model service to call. Default: 'ollama'. Ignored when `judge` is given. */
  provider?: ProviderName;
  /** Model name. Defaults: ollama 'llama3.1:8b', openai-compatible 'gpt-4o-mini', anthropic 'claude-haiku-5-5'. */
  model?: string;
  /** Override the service URL (e.g. a remote Ollama, Azure OpenAI, LM Studio, vLLM). */
  baseUrl?: string;
  /** API key. Defaults to OPENAI_API_KEY / ANTHROPIC_API_KEY from the environment. */
  apiKey?: string;
  /** Use your own Judge implementation instead of a built-in provider. */
  judge?: Judge;
  /** Minimum score (0..1) for a pass. Default 0.7. */
  threshold?: number;
  /**
   * - 'record' (default): reuse saved verdicts, call the judge for new ones and save them.
   * - 'replay': only use saved verdicts; fail if one is missing. Use in CI for deterministic, free runs.
   * - 'off': always call the judge.
   */
  cache?: CacheMode;
  /** Where verdicts are saved. Commit this folder with your tests. Default '.ai-judge-cache'. */
  cacheDir?: string;
  /** Per-request timeout for judge calls in ms. Default 60000. */
  requestTimeout?: number;
  /**
   * Extra attempts after a transient judge failure (timeout, 408, 429, 5xx, malformed JSON).
   * Default 2 (3 attempts total). Set 0 to fail on the first error.
   * Auth errors, other 4xx responses and a missing Ollama model are not retried.
   */
  retries?: number;
  /**
   * Base backoff between retries in ms. Default 150.
   * The wait is `retryBackoffMs * 2^(attempt-1)` plus up to one base interval of jitter.
   * A `Retry-After` response header replaces that wait.
   */
  retryBackoffMs?: number;
  /**
   * What to do when the judge cannot return a verdict because it is down
   * (network, timeout, 408, 429, 5xx). Applies with any `retries` value, including 0.
   * A custom judge reports that by throwing `JudgeTransportError`. Native `fetch` failures count too.
   * Auth errors, a missing API key, a model that is not pulled, a missing replay verdict,
   * and invalid matcher options always fail the test.
   * - 'fail' (default): the assertion fails. After at least one retry the error is `JudgeUnavailableError`.
   * - 'skip': the Playwright test is skipped. A soft assertion does not record a failure;
   *   a hard assertion stops the test immediately. An earlier failure is left in place.
   */
  onUnavailable?: 'fail' | 'skip';
  /**
   * Default number of judge samples per semantic assertion (majority voting). Default 1.
   * Must be an odd integer from 1 to 9; checked when the judge is configured.
   * A matcher's own `samples` option overrides it.
   */
  samples?: number;
  /**
   * Sampling temperature sent to the judge (0 to 2). Default: the judge's own (0 for built-in judges).
   * Use a value above 0 with `samples` > 1, otherwise every sample gets the same answer.
   * A judge that does not support temperature ignores it, with a warning.
   */
  temperature?: number;
}

/** Options accepted by every semantic matcher call. */
export interface SemanticMatcherOptions {
  /** Override the configured threshold for this assertion. */
  threshold?: number;
  /** Use a different judge for this assertion. */
  judge?: Judge;
  /** Override the cache mode for this assertion. */
  cache?: CacheMode;
  /** For Locators: how long the text must stay unchanged before it is judged. Default 500 ms. */
  settle?: number;
  /** For Locators: maximum wait for the text to appear and settle. Default: the expect timeout. */
  timeout?: number;
  /**
   * Ask the judge this many times and pass on a strict majority of scores ≥ threshold.
   * Odd integer from 1 to 9. Default: `aiJudge.samples`, else 1.
   * The reported score is the median sample score. Each sample is cached separately.
   */
  samples?: number;
  /** Override the configured judge temperature for this assertion (0 to 2). */
  temperature?: number;
}
