import { describe, expect, it } from 'vitest';
import { assertKnownAiJudgeOptions, configureJudge, createJudge, getCacheMode, getJudge, getOnUnavailable, getThreshold, setJudge } from '../src/config.js';
import type { AiJudgeOptions } from '../src/types.js';
import { FakeJudge } from '../src/judges/fake.js';

describe('createJudge', () => {
  it('defaults to Ollama', () => {
    expect(createJudge().id).toBe('ollama:llama3.1:8b');
  });

  it('builds each provider', () => {
    expect(createJudge({ provider: 'openai-compatible', model: 'gpt-4.1-mini' }).id).toBe('openai-compatible:gpt-4.1-mini');
    expect(createJudge({ provider: 'anthropic' }).id).toBe('anthropic:claude-haiku-5-5');
  });

  it('prefers a custom judge', () => {
    const fake = new FakeJudge();
    expect(createJudge({ provider: 'anthropic', judge: fake, retries: 0 })).toBe(fake);
  });

  it('wraps providers with retries by default', async () => {
    const wrapped = createJudge({ retries: 2 });
    expect(wrapped.id).toBe('ollama:llama3.1:8b');
    expect(createJudge({ retries: 0 })).not.toBe(wrapped);
  });

  it('rejects unknown providers', () => {
    expect(() => createJudge({ provider: 'gemini' as never })).toThrow(/Unknown aiJudge provider "gemini"/);
  });

  it('rejects unknown option keys and names the valid ones', () => {
    const options = { treshold: 0.5 } as AiJudgeOptions;
    expect(() => assertKnownAiJudgeOptions(options)).toThrow(/Unknown aiJudge option\(s\): treshold/);
    expect(() => createJudge(options)).toThrow(/Valid keys:.*threshold/);
    expect(() => configureJudge(options)).toThrow(/treshold/);
  });

  it('rejects an unknown onUnavailable value', () => {
    expect(() => createJudge({ onUnavailable: 'ignore' as 'fail' })).toThrow(/onUnavailable must be 'fail' or 'skip'/);
  });
});

describe('judge context', () => {
  it('configureJudge sets options; setJudge swaps only the judge', () => {
    configureJudge({ threshold: 0.8, cache: 'replay', model: 'qwen2.5:7b' });
    expect(getJudge().id).toBe('ollama:qwen2.5:7b');
    expect(getThreshold()).toBe(0.8);
    expect(getThreshold(0.5)).toBe(0.5);
    expect(getCacheMode()).toBe('replay');

    const fake = new FakeJudge();
    setJudge(fake);
    expect(getJudge()).toBe(fake);
    expect(getThreshold()).toBe(0.8);

    configureJudge({ onUnavailable: 'skip' });
    expect(getOnUnavailable()).toBe('skip');
    configureJudge();
    expect(getCacheMode()).toBe('record');
    expect(getThreshold()).toBe(0.7);
    expect(getOnUnavailable()).toBe('fail');
  });

  it('validates thresholds', () => {
    expect(() => getThreshold(1.5)).toThrow(/between 0 and 1/);
  });
});
