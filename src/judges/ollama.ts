import type { Judge, JudgeRequest, JudgeVerdict } from '../types.js';
import { postJson } from './http.js';
import { buildUserPrompt, parseVerdict, PROMPT_VERSION, SYSTEM_PROMPT } from './prompt.js';

export interface OllamaJudgeOptions {
  model?: string;
  /** Default: OLLAMA_HOST env var or http://localhost:11434 */
  baseUrl?: string;
  requestTimeout?: number;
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
  private readonly model: string;
  private readonly baseUrl: string;
  private readonly timeout: number;

  constructor(options: OllamaJudgeOptions = {}) {
    this.model = options.model ?? 'llama3.1:8b';
    this.baseUrl = trimSlash(options.baseUrl ?? process.env.OLLAMA_HOST ?? 'http://localhost:11434');
    this.timeout = options.requestTimeout ?? 60_000;
    this.id = `ollama:${this.model}`;
  }

  async evaluate(request: JudgeRequest): Promise<JudgeVerdict> {
    const data = (await postJson(
      `${this.baseUrl}/api/chat`,
      {
        model: this.model,
        stream: false,
        format: 'json',
        options: { temperature: 0 },
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: buildUserPrompt(request) },
        ],
      },
      {},
      this.timeout,
      'Ollama',
    )) as OllamaChatResponse;

    const verdict: JudgeVerdict = parseVerdict(data.message?.content ?? '');
    if (data.prompt_eval_count !== undefined || data.eval_count !== undefined) {
      verdict.usage = { inputTokens: data.prompt_eval_count ?? 0, outputTokens: data.eval_count ?? 0 };
    }
    return verdict;
  }
}

function trimSlash(url: string): string {
  const withScheme = /^https?:\/\//.test(url) ? url : `http://${url}`;
  return withScheme.replace(/\/+$/, '');
}
