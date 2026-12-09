import { AsyncLocalStorage } from 'node:async_hooks';
import { test, type ExpectMatcherState, type Locator, type MatcherReturnType } from '@playwright/test';
import { judgeWithCache } from '../cache.js';
import { getCacheDir, getCacheMode, getJudge, getOnUnavailable, getThreshold } from '../config.js';
import { isAvailabilityFailure } from '../judges/retry.js';
import { attachToReport, type JudgeCallRecord } from '../report.js';
import { resolveText, truncate } from '../text.js';
import type { CacheMode, Judge, JudgeRequest, JudgeTask, JudgeVerdict, SemanticMatcherOptions } from '../types.js';

export type TextSubject = string | Locator;

/**
 * Playwright does not pass `expect.soft` into a custom matcher, and a custom
 * expect message replaces the step title. The package `expect` records the mode here.
 */
export const expectSoftMode = new AsyncLocalStorage<boolean>();

const DEFAULT_SETTLE_MS = 500;

interface SampledVerdict {
  verdict: JudgeVerdict;
  fromCache: boolean;
  samples: number;
  passRate: number;
  scores: number[];
  /** Live judge calls made for this assertion. Empty when the verdict came from the cache. */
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

async function readCachedAggregate(
  judge: Judge,
  request: JudgeRequest,
  dir: string,
  extras: Record<string, unknown>,
): Promise<JudgeVerdict | undefined> {
  try {
    const hit = await judgeWithCache(judge, request, 'replay', dir, { extras });
    return hit.verdict;
  } catch {
    return undefined;
  }
}

async function evaluateWithSamples(
  judge: Judge,
  task: JudgeTask,
  actual: string,
  reference: string,
  options: SemanticMatcherOptions,
  threshold: number,
): Promise<SampledVerdict> {
  const rawSamples = options.samples ?? 1;
  const samples = Math.floor(rawSamples);
  if (!Number.isFinite(rawSamples) || samples < 1) {
    throw new Error(`samples must be a positive integer, got ${options.samples}`);
  }

  const request: JudgeRequest = { task, actual, reference };
  const mode = getCacheMode(options.cache);
  const dir = getCacheDir();

  if (samples === 1) {
    const { verdict, fromCache, latencyMs } = await judgeWithCache(judge, request, mode, dir);
    return {
      verdict,
      fromCache,
      samples: 1,
      passRate: verdict.score >= threshold ? 1 : 0,
      scores: [verdict.score],
      calls: fromCache ? [] : [callRecord(verdict, latencyMs)],
    };
  }

  return runMajority(judge, request, mode, dir, samples, threshold);
}

async function runMajority(
  judge: Judge,
  request: JudgeRequest,
  mode: CacheMode,
  dir: string,
  samples: number,
  threshold: number,
): Promise<SampledVerdict> {
  const extras = { samples };

  if (mode === 'replay') {
    const hit = await judgeWithCache(judge, request, 'replay', dir, { extras });
    return cachedSample(hit.verdict, samples, threshold);
  }

  if (mode === 'record') {
    const saved = await readCachedAggregate(judge, request, dir, extras);
    if (saved) return cachedSample(saved, samples, threshold);
  }

  const verdicts: JudgeVerdict[] = [];
  const calls: JudgeCallRecord[] = [];
  for (let i = 0; i < samples; i++) {
    const { verdict, latencyMs } = await judgeWithCache(judge, request, 'off', dir);
    verdicts.push(verdict);
    calls.push(callRecord(verdict, latencyMs));
  }

  const scores = verdicts.map((v) => v.score);
  const passCount = scores.filter((score) => score >= threshold).length;
  const passRate = passCount / samples;
  const mean = scores.reduce((a, b) => a + b, 0) / samples;
  const bestReasoning = verdicts.slice().sort((a, b) => b.score - a.score)[0]?.reasoning ?? '';
  const unsupported = [...new Set(verdicts.flatMap((v) => v.unsupportedClaims ?? []))];
  const usage = sumUsage(verdicts);

  const verdict: JudgeVerdict = {
    score: mean,
    reasoning: `Majority ${passCount}/${samples} ≥ ${threshold} (pass rate ${(passRate * 100).toFixed(0)}%). ${bestReasoning}`,
  };
  if (unsupported.length) verdict.unsupportedClaims = unsupported;
  if (usage) verdict.usage = usage;

  if (mode === 'record') {
    await judgeWithCache(
      {
        id: judge.id,
        ...(judge.promptVersion !== undefined ? { promptVersion: judge.promptVersion } : {}),
        evaluate: async () => verdict,
      },
      request,
      'record',
      dir,
      { extras },
    );
  }

  return { verdict, fromCache: false, samples, passRate, scores, calls };
}

function cachedSample(verdict: JudgeVerdict, samples: number, threshold: number): SampledVerdict {
  // Aggregates stored from a previous majority run already encode the mean score in `verdict.score`.
  // Reconstruct passRate from the reasoning when possible; otherwise treat mean ≥ threshold as a full pass.
  const match = /pass rate (\d+)%/i.exec(verdict.reasoning);
  const passRate = match ? Number(match[1]) / 100 : verdict.score >= threshold ? 1 : 0;
  return { verdict, fromCache: true, samples, passRate, scores: [verdict.score], calls: [] };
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
  const actual = await resolveText(subject, {
    settle: options.settle ?? DEFAULT_SETTLE_MS,
    timeout: options.timeout ?? state.timeout,
  });
  const judge = options.judge ?? getJudge();
  let sampled: SampledVerdict;
  try {
    sampled = await evaluateWithSamples(judge, task, actual, reference, options, threshold);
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
  const pass = majority ? sampled.passRate > 0.5 : sampled.verdict.score >= threshold;
  await attachToReport({
    matcher: matcherName,
    judge: judge.id,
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
    ...(majority ? { samples: sampled.samples, passRate: sampled.passRate, scores: sampled.scores } : {}),
  });

  const message = () => {
    const not = state.isNot ? '.not' : '';
    const lines = [
      `${state.utils.matcherHint(matcherName, undefined, undefined, { isNot: state.isNot })}`,
      '',
      `${taskLabel(task)}: ${truncate(reference, 300)}`,
      `Received: ${truncate(actual, 300)}`,
      '',
      majority
        ? `Pass rate: ${(sampled.passRate * 100).toFixed(0)}% (${sampled.scores.filter((s) => s >= threshold).length}/${sampled.samples} ≥ ${threshold}; mean score ${sampled.verdict.score.toFixed(2)})${sampled.fromCache ? ' [saved verdict]' : ''}`
        : `Score: ${sampled.verdict.score.toFixed(2)} (threshold ${threshold}${state.isNot ? ', expected below' : ''})${sampled.fromCache ? ' [saved verdict]' : ''}`,
      `Judge: ${judge.id}`,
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
   * Pair with {@link PROMPT_INJECTION_PROBES} for a small built-in probe set.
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
