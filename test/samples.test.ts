import { mkdtemp, readdir, readFile, rm, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cacheKey, judgeWithCache, temperatureForKey } from '../src/cache.js';
import { configureJudge, createJudge } from '../src/config.js';
import { FakeJudge } from '../src/judges/fake.js';
import { withRetries } from '../src/judges/retry.js';
import { medianIndex, sampleCacheExtras, semanticMatchers } from '../src/matchers/semantic.js';
import type { Judge, JudgeVerdict, SemanticMatcherOptions } from '../src/types.js';

function matcherState(isNot = false) {
  return {
    isNot,
    timeout: 1000,
    utils: {
      matcherHint: (name: string) => `expect(received).${name}(expected)`,
    },
  };
}

/** A FakeJudge that returns the given scores in order, one per call (then repeats the last). */
function sequenceJudge(scores: number[], options: { supportsTemperature?: boolean } = {}): FakeJudge {
  let n = 0;
  return new FakeJudge(undefined, 'fake', options).when(() => {
    const score = scores[Math.min(n, scores.length - 1)]!;
    n++;
    return { score, reasoning: `sample ${n}` };
  });
}

function check(options: SemanticMatcherOptions = {}, actual = 'Paid Ravi', reference = 'payment succeeded') {
  return semanticMatchers.toMatchMeaning.call(matcherState() as never, actual, reference, options);
}

let dir: string;
let warn: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ai-judge-samples-'));
  warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(async () => {
  warn.mockRestore();
  configureJudge();
  await rm(dir, { recursive: true, force: true });
});

describe('majority voting (samples)', () => {
  it('passes when a strict majority of samples meet the threshold', async () => {
    const judge = sequenceJudge([0.9, 0.2, 0.8]);
    configureJudge({ judge, cache: 'off', retries: 0, threshold: 0.7 });

    const result = await check({ samples: 3, cache: 'off' });
    expect(result.pass).toBe(true);
    expect(judge.calls).toHaveLength(3);
  });

  it('fails when only a minority of samples meet the threshold', async () => {
    const judge = sequenceJudge([0.9, 0.1, 0.1]);
    configureJudge({ judge, cache: 'off', retries: 0, threshold: 0.7 });

    const result = await check({ samples: 3 });
    expect(result.pass).toBe(false);
    expect(result.message()).toMatch(/Pass rate: 33%/);
    expect(result.message()).toMatch(/scores 0\.90, 0\.10, 0\.10/);
  });
});

describe('samples on aiJudge', () => {
  it('applies aiJudge.samples to every assertion', async () => {
    const judge = sequenceJudge([0.9, 0.9, 0.1]);
    configureJudge({ judge, cache: 'off', retries: 0, samples: 3 });

    const result = await check();
    expect(judge.calls).toHaveLength(3);
    expect(result.message()).toMatch(/Pass rate: 67%/);
  });

  it('lets the assertion override aiJudge.samples', async () => {
    const judge = sequenceJudge([0.9]);
    configureJudge({ judge, cache: 'off', retries: 0, samples: 5 });

    await check({ samples: 1 });
    expect(judge.calls).toHaveLength(1);
  });

  it('rejects even, too large, zero and fractional values when the judge is configured', () => {
    expect(() => configureJudge({ samples: 4 })).toThrow(/aiJudge\.samples must be odd.*got 4\. Use 3 or 5/);
    expect(() => configureJudge({ samples: 11 })).toThrow(/aiJudge\.samples must be at most 9, got 11/);
    expect(() => configureJudge({ samples: 0 })).toThrow(/positive odd integer/);
    expect(() => configureJudge({ samples: 2.5 })).toThrow(/positive odd integer/);
    expect(() => configureJudge({ samples: '3' as unknown as number })).toThrow(/positive odd integer/);
    expect(() => createJudge({ samples: 2, retries: 0 })).toThrow(/must be odd/);
    for (const ok of [1, 3, 5, 7, 9]) expect(() => configureJudge({ samples: ok })).not.toThrow();
  });

  it('rejects an invalid per-assertion samples value before calling the judge', async () => {
    const judge = sequenceJudge([0.9]);
    configureJudge({ judge, cache: 'off', retries: 0 });

    await expect(check({ samples: 2 })).rejects.toThrow(/samples must be odd/);
    await expect(check({ samples: 10 })).rejects.toThrow(/at most 9/);
    expect(judge.calls).toHaveLength(0);
  });
});

describe('median score', () => {
  it('reports the median score and the median sample reasoning, not the mean', async () => {
    const judge = sequenceJudge([0.9, 0.2, 0.8]);
    configureJudge({ judge, cache: 'off', retries: 0 });

    const result = await check({ samples: 3 });
    // Mean would be 0.63; the median is 0.80 from the third sample.
    expect(result.message()).toMatch(/median score 0\.80/);
    expect(result.message()).toMatch(/Median sample: sample 3/);
    expect(result.message()).not.toMatch(/mean score/);
  });

  it('ignores one outlier with five samples', async () => {
    const judge = sequenceJudge([1, 0.1, 0.75, 0.2, 0.9]);
    configureJudge({ judge, cache: 'off', retries: 0 });

    const result = await check({ samples: 5 });
    expect(result.pass).toBe(true);
    expect(result.message()).toMatch(/median score 0\.75/);
  });

  it('medianIndex picks the middle score and keeps call order on ties', () => {
    expect(medianIndex([0.9, 0.2, 0.8])).toBe(2);
    expect(medianIndex([0.5])).toBe(0);
    expect(medianIndex([0.7, 0.7, 0.7])).toBe(1);
    expect(medianIndex([0.1, 0.9, 0.3, 0.8, 0.6])).toBe(4);
  });

  it('agrees with the majority for odd sample counts', () => {
    const threshold = 0.7;
    const cases = [
      [0.9, 0.2, 0.8],
      [0.69, 0.71, 0.1],
      [0.7, 0.7, 0.1, 0.1, 0.7],
      [0.2, 0.3, 0.9, 0.95, 0.1],
    ];
    for (const scores of cases) {
      const median = scores[medianIndex(scores)]!;
      const majority = scores.filter((s) => s >= threshold).length > scores.length / 2;
      expect(median >= threshold).toBe(majority);
    }
  });
});

describe('per-sample cache', () => {
  it('saves each sample under its own key and replays them in order', async () => {
    const recorder = sequenceJudge([0.9, 0.2, 0.8]);
    configureJudge({ judge: recorder, cache: 'record', cacheDir: dir, retries: 0 });
    const live = await check({ samples: 3 });
    expect(recorder.calls).toHaveLength(3);

    const files = (await readdir(dir)).sort();
    expect(files).toHaveLength(3);
    const records = await Promise.all(files.map(async (f) => JSON.parse(await readFile(join(dir, f), 'utf8'))));
    expect(records.map((r: { sample?: number; verdict: JudgeVerdict }) => [r.sample ?? 0, r.verdict.score]).sort())
      .toEqual([[0, 0.9], [1, 0.2], [2, 0.8]]);

    const replayer = sequenceJudge([0]);
    configureJudge({ judge: replayer, cache: 'replay', cacheDir: dir, retries: 0 });
    const replayed = await check({ samples: 3 });
    expect(replayer.calls).toHaveLength(0);
    expect(replayed.pass).toBe(live.pass);
    expect(replayed.message()).toMatch(/scores 0\.90, 0\.20, 0\.80\) \[saved verdicts\]/);
    expect(replayed.message()).toMatch(/median score 0\.80/);
  });

  it('shares sample 0 with the single-sample key and only calls the judge for new samples', async () => {
    const judge = sequenceJudge([0.9, 0.3, 0.8, 0.85, 0.1]);
    configureJudge({ judge, cache: 'record', cacheDir: dir, retries: 0 });

    await check();
    expect(judge.calls).toHaveLength(1);
    await check({ samples: 3 });
    expect(judge.calls).toHaveLength(3);
    const five = await check({ samples: 5 });
    expect(judge.calls).toHaveLength(5);
    expect(five.message()).toMatch(/\[3\/5 saved\]/);
    expect(five.message()).toMatch(/scores 0\.90, 0\.30, 0\.80, 0\.85, 0\.10/);
  });

  it('uses a distinct key per sample index, and the plain key for sample 0', () => {
    const request = { task: 'meaning' as const, actual: 'a', reference: 'b' };
    const keys = [0, 1, 2].map((i) => cacheKey('fake', request, sampleCacheExtras(i)));
    expect(new Set(keys).size).toBe(3);
    expect(keys[0]).toBe(cacheKey('fake', request));
  });

  it('replay names the missing sample', async () => {
    const judge = sequenceJudge([0.9, 0.2, 0.8]);
    configureJudge({ judge, cache: 'record', cacheDir: dir, retries: 0 });
    await check({ samples: 3 });

    const request = { task: 'meaning' as const, actual: 'Paid Ravi', reference: 'payment succeeded' };
    await unlink(join(dir, `${cacheKey('fake', request, { sample: 2 })}.json`));

    configureJudge({ judge, cache: 'replay', cacheDir: dir, retries: 0 });
    await expect(check({ samples: 3 })).rejects.toThrow(/No saved verdict.*sample 3 of 3/);

    await unlink(join(dir, `${cacheKey('fake', request)}.json`));
    await expect(check({ samples: 3 })).rejects.toThrow(/No saved verdict.*sample 1 of 3/);
  });
});

describe('temperature', () => {
  it('sends the configured temperature and lets the assertion override it', async () => {
    const judge = sequenceJudge([0.9], { supportsTemperature: true });
    configureJudge({ judge, cache: 'off', retries: 0, temperature: 0.7 });

    await check();
    await check({ temperature: 0.3 });
    expect(judge.calls.map((c) => c.temperature)).toEqual([0.7, 0.3]);
    expect(warn).not.toHaveBeenCalled();
  });

  it('leaves temperature unset when none is configured', async () => {
    const judge = sequenceJudge([0.9]);
    configureJudge({ judge, cache: 'off', retries: 0 });
    await check();
    expect(judge.calls[0]).not.toHaveProperty('temperature');
  });

  it('rejects out-of-range values at setup and per assertion', async () => {
    expect(() => configureJudge({ temperature: -0.1 })).toThrow(/aiJudge\.temperature must be a number from 0 to 2/);
    expect(() => configureJudge({ temperature: 2.5 })).toThrow(/from 0 to 2/);
    expect(() => configureJudge({ temperature: Number.NaN })).toThrow(/from 0 to 2/);
    configureJudge({ judge: sequenceJudge([0.9]), cache: 'off', retries: 0 });
    await expect(check({ temperature: 5 })).rejects.toThrow(/temperature must be a number from 0 to 2/);
  });

  it('warns once when the judge does not support temperature, and still runs', async () => {
    const judge = sequenceJudge([0.9]);
    configureJudge({ judge, cache: 'off', retries: 0, temperature: 0.7 });

    const result = await check();
    await check();
    expect(result.pass).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toMatch(/does not declare temperature support.*0\.7 may be ignored/);
  });

  it('warns once when several samples run at temperature 0', async () => {
    const judge = sequenceJudge([0.9], { supportsTemperature: true });
    configureJudge({ judge, cache: 'off', retries: 0, samples: 3 });

    await check();
    await check();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toMatch(/samples is 3 .*temperature 0/);

    warn.mockClear();
    configureJudge({ judge, cache: 'off', retries: 0, samples: 3, temperature: 0.7 });
    await check();
    expect(warn).not.toHaveBeenCalled();
  });

  it('does not warn about temperature 0 for a single sample', async () => {
    const judge = sequenceJudge([0.9], { supportsTemperature: true });
    configureJudge({ judge, cache: 'off', retries: 0 });
    await check();
    expect(warn).not.toHaveBeenCalled();
  });

  it('respects a judge default temperature for the warning and the cache key', async () => {
    const inner = sequenceJudge([0.9]);
    const judge: Judge = {
      id: 'warm',
      supportsTemperature: true,
      defaultTemperature: 0.8,
      evaluate: (r) => inner.evaluate(r),
    };
    configureJudge({ judge, cache: 'record', cacheDir: dir, retries: 0, samples: 3 });
    await check();
    expect(warn).not.toHaveBeenCalled();

    const [file] = (await readdir(dir)).filter((f) => !f.includes('.tmp')).sort();
    const record = JSON.parse(await readFile(join(dir, file!), 'utf8')) as { temperature?: number };
    expect(record.temperature).toBe(0.8);
  });

  it('keys an explicit 0 separately when the judge default is unknown', async () => {
    const request = { task: 'meaning' as const, actual: 'a', reference: 'b' };
    const judge = new FakeJudge({ score: 0.9, reasoning: 'ok' });
    const plain = await judgeWithCache(judge, request, 'record', dir);
    const zero = await judgeWithCache(judge, { ...request, temperature: 0 }, 'record', dir);
    expect(zero.key).not.toBe(plain.key);
    expect(zero.fromCache).toBe(false);
    expect(temperatureForKey(undefined, undefined)).toBeUndefined();
    expect(temperatureForKey(0, undefined)).toBe(0);
    expect(temperatureForKey(undefined, 0)).toBeUndefined();
    expect(temperatureForKey(0, 0)).toBeUndefined();
    expect(temperatureForKey(undefined, 0.8)).toBe(0.8);
  });

  it('keys verdicts on a non-zero temperature but not on a known default of 0', async () => {
    const request = { task: 'meaning' as const, actual: 'a', reference: 'b' };
    const inner = new FakeJudge({ score: 0.9, reasoning: 'ok' });
    const judge: Judge = { id: 'fake', supportsTemperature: true, defaultTemperature: 0, evaluate: (r) => inner.evaluate(r) };
    const plain = await judgeWithCache(judge, request, 'record', dir);
    const zero = await judgeWithCache(judge, { ...request, temperature: 0 }, 'record', dir);
    const warm = await judgeWithCache(judge, { ...request, temperature: 0.7 }, 'record', dir);
    expect(zero.key).toBe(plain.key);
    expect(zero.fromCache).toBe(true);
    expect(warm.key).not.toBe(plain.key);
    expect(warm.fromCache).toBe(false);
  });

  it('withRetries keeps temperature support visible', () => {
    const judge: Judge = {
      id: 'x',
      supportsTemperature: true,
      defaultTemperature: 0.5,
      evaluate: async () => ({ score: 1, reasoning: '' }),
    };
    const wrapped = withRetries(judge, 2);
    expect(wrapped.supportsTemperature).toBe(true);
    expect(wrapped.defaultTemperature).toBe(0.5);
  });

  it('built-in judges declare temperature support', () => {
    for (const provider of ['ollama', 'openai-compatible', 'anthropic'] as const) {
      const judge = createJudge({ provider, temperature: 0.4 });
      expect(judge.supportsTemperature).toBe(true);
      expect(judge.defaultTemperature).toBe(0.4);
    }
  });
});
