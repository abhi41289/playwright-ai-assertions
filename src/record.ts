// Shape of the JSON attached to each AI assertion. Kept free of runtime imports so the
// reporter (which runs in Playwright's main process) can use it without loading `@playwright/test`.
import type { JudgeVerdict } from './types.js';

/** Name prefix of every assertion attachment. The reporter reads attachments that start with it. */
export const ATTACHMENT_PREFIX = 'ai-judge · ';

/** One live request to a judge model, as measured by the matcher. */
export interface JudgeCallRecord {
  /** Wall-clock time in ms, including retries and backoff for that call. */
  latencyMs: number;
  /** Present when the judge service reported token counts. */
  inputTokens?: number;
  outputTokens?: number;
}

export interface AssertionRecord {
  matcher: string;
  judge: string;
  pass: boolean;
  negated: boolean;
  threshold?: number;
  score?: number;
  fromCache?: boolean;
  actual: string;
  reference?: string;
  verdict?: JudgeVerdict;
  findings?: unknown;
  /** Present when `samples` > 1 (majority voting). */
  samples?: number;
  passRate?: number;
  /** Score of each sample, in call order. The reported `score` is their median. */
  scores?: number[];
  /** How many of the samples came from the cache. */
  cachedSamples?: number;
  /** Judge temperature, when one was configured. */
  temperature?: number;
  /**
   * Live judge calls this assertion made in this run. Empty when every verdict came
   * from the cache. Absent for pattern-based matchers that never call a model.
   */
  judgeCalls?: JudgeCallRecord[];
  /** Sum of `judgeCalls[].latencyMs`. 0 for a cache hit. */
  latencyMs?: number;
  /** True when the judge could not be reached and the test was skipped (`onUnavailable: 'skip'`). */
  unavailable?: boolean;
}

