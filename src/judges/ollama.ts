import type { Judge, JudgeRequest, JudgeVerdict } from '../types.js';
import { assertAbsoluteHttpUrl, JudgeHttpError, JudgeTransportError, postJson } from './http.js';
import { buildUserPrompt, parseVerdict, PROMPT_VERSION, SYSTEM_PROMPT } from './prompt.js';

export interface OllamaJudgeOptions {
  model?: string;
  /** Default: OLLAMA_HOST env var or http://localhost:11434 */
  baseUrl?: string;
  requestTimeout?: number;
  /** Default sampling temperature. Default 0. A request's own `temperature` overrides it. */
  temperature?: number;
}

interface OllamaChatResponse {
  message?: { content?: string };
  prompt_eval_count?: number;
  eval_count?: number;
}

/** Judge backed by a local (or remote) Ollama server. Test data stays on your network. */
export class OllamaJudge implements Judge {
  readonly id: string;
  readonly promptVersion = PROMPT_VERSION;
  readonly supportsTemperature = true;
  private readonly model: string;
  private readonly baseUrl: string;
  private readonly timeout: number;
  /** Temperature used when a request does not set one. */
  readonly defaultTemperature: number;

  constructor(options: OllamaJudgeOptions = {}) {
    this.model = options.model ?? 'llama3.1:8b';
    this.baseUrl = trimSlash(options.baseUrl ?? process.env.OLLAMA_HOST ?? 'http://localhost:11434');
    assertAbsoluteHttpUrl(this.baseUrl, 'Ollama baseUrl');
    this.timeout = options.requestTimeout ?? 60_000;
    this.defaultTemperature = options.temperature ?? 0;
    this.id = `ollama:${this.model}`;
  }

  async evaluate(request: JudgeRequest): Promise<JudgeVerdict> {
    let data: OllamaChatResponse;
    try {
      data = (await postJson(
        `${this.baseUrl}/api/chat`,
        {
          model: this.model,
          stream: false,
          format: 'json',
          options: { temperature: request.temperature ?? this.defaultTemperature },
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: buildUserPrompt(request) },
          ],
        },
        {},
        this.timeout,
        'Ollama',
      )) as OllamaChatResponse;
    } catch (error) {
      throw explainOllamaError(error, this.baseUrl, this.model);
    }

    const verdict: JudgeVerdict = parseVerdict(data.message?.content ?? '');
    // Ollama leaves out prompt_eval_count when the whole prompt was already in its cache, so 0 is the real count there.
    if (data.prompt_eval_count !== undefined || data.eval_count !== undefined) {
      verdict.usage = { inputTokens: data.prompt_eval_count ?? 0, outputTokens: data.eval_count ?? 0 };
    }
    return verdict;
  }
}

function explainOllamaError(error: unknown, baseUrl: string, model: string): unknown {
  if (error instanceof JudgeHttpError && error.status === 404) {
    return new JudgeHttpError(
      'Ollama',
      404,
      `model "${model}" is not pulled (not found). Run \`ollama pull ${model}\`. Server: ${baseUrl}`,
      error.retryAfterMs,
    );
  }
  if (error instanceof JudgeTransportError) {
    const host = process.env.OLLAMA_HOST;
    const hostNote = host ? ` OLLAMA_HOST is set to ${host}.` : '';
    return new JudgeTransportError(
      `${error.message}. If Ollama is not running, start it with \`ollama serve\`.${hostNote}`,
      { cause: error },
    );
  }
  return error;
}

function trimSlash(url: string): string {
  const withScheme = /^https?:\/\//.test(url) ? url : `http://${url}`;
  return withScheme.replace(/\/+$/, '');
}
