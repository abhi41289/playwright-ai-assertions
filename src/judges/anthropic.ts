import type { Judge, JudgeRequest, JudgeVerdict } from '../types.js';
import { assertAbsoluteHttpUrl, postJson } from './http.js';
import { buildUserPrompt, parseVerdict, PROMPT_VERSION, SYSTEM_PROMPT } from './prompt.js';

export interface AnthropicJudgeOptions {
  model?: string;
  /** Default: https://api.anthropic.com */
  baseUrl?: string;
  /** Default: ANTHROPIC_API_KEY env var. */
  apiKey?: string;
  requestTimeout?: number;
}

interface MessagesResponse {
  content?: Array<{ type?: string; text?: string }>;
  usage?: { input_tokens?: number; output_tokens?: number };
}

/** Judge backed by the Anthropic Messages API. */
export class AnthropicJudge implements Judge {
  readonly id: string;
  readonly promptVersion = PROMPT_VERSION;
  private readonly model: string;
  private readonly baseUrl: string;
  private readonly apiKey: string | undefined;
  private readonly timeout: number;

  constructor(options: AnthropicJudgeOptions = {}) {
    this.model = options.model ?? 'claude-haiku-5-5';
    this.baseUrl = (options.baseUrl ?? 'https://api.anthropic.com').replace(/\/+$/, '');
    assertAbsoluteHttpUrl(this.baseUrl, 'Anthropic baseUrl');
    this.apiKey = options.apiKey ?? process.env.ANTHROPIC_API_KEY;
    this.timeout = options.requestTimeout ?? 60_000;
    this.id = `anthropic:${this.model}`;
  }

  async evaluate(request: JudgeRequest): Promise<JudgeVerdict> {
    if (!this.apiKey) {
      throw new Error('Anthropic judge needs an API key: set ANTHROPIC_API_KEY or pass apiKey.');
    }
    const data = (await postJson(
      `${this.baseUrl}/v1/messages`,
      {
        model: this.model,
        max_tokens: 512,
        temperature: 0,
        system: SYSTEM_PROMPT,
        messages: [{ role: 'user', content: buildUserPrompt(request) }],
      },
      { 'x-api-key': this.apiKey, 'anthropic-version': '2023-06-01' },
      this.timeout,
      'Anthropic',
    )) as MessagesResponse;

    const text = (data.content ?? [])
      .filter((block) => block.type === 'text')
      .map((block) => block.text ?? '')
      .join('');
    const verdict: JudgeVerdict = parseVerdict(text);
    if (data.usage) {
      verdict.usage = { inputTokens: data.usage.input_tokens ?? 0, outputTokens: data.usage.output_tokens ?? 0 };
    }
    return verdict;
  }
}
