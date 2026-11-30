/**
 * A judge is any model that can decide whether a piece of text meets a criterion.
 * Implementations: Ollama (default), OpenAI-compatible, Anthropic, and FakeJudge for tests.
 */
export interface Judge {
  /** Short identifier shown in reports, e.g. "ollama:llama3.1:8b". */
  readonly id: string;
  evaluate(request: JudgeRequest): Promise<JudgeVerdict>;
}

export type JudgeTask = 'meaning' | 'criterion' | 'grounded';

export interface JudgeRequest {
  task: JudgeTask;
  /** The text under test (e.g. the chatbot reply). */
  actual: string;
  /** Expected meaning, rubric or source context, depending on the task. */
  reference: string;
}

export interface JudgeVerdict {
  pass: boolean;
  /** 0..1, higher means more confident the text meets the reference. */
  score: number;
  /** The judge's explanation, attached to the report. */
  reasoning: string;
  usage?: { inputTokens: number; outputTokens: number };
}

export type CacheMode = 'off' | 'record' | 'replay';

export interface AiJudgeOptions {
  provider: 'ollama' | 'openai-compatible' | 'anthropic';
  model: string;
  baseUrl?: string;
  /** Minimum score to pass. Default 0.7. */
  threshold?: number;
  cache?: CacheMode;
}
