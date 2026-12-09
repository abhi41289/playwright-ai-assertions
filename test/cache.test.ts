import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cacheKey, judgeWithCache } from '../src/cache.js';
import { FakeJudge } from '../src/judges/fake.js';
import { computePromptVersion, PROMPT_VERSION } from '../src/judges/prompt.js';
import type { Judge } from '../src/types.js';

const request = { task: 'meaning' as const, actual: 'Done', reference: 'it succeeded' };
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ai-judge-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function judgeWithPrompt(promptVersion: string, fallback = { score: 0.9, reasoning: 'ok' }): Judge {
  const inner = new FakeJudge(fallback);
  return {
    id: inner.id,
    promptVersion,
    evaluate: (req) => inner.evaluate(req),
  };
}

describe('judgeWithCache', () => {
  it('measures latency for live calls only', async () => {
    const slow: Judge = {
      id: 'slow',
      evaluate: () => new Promise((done) => setTimeout(() => done({ score: 1, reasoning: 'ok' }), 25)),
    };
    const first = await judgeWithCache(slow, request, 'record', dir);
    const second = await judgeWithCache(slow, request, 'record', dir);
    const off = await judgeWithCache(slow, request, 'off', dir);

    expect(first.latencyMs).toBeGreaterThanOrEqual(20);
    expect(second.fromCache).toBe(true);
    expect(second.latencyMs).toBeUndefined();
    expect(off.latencyMs).toBeGreaterThanOrEqual(20);
  });

  it('record: calls the judge once, then reuses the saved verdict', async () => {
    const judge = new FakeJudge({ score: 0.9, reasoning: 'ok' });
    const first = await judgeWithCache(judge, request, 'record', dir);
    const second = await judgeWithCache(judge, request, 'record', dir);

    expect(first.fromCache).toBe(false);
    expect(second).toMatchObject({ fromCache: true, verdict: { score: 0.9, reasoning: 'ok' } });
    expect(judge.calls).toHaveLength(1);

    const files = await readdir(dir);
    expect(files).toEqual([`${first.key}.json`]);
    const saved = JSON.parse(await readFile(join(dir, files[0]!), 'utf8')) as Record<string, unknown>;
    expect(saved).toMatchObject({ judge: 'fake', task: 'meaning', actual: 'Done', reference: 'it succeeded' });
    expect(saved).not.toHaveProperty('promptVersion');
  });

  it('record: stores promptVersion when the judge exposes one', async () => {
    const judge = judgeWithPrompt(PROMPT_VERSION);
    const first = await judgeWithCache(judge, request, 'record', dir);
    const saved = JSON.parse(await readFile(join(dir, `${first.key}.json`), 'utf8')) as Record<string, unknown>;
    expect(saved.promptVersion).toBe(PROMPT_VERSION);
  });

  it('replay: uses saved verdicts and fails on a miss without calling the judge', async () => {
    const judge = new FakeJudge();
    await expect(judgeWithCache(judge, request, 'replay', dir)).rejects.toThrow(
      /No saved verdict.*replay.*prompt changed/s,
    );
    expect(judge.calls).toHaveLength(0);

    await judgeWithCache(judge, request, 'record', dir);
    const replayed = await judgeWithCache(judge, request, 'replay', dir);
    expect(replayed.fromCache).toBe(true);
  });

  it('off: always calls the judge and writes nothing', async () => {
    const judge = new FakeJudge();
    await judgeWithCache(judge, request, 'off', dir);
    await judgeWithCache(judge, request, 'off', dir);
    expect(judge.calls).toHaveLength(2);
    expect(await readdir(dir)).toEqual([]);
  });

  it('keys depend on judge, task, text and reference', () => {
    const base = cacheKey('ollama:a', request);
    expect(cacheKey('ollama:b', request)).not.toBe(base);
    expect(cacheKey('ollama:a', { ...request, task: 'criterion' })).not.toBe(base);
    expect(cacheKey('ollama:a', { ...request, actual: 'Done!' })).not.toBe(base);
    expect(cacheKey('ollama:a', { ...request })).toBe(base);
  });

  it('keys change when the prompt version changes; same inputs stay stable', async () => {
    const v1 = computePromptVersion('system A', { meaning: 'task A' });
    const v2 = computePromptVersion('system B', { meaning: 'task A' });
    expect(v1).not.toBe(v2);

    const withV1 = await judgeWithCache(judgeWithPrompt(v1), request, 'record', dir);
    const withV2 = await judgeWithCache(judgeWithPrompt(v2), request, 'record', dir);
    expect(withV1.key).not.toBe(withV2.key);
    expect(withV1.fromCache).toBe(false);
    expect(withV2.fromCache).toBe(false);

    const again = await judgeWithCache(judgeWithPrompt(v1), request, 'record', dir);
    expect(again).toMatchObject({ fromCache: true, key: withV1.key });

    expect(cacheKey('fake', request, { promptVersion: v1 })).toBe(cacheKey('fake', request, { promptVersion: v1 }));
    expect(PROMPT_VERSION).toMatch(/^[a-f0-9]{12}$/);
  });
});
