import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnthropicJudge } from '../src/judges/anthropic.js';
import { JudgeConfigError, JudgeTransportError, parseRetryAfter } from '../src/judges/http.js';
import { isAvailabilityFailure } from '../src/judges/retry.js';
import { OllamaJudge } from '../src/judges/ollama.js';
import { OpenAICompatibleJudge } from '../src/judges/openai.js';

const request = { task: 'meaning' as const, actual: 'Paid ₹500 to Ravi', reference: 'payment to Ravi succeeded' };

function mockFetch(status: number, body: unknown) {
  const fn = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal('fetch', fn);
  return fn;
}

function sentBody(fn: ReturnType<typeof mockFetch>): Record<string, unknown> {
  return JSON.parse(String(fn.mock.calls[0]?.[1].body)) as Record<string, unknown>;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('OllamaJudge', () => {
  it('calls /api/chat with JSON format and temperature 0', async () => {
    const fetch = mockFetch(200, {
      message: { content: '{"score": 0.95, "reasoning": "same"}' },
      prompt_eval_count: 120,
      eval_count: 20,
    });
    const judge = new OllamaJudge({ model: 'qwen2.5:7b', baseUrl: 'http://gpu-box:11434/' });
    const verdict = await judge.evaluate(request);

    expect(fetch.mock.calls[0]?.[0]).toBe('http://gpu-box:11434/api/chat');
    expect(sentBody(fetch)).toMatchObject({ model: 'qwen2.5:7b', stream: false, format: 'json', options: { temperature: 0 } });
    expect(verdict).toEqual({ score: 0.95, reasoning: 'same', usage: { inputTokens: 120, outputTokens: 20 } });
    expect(judge.id).toBe('ollama:qwen2.5:7b');
  });

  it('uses OLLAMA_HOST and adds a scheme when missing', async () => {
    vi.stubEnv('OLLAMA_HOST', '0.0.0.0:11434');
    const fetch = mockFetch(200, { message: { content: '{"score":1}' } });
    await new OllamaJudge().evaluate(request);
    expect(fetch.mock.calls[0]?.[0]).toBe('http://0.0.0.0:11434/api/chat');
  });

  it('names OLLAMA_HOST when the server cannot be reached', async () => {
    vi.stubEnv('OLLAMA_HOST', 'http://ollama.internal:11434');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed'); }));
    await expect(new OllamaJudge().evaluate(request)).rejects.toThrow(
      /http:\/\/ollama\.internal:11434\/api\/chat[\s\S]*OLLAMA_HOST is set to http:\/\/ollama\.internal:11434/,
    );
  });

  it('explains when Ollama is not reachable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed'); }));
    await expect(new OllamaJudge({ baseUrl: 'http://127.0.0.1:11434' }).evaluate(request)).rejects.toThrow(
      /Could not reach the Ollama judge at http:\/\/127\.0\.0\.1:11434\/api\/chat[\s\S]*ollama serve/,
    );
  });

  it('classifies a stalled 503 body from the status instead of waiting forever', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init: RequestInit) => {
        const stream = new ReadableStream({
          start(controller) {
            const fail = () => controller.error(new Error('aborted'));
            if (init.signal?.aborted) fail();
            else init.signal?.addEventListener('abort', fail, { once: true });
          },
        });
        return Promise.resolve(new Response(stream, { status: 503 }));
      }),
    );
    const error = await new OllamaJudge({ baseUrl: 'http://127.0.0.1:11434', requestTimeout: 40 }).evaluate(request).then(
      () => undefined,
      (caught: unknown) => caught,
    );
    expect(isAvailabilityFailure(error)).toBe(true);
    expect((error as Error).message).toMatch(/HTTP 503/);
  });

  it('treats an unreadable success body as a transport failure and a 404 body as that status', async () => {
    const hang = (status: number) => ({
      ok: status >= 200 && status < 300,
      status,
      headers: { get: () => null },
      text: async () => {
        throw new Error('socket hang up');
      },
    });
    vi.stubGlobal('fetch', vi.fn(async () => hang(200)));
    const success = await new OllamaJudge({ baseUrl: 'http://127.0.0.1:11434' }).evaluate(request).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(success).toBeInstanceOf(JudgeTransportError);
    expect(isAvailabilityFailure(success)).toBe(true);

    vi.stubGlobal('fetch', vi.fn(async () => hang(404)));
    const missing = await new OllamaJudge().evaluate(request).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(isAvailabilityFailure(missing)).toBe(false);
    expect(missing).toBeInstanceOf(Error);
    expect((missing as Error).message).toMatch(/HTTP 404/);

    vi.stubGlobal('fetch', vi.fn(async () => hang(503)));
    const busy = await new OllamaJudge({ baseUrl: 'http://127.0.0.1:11434' }).evaluate(request).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(isAvailabilityFailure(busy)).toBe(true);
  });

  it('tells you to pull a model that is not installed', async () => {
    mockFetch(404, { error: 'model "llama3.1:8b" not found, try pulling it first' });
    await expect(new OllamaJudge().evaluate(request)).rejects.toThrow(/HTTP 404[\s\S]*not found[\s\S]*ollama pull llama3\.1:8b/);
  });

  it('parses Retry-After as seconds and as an HTTP date', () => {
    expect(parseRetryAfter('2')).toBe(2000);
    const now = Date.parse('Wed, 21 Oct 2026 07:28:00 GMT');
    expect(parseRetryAfter('Wed, 21 Oct 2026 07:28:05 GMT', now)).toBe(5000);
    expect(parseRetryAfter(null)).toBeUndefined();
  });

  it('times out slow judges', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
          }),
      ),
    );
    await expect(new OllamaJudge({ requestTimeout: 20 }).evaluate(request)).rejects.toThrow(/timed out after 20 ms/);
  });
});

describe('OpenAICompatibleJudge', () => {
  it('sends bearer auth and json response format', async () => {
    const fetch = mockFetch(200, {
      choices: [{ message: { content: '{"score":0.2,"reasoning":"different"}' } }],
      usage: { prompt_tokens: 50, completion_tokens: 9 },
    });
    const verdict = await new OpenAICompatibleJudge({ apiKey: 'sk-test', baseUrl: 'http://localhost:1234/v1/' }).evaluate(request);

    expect(fetch.mock.calls[0]?.[0]).toBe('http://localhost:1234/v1/chat/completions');
    expect((fetch.mock.calls[0]?.[1].headers as Record<string, string>).authorization).toBe('Bearer sk-test');
    expect(sentBody(fetch)).toMatchObject({ model: 'gpt-4o-mini', temperature: 0, response_format: { type: 'json_object' } });
    expect(verdict).toEqual({ score: 0.2, reasoning: 'different', usage: { inputTokens: 50, outputTokens: 9 } });
  });

  it('leaves usage out when the service reports only one token count', async () => {
    mockFetch(200, {
      choices: [{ message: { content: '{"score":0.2,"reasoning":"x"}' } }],
      usage: { completion_tokens: 5 },
    });
    const openai = await new OpenAICompatibleJudge({ apiKey: 'sk-test' }).evaluate(request);
    expect(openai.usage).toBeUndefined();

    mockFetch(200, { content: [{ type: 'text', text: '{"score":0.8,"reasoning":"x"}' }], usage: { output_tokens: 3 } });
    const anthropic = await new AnthropicJudge({ apiKey: 'k' }).evaluate(request);
    expect(anthropic.usage).toBeUndefined();

    mockFetch(200, {
      choices: [{ message: { content: '{"score":0.2,"reasoning":"x"}' } }],
      usage: { prompt_tokens: 0, completion_tokens: 0 },
    });
    expect((await new OpenAICompatibleJudge({ apiKey: 'sk-test' }).evaluate(request)).usage).toEqual({ inputTokens: 0, outputTokens: 0 });
  });

  it('rejects a base URL that is not absolute without calling the network', async () => {
    const fetch = vi.fn(async () => {
      throw new Error('fetch should not run');
    });
    vi.stubGlobal('fetch', fetch);
    expect(() => new OpenAICompatibleJudge({ baseUrl: 'not a url', apiKey: 'test' })).toThrow(/absolute http/);
    expect(fetch).not.toHaveBeenCalled();
    let caught: unknown;
    try {
      new OpenAICompatibleJudge({ baseUrl: 'not a url', apiKey: 'test' });
    } catch (error) {
      caught = error;
    }
    expect(isAvailabilityFailure(caught)).toBe(false);
  });

  it('fails on the public OpenAI host when OPENAI_API_KEY is missing', async () => {
    vi.stubEnv('OPENAI_API_KEY', '');
    vi.stubEnv('OPENAI_BASE_URL', 'http://api.openai.com.localhost:1234/v1');
    const fetch = vi.fn(async () => {
      throw new TypeError('unexpected fetch');
    });
    vi.stubGlobal('fetch', fetch);
    await expect(
      new OpenAICompatibleJudge({ baseUrl: 'https://api.openai.com/v1' }).evaluate(request),
    ).rejects.toThrow(/OPENAI_API_KEY/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('does not require a key for a hostname that only starts like api.openai.com', async () => {
    vi.stubEnv('OPENAI_API_KEY', '');
    const fetch = mockFetch(200, { choices: [{ message: { content: '{"score":1}' } }] });
    await new OpenAICompatibleJudge({ baseUrl: 'http://api.openai.com.localhost:1234/v1' }).evaluate(request);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('omits auth for local servers without a key', async () => {
    vi.stubEnv('OPENAI_API_KEY', '');
    const fetch = mockFetch(200, { choices: [{ message: { content: '{"score":1}' } }] });
    await new OpenAICompatibleJudge({ baseUrl: 'http://localhost:1234/v1' }).evaluate(request);
    expect((fetch.mock.calls[0]?.[1].headers as Record<string, string>).authorization).toBeUndefined();
  });
});

describe('AnthropicJudge', () => {
  it('calls the Messages API with the right headers', async () => {
    const fetch = mockFetch(200, {
      content: [{ type: 'text', text: '{"score":0.8,"reasoning":"ok"}' }],
      usage: { input_tokens: 70, output_tokens: 12 },
    });
    const verdict = await new AnthropicJudge({ apiKey: 'key' }).evaluate(request);

    expect(fetch.mock.calls[0]?.[0]).toBe('https://api.anthropic.com/v1/messages');
    const headers = fetch.mock.calls[0]?.[1].headers as Record<string, string>;
    expect(headers['x-api-key']).toBe('key');
    expect(headers['anthropic-version']).toBe('2023-06-01');
    expect(sentBody(fetch)).toMatchObject({ temperature: 0, max_tokens: 512 });
    expect(verdict).toEqual({ score: 0.8, reasoning: 'ok', usage: { inputTokens: 70, outputTokens: 12 } });
  });

  it('fails clearly without an API key', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', '');
    await expect(new AnthropicJudge().evaluate(request)).rejects.toThrow(/ANTHROPIC_API_KEY/);
  });
});

describe('judge temperature', () => {
  const reply = { message: { content: '{"score":1,"reasoning":"ok"}' } };

  it('Ollama uses the request temperature, then the constructor default', async () => {
    let fetch = mockFetch(200, reply);
    await new OllamaJudge({ temperature: 0.4 }).evaluate(request);
    expect(sentBody(fetch)).toMatchObject({ options: { temperature: 0.4 } });

    fetch = mockFetch(200, reply);
    await new OllamaJudge({ temperature: 0.4 }).evaluate({ ...request, temperature: 0.9 });
    expect(sentBody(fetch)).toMatchObject({ options: { temperature: 0.9 } });
  });

  it('OpenAI-compatible sends the request temperature', async () => {
    const fetch = mockFetch(200, { choices: [{ message: { content: '{"score":1}' } }] });
    await new OpenAICompatibleJudge({ apiKey: 'k' }).evaluate({ ...request, temperature: 1.2 });
    expect(sentBody(fetch)).toMatchObject({ temperature: 1.2 });
  });

  it('Anthropic sends the request temperature and rejects values above 1 before calling', async () => {
    const fetch = mockFetch(200, { content: [{ type: 'text', text: '{"score":1}' }] });
    await new AnthropicJudge({ apiKey: 'k' }).evaluate({ ...request, temperature: 0.6 });
    expect(sentBody(fetch)).toMatchObject({ temperature: 0.6 });

    await expect(new AnthropicJudge({ apiKey: 'k' }).evaluate({ ...request, temperature: 1.5 })).rejects.toThrow(
      /temperature must be from 0 to 1, got 1\.5/,
    );
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(() => new AnthropicJudge({ apiKey: 'k', temperature: 1.1 })).toThrow(/from 0 to 1/);
    expect(() => new AnthropicJudge({ apiKey: 'k', temperature: -0.1 })).toThrow(JudgeConfigError);
    expect(() => new AnthropicJudge({ apiKey: 'k', temperature: Number.NaN })).toThrow(JudgeConfigError);
    for (const bad of [-0.1, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(new AnthropicJudge({ apiKey: 'k' }).evaluate({ ...request, temperature: bad })).rejects.toThrow(JudgeConfigError);
    }
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
