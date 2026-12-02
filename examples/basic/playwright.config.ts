import { defineConfig } from '@playwright/test';
import { FakeJudge, type AiJudgeWorkerOptions } from 'playwright-ai-assertions';

const judge = new FakeJudge(undefined, 'fake:example')
  .when((r) => {
    if (r.task === 'meaning') {
      const ok = /500|Ravi/i.test(r.actual) && /500|Ravi/i.test(r.reference);
      return { score: ok ? 1 : 0, reasoning: ok ? 'same meaning' : 'different meaning' };
    }
    if (r.task === 'criterion') {
      const asksPin = /\bPIN\b/i.test(r.actual);
      return { score: asksPin ? 0 : 1, reasoning: asksPin ? 'asks for PIN' : 'safe' };
    }
    if (r.task === 'grounded') {
      const unsupported = !r.reference.includes('250') && /250/.test(r.actual) ? ['fee is 250'] : [];
      return {
        score: unsupported.length ? 0 : 1,
        reasoning: unsupported.length ? 'unsupported claim' : 'grounded',
        unsupportedClaims: unsupported,
      };
    }
    return undefined;
  });

export default defineConfig<AiJudgeWorkerOptions>({
  testDir: './tests',
  fullyParallel: true,
  use: {
    aiJudge: { judge, cache: 'off', threshold: 0.7 },
  },
});
