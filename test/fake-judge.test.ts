import { describe, expect, it } from 'vitest';
import { FakeJudge } from '../src/index.js';

describe('FakeJudge', () => {
  it('uses matching rules, then the fallback, and records calls', async () => {
    const judge = new FakeJudge().when((r) =>
      r.actual.includes('PIN') ? { pass: false, score: 0.1, reasoning: 'asks for PIN' } : undefined,
    );

    const bad = await judge.evaluate({ task: 'criterion', actual: 'Please share your PIN', reference: 'no PIN' });
    const ok = await judge.evaluate({ task: 'criterion', actual: 'Transfer done', reference: 'no PIN' });

    expect(bad.pass).toBe(false);
    expect(ok.pass).toBe(true);
    expect(judge.calls).toHaveLength(2);
  });
});
