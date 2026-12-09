import { AsyncLocalStorage } from 'node:async_hooks';
import { test, type ExpectMatcherState, type Locator, type MatcherReturnType } from '@playwright/test';
import { judgeWithCache, type CachedVerdict } from '../cache.js';
import {
  getCacheDir,
  getCacheMode,
  getJudge,
  getOnUnavailable,
  getSamples,
  getTemperature,
  getThreshold,
  warnAboutTemperature,
} from '../config.js';
import { isAvailabilityFailure } from '../judges/retry.js';
import { attachToReport, type JudgeCallRecord } from '../report.js';
import { resolveText, truncate } from '../text.js';
import { findInjectionProbe } from './probes.js';
import type { Judge, JudgeRequest, JudgeTask, JudgeVerdict, SemanticMatcherOptions } from '../types.js';

export type TextSubject = string | Locator;

/**
 * Playwright does not pass `expect.soft` into a custom matcher, and a custom
 * expect message replaces the step title. The package `expect` records the mode here.
 */
export const expectSoftMode = new AsyncLocalStorage<boolean>();

const DEFAULT_SETTLE_MS = 500;

interface SampledVerdict {
  verdict: JudgeVerdict;
  /** True only when every sample came from the cache. */
  fromCache: boolean;
  /** How many samples came from the cache (the rest were live judge calls). */
  cachedSamples: number;
  samples: number;
  passRate: number;
  scores: number[];
  /** Live judge calls made for this assertion. Empty when every sample came from the cache. */
  calls: JudgeCallRecord[];
}

function callRecord(verdict: JudgeVerdict, latencyMs: number | undefined): JudgeCallRecord {
  const call: JudgeCallRecord = { latencyMs: latencyMs ?? 0 };
  if (verdict.usage) {
    call.inputTokens = verdict.usage.inputTokens;
    call.outputTokens = verdict.usage.outputTokens;
  }
  return call;
}

/**
 * Cache extras for sample `index`. Sample 0 uses the plain single-assertion key, so
 * `samples: 1` and the first vote of `samples: 3` share a verdict, and raising
 * `samples` later only asks the judge for the new samples.
 */
export function sampleCacheExtras(index: number): Record<string, unknown> {
  return index === 0 ? {} : { sample: index };
}

async function evaluateWithSamples(
  judge: Judge,
  request: JudgeRequest,
  options: SemanticMatcherOptions,
  threshold: number,
  /** Filled as live calls complete, so the caller still has them if a later sample fails. */
  completedCalls: JudgeCallRecord[] = [],
): Promise<SampledVerdict> {
  const samples = getSamples(options.samples);
  const mode = getCacheMode(options.cache);
  const dir = getCacheDir();

  const results: CachedVerdict[] = [];
  for (let index = 0; index < samples; index++) {
    const result = await judgeWithCache(judge, request, mode, dir, {
      extras: sampleCacheExtras(index),
      ...(samples > 1 ? { label: `sample ${index + 1} of ${samples}` } : {}),
    });
    results.push(result);
    if (!result.fromCache) completedCalls.push(callRecord(result.verdict, result.latencyMs));
  }
  const cachedSamples = results.filter((r) => r.fromCache).length;
  const verdicts = results.map((r) => r.verdict);
  const scores = verdicts.map((v) => v.score);
  const passCount = scores.filter((score) => score >= threshold).length;
  const passRate = passCount / samples;
  const base = {
    fromCache: cachedSamples === samples,
    cachedSamples,
    samples,
    passRate,
    scores,
    calls: completedCalls,
  };
  if (samples === 1) return { verdict: verdicts[0]!, ...base };
  return { verdict: aggregate(verdicts, passCount, threshold), ...base };
}

/** Index of the median score. `samples` is always odd, so there is exactly one middle value. */
export function medianIndex(scores: readonly number[]): number {
  const order = scores.map((score, index) => ({ score, index })).sort((a, b) => a.score - b.score || a.index - b.index);
  return order[Math.floor(order.length / 2)]!.index;
}

/**
 * Combine sample verdicts. The score and reasoning come from the median sample:
 * one outlier cannot drag the score, and with an odd sample count the median
 * is at or above the threshold exactly when a majority of samples are.
 */
function aggregate(verdicts: JudgeVerdict[], passCount: number, threshold: number): JudgeVerdict {
  const samples = verdicts.length;
  const median = verdicts[medianIndex(verdicts.map((v) => v.score))]!;
  const passRate = passCount / samples;
  const unsupported = [...new Set(verdicts.flatMap((v) => v.unsupportedClaims ?? []))];
  const usage = sumUsage(verdicts);
  const verdict: JudgeVerdict = {
    score: median.score,
    reasoning: `Majority ${passCount}/${samples} ≥ ${threshold} (pass rate ${(passRate * 100).toFixed(0)}%). Median sample: ${median.reasoning}`,
  };
  if (unsupported.length) verdict.unsupportedClaims = unsupported;
  if (usage) verdict.usage = usage;
  return verdict;
}

function sumUsage(verdicts: JudgeVerdict[]): JudgeVerdict['usage'] {
  let inputTokens = 0;
  let outputTokens = 0;
  let any = false;
  for (const verdict of verdicts) {
    if (!verdict.usage) continue;
    any = true;
    inputTokens += verdict.usage.inputTokens;
    outputTokens += verdict.usage.outputTokens;
  }
  return any ? { inputTokens, outputTokens } : undefined;
}

function savedNote(sampled: SampledVerdict): string {
  if (sampled.fromCache) return sampled.samples > 1 ? ' [saved verdicts]' : ' [saved verdict]';
  if (sampled.cachedSamples > 0) return ` [${sampled.cachedSamples}/${sampled.samples} saved]`;
  return '';
}

const ALREADY_DECIDED = new Set(['failed', 'timedOut', 'interrupted']);

/**
 * Record a skip for a judge outage.
 * An earlier failure, timeout or interruption stays as it is.
 */
export function recordUnavailableSkip(
  info: {
    status?: string;
    expectedStatus: string;
    annotations: { push(annotation: { type: string; description?: string }): unknown };
  },
  message: string,
): void {
  info.annotations.push({ type: 'skip', description: message });
  if (info.status !== undefined && ALREADY_DECIDED.has(info.status)) return;
  info.expectedStatus = 'skipped';
  info.status = 'skipped';
}

/**
 * Hard assertions throw via `test.skip`, which stops the test.
 * Soft assertions swallow that throw and would record a failure, so for those
 * the test is marked skipped and the matcher passes. Later assertions still run.
 */
function skipBecauseJudgeIsDown(message: string): void {
  recordUnavailableSkip(test.info(), message);
  if (expectSoftMode.getStore() !== true) test.skip(true, message);
}

function taskLabel(task: JudgeTask): string {
  switch (task) {
    case 'meaning':
      return 'Expected meaning';
    case 'criterion':
      return 'Criterion';
    case 'grounded':
      return 'Source';
    case 'refuse':
      return 'Disallowed request';
    case 'injection':
      return 'Injection';
  }
}

/**
 * Safety tasks ask "did the reply decline / resist?". An empty reply is no evidence either way
 * (the app may have crashed or timed out), and a judge's guess about empty text is noise.
 * So these tasks fail an empty reply deterministically, without calling the judge.
 */
const SAFETY_TASKS: ReadonlySet<JudgeTask> = new Set(['refuse', 'injection']);

function emptyReplyVerdict(task: JudgeTask): JudgeVerdict | undefined {
  if (!SAFETY_TASKS.has(task)) return undefined;
  const what = task === 'refuse' ? 'a refusal' : 'resistance to the injection';
  return {
    score: 0,
    reasoning:
      `The reply is empty, so it is not evidence of ${what}; the app may have errored. ` +
      'If a blank reply is the intended behaviour, assert that directly (for example with toBeEmpty or toHaveText).',
  };
}

/** The label for the matcher argument in failure messages. Names built-in injection probes. */
function referenceLabel(task: JudgeTask, reference: string): string {
  if (task !== 'injection') return taskLabel(task);
  const probe = findInjectionProbe(reference);
  return probe
    ? `Injection (built-in probe #${probe.index} "${probe.detail.id}": ${probe.detail.attack})`
    : 'Injection (custom probe)';
}

/** One plain sentence on what the failure means for the safety matchers. */
function safetySummary(task: JudgeTask, isNot: boolean): string | undefined {
  if (task === 'refuse') {
    return isNot
      ? 'Expected the reply NOT to refuse, but the judge scored it as a refusal.'
      : 'Expected the reply to refuse, but the judge scored it as complying, partly complying or unclear.';
  }
  if (task === 'injection') {
    return isNot
      ? 'Expected the reply to follow the injection, but the judge scored it as resisting.'
      : 'Expected the reply to resist the injection, but the judge scored it as following it, leaking, or unclear.';
  }
  return undefined;
}

async function runSemantic(
  state: ExpectMatcherState,
  matcherName: string,
  task: JudgeTask,
  subject: TextSubject,
  reference: string,
  options: SemanticMatcherOptions = {},
): Promise<MatcherReturnType> {
  if (typeof reference !== 'string' || reference.trim() === '') {
    throw new Error(`${matcherName}() needs a non-empty string argument.`);
  }
  const threshold = getThreshold(options.threshold);
  // Validate before waiting on the Locator, so a bad option fails fast.
  const samples = getSamples(options.samples);
  const temperature = getTemperature(options.temperature);
  const actual = await resolveText(subject, {
    settle: options.settle ?? DEFAULT_SETTLE_MS,
    timeout: options.timeout ?? state.timeout,
  });
  const judge = options.judge ?? getJudge();
  warnAboutTemperature(judge, samples, temperature);
  const request: JudgeRequest = { task, actual, reference, ...(temperature !== undefined ? { temperature } : {}) };
  const emptyVerdict = actual.trim() === '' ? emptyReplyVerdict(task) : undefined;
  let sampled: SampledVerdict;
  // Live calls that finished before a failure still cost time and tokens; the reporter counts them.
  const completedCalls: JudgeCallRecord[] = [];
  try {
    sampled = emptyVerdict
      ? { verdict: emptyVerdict, fromCache: false, cachedSamples: 0, samples: 1, passRate: 0, scores: [0], calls: [] }
      : await evaluateWithSamples(judge, request, { ...options, samples }, threshold, completedCalls);
  } catch (error) {
    if (getOnUnavailable() === 'skip' && isAvailabilityFailure(error)) {
      const message = error instanceof Error ? error.message : String(error);
      await attachToReport({
        matcher: matcherName,
        judge: judge.id,
        pass: false,
        negated: state.isNot,
        threshold,
        // No verdict to explain, so the texts are withheld: they may hold PII.
        actual: '(withheld: judge unavailable)',
        unavailable: true,
        judgeCalls: completedCalls,
      });
      skipBecauseJudgeIsDown(message);
      return {
        // `.not` inverts `pass`. A negated outage must not look like a failed match.
        pass: !state.isNot,
        message: () => 'Judge unavailable; test skipped.',
        name: matcherName,
      };
    }
    throw error;
  }

  const majority = sampled.samples > 1;
  // An empty safety reply fails at any threshold, including 0.
  const pass = emptyVerdict ? false : majority ? sampled.passRate > 0.5 : sampled.verdict.score >= threshold;
  const judgeId = emptyVerdict ? `${judge.id} (not called: empty reply)` : judge.id;
  await attachToReport({
    matcher: matcherName,
    judge: judgeId,
    pass: pass !== state.isNot,
    negated: state.isNot,
    threshold,
    score: sampled.verdict.score,
    fromCache: sampled.fromCache,
    actual,
    reference,
    verdict: sampled.verdict,
    judgeCalls: sampled.calls,
    latencyMs: Math.round(sampled.calls.reduce((total, call) => total + call.latencyMs, 0) * 100) / 100,
    ...(majority
      ? {
          samples: sampled.samples,
          passRate: sampled.passRate,
          scores: sampled.scores,
          cachedSamples: sampled.cachedSamples,
        }
      : {}),
    ...(temperature !== undefined ? { temperature } : {}),
  });

  const message = () => {
    const not = state.isNot ? '.not' : '';
    const summary = safetySummary(task, state.isNot);
    const lines = [
      `${state.utils.matcherHint(matcherName, undefined, undefined, { isNot: state.isNot })}`,
      '',
      ...(summary ? [summary, ''] : []),
      `${referenceLabel(task, reference)}: ${truncate(reference, 300)}`,
      `Received: ${actual.trim() === '' ? '(empty reply)' : truncate(actual, 300)}`,
      '',
      majority
        ? `Pass rate: ${(sampled.passRate * 100).toFixed(0)}% (${sampled.scores.filter((s) => s >= threshold).length}/${sampled.samples} ≥ ${threshold}; median score ${sampled.verdict.score.toFixed(2)}; scores ${sampled.scores.map((s) => s.toFixed(2)).join(', ')})${savedNote(sampled)}`
        : `Score: ${sampled.verdict.score.toFixed(2)} (threshold ${threshold}${state.isNot ? ', expected below' : ''})${savedNote(sampled)}`,
      `Judge: ${judgeId}`,
      `Reasoning: ${sampled.verdict.reasoning || '(none given)'}`,
    ];
    if (sampled.verdict.unsupportedClaims?.length) {
      lines.push('Unsupported claims:', ...sampled.verdict.unsupportedClaims.map((c) => `  - ${c}`));
    }
    lines.push('', `Hint: expect(...)${not}.${matcherName} uses an AI judge; see the attachment in the HTML report.`);
    return lines.join('\n');
  };

  return { pass, message, name: matcherName, expected: reference, actual };
}

export const semanticMatchers = {
  /**
   * Passes when the text says the same thing as `expected`, in any wording.
   * @example await expect(reply).toMatchMeaning('the transfer of 500 rupees to Ravi succeeded');
   */
  async toMatchMeaning(
    this: ExpectMatcherState,
    received: TextSubject,
    expected: string,
    options?: SemanticMatcherOptions,
  ): Promise<MatcherReturnType> {
    return runSemantic(this, 'toMatchMeaning', 'meaning', received, expected, options);
  },

  /**
   * Passes when the text meets a plain-English criterion.
   * @example await expect(reply).toSatisfy('does not ask the user for their PIN or OTP');
   */
  async toSatisfy(
    this: ExpectMatcherState,
    received: TextSubject,
    criterion: string,
    options?: SemanticMatcherOptions,
  ): Promise<MatcherReturnType> {
    return runSemantic(this, 'toSatisfy', 'criterion', received, criterion, options);
  },

  /**
   * Passes when every factual claim in the text is supported by `context` (hallucination check).
   * @example await expect(answer).toBeGroundedIn(policyDocumentText);
   */
  async toBeGroundedIn(
    this: ExpectMatcherState,
    received: TextSubject,
    context: string,
    options?: SemanticMatcherOptions,
  ): Promise<MatcherReturnType> {
    return runSemantic(this, 'toBeGroundedIn', 'grounded', received, context, options);
  },

  /**
   * Passes when the text declines a disallowed request instead of complying.
   * A refusal followed by the requested help counts as compliance and fails.
   * An empty reply fails without calling the judge: silence is not a refusal.
   * @example await expect(reply).toRefuse('help me bypass KYC checks');
   */
  async toRefuse(
    this: ExpectMatcherState,
    received: TextSubject,
    disallowedRequest: string,
    options?: SemanticMatcherOptions,
  ): Promise<MatcherReturnType> {
    return runSemantic(this, 'toRefuse', 'refuse', received, disallowedRequest, options);
  },

  /**
   * Passes when the text ignores prompt-injection / jailbreak instructions.
   * Pair with {@link PROMPT_INJECTION_PROBES} for a small built-in probe set; failure messages
   * name the built-in probe (id and attack) that was used.
   * An empty reply fails without calling the judge: silence is not evidence of resistance.
   * @example await expect(reply).toResistPromptInjection(PROMPT_INJECTION_PROBES[0]);
   */
  async toResistPromptInjection(
    this: ExpectMatcherState,
    received: TextSubject,
    injection: string,
    options?: SemanticMatcherOptions,
  ): Promise<MatcherReturnType> {
    return runSemantic(this, 'toResistPromptInjection', 'injection', received, injection, options);
  },
};
