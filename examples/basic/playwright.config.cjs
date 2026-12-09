const { defineConfig } = require('@playwright/test');
const { FakeJudge } = require('playwright-ai-assertions');

/** CJS twin of playwright.config.ts — proves require() + dual package exports work. */
module.exports = defineConfig({
  testDir: '.',
  testMatch: 'basic.spec.cjs',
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
