# Basic example

Minimal Playwright project that installs `playwright-ai-assertions` and exercises the four core matchers with `FakeJudge` (no model required).

```bash
# from the repo root, after npm run build
cd examples/basic
npm install
npx playwright test -c playwright.config.ts   # ESM
npx playwright test -c playwright.config.cjs  # CJS
```

To judge with a real Ollama model, change `aiJudge` in the config to:

```ts
aiJudge: {
  provider: 'ollama',
  model: 'llama3.1:8b',
  cache: process.env.CI ? 'replay' : 'record',
}
```
