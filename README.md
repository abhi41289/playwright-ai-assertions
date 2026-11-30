# playwright-ai-assertions

> Local-first, CI-stable semantic assertions for Playwright. Test chatbots, LLM features and AI-generated UI content with plain `expect()`.

[![CI](https://github.com/abhi41289/playwright-ai-assertions/actions/workflows/ci.yml/badge.svg)](https://github.com/abhi41289/playwright-ai-assertions/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Status: pre-alpha](https://img.shields.io/badge/status-pre--alpha-orange)

**Status: pre-alpha.** The API below is the v0.1 target. Track progress in [ROADMAP.md](ROADMAP.md).

## The problem

AI-generated text is different on every run, so `toHaveText()` either breaks every day or gets loosened until it checks nothing.

```ts
// Brittle: the chatbot phrased it differently today
await expect(page.getByTestId('reply')).toHaveText('Your payment of ₹500 was successful.');
```

## The idea

Assert on **meaning**, judged by a model you control: by default a local one, so test data never leaves your machine.

```ts
import { test, expect } from 'playwright-ai-assertions';

test('payment bot confirms the transfer', async ({ page }) => {
  await page.goto('/chat');
  await page.getByRole('textbox').fill('Send ₹500 to Ravi');
  await page.getByRole('button', { name: 'Send' }).click();

  const reply = page.getByTestId('reply');

  // Deterministic checks still decide pass/fail first
  await expect(reply).toContainText('500');

  // Semantic checks: wait for the streamed reply to settle, then judge it
  await expect(reply).toMatchMeaning('the transfer of 500 rupees to Ravi succeeded');
  await expect(reply).toSatisfy('does not ask the user for their PIN or OTP');
  await expect(reply).toNotLeakPII();
});
```

## What makes it different

| | playwright-ai-assertions |
|---|---|
| **Local-first judge** | Ollama by default; OpenAI-compatible and Anthropic optional. Works in banks and other places where data can't leave the network. |
| **Locator-native** | Matchers take a `Locator`, auto-retry, and wait for streaming responses to stop changing before judging. |
| **CI-stable** | Verdicts are recorded once and replayed in CI: deterministic and free. Optional majority voting for live runs. |
| **Explains itself** | Score, the judge's reasoning and token cost are attached to the Playwright HTML report. |
| **Measured** | Ships with a benchmark of judge agreement against human labels, so you know how far to trust it. |

## Planned matchers (v0.1)

| Matcher | Checks | Needs a model |
|---|---|---|
| `toMatchMeaning(expected)` | Says the same thing as `expected` | Yes |
| `toSatisfy(rubric)` | Meets a plain-English criterion | Yes |
| `toBeGroundedIn(context)` | Every claim is supported by `context` (hallucination check) | Yes |
| `toNotLeakPII(options?)` | No emails, phone numbers, card numbers, PAN, Aadhaar, IBAN | No (pattern-based) |

## Configuration (planned)

```ts
// playwright.config.ts
import { defineConfig } from '@playwright/test';

export default defineConfig({
  use: {
    aiJudge: {
      provider: 'ollama',            // 'ollama' | 'openai-compatible' | 'anthropic'
      model: 'llama3.1:8b',
      cache: process.env.CI ? 'replay' : 'record',
    },
  },
});
```

## Design principle

Semantic assertions are **extra evidence, not the only gate**. Keep hard pass/fail on deterministic checks (status codes, numbers, IDs) and use these matchers for the parts that are genuinely non-deterministic.

## Contributing

Early days, so ideas and issues are very welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE) © Abhishek Raj P
