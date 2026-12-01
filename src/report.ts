import { test } from '@playwright/test';
import type { JudgeVerdict } from './types.js';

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
  scores?: number[];
}

/**
 * Attach the assertion details (score, reasoning, tokens) to the Playwright HTML report.
 * Silently does nothing when called outside a running test, e.g. from a plain script.
 */
export async function attachToReport(record: AssertionRecord): Promise<void> {
  let info: ReturnType<typeof test.info>;
  try {
    info = test.info();
  } catch {
    return;
  }
  await info.attach(`ai-judge · ${record.matcher}`, {
    body: JSON.stringify(record, null, 2),
    contentType: 'application/json',
  });
}
