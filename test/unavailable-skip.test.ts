import { describe, expect, it } from 'vitest';
import { recordUnavailableSkip } from '../src/matchers/semantic.js';

function info(status: string) {
  return {
    status,
    expectedStatus: 'passed',
    annotations: [] as Array<{ type: string; description?: string }>,
  };
}

describe('recordUnavailableSkip', () => {
  it('marks a passing test skipped', () => {
    const testInfo = info('passed');
    recordUnavailableSkip(testInfo, 'judge down');
    expect(testInfo.status).toBe('skipped');
    expect(testInfo.expectedStatus).toBe('skipped');
    expect(testInfo.annotations).toEqual([{ type: 'skip', description: 'judge down' }]);
  });

  it('keeps an earlier failure, timeout or interruption', () => {
    for (const status of ['failed', 'timedOut', 'interrupted']) {
      const testInfo = info(status);
      recordUnavailableSkip(testInfo, 'judge down');
      expect(testInfo.status).toBe(status);
      expect(testInfo.expectedStatus).toBe('passed');
      expect(testInfo.annotations).toEqual([{ type: 'skip', description: 'judge down' }]);
    }
  });
});
