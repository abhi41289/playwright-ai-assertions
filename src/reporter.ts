import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import type { FullConfig, FullResult, Reporter, Suite, TestCase, TestResult } from '@playwright/test/reporter';
import { ATTACHMENT_PREFIX, type AssertionRecord } from './record.js';

export { ATTACHMENT_PREFIX } from './record.js';
export type { AssertionRecord, JudgeCallRecord } from './record.js';

/** Price of one judge model, in your currency per million tokens. */
export interface ModelPrice {
  inputPerMTok: number;
  outputPerMTok: number;
}

export interface AIAssertionsReporterOptions {
  /**
   * Prices for an estimated cost, keyed by judge id (`'openai-compatible:gpt-4o-mini'`)
   * or by bare model name (`'gpt-4o-mini'`). There is no built-in price table, because prices change.
   * Judges with no entry show no cost.
   */
  prices?: Record<string, ModelPrice>;
  /** Text put before cost figures. Default `'$'`. */
  currency?: string;
  /**
   * Also write the summary as JSON to this file, for dashboards.
   * A relative path is resolved from the folder of the Playwright config file.
   */
  outputFile?: string;
  /** Do not print the summary table (useful with `outputFile`). Default false. */
  silent?: boolean;
}

export interface LatencyStats {
  /** Number of live calls the figures are based on. */
  count: number;
  p50: number;
  p95: number;
  max: number;
  mean: number;
}

export interface CostEstimate {
  amount: number;
  /** True when some live calls did not report token counts, so the amount is a lower bound. */
  partial: boolean;
}

interface Totals {
  /** Model-judged assertions (excludes pattern checks such as `toNotLeakPII`). */
  assertions: number;
  passed: number;
  failed: number;
  /** Assertions skipped because the judge was unreachable (`onUnavailable: 'skip'`). */
  unavailable: number;
  /** Assertions answered from the verdict cache without a model call. */
  cacheHits: number;
  /**
   * Live verdicts with no call data, e.g. attachments written by an older version of this
   * package in a merged report. Their calls, latency and tokens are missing from the totals.
   */
  untracked: number;
  /** Live requests to a judge model. With `samples: N`, one assertion makes N calls. */
  liveCalls: number;
  /** Live calls whose judge reported token counts. */
  callsWithUsage: number;
  inputTokens: number;
  outputTokens: number;
  latency: LatencyStats | undefined;
  cost: CostEstimate | undefined;
}

export interface JudgeSummary extends Totals {
  judge: string;
}

export interface RunSummary extends Totals {
  /**
   * - `live`: at least one judge call was made.
   * - `cache-only`: no live calls; verdicts came from the cache (replay).
   * - `unavailable`: no verdicts at all; every assertion hit a judge outage.
   * - `none`: no model-judged assertions ran.
   */
  mode: 'live' | 'cache-only' | 'unavailable' | 'none';
  /** Pattern-based checks such as `toNotLeakPII`. They never call a model. */
  patternChecks: { total: number; passed: number; failed: number };
  judges: JudgeSummary[];
  /** Attachments that looked like ours but could not be read. */
  unreadableAttachments: number;
}

/** Matchers that never call a model. */
const PATTERN_MATCHERS = new Set(['toNotLeakPII']);
/** Suffix the matcher adds to the judge id when it decides without calling the judge. */
const NOT_CALLED_SUFFIX = '(not called: empty reply)';

/** Nearest-rank percentile of an ascending-sorted list. */
export function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return Number.NaN;
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1] as number;
}

function latencyStats(values: number[]): LatencyStats | undefined {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((a, b) => a + b, 0);
  return {
    count: sorted.length,
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    max: sorted[sorted.length - 1] as number,
    mean: sum / sorted.length,
  };
}

/** Look up a price by full judge id, then by the model part after the provider prefix. */
export function findPrice(prices: Record<string, ModelPrice> | undefined, judgeId: string): ModelPrice | undefined {
  if (!prices) return undefined;
  if (Object.hasOwn(prices, judgeId)) return prices[judgeId];
  const colon = judgeId.indexOf(':');
  if (colon > 0) {
    const model = judgeId.slice(colon + 1);
    if (Object.hasOwn(prices, model)) return prices[model];
  }
  return undefined;
}

function emptyTotals(): Totals {
  return {
    assertions: 0,
    passed: 0,
    failed: 0,
    unavailable: 0,
    cacheHits: 0,
    untracked: 0,
    liveCalls: 0,
    callsWithUsage: 0,
    inputTokens: 0,
    outputTokens: 0,
    latency: undefined,
    cost: undefined,
  };
}

function isRecord(value: unknown): value is AssertionRecord {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return typeof v.matcher === 'string' && typeof v.judge === 'string' && typeof v.pass === 'boolean';
}

function finite(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** Pure aggregation of assertion records. Exported for testing and custom reporters. */
export function summarize(
  records: readonly AssertionRecord[],
  options: Pick<AIAssertionsReporterOptions, 'prices'> = {},
  unreadableAttachments = 0,
): RunSummary {
  const patternChecks = { total: 0, passed: 0, failed: 0 };
  // Verdicts decided without a judge call (e.g. an empty safety reply): neither cached nor live.
  let noCallVerdicts = 0;
  // `complete` counts live calls that reported both input and output tokens (for cost).
  const perJudge = new Map<string, { totals: Totals; latencies: number[]; complete: number }>();

  for (const record of records) {
    // Identified by matcher, so a custom judge that happens to be called "patterns" is not miscounted.
    if (PATTERN_MATCHERS.has(record.matcher)) {
      patternChecks.total++;
      if (record.pass) patternChecks.passed++;
      else patternChecks.failed++;
      continue;
    }

    let entry = perJudge.get(record.judge);
    if (!entry) {
      entry = { totals: emptyTotals(), latencies: [], complete: 0 };
      perJudge.set(record.judge, entry);
    }
    const t = entry.totals;
    t.assertions++;
    const calls = Array.isArray(record.judgeCalls) ? record.judgeCalls : [];
    if (record.unavailable) {
      // Samples that finished before the outage are still counted below.
      t.unavailable++;
    } else {
      if (record.pass) t.passed++;
      else t.failed++;
    }
    if (calls.length === 0 && !record.unavailable) {
      if (record.fromCache) t.cacheHits++;
      // An empty judgeCalls list means no call was needed (e.g. an empty safety reply).
      // Only a record with no list at all, from an older version, lacks call data.
      else if (!Array.isArray(record.judgeCalls) && !record.judge.endsWith(NOT_CALLED_SUFFIX)) t.untracked++;
      else noCallVerdicts++;
    }
    for (const call of calls) {
      t.liveCalls++;
      const latency = finite(call?.latencyMs);
      if (latency !== undefined) entry.latencies.push(latency);
      const input = finite(call?.inputTokens);
      const output = finite(call?.outputTokens);
      if (input !== undefined && output !== undefined) entry.complete++;
      if (input !== undefined || output !== undefined) {
        t.callsWithUsage++;
        t.inputTokens += input ?? 0;
        t.outputTokens += output ?? 0;
      }
    }
  }

  const judges: JudgeSummary[] = [];
  const allLatencies: number[] = [];
  const total = emptyTotals();
  let anyCost = false;
  let costAmount = 0;
  let costPartial = false;

  for (const [judge, { totals, latencies, complete }] of [...perJudge].sort(([a], [b]) => a.localeCompare(b))) {
    totals.latency = latencyStats(latencies);
    const price = findPrice(options.prices, judge);
    if (price && totals.liveCalls > 0) {
      const amount =
        (totals.inputTokens / 1_000_000) * price.inputPerMTok + (totals.outputTokens / 1_000_000) * price.outputPerMTok;
      totals.cost = { amount, partial: complete < totals.liveCalls || totals.untracked > 0 };
      anyCost = true;
      costAmount += amount;
      costPartial ||= totals.cost.partial;
    }
    judges.push({ judge, ...totals });
    // A loop, not push(...spread): merged reports can hold more samples than the argument limit.
    for (const latency of latencies) allLatencies.push(latency);

    total.assertions += totals.assertions;
    total.passed += totals.passed;
    total.failed += totals.failed;
    total.unavailable += totals.unavailable;
    total.cacheHits += totals.cacheHits;
    total.untracked += totals.untracked;
    total.liveCalls += totals.liveCalls;
    total.callsWithUsage += totals.callsWithUsage;
    total.inputTokens += totals.inputTokens;
    total.outputTokens += totals.outputTokens;
  }
  total.latency = latencyStats(allLatencies);
  // A judge with live calls but no price, or untracked verdicts, make the run total a lower bound as well.
  const unpriced = judges.some((j) => j.liveCalls > 0 && j.cost === undefined);
  if (anyCost) total.cost = { amount: costAmount, partial: costPartial || unpriced || total.untracked > 0 };

  // Untracked verdicts were live (not from the cache), so they rule out a replay claim.
  // 'live' also covers runs whose only non-cached verdicts needed no judge call: those
  // verdicts were neither replayed nor lost to an outage, so neither label would be true.
  const mode: RunSummary['mode'] =
    total.liveCalls > 0 || total.untracked > 0 || noCallVerdicts > 0
      ? 'live'
      : total.cacheHits > 0
        ? 'cache-only'
        : total.unavailable > 0
          ? 'unavailable'
          : 'none';
  return { ...total, mode, patternChecks, judges, unreadableAttachments };
}

/** Read the assertion records from one test attempt's attachments. */
export function readRecords(attachments: TestResult['attachments']): { records: AssertionRecord[]; unreadable: number } {
  const records: AssertionRecord[] = [];
  let unreadable = 0;
  for (const attachment of attachments) {
    if (!attachment.name.startsWith(ATTACHMENT_PREFIX)) continue;
    try {
      const text = attachment.body
        ? attachment.body.toString('utf8')
        : attachment.path
          ? readFileSync(attachment.path, 'utf8')
          : undefined;
      if (text === undefined) {
        unreadable++;
        continue;
      }
      const parsed: unknown = JSON.parse(text);
      if (isRecord(parsed)) records.push(parsed);
      else unreadable++;
    } catch {
      unreadable++;
    }
  }
  return { records, unreadable };
}

const integer = new Intl.NumberFormat('en-US');

function formatMs(ms: number): string {
  if (ms >= 10_000) return `${(ms / 1000).toFixed(1)} s`;
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)} s`;
  return `${Math.round(ms)} ms`;
}

function formatCost(cost: CostEstimate | undefined, currency: string): string {
  if (!cost) return '-';
  const digits = cost.amount !== 0 && cost.amount < 0.01 ? 4 : 2;
  return `${cost.partial ? '≥ ' : ''}${currency}${cost.amount.toFixed(digits)}`;
}

function table(rows: string[][], rightAligned: Set<number>): string[] {
  const widths = rows[0]!.map((_, col) => Math.max(...rows.map((row) => (row[col] ?? '').length)));
  return rows.map((row) =>
    row
      .map((cell, col) => (rightAligned.has(col) ? cell.padStart(widths[col]!) : cell.padEnd(widths[col]!)))
      .join('  ')
      .trimEnd(),
  );
}

/** Render the end-of-run summary as plain text. */
export function formatSummary(summary: RunSummary, options: Pick<AIAssertionsReporterOptions, 'currency'> = {}): string {
  const currency = options.currency ?? '$';
  const lines: string[] = ['', 'AI assertions summary'];
  const pc = summary.patternChecks;
  const patternLine =
    pc.total > 0 ? `  Pattern checks  ${pc.total} (${pc.passed} passed, ${pc.failed} failed; no model call)` : undefined;

  if (summary.mode === 'none') {
    lines.push('  No model-judged AI assertions ran in this run.');
    if (patternLine) lines.push(patternLine);
    if (summary.unreadableAttachments) lines.push(`  ${summary.unreadableAttachments} attachment(s) could not be read.`);
    return `${lines.join('\n')}\n`;
  }

  const outcome = [`${summary.passed} passed`, `${summary.failed} failed`];
  if (summary.unavailable) outcome.push(`${summary.unavailable} skipped, judge unavailable`);
  lines.push(`  Assertions      ${summary.assertions} judged (${outcome.join(', ')})`);
  if (patternLine) lines.push(patternLine);
  // Live calls are judge evaluations: retries inside one evaluation count once.
  lines.push(`  Judge calls     ${summary.liveCalls} live, ${summary.cacheHits} answered from cache`);

  if (summary.mode === 'cache-only') {
    lines.push(
      summary.unavailable
        ? `  Replay mode: every verdict came from the cache (.ai-judge-cache); the judge was unreachable for ${summary.unavailable} assertion(s).`
        : '  Replay mode: every verdict came from the cache (.ai-judge-cache), so no judge was called.',
      '  There is no latency, token or cost data for this run.',
    );
  } else if (summary.mode === 'unavailable') {
    lines.push(
      '  The judge could not be reached for any assertion, so no verdicts were made.',
      '  There is no latency, token or cost data for this run.',
    );
  } else {
    const l = summary.latency;
    if (l) {
      lines.push(`  Latency         p50 ${formatMs(l.p50)}, p95 ${formatMs(l.p95)}, max ${formatMs(l.max)} (live calls only)`);
    }
    if (summary.liveCalls === 0 && !summary.untracked) {
      lines.push('  Tokens          none: no judge call was needed');
    } else if (summary.callsWithUsage > 0) {
      const coverage =
        summary.callsWithUsage < summary.liveCalls
          ? ` (${summary.callsWithUsage} of ${summary.liveCalls} calls reported tokens)`
          : '';
      lines.push(
        `  Tokens          ${integer.format(summary.inputTokens)} in, ${integer.format(summary.outputTokens)} out, ` +
          `${integer.format(summary.inputTokens + summary.outputTokens)} total${coverage}`,
      );
    } else {
      lines.push('  Tokens          not reported by the judge');
    }
    if (summary.untracked) {
      lines.push(
        `  Untracked       ${summary.untracked} live verdict(s) had no call data (older attachments?); totals above are incomplete`,
      );
    }
    if (summary.cost) {
      lines.push(`  Est. cost       ${formatCost(summary.cost, currency)} (from your prices; an estimate, not a bill)`);
    }

    const rows: string[][] = [
      ['Judge', 'Assertions', 'Pass', 'Fail', 'Live calls', 'Cached', 'Tokens in', 'Tokens out', 'p50', 'p95', 'Est. cost'],
    ];
    for (const j of summary.judges) {
      rows.push([
        j.judge,
        String(j.assertions),
        String(j.passed),
        String(j.failed),
        String(j.liveCalls),
        String(j.cacheHits),
        j.callsWithUsage ? integer.format(j.inputTokens) : '-',
        j.callsWithUsage ? integer.format(j.outputTokens) : '-',
        j.latency ? formatMs(j.latency.p50) : '-',
        j.latency ? formatMs(j.latency.p95) : '-',
        formatCost(j.cost, currency),
      ]);
    }
    lines.push('', ...table(rows, new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])).map((line) => `  ${line}`));
  }
  if (summary.unreadableAttachments) lines.push(`  ${summary.unreadableAttachments} attachment(s) could not be read.`);
  return `${lines.join('\n')}\n`;
}

/**
 * Playwright reporter that prints judge calls, pass/fail, p50/p95 latency, tokens and an
 * optional cost estimate at the end of the run. Add it next to your usual reporter:
 *
 * ```ts
 * reporter: [['list'], ['playwright-ai-assertions/reporter', { prices: { 'gpt-4o-mini': { inputPerMTok: 0.15, outputPerMTok: 0.6 } } }]]
 * ```
 *
 * It reads the `ai-judge · *` attachments each assertion adds, so it also works with
 * `merge-reports` over blob reports. Every test attempt counts, retries included,
 * because those calls really happened.
 */
export class AIAssertionsReporter implements Reporter {
  private readonly options: AIAssertionsReporterOptions;
  private readonly records: AssertionRecord[] = [];
  private unreadable = 0;
  private baseDir = process.cwd();

  constructor(options: AIAssertionsReporterOptions = {}) {
    this.options = options;
  }

  /**
   * False on purpose: the summary is printed once at the end, so when this is the only
   * reporter Playwright still adds its default line/dot reporter for progress and errors.
   */
  printsToStdio(): boolean {
    return false;
  }

  onBegin(config: FullConfig, _suite: Suite): void {
    if (config.configFile) this.baseDir = dirname(config.configFile);
    else if (config.rootDir) this.baseDir = config.rootDir;
  }

  onTestEnd(_test: TestCase, result: TestResult): void {
    const { records, unreadable } = readRecords(result.attachments);
    for (const record of records) this.records.push(record);
    this.unreadable += unreadable;
  }

  /** The summary of everything seen so far. */
  summary(): RunSummary {
    return summarize(this.records, this.options, this.unreadable);
  }

  onEnd(result: FullResult): void {
    const summary = this.summary();
    if (!this.options.silent) process.stdout.write(formatSummary(summary, this.options));
    if (this.options.outputFile) {
      const file = isAbsolute(this.options.outputFile)
        ? this.options.outputFile
        : resolve(this.baseDir, this.options.outputFile);
      try {
        mkdirSync(dirname(file), { recursive: true });
        // Write then rename, so a reader never sees a half-written file.
        const tmp = `${file}.${process.pid}.tmp`;
        // Run identity, so a dashboard can tell this run's snapshot from an older one at the same path.
        const run = {
          status: result.status,
          startedAt: result.startTime instanceof Date ? result.startTime.toISOString() : undefined,
          durationMs: result.duration,
        };
        writeFileSync(tmp, `${JSON.stringify({ generatedAt: new Date().toISOString(), run, ...summary }, null, 2)}\n`);
        renameSync(tmp, file);
      } catch (error) {
        process.stderr.write(`playwright-ai-assertions reporter: could not write ${file}: ${(error as Error).message}\n`);
      }
    }
  }
}

export default AIAssertionsReporter;
