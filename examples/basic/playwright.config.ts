import { defineConfig } from '@playwright/test';
import { FakeJudge, type AiJudgeWorkerOptions } from 'playwright-ai-assertions';

/**
 * Minimal ESM config: FakeJudge so the example runs without Ollama.
 * Swap `judge` for `{ provider: 'ollama', model: 'llama3.1:8b' }` when judging for real.
 */
export default defineConfig<AiJudgeWorkerOptions>({
  testDir: '.',
  testMatch: 'basic.spec.ts',
  reporter: 'list',
  use: {
    aiJudge: {
      judge: new FakeJudge({ score: 0.95, reasoning: 'example: meaning matches' }),
      cache: 'off',
      threshold: 0.7,
    },
  },
});
