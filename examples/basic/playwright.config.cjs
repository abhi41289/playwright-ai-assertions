const { defineConfig } = require('@playwright/test');
const { FakeJudge } = require('playwright-ai-assertions');

/** CJS twin of playwright.config.ts — proves require() + dual package exports work. */
module.exports = defineConfig({
  testDir: '.',
  testMatch: 'basic.spec.cjs',
  reporter: 'list',
  use: {
    aiJudge: {
      judge: new FakeJudge({ score: 0.95, reasoning: 'example: meaning matches' }),
      cache: 'off',
      threshold: 0.7,
    },
  },
});
