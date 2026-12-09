import { expect, JudgeTransportError, test, type Judge } from '../../src/index.js';

const down: Judge = {
  id: 'fake:down',
  async evaluate() {
    throw new JudgeTransportError('Could not reach the fake judge');
  },
};

test.use({ aiJudge: { judge: down, cache: 'off', retries: 0, onUnavailable: 'skip' } });

test('an unreachable judge is skipped and counted', async ({}, testInfo) => {
  // Soft, so the test keeps running after the skip and can check the record.
  await expect.soft('Mail ravi.k@example.com').toMatchMeaning('reply to ravi.k@example.com');
  const body = String(testInfo.attachments.at(-1)?.body);
  // The outage record withholds the texts, which may hold PII.
  if (body.includes('ravi.k@example.com') || !body.includes('"unavailable": true')) {
    throw new Error(`outage record should withhold texts: ${body}`);
  }
});

// Sample 1 answers, sample 2 hits an outage: the finished call must still be counted.
let flakyCalls = 0;
const flaky: Judge = {
  id: 'fake:priced',
  async evaluate() {
    flakyCalls++;
    if (flakyCalls > 1) throw new JudgeTransportError('Could not reach the fake judge');
    return { score: 1, reasoning: 'ok', usage: { inputTokens: 100, outputTokens: 10 } };
  },
};

test('a sample that finished before an outage is still counted', async () => {
  await expect.soft('Ravi got it').toMatchMeaning('Ravi got it', { judge: flaky, samples: 3, temperature: 0.7 });
});
