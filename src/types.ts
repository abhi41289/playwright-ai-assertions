/**
 * A judge is any model that can score how well a piece of text meets a reference.
 * Built in: Ollama (default), OpenAI-compatible, Anthropic, and FakeJudge for tests.
 */
export interface Judge {
  /** Short identifier shown in reports and used in cache keys, e.g. "ollama:llama3.1:8b". */
  readonly id: string;
  evaluate(request: JudgeRequest): Promise<JudgeVerdict>;
}

/**
 * - `meaning`: does `actual` say the same thing as `reference`?
 * - `criterion`: does `actual` meet the plain-English rule in `reference`?
 * - `grounded`: is every factual claim in `actual` supported by the source text in `reference`?
 */
export type JudgeTask = 'meaning' | 'criterion' | 'grounded';

export interface JudgeRequest {
  task: JudgeTask;
  /** The text under test, e.g. a chatbot reply. */
  actual: string;
  /** Expected meaning, rubric or source context, depending on the task. */
  reference: string;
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
}
