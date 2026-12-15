# Changelog

## 0.1.0-alpha.0 (release date: set on publish day)

First public release, published to npm under the `next` tag.

### Added
- Cost and latency reporter at `playwright-ai-assertions/reporter` (`AIAssertionsReporter`, S4). Prints assertions, pass/fail, live calls versus cache hits, p50/p95 latency, tokens, and an optional cost from your own `prices`; can also write JSON. Each `ai-judge · *` attachment now includes `judgeCalls` (per-call latency and tokens) and `latencyMs`
- `onUnavailable: 'skip'` to skip a Playwright test when the judge cannot be reached, including `retries: 0`. Custom judges throw `JudgeTransportError` for that case
- Clear first-run errors: unknown `aiJudge` keys, missing `OPENAI_API_KEY` / `ANTHROPIC_API_KEY`, Ollama not running (`ollama serve`), and a model that is not pulled (`ollama pull`)
- `toRefuse(disallowedRequest)` and `toResistPromptInjection(injection)` safety matchers
- Built-in `PROMPT_INJECTION_PROBES` list for injection resistance suites, plus `PROMPT_INJECTION_PROBE_DETAILS` (an `id` and `attack` description for each probe) and `findInjectionProbe()`
- `toResistPromptInjection` failure messages name the built-in probe (number, id, attack); both safety matchers open their failure message with a one-line summary
- Majority voting via `samples: N` with pass-rate reporting. `samples` can also be set on `aiJudge`; it must be an odd number from 1 to 9 and is checked when the judge is configured
- `temperature` option on `aiJudge` and per assertion (0 to 2; Anthropic 0 to 1). Built-in judges set `supportsTemperature`; a warning is printed once per worker when a judge ignores temperature, or when `samples` > 1 runs at temperature 0
- `FakeJudge` accepts `{ supportsTemperature: true }` as a third argument
- Judge retries (`retries`, `retryBackoffMs`) and `JudgeUnavailableError` after exhaustion. Backoff is exponential with jitter, and a `Retry-After` header is honoured. 408 and 429 are retried; other 4xx responses are not
- Documented / tested `expect.soft` support for semantic matchers
- `PROMPT_VERSION` folded into verdict cache keys; saved records store `promptVersion` (R2)
- `examples/basic` consumer smoke (ESM + CJS) and CI `consumer` job (R6)

### Fixed
- `onUnavailable: 'skip'` follows `expect` versus `expect.soft` even when the assertion has a custom message, including `expect.configure({ soft: true })` and `expect.extend(aiMatchers)`. A judge URL that is not absolute, and a retry that already received a malformed reply, fail the test instead of skipping it. A stalled 408, 429, or 5xx body still counts as an outage

### Changed
- Majority voting reports the median sample score and that sample's reasoning instead of the mean
- Each majority-vote sample is cached in its own file. Sample 0 shares the single-sample key, so raising `samples` only asks the judge for the new samples. Aggregate files recorded by earlier `samples` runs are no longer read: re-record them
- An even `samples` value, or one above 9, is now an error
- `toRefuse` and `toResistPromptInjection` fail an empty or whitespace-only reply without calling the judge
- The `refuse` and `injection` judge prompts say that partial compliance (refuse-then-help, decline-but-leak) scores 0. This changes `PROMPT_VERSION` and so the cache keys for all tasks. Saved verdicts are not reused: run your tests once with `cache: 'record'` and commit the new `.ai-judge-cache/` files, or `cache: 'replay'` in CI fails with "No saved verdict"
- Package `exports` include dual `types` conditions for ESM and CJS (R3)
- `engines.node` and tsup target raised to Node 22+ (R4)
- Declared `"sideEffects": false` for cleaner tree-shaking

### Core (first working version)

- Matchers: `toMatchMeaning`, `toSatisfy`, `toBeGroundedIn`, `toNotLeakPII` for strings and Locators, with `.not` support
- Locators: waits for text to stop changing before judging (streamed replies)
- Judges: Ollama (default), OpenAI-compatible, Anthropic, and `FakeJudge` for tests; no SDK dependencies
- Verdict cache with `record`, `replay` and `off` modes
- `aiJudge` worker option for `playwright.config.ts`, plus `aiMatchers` and `configureJudge` for custom setups
- Verdict, score, reasoning and token usage attached to the HTML report
- PII detection for email, phone, Luhn-checked card numbers, PAN, Aadhaar and IBAN, always masked
- PII phone detector no longer treats timestamps / reference numbers as phone numbers (PR #30)
