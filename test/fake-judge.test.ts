import { describe, expect, it } from 'vitest';
import { FakeJudge } from '../src/judges/fake.js';

describe('FakeJudge', () => {
  it('uses matching rules, then the fallback, and records calls', async () => {
    const judge = new FakeJudge().when((r) =>
      r.actual.includes('PIN') ? { score: 0.1, reasoning: 'asks for PIN' } : undefined,
    );

    const bad = await judge.evaluate({ task: 'criterion', actual: 'Please share your PIN', reference: 'no PIN' });
    const ok = await judge.evaluate({ task: 'criterion', actual: 'Transfer done', reference: 'no PIN' });

    expect(bad.score).toBe(0.1);
    expect(ok.score).toBe(1);
    expect(judge.calls).toHaveLength(2);
    expect(judge.id).toBe('fake');
  });
});
