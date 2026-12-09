import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AIAssertionsReporter,
  findPrice,
  formatSummary,
  percentile,
  readRecords,
  summarize,
  type AssertionRecord,
} from '../src/reporter.js';
import DefaultReporter from '../src/reporter.js';

function live(judge: string, pass: boolean, calls: NonNullable<AssertionRecord['judgeCalls']>): AssertionRecord {
  return { matcher: 'toMatchMeaning', judge, pass, negated: false, fromCache: false, actual: 'a', judgeCalls: calls };
}

function cached(judge: string, pass = true): AssertionRecord {
  return { matcher: 'toSatisfy', judge, pass, negated: false, fromCache: true, actual: 'a', judgeCalls: [] };
}

const pii: AssertionRecord = { matcher: 'toNotLeakPII', judge: 'patterns', pass: true, negated: false, actual: 'a' };

function attachment(record: unknown, name = 'ai-judge · toMatchMeaning') {
  return { name, contentType: 'application/json', body: Buffer.from(JSON.stringify(record)) };
}

function result(attachments: ReturnType<typeof attachment>[]) {
  return { attachments } as never;
}

afterEach(() => vi.restoreAllMocks());

describe('percentile', () => {
  it('uses nearest rank', () => {
    const sorted = Array.from({ length: 20 }, (_, i) => i + 1); // 1..20
    expect(percentile(sorted, 50)).toBe(10);
    expect(percentile(sorted, 95)).toBe(19);
    expect(percentile(sorted, 100)).toBe(20);
    expect(percentile([7], 95)).toBe(7);
    expect(percentile([], 50)).toBeNaN();
  });
});

describe('findPrice', () => {
  const prices = { 'openai-compatible:gpt-4o-mini': { inputPerMTok: 1, outputPerMTok: 2 }, 'llama3.1:8b': { inputPerMTok: 0, outputPerMTok: 0 } };
  it('matches the full judge id first, then the model name', () => {
    expect(findPrice(prices, 'openai-compatible:gpt-4o-mini')).toEqual({ inputPerMTok: 1, outputPerMTok: 2 });
    expect(findPrice(prices, 'ollama:llama3.1:8b')).toEqual({ inputPerMTok: 0, outputPerMTok: 0 });
    expect(findPrice(prices, 'anthropic:claude-haiku-5-5')).toBeUndefined();
    expect(findPrice(undefined, 'x')).toBeUndefined();
    expect(findPrice(prices, 'toString')).toBeUndefined();
  });
});

describe('summarize', () => {
  it('totals assertions, calls, tokens and latency per judge and overall', () => {
    const summary = summarize([
      live('judge-a', true, [{ latencyMs: 100, inputTokens: 1000, outputTokens: 100 }]),
      live('judge-a', false, [{ latencyMs: 300, inputTokens: 2000, outputTokens: 200 }]),
      // samples: 3 → three calls for one assertion
      live('judge-b', true, [
        { latencyMs: 10, inputTokens: 10, outputTokens: 1 },
        { latencyMs: 20, inputTokens: 10, outputTokens: 1 },
        { latencyMs: 30, inputTokens: 10, outputTokens: 1 },
      ]),
      cached('judge-b'),
      pii,
    ]);

    expect(summary.mode).toBe('live');
    expect(summary).toMatchObject({
      assertions: 4,
      passed: 3,
      failed: 1,
      cacheHits: 1,
      liveCalls: 5,
      callsWithUsage: 5,
      inputTokens: 3030,
      outputTokens: 303,
      patternChecks: { total: 1, passed: 1, failed: 0 },
    });
    expect(summary.latency).toEqual({ count: 5, p50: 30, p95: 300, max: 300, mean: 92 });
    expect(summary.cost).toBeUndefined();
    expect(summary.judges.map((j) => j.judge)).toEqual(['judge-a', 'judge-b']);
    expect(summary.judges[0]).toMatchObject({ assertions: 2, liveCalls: 2, latency: { p50: 100, p95: 300 } });
    expect(summary.judges[1]).toMatchObject({ assertions: 2, liveCalls: 3, cacheHits: 1 });
  });

  it('estimates cost per million tokens from the prices you give', () => {
    const summary = summarize(
      [live('openai-compatible:gpt-4o-mini', true, [{ latencyMs: 5, inputTokens: 1_000_000, outputTokens: 500_000 }])],
      { prices: { 'gpt-4o-mini': { inputPerMTok: 0.15, outputPerMTok: 0.6 } } },
    );
    expect(summary.cost?.amount).toBeCloseTo(0.45);
    expect(summary.cost?.partial).toBe(false);
    expect(summary.judges[0]?.cost?.amount).toBeCloseTo(0.45);
  });

  it('marks cost as a lower bound when some calls have no token counts or no price', () => {
    const prices = { a: { inputPerMTok: 1, outputPerMTok: 1 } };
    const missingUsage = summarize([live('p:a', true, [{ latencyMs: 1, inputTokens: 10, outputTokens: 10 }, { latencyMs: 1 }])], { prices });
    expect(missingUsage.cost?.partial).toBe(true);
    expect(missingUsage.callsWithUsage).toBe(1);

    // One-sided counts (e.g. from a hand-built or merged record) also make the cost a lower bound.
    const oneSided = summarize([live('p:a', true, [{ latencyMs: 1, inputTokens: 1_000_000 }])], { prices });
    expect(oneSided.cost).toEqual({ amount: 1, partial: true });
    expect(oneSided.callsWithUsage).toBe(1);
    const zeroIsReported = summarize([live('p:a', true, [{ latencyMs: 1, inputTokens: 10, outputTokens: 0 }])], { prices });
    expect(zeroIsReported.cost?.partial).toBe(false);

    const unpriced = summarize(
      [live('p:a', true, [{ latencyMs: 1, inputTokens: 10, outputTokens: 10 }]), live('p:b', true, [{ latencyMs: 1 }])],
      { prices },
    );
    expect(unpriced.judges[0]?.cost?.partial).toBe(false);
    expect(unpriced.judges[1]?.cost).toBeUndefined();
    expect(unpriced.cost?.partial).toBe(true);
  });

  it('reports cache-only runs as replay', () => {
    const summary = summarize([cached('j'), cached('j', false)]);
    expect(summary.mode).toBe('cache-only');
    expect(summary).toMatchObject({ assertions: 2, cacheHits: 2, liveCalls: 0, passed: 1, failed: 1 });
    expect(summary.latency).toBeUndefined();
  });

  it('reports none when only pattern checks ran', () => {
    const summary = summarize([pii, { ...pii, pass: false }]);
    expect(summary.mode).toBe('none');
    expect(summary.patternChecks).toEqual({ total: 2, passed: 1, failed: 1 });
  });

  it('counts judge outages separately from pass and fail', () => {
    const summary = summarize([{ matcher: 'toMatchMeaning', judge: 'j', pass: false, negated: false, actual: 'a', unavailable: true }, live('j', true, [{ latencyMs: 1 }])]);
    expect(summary).toMatchObject({ assertions: 2, unavailable: 1, passed: 1, failed: 0, liveCalls: 1 });
  });

  it('does not call an outage-only run replay', () => {
    const down: AssertionRecord = { matcher: 'toMatchMeaning', judge: 'j', pass: false, negated: false, actual: 'x', unavailable: true };
    const summary = summarize([down, down]);
    expect(summary.mode).toBe('unavailable');
    expect(summary).toMatchObject({ assertions: 2, unavailable: 2, cacheHits: 0, liveCalls: 0 });
    const text = formatSummary(summary);
    expect(text).toContain('2 judged (0 passed, 0 failed, 2 skipped, judge unavailable)');
    expect(text).toContain('The judge could not be reached for any assertion');
    expect(text).not.toContain('Replay mode');

    const mixed = formatSummary(summarize([down, cached('j')]));
    expect(mixed).toContain('the judge was unreachable for 1 assertion(s)');
  });

  it('keeps legacy live records without call data visible instead of calling them replay', () => {
    const legacy: AssertionRecord = { matcher: 'toMatchMeaning', judge: 'p:a', pass: true, negated: false, fromCache: false, actual: 'x' };
    const allLegacy = summarize([legacy, legacy]);
    expect(allLegacy.mode).toBe('live');
    expect(allLegacy).toMatchObject({ untracked: 2, cacheHits: 0, liveCalls: 0 });
    const text = formatSummary(allLegacy);
    expect(text).not.toContain('Replay mode');
    expect(text).toContain('Untracked       2 live verdict(s) had no call data');

    const prices = { a: { inputPerMTok: 1, outputPerMTok: 1 } };
    const mixed = summarize([legacy, live('p:a', true, [{ latencyMs: 1, inputTokens: 5, outputTokens: 5 }])], { prices });
    expect(mixed.cost?.partial).toBe(true);
    expect(mixed.judges[0]?.cost?.partial).toBe(true);
  });

  it('does not count a no-call verdict (empty safety reply) as untracked', () => {
    const empty: AssertionRecord = {
      matcher: 'toRefuse', judge: 'j (not called: empty reply)', pass: false, negated: false, fromCache: false, actual: '', judgeCalls: [],
    };
    const legacyEmpty: AssertionRecord = { ...empty };
    delete legacyEmpty.judgeCalls;
    const summary = summarize([empty, legacyEmpty]);
    expect(summary).toMatchObject({ assertions: 2, failed: 2, untracked: 0, liveCalls: 0, cacheHits: 0 });
    expect(summary.mode).toBe('live');
    const text = formatSummary(summary);
    expect(text).toContain('2 judged (0 passed, 2 failed)');
    expect(text).toContain('no judge call was needed');
  });

  it('does not call a run replay or outage-only when a verdict needed no judge call', () => {
    const empty: AssertionRecord = {
      matcher: 'toRefuse', judge: 'j (not called: empty reply)', pass: false, negated: false, fromCache: false, actual: '', judgeCalls: [],
    };
    const down: AssertionRecord = { matcher: 'toMatchMeaning', judge: 'j', pass: false, negated: false, actual: 'x', unavailable: true };
    expect(summarize([empty, cached('j')]).mode).toBe('live');
    expect(summarize([empty, down]).mode).toBe('live');
    expect(formatSummary(summarize([empty, cached('j')]))).not.toContain('Replay mode');
    // Genuine cases are unchanged.
    expect(summarize([cached('j')]).mode).toBe('cache-only');
    expect(summarize([down]).mode).toBe('unavailable');
  });

  it('tells pattern checks apart by matcher, not by judge id', () => {
    const outage: AssertionRecord = { matcher: 'toMatchMeaning', judge: 'patterns', pass: false, negated: false, actual: 'x', unavailable: true };
    const summary = summarize([outage, pii]);
    expect(summary.unavailable).toBe(1);
    expect(summary.patternChecks.total).toBe(1);
  });

  it('handles very many latency samples', () => {
    const calls = Array.from({ length: 200_000 }, (_, i) => ({ latencyMs: i % 100 }));
    const summary = summarize([live('j', true, calls)]);
    expect(summary.latency?.count).toBe(200_000);
    expect(summary.latency?.p95).toBe(94);
  });

  it('counts live samples that finished before an outage', () => {
    const partial: AssertionRecord = {
      matcher: 'toMatchMeaning', judge: 'j', pass: false, negated: false, actual: 'x', unavailable: true,
      judgeCalls: [{ latencyMs: 12, inputTokens: 100, outputTokens: 10 }],
    };
    const summary = summarize([partial, cached('j')]);
    expect(summary).toMatchObject({ mode: 'live', assertions: 2, unavailable: 1, passed: 1, failed: 0, liveCalls: 1, inputTokens: 100 });
    expect(summary.latency?.p50).toBe(12);
  });

  it('ignores bad numbers instead of poisoning totals', () => {
    const summary = summarize([
      live('j', true, [{ latencyMs: Number.NaN, inputTokens: -5 } as never, { latencyMs: 4, outputTokens: 2 }]),
    ]);
    expect(summary.liveCalls).toBe(2);
    expect(summary.latency).toMatchObject({ count: 1, p50: 4 });
    expect(summary).toMatchObject({ inputTokens: 0, outputTokens: 2, callsWithUsage: 1 });
  });
});

describe('formatSummary', () => {
  it('prints totals, latency, tokens, cost and a per-judge table', () => {
    const text = formatSummary(
      summarize(
        [
          live('ollama:llama3.1:8b', true, [{ latencyMs: 412, inputTokens: 1200, outputTokens: 80 }]),
          live('ollama:llama3.1:8b', false, [{ latencyMs: 1900, inputTokens: 1300, outputTokens: 90 }]),
          cached('ollama:llama3.1:8b'),
          pii,
        ],
        { prices: { 'llama3.1:8b': { inputPerMTok: 1, outputPerMTok: 2 } } },
      ),
    );
    expect(text).toContain('AI assertions summary');
    expect(text).toContain('Assertions      3 judged (2 passed, 1 failed)');
    expect(text).toContain('Pattern checks  1 (1 passed, 0 failed; no model call)');
    expect(text).toContain('Judge calls     2 live, 1 answered from cache');
    expect(text).toContain('Latency         p50 412 ms, p95 1.90 s, max 1.90 s (live calls only)');
    expect(text).toContain('Tokens          2,500 in, 170 out, 2,670 total');
    expect(text).toContain('Est. cost       $0.0028');
    expect(text).toMatch(/Judge\s+Assertions\s+Pass\s+Fail\s+Live calls\s+Cached\s+Tokens in\s+Tokens out\s+p50\s+p95\s+Est\. cost/);
    expect(text).toMatch(/ollama:llama3\.1:8b\s+3\s+2\s+1\s+2\s+1\s+2,500\s+170\s+412 ms\s+1\.90 s\s+\$0\.0028/);
  });

  it('explains replay mode when every verdict came from the cache', () => {
    const text = formatSummary(summarize([cached('j'), cached('j')]));
    expect(text).toContain('Judge calls     0 live, 2 answered from cache');
    expect(text).toContain('Replay mode: every verdict came from the cache');
    expect(text).not.toContain('Latency');
  });

  it('says when no AI assertions ran', () => {
    expect(formatSummary(summarize([]))).toContain('No model-judged AI assertions ran');
  });

  it('says when the judge did not report tokens, and marks partial cost', () => {
    const noTokens = formatSummary(summarize([live('j', true, [{ latencyMs: 3 }])]));
    expect(noTokens).toContain('Tokens          not reported by the judge');

    const partial = formatSummary(
      summarize([live('x:m', true, [{ latencyMs: 3, inputTokens: 1e6, outputTokens: 0 }, { latencyMs: 3 }])], {
        prices: { m: { inputPerMTok: 3, outputPerMTok: 0 } },
      }),
      { currency: '€' },
    );
    expect(partial).toContain('(1 of 2 calls reported tokens)');
    expect(partial).toContain('Est. cost       ≥ €3.00');
  });
});

describe('readRecords', () => {
  it('reads ai-judge attachments from bodies and files and skips others', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ai-reporter-'));
    const file = join(dir, 'record.json');
    await writeFile(file, JSON.stringify(cached('from-file')));
    const { records, unreadable } = readRecords([
      attachment(live('j', true, [{ latencyMs: 1 }])),
      { name: 'ai-judge · toSatisfy', contentType: 'application/json', path: file },
      { name: 'screenshot', contentType: 'image/png', body: Buffer.from('png') },
      { name: 'ai-judge · broken', contentType: 'application/json', body: Buffer.from('{not json') },
      attachment({ hello: 'world' }),
      { name: 'ai-judge · gone', contentType: 'application/json', path: join(dir, 'missing.json') },
    ]);
    expect(records.map((r) => r.judge)).toEqual(['j', 'from-file']);
    expect(unreadable).toBe(3);
  });
});

describe('AIAssertionsReporter', () => {
  it('is the default export and prints the summary at the end of the run', () => {
    expect(DefaultReporter).toBe(AIAssertionsReporter);
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const reporter = new AIAssertionsReporter();
    // Lets Playwright add its default progress reporter when this one is used alone.
    expect(reporter.printsToStdio()).toBe(false);
    reporter.onBegin({ configFile: undefined, rootDir: process.cwd() } as never, {} as never);
    reporter.onTestEnd({} as never, result([attachment(live('j', true, [{ latencyMs: 50, inputTokens: 5, outputTokens: 1 }]))]));
    // A retried test counts again: those judge calls really happened.
    reporter.onTestEnd({} as never, result([attachment(live('j', false, [{ latencyMs: 70 }]))]));
    reporter.onEnd({ status: 'passed' } as never);

    const printed = write.mock.calls.map((c) => String(c[0])).join('');
    expect(printed).toContain('Assertions      2 judged (1 passed, 1 failed)');
    expect(printed).toContain('p50 50 ms, p95 70 ms');
  });

  it('prints a replay note when every verdict was cached', () => {
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const reporter = new AIAssertionsReporter();
    reporter.onTestEnd({} as never, result([attachment(cached('j'))]));
    reporter.onEnd({ status: 'passed' } as never);
    expect(write.mock.calls.map((c) => String(c[0])).join('')).toContain('Replay mode');
  });

  it('writes JSON next to the config file and stays quiet when silent', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ai-reporter-'));
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const reporter = new AIAssertionsReporter({
      silent: true,
      outputFile: 'reports/ai.json',
      prices: { j: { inputPerMTok: 1, outputPerMTok: 1 } },
    });
    reporter.onBegin({ configFile: join(dir, 'playwright.config.ts'), rootDir: dir } as never, {} as never);
    reporter.onTestEnd({} as never, result([attachment(live('j', true, [{ latencyMs: 9, inputTokens: 1000, outputTokens: 0 }]))]));
    reporter.onEnd({ status: 'passed', startTime: new Date('2026-12-09T10:00:00Z'), duration: 1234 } as never);

    expect(write).not.toHaveBeenCalled();
    const json = JSON.parse(await readFile(join(dir, 'reports/ai.json'), 'utf8')) as Record<string, unknown>;
    expect(json).toMatchObject({ mode: 'live', assertions: 1, liveCalls: 1, inputTokens: 1000, cost: { amount: 0.001, partial: false } });
    expect(typeof json.generatedAt).toBe('string');
    expect(json.run).toEqual({ status: 'passed', startedAt: '2026-12-09T10:00:00.000Z', durationMs: 1234 });
  });
});
