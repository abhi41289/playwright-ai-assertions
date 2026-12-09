import { defineConfig } from '@playwright/test';

// Tiny suite run by e2e/reporter.spec.ts in a child process. Not picked up by the main
// config: the files are `suite-*.ts`, not `*.spec.ts`. The replay run leaves out the outage file.
export default defineConfig({
  testDir: '.',
  testMatch: process.env.AI_CACHE === 'replay' ? 'suite-priced.ts' : 'suite-*.ts',
  workers: 1,
  outputDir: process.env.AI_FIXTURE_OUT ?? 'test-results',
  reporter: [
    [
      '../../src/reporter.ts',
      {
        prices: { 'fake:priced': { inputPerMTok: 2, outputPerMTok: 10 } },
        outputFile: process.env.AI_REPORT_FILE ?? 'ai-report.json',
      },
    ],
  ],
});
