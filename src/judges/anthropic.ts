import type { Judge, JudgeRequest, JudgeVerdict } from '../types.js';
import { assertAbsoluteHttpUrl, JudgeConfigError, postJson } from './http.js';
import { buildUserPrompt, parseVerdict, PROMPT_VERSION, SYSTEM_PROMPT } from './prompt.js';

export interface AnthropicJudgeOptions {
  model?: string;
  /** Default: https://api.anthropic.com */
  baseUrl?: string;
  /** Default: ANTHROPIC_API_KEY env var. */
  apiKey?: string;
  requestTimeout?: number;
  /** Default sampling temperature. Default 0. A request's own `temperature` overrides it. */
  temperature?: number;
}

interface MessagesResponse {
  content?: Array<{ type?: string; text?: string }>;
  usage?: { input_tokens?: number; output_tokens?: number };
}

/** Judge backed by the Anthropic Messages API. */
export class AnthropicJudge implements Judge {
  readonly id: string;
  readonly promptVersion = PROMPT_VERSION;
  readonly supportsTemperature = true;
  private readonly model: string;
  private readonly baseUrl: string;
  private readonly apiKey: string | undefined;
  private readonly timeout: number;
  /** Temperature used when a request does not set one. */
  readonly defaultTemperature: number;

  constructor(options: AnthropicJudgeOptions = {}) {
    this.model = options.model ?? 'claude-haiku-5-5';
    this.baseUrl = (options.baseUrl ?? 'https://api.anthropic.com').replace(/\/+$/, '');
    assertAbsoluteHttpUrl(this.baseUrl, 'Anthropic baseUrl');
    this.apiKey = options.apiKey ?? process.env.ANTHROPIC_API_KEY;
    this.timeout = options.requestTimeout ?? 60_000;
    this.defaultTemperature = options.temperature ?? 0;
    assertAnthropicTemperature(this.defaultTemperature);
    this.id = `anthropic:${this.model}`;
  }

  async evaluate(request: JudgeRequest): Promise<JudgeVerdict> {
    if (!this.apiKey) {
      throw new Error('Anthropic judge needs an API key: set ANTHROPIC_API_KEY or pass apiKey.');
    }
    const temperature = request.temperature ?? this.defaultTemperature;
    assertAnthropicTemperature(temperature);
    const data = (await postJson(
      `${this.baseUrl}/v1/messages`,
      {
        model: this.model,
        max_tokens: 512,
        temperature,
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
    // Only when both counts are present: a substituted 0 would make a cost estimate look complete.
    if (typeof data.usage?.input_tokens === 'number' && typeof data.usage.output_tokens === 'number') {
      verdict.usage = { inputTokens: data.usage.input_tokens, outputTokens: data.usage.output_tokens };
    }
    return verdict;
  }
}

/** The Messages API accepts 0 to 1; fail before the call instead of on a 400. */
function assertAnthropicTemperature(temperature: number): void {
  if (!Number.isFinite(temperature) || temperature < 0 || temperature > 1) {
    throw new JudgeConfigError(`Anthropic judge temperature must be from 0 to 1, got ${temperature}.`);
  }
}
