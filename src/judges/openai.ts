import type { Judge, JudgeRequest, JudgeVerdict } from '../types.js';
import { assertAbsoluteHttpUrl, postJson } from './http.js';
import { buildUserPrompt, parseVerdict, PROMPT_VERSION, SYSTEM_PROMPT } from './prompt.js';

export interface OpenAICompatibleJudgeOptions {
  model?: string;
  /** Default: OPENAI_BASE_URL env var or https://api.openai.com/v1 */
  baseUrl?: string;
  /** Default: OPENAI_API_KEY env var. Optional for local servers such as LM Studio. */
  apiKey?: string;
  requestTimeout?: number;
  /** Default sampling temperature. Default 0. A request's own `temperature` overrides it. */
  temperature?: number;
}

interface ChatCompletionResponse {
  choices?: Array<{ message?: { content?: string | null } }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

/** Judge for OpenAI and any OpenAI-compatible API (Azure OpenAI, LM Studio, vLLM, OpenRouter, ...). */
export class OpenAICompatibleJudge implements Judge {
  readonly id: string;
  readonly promptVersion = PROMPT_VERSION;
  readonly supportsTemperature = true;
  private readonly model: string;
  private readonly baseUrl: string;
  private readonly apiKey: string | undefined;
  private readonly timeout: number;
  /** Temperature used when a request does not set one. */
  readonly defaultTemperature: number;

  constructor(options: OpenAICompatibleJudgeOptions = {}) {
    this.model = options.model ?? 'gpt-4o-mini';
    this.baseUrl = (options.baseUrl ?? process.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1').replace(/\/+$/, '');
    assertAbsoluteHttpUrl(this.baseUrl, 'OpenAI-compatible baseUrl');
    this.apiKey = options.apiKey ?? process.env.OPENAI_API_KEY;
    this.timeout = options.requestTimeout ?? 60_000;
    this.defaultTemperature = options.temperature ?? 0;
    this.id = `openai-compatible:${this.model}`;
  }

  async evaluate(request: JudgeRequest): Promise<JudgeVerdict> {
    const hostedByOpenAi = isHostedOpenAi(this.baseUrl);
    if (!this.apiKey && hostedByOpenAi) {
      throw new Error('OpenAI-compatible judge needs an API key: set OPENAI_API_KEY or pass apiKey.');
    }
    const headers: Record<string, string> = {};
    if (this.apiKey) headers.authorization = `Bearer ${this.apiKey}`;

    const data = (await postJson(
      `${this.baseUrl}/chat/completions`,
      {
        model: this.model,
        temperature: request.temperature ?? this.defaultTemperature,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: buildUserPrompt(request) },
        ],
      },
      headers,
      this.timeout,
      'OpenAI-compatible',
    )) as ChatCompletionResponse;

    const verdict: JudgeVerdict = parseVerdict(data.choices?.[0]?.message?.content ?? '');
    // Only when both counts are present: a substituted 0 would make a cost estimate look complete.
    if (typeof data.usage?.prompt_tokens === 'number' && typeof data.usage.completion_tokens === 'number') {
      verdict.usage = { inputTokens: data.usage.prompt_tokens, outputTokens: data.usage.completion_tokens };
    }
    return verdict;
  }
}

function isHostedOpenAi(baseUrl: string): boolean {
  try {
    return new URL(baseUrl).hostname === 'api.openai.com';
  } catch {
    return false;
  }
}
