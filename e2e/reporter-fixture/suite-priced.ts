import { expect, test, type CacheMode, type Judge } from '../../src/index.js';

// Every call takes ~15 ms and reports 100 input + 10 output tokens.
const priced: Judge = {
  id: 'fake:priced',
  async evaluate(request) {
    await new Promise((done) => setTimeout(done, 15));
    const score = request.actual.includes('Ravi') ? 1 : 0;
    return { score, reasoning: `score ${score}`, usage: { inputTokens: 100, outputTokens: 10 } };
  },
};

test.use({
  aiJudge: {
    judge: priced,
    cache: (process.env.AI_CACHE ?? 'off') as CacheMode,
    cacheDir: process.env.AI_CACHE_DIR ?? '.ai-judge-cache',
    retries: 0,
  },
});

test('passes', async () => {
  await expect('Sent ₹500 to Ravi').toMatchMeaning('money sent to Ravi');
});

test('negated', async () => {
  await expect('Loan rejected').not.toMatchMeaning('money sent to Ravi');
});

test('majority of three samples', async () => {
  await expect('Ravi got it').toSatisfy('mentions Ravi', { samples: 3 });
});

test('a failing assertion', async () => {
  test.fail();
  await expect('Loan declined').toMatchMeaning('money sent to Ravi');
});

test('pattern check', async () => {
  await expect('Thanks, all done').toNotLeakPII();
});
