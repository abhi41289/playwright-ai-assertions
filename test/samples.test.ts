import { describe, expect, it } from 'vitest';
import { configureJudge } from '../src/config.js';
import { FakeJudge } from '../src/judges/fake.js';
import { semanticMatchers } from '../src/matchers/semantic.js';

function matcherState(isNot = false) {
  return {
    isNot,
    timeout: 1000,
    utils: {
      matcherHint: (name: string) => `expect(received).${name}(expected)`,
    },
  };
}

describe('majority voting (samples)', () => {
  it('passes when a strict majority of samples meet the threshold', async () => {
    let n = 0;
    const judge = new FakeJudge().when(() => {
      n++;
      // scores: 0.9, 0.2, 0.8 → 2/3 pass at 0.7
      return { score: n === 2 ? 0.2 : 0.9, reasoning: `sample ${n}` };
    });
    configureJudge({ judge, cache: 'off', retries: 0, threshold: 0.7 });

    const result = await semanticMatchers.toMatchMeaning.call(
      matcherState() as never,
      'Paid Ravi',
      'payment succeeded',
      { samples: 3, cache: 'off' },
    );
    expect(result.pass).toBe(true);
    expect(judge.calls).toHaveLength(3);
  });

  it('fails when only a minority of samples meet the threshold', async () => {
    let n = 0;
    const judge = new FakeJudge().when(() => {
      n++;
      // scores: 0.9, 0.1, 0.1 → 1/3 pass
      return { score: n === 1 ? 0.9 : 0.1, reasoning: `sample ${n}` };
    });
    configureJudge({ judge, cache: 'off', retries: 0, threshold: 0.7 });

    const result = await semanticMatchers.toMatchMeaning.call(
      matcherState() as never,
      'Paid Ravi',
      'payment succeeded',
      { samples: 3, cache: 'off' },
    );
    expect(result.pass).toBe(false);
    expect(result.message()).toMatch(/Pass rate: 33%/);
  });
});
