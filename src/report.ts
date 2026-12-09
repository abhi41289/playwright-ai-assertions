import { test } from '@playwright/test';
import { ATTACHMENT_PREFIX, type AssertionRecord } from './record.js';

export { ATTACHMENT_PREFIX } from './record.js';
export type { AssertionRecord, JudgeCallRecord } from './record.js';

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
  await info.attach(`${ATTACHMENT_PREFIX}${record.matcher}`, {
    body: JSON.stringify(record, null, 2),
    contentType: 'application/json',
  });
}
