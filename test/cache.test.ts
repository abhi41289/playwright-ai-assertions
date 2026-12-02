import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cacheKey, judgeWithCache } from '../src/cache.js';
import { FakeJudge } from '../src/judges/fake.js';

const request = { task: 'meaning' as const, actual: 'Done', reference: 'it succeeded' };
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ai-judge-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('judgeWithCache', () => {
  it('record: calls the judge once, then reuses the saved verdict', async () => {
    const judge = new FakeJudge({ score: 0.9, reasoning: 'ok' });
    Object.assign(judge, { promptVersion: 'abc123def456' });
    const first = await judgeWithCache(judge, request, 'record', dir);
    const second = await judgeWithCache(judge, request, 'record', dir);

    expect(first.fromCache).toBe(false);
    expect(second).toMatchObject({ fromCache: true, verdict: { score: 0.9, reasoning: 'ok' } });
    expect(judge.calls).toHaveLength(1);

    const files = await readdir(dir);
    expect(files).toEqual([`${first.key}.json`]);
    const saved = JSON.parse(await readFile(join(dir, files[0]!), 'utf8')) as Record<string, unknown>;
    expect(saved).toMatchObject({
      judge: 'fake',
      promptVersion: 'abc123def456',
      task: 'meaning',
      actual: 'Done',
      reference: 'it succeeded',
    });
  });

  it('replay: uses saved verdicts and fails on a miss without calling the judge', async () => {
    const judge = new FakeJudge();
    await expect(judgeWithCache(judge, request, 'replay', dir)).rejects.toThrow(
      /No saved verdict.*replay[\s\S]*promptVersion=/s,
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

  it('keys depend on judge, task, text, reference and prompt version', () => {
    const base = cacheKey('ollama:a', request, {}, 'prompt-v1');
    expect(cacheKey('ollama:b', request, {}, 'prompt-v1')).not.toBe(base);
    expect(cacheKey('ollama:a', { ...request, task: 'criterion' }, {}, 'prompt-v1')).not.toBe(base);
    expect(cacheKey('ollama:a', { ...request, actual: 'Done!' }, {}, 'prompt-v1')).not.toBe(base);
    expect(cacheKey('ollama:a', { ...request }, {}, 'prompt-v2')).not.toBe(base);
    expect(cacheKey('ollama:a', { ...request }, {}, 'prompt-v1')).toBe(base);
    expect(cacheKey('ollama:a', { ...request })).not.toBe(base); // no promptVersion → different key
  });

  it('custom judges without promptVersion keep keys stable without a prompt fingerprint', async () => {
    const judge = new FakeJudge({ score: 1, reasoning: 'custom' });
    const first = await judgeWithCache(judge, request, 'record', dir);
    const saved = JSON.parse(await readFile(join(dir, `${first.key}.json`), 'utf8')) as Record<string, unknown>;
    expect(saved.promptVersion).toBeUndefined();
    expect(cacheKey(judge.id, request)).toBe(first.key);
  });
});
