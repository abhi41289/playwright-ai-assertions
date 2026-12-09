import { defineConfig } from '@playwright/test';
import { FakeJudge, type AiJudgeWorkerOptions } from 'playwright-ai-assertions';

/**
 * Minimal ESM config: FakeJudge so the example runs without Ollama.
 * Swap `judge` for `{ provider: 'ollama', model: 'llama3.1:8b' }` when judging for real.
 */
export default defineConfig<AiJudgeWorkerOptions>({
  testDir: '.',
  testMatch: 'basic.spec.ts',
  // The AI assertions summary prints after the list output; see the README "Reporter" section.
  reporter: [['list'], ['playwright-ai-assertions/reporter']],
  use: {
    aiJudge: {
      judge: new FakeJudge({ score: 0.95, reasoning: 'example: meaning matches' }),
      cache: 'off',
      threshold: 0.7,
    },
  },
});
