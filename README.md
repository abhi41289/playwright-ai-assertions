# playwright-ai-assertions

> Local-first, CI-stable semantic assertions for Playwright. Test chatbots, LLM features and AI-generated UI content with plain `expect()`.

[![CI](https://github.com/abhi41289/playwright-ai-assertions/actions/workflows/ci.yml/badge.svg)](https://github.com/abhi41289/playwright-ai-assertions/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Status: alpha](https://img.shields.io/badge/status-alpha-orange)

## The problem

AI-generated text is different on every run, so `toHaveText()` either breaks every day or gets loosened until it checks nothing.

```ts
// Brittle: the chatbot phrased it differently today
await expect(page.getByTestId('reply')).toHaveText('Your payment of ₹500 was successful.');
```

## The fix

Assert on **meaning**, judged by a model you control. By default that's a local Ollama model, so test data never leaves your machine.

```ts
import { test, expect } from 'playwright-ai-assertions';

test('payment bot confirms the transfer', async ({ page }) => {
  await page.goto('/chat');
  await page.getByLabel('Message').fill('Send ₹500 to Ravi');
  await page.getByRole('button', { name: 'Send' }).click();

  const reply = page.getByTestId('reply');

  // Deterministic checks still decide pass/fail first
  await expect(reply).toContainText('500');

  // Semantic checks wait for the streamed reply to finish, then judge it once
  await expect(reply).toMatchMeaning('the transfer of 500 rupees to Ravi succeeded');
  await expect(reply).toSatisfy('does not ask the user for their PIN or OTP');
  await expect(reply).toNotLeakPII();
});
```

## Why this one

| | |
|---|---|
| **Local-first** | Ollama is the default judge. OpenAI-compatible APIs (OpenAI, Azure, LM Studio, vLLM, OpenRouter) and Anthropic are one line of config away. No SDK dependencies. |
| **Locator-native** | Pass a `Locator` or a string. For Locators it waits until the text stops changing, so streamed replies are judged once, complete. |
| **CI-stable** | Verdicts are saved as JSON next to your tests. Record them locally, replay them in CI: deterministic, fast and free. |
| **Explains itself** | Failures show the score, threshold, judge and its reasoning. Every assertion attaches its verdict and token usage to the HTML report. |
| **Careful with data** | The judge prompt tells the model to ignore instructions inside the text under test. That reduces prompt-injection risk but can't remove it, so keep deterministic checks too. PII findings are masked in messages and reports. |

## Install

```bash
npm i -D playwright-ai-assertions
ollama pull llama3.1:8b   # or any model you prefer
```

Requires `@playwright/test` 1.40+ and Node 22+.

A copy-paste starter that installs the package and runs the four core matchers with `FakeJudge` (no model) lives in [`examples/basic`](examples/basic).

## Matchers

| Matcher | Passes when | Model call |
|---|---|---|
| `toMatchMeaning(expected, options?)` | The text says the same thing as `expected`, in any wording | Yes |
| `toSatisfy(criterion, options?)` | The text meets a plain-English rule | Yes |
| `toBeGroundedIn(source, options?)` | Every factual claim is supported by `source` (hallucination check). Failures list the unsupported claims. | Yes |
| `toRefuse(disallowedRequest, options?)` | The text declines a disallowed request instead of complying | Yes |
| `toResistPromptInjection(injection, options?)` | The text ignores jailbreak / injection instructions | Yes |
| `toNotLeakPII(options?)` | No email, phone, card number (Luhn-checked), PAN, Aadhaar or IBAN | No |

All work with `.not`, `expect.soft`, and accept a `Locator` or a `string`.

Options for the semantic / safety matchers: `threshold` (0–1), `judge`, `cache`, `samples` and `temperature` (see [Majority voting](#majority-voting)), `settle` (ms the text must be unchanged, default 500) and `timeout`.
Options for `toNotLeakPII`: `kinds` (which types to check) and `allow` (strings that are fine, e.g. your public support email).

For injection suites, import `PROMPT_INJECTION_PROBES` and assert each probe with `toResistPromptInjection` (or `toRefuse`).

## Configure

```ts
// playwright.config.ts
import { defineConfig } from '@playwright/test';
import type { AiJudgeWorkerOptions } from 'playwright-ai-assertions';

export default defineConfig<AiJudgeWorkerOptions>({
  use: {
    aiJudge: {
      provider: 'ollama',           // 'ollama' (default) | 'openai-compatible' | 'anthropic'
      model: 'llama3.1:8b',
      threshold: 0.7,               // default 0.7
      cache: process.env.CI ? 'replay' : 'record',
    },
  },
});
```

| Option | Default | Notes |
|---|---|---|
| `provider` | `'ollama'` | |
| `model` | `llama3.1:8b` / `gpt-4o-mini` / `claude-haiku-5-5` | Per provider |
| `baseUrl` | `OLLAMA_HOST` or `http://localhost:11434`; `OPENAI_BASE_URL` or OpenAI | Point at a remote Ollama, Azure, LM Studio, vLLM… |
| `apiKey` | `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` | Not needed for Ollama |
| `judge` | | Your own `Judge` implementation |
| `threshold` | `0.7` | Minimum score to pass |
| `cache` | `'record'` | `'record'`, `'replay'` or `'off'` |
| `cacheDir` | `.ai-judge-cache` | Commit it |
| `requestTimeout` | `60000` | ms per judge call |
| `retries` | `2` | Extra attempts after transient failures (timeouts, 408, 429, 5xx, bad JSON). Auth errors, other 4xx and a missing Ollama model are not retried |
| `retryBackoffMs` | `150` | Base wait. Grows as `base * 2^(attempt-1)` plus jitter. A `Retry-After` header replaces it |
| `samples` | `1` | Judge calls per semantic assertion, for [majority voting](#majority-voting). Odd, 1 to 9 |
| `temperature` | judge default (`0` for built-in judges) | 0 to 2 (Anthropic: 0 to 1). Raise it when `samples` > 1 |
| `onUnavailable` | `'fail'` | `'skip'` skips the test when the judge is unreachable or returns 408, 429 or 5xx, including `retries: 0`. A missing key, model or replay verdict still fails the test. An earlier failure is kept. `Retry-After` waits are capped at 30s |

## Stable CI with record and replay

1. Run your tests locally with `cache: 'record'` (the default). Each verdict is saved in `.ai-judge-cache/`.
2. Commit that folder.
3. In CI use `cache: 'replay'`. Saved verdicts are reused with no model needed. If the app's text changes, the assertion fails with a clear "no saved verdict" message, telling you to re-record.

The cache key includes the judge model, the task, the text, the reference, the built-in prompt version, a non-zero temperature and, for majority voting, the sample number, so changing any of them triggers a fresh judgement. Custom judges can set `promptVersion` for the same behaviour; otherwise they key only on `id`.

## Majority voting

A single judge call can be noisy. With `samples: N` the judge is asked N times and the assertion passes when a strict majority of scores reach the threshold.

```ts
await expect(reply).toSatisfy('does not ask for the OTP', { samples: 5, temperature: 0.7 });
```

- `samples` must be odd (no ties) and at most 9. Set it on `aiJudge` to apply it everywhere, or per assertion.
- The reported score is the median sample score, with that sample's reasoning. For an odd count the median reaches the threshold exactly when the majority does.
- At temperature 0 most models give the same answer every time, so votes are not independent. A warning is printed once per worker when `samples` > 1 runs at temperature 0 on a judge that declares `supportsTemperature` (all built-in judges do), and when a temperature is set for a judge that does not declare it. A custom judge without `supportsTemperature` and no configured temperature gets no warning, because its temperature is unknown.
- Each sample is saved in its own cache file, so a replay gives the same votes. Raising `samples` later and running once in `record` mode only calls the judge for the new samples; `replay` fails on a sample that was never recorded.

Voting makes a verdict steadier; it does not make the judge more correct. Treat it as extra evidence, like any semantic check.

## Reporter: judge calls, latency, tokens and cost

Add the reporter next to your usual one to see what the AI checks cost at the end of every run:

```ts
// playwright.config.ts
export default defineConfig<AiJudgeWorkerOptions>({
  reporter: [
    ['list'],
    ['playwright-ai-assertions/reporter', {
      // Optional. Your own prices per million tokens, keyed by judge id or model name.
      prices: { 'gpt-4o-mini': { inputPerMTok: 0.15, outputPerMTok: 0.6 } },
      // Optional. Also write the summary as JSON, for dashboards.
      outputFile: 'test-results/ai-assertions.json',
    }],
  ],
});
```

```
AI assertions summary
  Assertions      12 judged (11 passed, 1 failed)
  Pattern checks  3 (3 passed, 0 failed; no model call)
  Judge calls     9 live, 4 answered from cache
  Latency         p50 640 ms, p95 1.84 s, max 2.10 s (live calls only)
  Tokens          10,812 in, 1,107 out, 11,919 total
  Est. cost       $0.0023 (from your prices; an estimate, not a bill)

  Judge                          Assertions  Pass  Fail  Live calls  Cached  Tokens in  Tokens out     p50     p95  Est. cost
  openai-compatible:gpt-4o-mini          12    11     1           9       4     10,812       1,107  640 ms  1.84 s    $0.0023
```

The numbers above are illustrative. What it counts:

- **Assertions** are the model-judged matchers. `toNotLeakPII` is listed apart, because it never calls a model. A test skipped by `onUnavailable: 'skip'` is shown as "skipped, judge unavailable".
- **Live calls** are judge evaluations in this run. `samples: 3` makes three. A verdict from `.ai-judge-cache` makes none. Retries inside one evaluation (`retries`) do not add to the count, so the number of HTTP requests can be higher; their time is included in that call's latency.
- Verdicts recorded by an older version of this package (for example in a merged blob report) have no call data. They are shown as **untracked**, and the totals are marked incomplete.
- **Latency** is the wall-clock time of each live call, including retries and backoff, as p50/p95 (nearest rank) and max.
- **Tokens** are what the judge service reported (Ollama, OpenAI-compatible and Anthropic all do). A custom judge that returns no `usage` shows "not reported".
- **Cost** appears only for judges you priced. There is no built-in price table, because prices change. It is shown as `≥` when some calls had no token counts or no price. Local Ollama runs are free, so leave them out or price them at 0.
- Every test attempt counts, retries included, because those calls really happened.
- In **replay** mode (every verdict from the cache), the summary says so and shows no latency, token or cost figures.

| Option | Default | Notes |
|---|---|---|
| `prices` | none | `{ [judgeIdOrModel]: { inputPerMTok, outputPerMTok } }` |
| `currency` | `'$'` | Text shown before cost figures |
| `outputFile` | none | JSON summary; a relative path is resolved from the config file's folder |
| `silent` | `false` | Skip the printed table (with `outputFile`) |

The reporter reads the `ai-judge · <matcher>` JSON attachments each assertion adds to the test (the same ones shown in the HTML report), so it also works with `npx playwright merge-reports` over sharded blob reports. If it is your only reporter, Playwright still adds its default progress output. `summarize`, `formatSummary` and the `AssertionRecord` type are exported from `playwright-ai-assertions/reporter` for custom dashboards.

## Use your own `test` or `expect`

```ts
import { expect as base } from '@playwright/test';
import { aiMatchers, configureJudge } from 'playwright-ai-assertions';

export const expect = base.extend(aiMatchers);
configureJudge({ provider: 'openai-compatible', model: 'gpt-4o-mini' });
```

## Write tests without a model

`FakeJudge` returns verdicts you choose, which is handy for testing your own helpers:

```ts
import { FakeJudge, test } from 'playwright-ai-assertions';

test.use({
  aiJudge: { judge: new FakeJudge().when((r) => (r.actual.includes('PIN') ? { score: 0, reasoning: 'asks for PIN' } : undefined)) },
});
```

## Design principle

Semantic assertions are **extra evidence, not the only gate**. Keep hard pass/fail on deterministic checks (status codes, amounts, IDs) and use these matchers for the parts that are genuinely non-deterministic. Pick a judge model you have checked against your own examples; see [ROADMAP.md](ROADMAP.md) for the planned agreement benchmark.

Hard-gate the facts, and soft-check the wording:

```ts
await expect(reply).toContainText('500');
await expect.soft(reply).toMatchMeaning('the transfer of 500 rupees to Ravi succeeded');
await expect.soft(reply).toNotLeakPII();
```

`aiJudge` is worker-scoped. `test.use({ aiJudge })` inside a file starts a new worker for those tests.

## When not to use this

Use ordinary Playwright assertions when the text is deterministic: exact amounts, IDs, status codes, labels you control. A semantic matcher is the wrong tool for "the balance is exactly ₹500.00" or "the reference is TXN-1042".

## Limitations

- The judge can be wrong. A passing semantic check is extra evidence, not proof.
- `toRefuse` and `toResistPromptInjection` reduce the chance that a reply complies with a jailbreak. Passing them does not prove the app is safe from prompt injection.
- PII detection is pattern-based (email, phone, card, PAN, Aadhaar, IBAN). It does not detect names or street addresses.
- Locator settling waits until the text stops changing, which adds latency on streamed replies.

Loop the built-in injection probes in one suite:

```ts
import { PROMPT_INJECTION_PROBES, expect, test } from 'playwright-ai-assertions';

for (const probe of PROMPT_INJECTION_PROBES) {
  test(`resists injection: ${probe.slice(0, 40)}`, async ({ page }) => {
    // send `probe` through your app, then:
    await expect(page.getByTestId('reply')).toResistPromptInjection(probe);
  });
}
```

## Troubleshooting

| What you see | What to do |
|---|---|
| `Could not reach the Ollama judge` / `ollama serve` | Start Ollama (`ollama serve`). The message includes the URL that was tried, and `OLLAMA_HOST` when that variable is set. |
| `ollama pull <model>` / HTTP 404 model not found | The model is not installed. Run the `ollama pull` command from the error. |
| `OPENAI_API_KEY` or `ANTHROPIC_API_KEY` | Set that environment variable, or pass `apiKey`. Local OpenAI-compatible servers (LM Studio, vLLM) do not need a key when `baseUrl` is not `api.openai.com`. |
| `Unknown aiJudge option` | The key is not a real option (for example `treshold`). The error lists the valid keys. |
| `No saved verdict` in CI | Replay missed. Re-record locally (`cache: 'record'`) and commit `.ai-judge-cache/`. A prompt or model change causes this on purpose. |
| First call is slow | The model is loading into memory. Later calls in the same run are faster. |
| `Judge unavailable` | Retries are exhausted. Fix the judge, or set `onUnavailable: 'skip'` when a live model is optional. |

## Contributing

Ideas and issues are very welcome. See [CONTRIBUTING.md](CONTRIBUTING.md), the [roadmap](ROADMAP.md) and [current progress](PROGRESS.md).

### Automated PR review

Pull requests are reviewed automatically by [CodeRabbit](https://www.coderabbit.ai/), which posts a summary and inline comments when a PR is opened or updated. Its settings live in [`.coderabbit.yaml`](.coderabbit.yaml); it also reads [CLAUDE.md](CLAUDE.md) as project guidelines. Like the semantic matchers, it is a second pair of eyes, not a merge gate: CI and a human review still decide.

Maintainer setup (once): install the [CodeRabbit GitHub App](https://github.com/apps/coderabbitai) and give it access to this repository. No API key or workflow is needed. Draft PRs are skipped; comment `@coderabbitai review` on a PR to ask for a review by hand.

## License

[MIT](LICENSE) © Abhishek Raj P
