import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

// Runs e2e/reporter-fixture with the reporter in a child Playwright process and checks its output.
const config = fileURLToPath(new URL('./reporter-fixture/playwright.config.ts', import.meta.url));
const cli = fileURLToPath(new URL('../node_modules/@playwright/test/cli.js', import.meta.url));

function runFixture(env: Record<string, string>) {
  const childEnv: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    // Do not leak this run's worker/test variables into the child run.
    if (!key.startsWith('TEST_') && !key.startsWith('PW_') && !key.startsWith('PLAYWRIGHT_') && key !== 'CI') {
      childEnv[key] = value;
    }
  }
  const run = spawnSync(process.execPath, [cli, 'test', '-c', config], {
    env: { ...childEnv, ...env, FORCE_COLOR: '0' },
    encoding: 'utf8',
    timeout: 90_000,
  });
  return { status: run.status, output: `${run.stdout}${run.stderr}` };
}

test.describe('AIAssertionsReporter in a real run', () => {
  test.describe.configure({ mode: 'serial' });
  test.setTimeout(180_000);

  let dir: string;
  test.beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'ai-reporter-e2e-'));
  });
  test.afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test('live run: prints calls, latency, tokens and cost, and writes JSON', () => {
    const reportFile = join(dir, 'live.json');
    const { status, output } = runFixture({
      AI_CACHE: 'record',
      AI_CACHE_DIR: join(dir, 'cache'),
      AI_REPORT_FILE: reportFile,
      AI_FIXTURE_OUT: join(dir, 'out-live'),
    });
    expect(status, output).toBe(0);

    // passes (1 call) + negated (1) + samples (3) + failing (1) + 1 sample before an outage = 7 live calls.
    expect(output).toContain('AI assertions summary');
    expect(output).toContain('Assertions      6 judged (3 passed, 1 failed, 2 skipped, judge unavailable)');
    expect(output).toContain('Pattern checks  1 (1 passed, 0 failed; no model call)');
    expect(output).toContain('Judge calls     7 live, 0 answered from cache');
    expect(output).toMatch(/Latency\s+p50 \d+ ms, p95 \d+ ms/);
    expect(output).toContain('Tokens          700 in, 70 out, 770 total');
    // 700 * $2/M + 70 * $10/M = $0.0021
    expect(output).toContain('Est. cost       $0.0021');
    expect(output).toMatch(/fake:priced\s+5\s+3\s+1\s+7\s+0\s+700\s+70/);

    const json = JSON.parse(readFileSync(reportFile, 'utf8')) as Record<string, any>;
    expect(json).toMatchObject({ mode: 'live', assertions: 6, liveCalls: 7, inputTokens: 700, outputTokens: 70, unavailable: 2 });
    expect(json.latency.p50).toBeGreaterThanOrEqual(10);
    expect(json.cost.amount).toBeCloseTo(0.0021, 6);
  });

  test('replay run: says every verdict came from the cache', () => {
    const { status, output } = runFixture({
      AI_CACHE: 'replay',
      AI_CACHE_DIR: join(dir, 'cache'),
      AI_REPORT_FILE: join(dir, 'replay.json'),
      AI_FIXTURE_OUT: join(dir, 'out-replay'),
    });
    expect(status, output).toBe(0);
    expect(output).toContain('Assertions      4 judged (3 passed, 1 failed)');
    expect(output).toContain('Judge calls     0 live, 4 answered from cache');
    expect(output).toContain('Replay mode: every verdict came from the cache');
    expect(output).not.toContain('Est. cost');
  });
});
