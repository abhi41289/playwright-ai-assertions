import { expect, JudgeTransportError, test, type Judge } from '../../src/index.js';

const down: Judge = {
  id: 'fake:down',
  async evaluate() {
    throw new JudgeTransportError('Could not reach the fake judge');
  },
};

test.use({ aiJudge: { judge: down, cache: 'off', retries: 0, onUnavailable: 'skip' } });

test('an unreachable judge is skipped and counted', async () => {
  await expect('anything').toMatchMeaning('anything');
});
