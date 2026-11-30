import type { ExpectMatcherState, Locator, MatcherReturnType } from '@playwright/test';
import { judgeWithCache } from '../cache.js';
import { getCacheDir, getCacheMode, getJudge, getThreshold } from '../config.js';
import { attachToReport } from '../report.js';
import { resolveText, truncate } from '../text.js';
import type { JudgeTask, SemanticMatcherOptions } from '../types.js';

export type TextSubject = string | Locator;

const DEFAULT_SETTLE_MS = 500;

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
  const { verdict, fromCache } = await judgeWithCache(
    judge,
    { task, actual, reference },
    getCacheMode(options.cache),
    getCacheDir(),
  );

  const pass = verdict.score >= threshold;
  await attachToReport({
    matcher: matcherName,
    judge: judge.id,
    pass: pass !== state.isNot,
    negated: state.isNot,
    threshold,
    score: verdict.score,
    fromCache,
    actual,
    reference,
    verdict,
  });

  const label = task === 'meaning' ? 'Expected meaning' : task === 'criterion' ? 'Criterion' : 'Source';
  const message = () => {
    const not = state.isNot ? '.not' : '';
    const lines = [
      `${state.utils.matcherHint(matcherName, undefined, undefined, { isNot: state.isNot })}`,
      '',
      `${label}: ${truncate(reference, 300)}`,
      `Received: ${truncate(actual, 300)}`,
      '',
      `Score: ${verdict.score.toFixed(2)} (threshold ${threshold}${state.isNot ? ', expected below' : ''})${fromCache ? ' [saved verdict]' : ''}`,
      `Judge: ${judge.id}`,
      `Reasoning: ${verdict.reasoning || '(none given)'}`,
    ];
    if (verdict.unsupportedClaims?.length) {
      lines.push('Unsupported claims:', ...verdict.unsupportedClaims.map((c) => `  - ${c}`));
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
};
