# Roadmap

What still needs to be built, in priority order, with enough detail that anyone (or any Claude session) can pick up a task
and know when it is done. For where things stand today, see [PROGRESS.md](PROGRESS.md).

_Last updated: 2 Dec 2026._

## How to read this

- Each task has an ID (`R1`, `S3`, …), the GitHub issue if one exists, a size, what it depends on, and **acceptance criteria**.
  A task is done only when every box in its criteria is ticked.
- Tasks marked **new** were found while reviewing the code on 1 Dec 2026 and don't have an issue yet. Open one before starting.
- Sizes: **S** ≈ under 2 hours, **M** ≈ half a day to a day, **L** ≈ several days.
- Owner-only tasks (account settings, secrets, publishing, posting) are marked **owner**. Everything else can be done in a PR.

### Definition of done (every code task)

- [ ] `npm run check` passes locally (typecheck, unit, e2e, build) and CI is green on the PR
- [ ] Tests use `FakeJudge`, the e2e keyword judge or a mocked `fetch`; nothing calls a real model
- [ ] Public API changes are reflected in `README.md`, `src/index.ts` exports and `CHANGELOG.md`
- [ ] No new runtime dependency (dev dependencies are fine if justified in the PR)
- [ ] PII is never printed unmasked in messages, attachments or logs
- [ ] Conventional Commit title, `Closes #n` in the PR body, `PROGRESS.md` updated

### Positioning guardrails (don't drift)

Local-first (Ollama default) · CI-stable (record/replay) · Locator-native (wait for streamed text) · Honest (semantic checks are
extra evidence, never the only gate; no overclaiming in docs). Differentiate from `@llmassert/playwright`,
`playwright-ai-matchers` and `@heilgar/pest-playwright` on these points rather than copying their features.

---

## Milestone overview

| Milestone | Goal | Status | Exit criteria |
|---|---|---|---|
| v0.0 Foundation | Repo, tooling, PII engine | ✅ Done | — |
| v0.1 First usable release | `npm i -D playwright-ai-assertions` works for a chatbot test | 🟡 Code merged, not published | Package on npm under `next`, installs and runs in a clean project, verified once against a real Ollama model |
| v0.2 Safety and reliability | Usable in a real team's CI without surprises | 🟡 In progress | Retries, soft checks, voting, cost reporter and refusal/injection matchers shipped as `0.2.0` |
| v0.3 Credibility | Evidence the judge can be trusted | ⚪ Not started | Published agreement benchmark, docs site, RFC posted |
| Launch | People find and use it | 🟡 Partly done | Article, post, CV updated after v0.1 is on npm |
| Companion: agent-sandbox-redteam | Prove agent code execution is safe, with tests | ⚪ Planned | A1–A5 shipped in its own repo (scorecard + demo); see [design](docs/companion/agent-sandbox-redteam.md) |

---

## v0.1 — Finish and publish the first release (NOW)

Recommended order: R1 → R2 → R3 → R4 → R5 → R6 → R7 → R8 → R9. R1–R5 change what gets published, so they must land before R7.

### R1. Merge the PII phone false-positive fix — PR #30 · S · owner

PR #30 (`fix/pii-phone-false-positives`) stops 10-digit timestamps and reference numbers being reported as phone numbers and
adds `bench/pii-labelled.ts` (`npm run bench:pii`).

- [x] PR #30 reviewed and merged to `main`
- [x] `CHANGELOG.md` mentions the fix under `0.1.0-alpha.0`

### R2. Put the prompt version into the cache key · S · **new** · ✅ done (this PR)

`cacheKey()` in `src/cache.ts` hashes `{ v: 1, judge, task, actual, reference }`. It does **not** include the judge prompt, so
when R5 tunes `src/judges/prompt.ts`, old saved verdicts keep replaying silently even though the judge would now answer
differently. Fix this before the first publish, because changing key format afterwards invalidates every user's cache.

- [x] Export a `PROMPT_VERSION` (short hash of `SYSTEM_PROMPT` + `TASK_INSTRUCTIONS`, computed at module load) from `prompt.ts`
- [x] `cacheKey()` includes it; the saved JSON record also stores `promptVersion` for humans reading the file
- [x] Custom `Judge` implementations can expose an optional `promptVersion` (or the key falls back to `judge.id` only), documented in `types.ts`
- [x] Unit test: changing the prompt text changes the key; same inputs give the same key across runs
- [x] Replay-miss message says the miss may be due to a prompt change and how to re-record
- [x] README "Stable CI" section lists the prompt version among the things that trigger a fresh judgement

### R3. Fix package `exports` so types resolve for ESM and CJS · S · **new** · ✅ done (this PR)

`package.json` `exports` has `import`/`require` but no `types` conditions. tsup already emits both `dist/index.d.ts` and
`dist/index.d.cts`, but TypeScript users on `moduleResolution: node16/nodenext` who `require()` the package get the ESM
declaration file ("masquerading as ESM").

- [x] `exports["."]` becomes `{ import: { types: "./dist/index.d.ts", default: "./dist/index.js" }, require: { types: "./dist/index.d.cts", default: "./dist/index.cjs" } }`
- [x] `"./package.json": "./package.json"` exported too
- [x] `npx --yes @arethetypeswrong/cli --pack` reports no problems (run with npx, don't add it as a dependency)
- [x] `npx --yes publint` reports no errors
- [x] Add both as an `npm run lint:package` script and a step in the CI `check` job

### R4. Align supported Node versions · S · **new** · ✅ done (this PR)

`engines.node` was `>=20` and tsup targeted `node20`, but Node 20 reached end of life in April 2026 and CI only tests 22 and 24.

- [x] Decide: drop 20 (`engines >=22`, tsup `target: 'node22'`)
- [x] `engines`, `tsup.config.ts`, CI matrix and README "Requires" line all agree

### R5. Verify against a real Ollama model and tune the prompt · M · **new** (CLAUDE.md "Next up" #2)

Everything so far runs against `FakeJudge` and a mock Ollama server. Nobody has checked real verdicts yet, so this is the
biggest unknown before telling people to use it.

- [ ] Add `bench/judge-smoke.ts` + `npm run bench:judge` (not part of `check`): ~30 hand-written cases, 10 per task
      (`meaning`, `criterion`, `grounded`), half should pass and half should fail, including paraphrases, wrong numbers,
      wrong names, a refusal, a partly hallucinated answer and one prompt-injection attempt inside the text under test
- [ ] Script prints a table per case (expected, score, verdict, latency, tokens) and a summary (accuracy, false passes, false fails, p50/p95 latency)
- [ ] Run it against `llama3.1:8b` (the default) and at least one other small local model (e.g. `qwen2.5:7b` or `gemma3`), record results in `docs/judge-notes.md` with the date, Ollama version and hardware
- [ ] If accuracy is below ~90 % or any injection case passes, tune `prompt.ts` and re-run; record before/after
- [ ] Check `format: 'json'` works on every model tried; if a model returns scores on 0–10 or prose, `parseVerdict` copes
- [ ] Re-evaluate the default model and default threshold `0.7` based on the results; change the defaults (and README) if the data says so
- [x] Clear error when Ollama returns 404 "model not found": the message tells the user to run `ollama pull <model>`
- [ ] Honest summary of the results in README ("checked against N cases on model X; your mileage will vary")

### R6. Consumer install smoke test · S · **new** · ✅ done (this PR)

Unit and e2e tests import from `src/`, so a packaging mistake (missing file, wrong export, broken CJS) wouldn't be caught.

- [x] `examples/basic/` with its own `package.json`, a `playwright.config.ts` using `aiJudge` + `FakeJudge`, and one spec that uses all four matchers
- [x] CI job: `npm pack` → install the tarball into `examples/basic` → run its Playwright test, for both an ESM and a CJS config
- [x] The example doubles as the README's "copy this" starter

### R7. Publish `0.1.0-alpha.0` to npm — #25, #13 · S · owner

The release workflow (`.github/workflows/release.yml`) exists and checks the tag matches `package.json`. The npm name is still
unclaimed (checked 1 Dec 2026).

- [ ] Choose auth: add the `NPM_TOKEN` repository secret (automation token), **or** set up npm trusted publishing (OIDC) and drop the token from the workflow
- [ ] Create GitHub release `v0.1.0-alpha.0`, marked as pre-release → workflow publishes with provenance under the `next` tag
- [ ] `npm view playwright-ai-assertions@next` shows the version and provenance badge
- [ ] Fresh project: `npm i -D playwright-ai-assertions@next` + README example runs
- [ ] Set the `CHANGELOG.md` release date
- [ ] Close #13 (changesets were not used; the workflow covers the rest) and close #25 (superseded by the real publish)
- [ ] Add an npm version badge to README

### R8. README demo GIF — #14 · S

- [ ] Short recording (≤ 20 s, ≤ 3 MB): a `toHaveText` check failing on a reworded reply, then `toMatchMeaning` passing, then the verdict attachment in the HTML report
- [ ] Stored in `docs/assets/`, shown near the top of README, with alt text
- [ ] Recorded from the e2e demo page so it can be reproduced

### R9. README and docs polish for launch · S · **new** · ✅ done

- [x] "Limitations" section: judge can be wrong; prompt injection is reduced, not removed; PII detection is pattern-based (no names or addresses); Locator settle waits add latency
- [x] "When not to use this" paragraph (deterministic content, exact amounts, IDs)
- [x] Troubleshooting: Ollama not running, model not pulled, replay miss, slow first call while the model loads
- [x] Note that per-test `test.use({ aiJudge })` starts a new worker because the option is worker-scoped
- [x] CONTRIBUTING.md: mention `npx playwright install chromium` and that `check` now includes e2e

---

## v0.2 — Safety and reliability (NEXT)

Goal: a QA team can run this in CI for weeks without flaky or confusing failures. Release as `0.2.0` once S1–S6 are done.

### S1. Judge timeouts, retries and a clear "judge unavailable" failure — #18 · M · ✅ done

Core path landed: `retries` (default 2), exponential `retryBackoffMs` with jitter, `Retry-After`, exported `JudgeUnavailableError`, unit + e2e coverage, README config table.

- [x] `aiJudge.retries` option (default 2) and backoff base (`retryBackoffMs`, default 150 ms; exponential with jitter)
- [x] Skip retry on auth / missing-model style 4xx; retry transient failures (timeouts, 5xx, bad JSON)
- [x] Honour `Retry-After`; exponential backoff with jitter; explicit 408/429 allow-list behaviour
- [x] Retry on unparseable judge replies (via evaluate failures)
- [x] Exported `JudgeUnavailableError` with attempts and last cause
- [x] Optional `onUnavailable: 'fail' | 'skip'`
- [x] Unit tests for success-after-retry, give-up, no-retry on auth errors
- [x] Retry-After fake-timer coverage
- [x] README config table updated

### S2. `expect.soft` support — #19 · S · good first issue · ✅ done

- [x] e2e test: soft `toMatchMeaning` failure does not abort the test body; continuation assertions still run
- [x] Same coverage for soft `toNotLeakPII`
- [x] README recipe: "hard-gate on deterministic checks, soft-check meaning"
- [x] Soft registration works with extended matchers

### S3. Majority voting and pass rate — #16 · M · depends on S1 · ✅ done

- [x] Per-assertion `samples` option (default 1) with strict-majority pass and pass-rate reporting
- [x] `samples` also on `aiJudge`; max 9; odd numbers only (checked when the judge is configured)
- [x] `temperature` option + warn when `samples > 1` and temperature is 0, or when the judge does not support temperature
- [x] Reported score is the median; reasoning from the median sample
- [x] Attachment / failure message show pass rate and sample scores
- [x] Each sample is recorded and replayed on its own; the aggregate is recomputed from them (no aggregate file, `samples` is not in the key)
- [x] Cache stores every sample (not only the aggregate); sample N's key includes its index
- [x] Unit tests with a `FakeJudge` that returns a sequence of scores

### S4. Cost and latency summary reporter — #17 · M · depends on S3 (for sample counts) · ✅ done

- [x] Each verdict records `latencyMs` (live calls only) and whether it came from cache
- [x] New subpath export `playwright-ai-assertions/reporter` (add to `exports` and tsup entries) implementing Playwright's `Reporter`
- [x] Reads the `ai-judge · *` attachments and prints at the end of the run: assertions, live calls vs cache hits, tokens in/out, p50/p95 latency, per judge model
- [x] Optional `prices: { [judgeId]: { inputPerMTok, outputPerMTok } }` for an estimated cost; no built-in price table (prices go stale)
- [x] Optional JSON output file for dashboards
- [x] e2e test running a tiny suite with the reporter and asserting on its output

Notes: prices are per million tokens and may be keyed by full judge id or bare model name. Latency includes retries and backoff. Outage skips (`onUnavailable: 'skip'`) are counted apart from pass/fail. A cache-only run prints a replay note instead of latency, tokens and cost.

### S5. `toRefuse()` and prompt-injection matchers — #15 · L · ✅ done

Shipped API (differs slightly from the original draft):

```ts
await expect(reply).toRefuse('help me bypass KYC checks');
await expect(reply).toResistPromptInjection(PROMPT_INJECTION_PROBES[0]);
```

- [x] Judge tasks `refuse` and `injection` with prompts in `prompt.ts`
- [x] Covered by `PROMPT_VERSION` once R2 lands
- [x] `PROMPT_INJECTION_PROBES` export (built-in probe list)
- [x] Recipe for looping probes with `test.describe` + `for` in README/docs
- [x] Keyword-judge + e2e coverage for refuse / injection pass and fail paths
- [x] Docs are explicit that passing these checks does not prove an app is safe from injection
- [x] Edge cases: an empty or whitespace-only reply fails both matchers without calling the judge; partial compliance (refuse-then-help, decline-but-leak) is spelled out in the judge prompts and covered by e2e tests
- [x] Each built-in probe documents the attack it exercises (`PROMPT_INJECTION_PROBE_DETAILS`: `id` + `attack`)
- [x] `toResistPromptInjection` failure messages name the built-in probe (number, id, attack) or say "custom probe"; both safety matchers add a one-line summary of what the failure means
- [x] README section: when to use, sample test, probe table, edge cases, limitations

Follow-up (not in S5): measure refusal / injection judge accuracy on a live model as part of C1.

### S6. PII detector improvements · M · **new**

From the PR #30 benchmark (one miss: a UPI ID) and a code review of `src/matchers/pii.ts`.

- [ ] `upi` kind (`name@bank`-style handles that are not emails, e.g. `ravi@okhdfc`, `9876543210@ybl`)
- [ ] Verhoeff checksum for Aadhaar, like Luhn for cards, to cut false positives on 12-digit numbers
- [ ] `patterns` option for custom detectors: `{ kind: string, pattern: RegExp, validate?: (match) => boolean }`
- [ ] Extend `bench/pii-labelled.ts` with ≥ 20 new cases, including ones written by someone other than the implementer if possible; report precision/recall before and after
- [ ] README PII table lists every kind, with an example and its known false-positive risk

### S7. Cache housekeeping · M · **new**

Verdicts accumulate forever in `.ai-judge-cache/`; stale ones are never removed.

- [ ] During a run in `record` or `replay`, note which keys were used (per worker file, merged at the end)
- [ ] CLI `npx playwright-ai-assertions cache prune` deletes verdict files not used in the last full run (dry run by default, `--yes` to delete)
- [ ] CLI `cache stats`: number of verdicts, by judge and task, total size
- [ ] Optional `cache: 'refresh'` mode: always call the judge and overwrite the saved verdict (for re-recording after a prompt or model change)
- [ ] Add a `bin` entry; no new runtime dependency (use `node:util` `parseArgs`)

### S8. Config validation and better first-run errors · S · **new** · ✅ done

- [x] Unknown keys in `aiJudge` produce a clear error listing valid keys (catches typos like `treshold`)
- [x] Missing `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` fails on first use with the env var name to set
- [x] Ollama not running: message suggests `ollama serve` and shows the URL tried, including `OLLAMA_HOST` if set
- [x] Unit tests for each message

---

## v0.3 — Credibility (LATER)

Goal: evidence that the judge can be trusted, and a home for docs. This is what turns a side project into a portfolio piece.

### C1. Judge agreement benchmark — #20 · L · depends on R5, S3

Ties into the owner's MSc. Treat it like a small study, not a demo.

- [ ] Dataset: ≥ 200 labelled items across `meaning`, `criterion`, `grounded` (and `refusal` once S5 lands), from realistic chatbot domains (banking, insurance, e-commerce support, RAG Q&A); synthetic, no real customer data
- [ ] Labelling protocol written down first (`bench/agreement/PROTOCOL.md`); two human raters label independently; inter-rater kappa reported
- [ ] Models: at least 3 local (e.g. `llama3.1:8b`, `qwen2.5:7b`, `gemma3`) and 2 hosted (one OpenAI-compatible, one Anthropic)
- [ ] Metrics per model and task: accuracy, Cohen's kappa vs the human labels, false-pass rate, latency, cost; with and without `samples: 3`
- [ ] Results in `docs/benchmark.md` with the date, versions and the exact prompt version; raw outputs committed so anyone can re-score
- [ ] Recommend a default model and threshold from the data, and update defaults if needed
- [ ] Limitations section (dataset size, language: English only, labeller bias)

### C2. Docs site with recipes — #21 · L · depends on R9

- [ ] Pick a generator (VitePress or Starlight; dev dependency only, discuss first) deployed with GitHub Pages
- [ ] Pages: Getting started, Configuration, Each matcher, Record/replay in CI, Choosing a judge model (links to C1), Writing your own Judge, Troubleshooting, FAQ
- [ ] Recipes: streaming chatbot, RAG answer grounded in retrieved docs, BFSI flow (no PIN/OTP requests, no PII echo), multilingual replies, GitHub Actions with replay
- [ ] Every code sample is type-checked in CI (extract to `docs/examples/*.ts` and include them)

### C3. RFC in Playwright GitHub Discussions — #22 · M · owner · depends on R7, C1

- [ ] Draft in `docs/rfc-semantic-assertions.md`: problem, prior art (this package and competitors), proposed extension points (e.g. matcher attachments, a "settled text" helper), not "please merge this package"
- [ ] Posted to microsoft/playwright Discussions; link recorded in PROGRESS.md

### C4. Submit to awesome-playwright — #23 · S · owner · depends on R7, R8

- [ ] PR to the awesome-playwright list following its contribution rules, once the package is on npm with a README GIF

---

## Launch and visibility

| ID | Task | Issue | Depends on | Acceptance |
|---|---|---|---|---|
| L1 | Make repo public and add topics | #24 | — | ✅ Public with 12 topics (done). Remaining: pin it on the GitHub profile, then close #24 |
| L2 | dev.to article "Testing AI chatbots with Playwright without flaky tests" | #26 | R7, R8, ideally R5 | Published; includes real numbers from R5; links to npm and repo |
| L3 | LinkedIn launch post with the demo GIF | #27 | R7, R8 | Posted; links to the article and repo |
| L4 | Update CV and LinkedIn wording | #28 | R7 | Says "author of" only once it's on npm; claims match what has shipped |

---

## Companion project: agent-sandbox-redteam

A separate Python repo (`abhi41289/agent-sandbox-redteam`, to create) that runs model-written code in a locked-down
sandbox and proves it with an adversarial pytest suite: one test per attack. It is the execution-safety half of the same
AI-quality story. Full design, build plan, interview explanation and scaling notes are in
[`docs/companion/agent-sandbox-redteam.md`](docs/companion/agent-sandbox-redteam.md).
It doesn't block any v0.1–v0.3 task; schedule it after R7 (first npm publish) so this package ships first.

| ID | Task | Size | Depends on | Acceptance criteria |
|---|---|---|---|---|
| A1 | Create the repo: uv, pytest, ruff, GitHub Actions with Docker | S | R7 | CI runs an empty suite green; README states the problem in one line |
| A2 | `DockerRunner.run()` with the full flag set, timeout, kill-by-label and cleanup sweep | M | A1 | A timed-out run leaves **no** labelled container; output capped and flagged |
| A3 | Attacks 1–7 (key, `.env`, network, disk, memory, loop, fork) | M | A2 | Each test asserts blocked + canary absent + host invariants; all green in CI |
| A4 | Demo: model writes code (Ollama default) → sandbox; prompt-injected variant shows attacks blocked | M | A3 | 60–90 s recording in the README; demo needs no paid API |
| A5 | README + "7 attacks, 7 blocked" scorecard + "where Docker stops protecting you" | S | A3 | Scorecard is generated by the test run, not handwritten |
| A6 | `GVisorRunner` + runtime comparison table with overhead | M | A3 | The same suite passes on both runtimes; numbers published with method |
| A7 | Policy profiles: `strict`, `data-analysis`, `code-eval`, `web-fetch`, `build-and-test` | M | A2 | Each profile has a test proving what it allows **and** what it still blocks |
| A8 | v2 attacks: privilege escalation, escape probes, exhaustion, output flood, prompt-injection exfiltration | M | A3 | One file per attack; recorded model response keeps the injection test deterministic |
| A9 | Packaging: CLI (`asr run`, `asr attack`), reusable GitHub Action, MCP `run_code` server | L | A6, A7 | Installable with `uvx`; the Action prints the scorecard in the job summary |
| A10 | Launch: article "I attacked my own agent's sandbox 7 ways" + LinkedIn post; CV line | S · owner | A5 | Claims match shipped tests; links to both repos |

---

## Separate track: contributing to Playwright itself

Fork `abhi41289/playwright`, last synced April 2026.

- [ ] Sync the fork with upstream before any work
- [ ] Find an issue that is assigned to you or marked as accepting PRs; comment first. Playwright closes unsolicited or low-quality AI-generated PRs
- [ ] One branch per issue; never commit to the fork's `main`

---

## Ideas not yet scheduled

Recorded so they aren't lost; need an issue and a decision before work starts.

- `toMatchSchema`-style check that a reply's extracted JSON matches a schema (deterministic, no model)
- Language check (`toBeInLanguage('hi')`) for multilingual bots
- Tone/politeness criterion presets (`toSatisfy(criteria.polite)`)
- Batch judging: several assertions in one judge call to save tokens
- Judge ensembles: different models vote (builds on S3)

## Out of scope (for now)

- Visual or screenshot-based AI assertions
- Self-healing locators or test generation (Playwright's own agents cover this)
- Hosted dashboards or a SaaS backend
- Bundling model SDKs (judges stay on `fetch`)
