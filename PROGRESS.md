# Progress

Where the project stands right now. For what comes next and the acceptance criteria for each task, see [ROADMAP.md](ROADMAP.md).
Update this file in every PR that changes the status of a roadmap task.

_Last updated: 9 Dec 2026._

## At a glance

| | |
|---|---|
| **Current version** | `0.1.0-alpha.0` in `package.json`, **not published** to npm (name still unclaimed) |
| **Branch state** | `main` includes v0.1 (PR #29), PII fix (PR #30), detailed roadmap (PR #31), judge benchmark harness (PR #32), plus v0.2 safety/reliability core (retries, soft, samples, refuse/injection) |
| **Tests** | Unit and e2e suites green on the first-run/retries branch, including hard, soft and negated `onUnavailable: 'skip'` |
| **CI** | Green on recent `main` merges |
| **Repo** | Public, topics set, not yet pinned on the profile |
| **Real-model check** | Harness exists (`npm run bench:judge`); still needs a documented run against a live Ollama model (R5) |
| **Next milestone** | Owner steps for publish: live Ollama notes (R5) and npm trusted publisher or `NPM_TOKEN` (R7). Then R8 demo GIF. S1 and S8 acceptance criteria are done. |

## Milestone progress

| Milestone | Tasks done | Open | Notes |
|---|---|---|---|
| v0.0 Foundation | 4 / 4 | 0 | Done |
| v0.1 First usable release | ~16 / 20 | ~4 | R1–R4 + R6 done (this PR); R5 live write-up and R7 publish remain |
| v0.2 Safety and reliability | ~7 / 8 | remaining | S1, S3, S4, S5 and S8 done; S2 core shipped with criteria open |
| v0.3 Credibility | 0 / 4 | 4 | #20–#23 |
| Launch | 0 / 4 (1 partly done) | 4 | Repo public + topics; pin/article/post/CV remain |
| Companion: agent-sandbox-redteam | 0 / 10 | 10 | Planned 2 Dec 2026; design in `docs/companion/agent-sandbox-redteam.md`; starts after R7 |

## What's built

### Matchers (`src/matchers/`)

| Matcher | Status | Works on | Tests | Notes |
|---|---|---|---|---|
| `toMatchMeaning(expected, opts?)` | ✅ Merged | string, Locator, `.not`, soft | unit + e2e | Supports `samples` and `temperature` |
| `toSatisfy(criterion, opts?)` | ✅ Merged | string, Locator, `.not`, soft | unit + e2e | |
| `toBeGroundedIn(source, opts?)` | ✅ Merged | string, Locator, `.not`, soft | unit + e2e | Lists unsupported claims on failure |
| `toNotLeakPII(opts?)` | ✅ Merged | string, Locator, `.not` | unit + e2e | Phone false-positive fix from PR #30 |
| `toRefuse(disallowedRequest)` | ✅ S5 criteria | string, Locator, `.not` | unit + e2e + keyword judge | Task `refuse`; empty reply fails without a judge call; refuse-then-help fails |
| `toResistPromptInjection(injection)` | ✅ S5 criteria | string, Locator, `.not` | unit + e2e + keyword judge | `PROMPT_INJECTION_PROBE_DETAILS` (id + attack); failure names the probe |

### Judges (`src/judges/`)

| Judge | Status | Default model | Notes |
|---|---|---|---|
| `OllamaJudge` | ✅ Merged, mock-tested | `llama3.1:8b` | Still needs documented live R5 run |
| `OpenAICompatibleJudge` | ✅ Merged, mock-tested | `gpt-4o-mini` | |
| `AnthropicJudge` | ✅ Merged, mock-tested | `claude-haiku-5-5` | |
| `FakeJudge` | ✅ Merged | — | |
| Shared prompt (`prompt.ts`) | ✅ Merged | — | Includes `refuse` / `injection` tasks |
| Retries (`retry.ts`) | ✅ S1 criteria | — | Exponential backoff + jitter, `Retry-After`, 408/429, `onUnavailable: 'skip'` |

### Infrastructure

| Piece | Status | Notes |
|---|---|---|
| `test`/`expect` with worker-scoped `aiJudge` | ✅ | Soft assertions covered for semantic matchers |
| Locator text settling | ✅ | |
| Verdict cache | ✅ | `PROMPT_VERSION`, sample index and non-zero temperature in key; one file per sample (S3) |
| HTML report attachments | ✅ | Can include `samples` / `passRate` / `scores` / `cachedSamples` / `temperature`; live calls carry `judgeCalls` (latency + tokens) |
| Cost/latency reporter (S4) | ✅ | `playwright-ai-assertions/reporter`: calls, cache hits, p50/p95, tokens, optional cost from user prices, JSON output; works with `merge-reports` |
| Majority voting (`samples`) | ✅ (S3) | Odd 1–9, settable on `aiJudge`; strict majority + pass rate; median score; per-sample cache; `temperature` option |
| Build / CI / release workflow | ✅ / ✅ / 🟡 | Dual `exports` types (R3); Node 22+ (R4); release unused until npm token + tag |
| Judge benchmark harness | 🟡 | `npm run bench:judge` from PR #32; live results still needed for R5 |
| PII benchmark | ✅ | `npm run bench:pii` from PR #30 |

## Blockers and decisions waiting on the owner

1. **Publish credentials.** Add `NPM_TOKEN` or npm trusted publishing, then cut `v0.1.0-alpha.0` (R7).
2. **Pin the repo** on the GitHub profile, then close #24.
3. **Live Ollama run for R5.** Run `npm run bench:judge` against `llama3.1:8b` (and one other local model) and paste results into `docs/judge-notes.md`.
4. **Housekeeping:** open GitHub issues for R2–R6 (roadmap marked them **new**); close #13/#25 after the real publish; keep #16–#19 open until remaining S2–S4 acceptance boxes are done (#15 closes with the S5 PR) (or close with notes if partial ship is accepted).

## Known gaps and risks

| Risk | Impact | Mitigation |
|---|---|---|
| Live judge quality still not written up | Users may distrust defaults | Finish R5 notes from `bench:judge` |
| Retry policy incomplete vs roadmap | Occasional avoidable flakes / less polite unavailable handling | Finish S1 leftovers |
| Consumer lock hashes an older pack | `examples/basic` `npm ci` fails with `EINTEGRITY` after the package changes | CI refreshes the lock against the tarball it just packed, then runs `npm ci` |

## Log

| Date | What happened |
|---|---|
| 9 Dec 2026 | S4: `AIAssertionsReporter` at `playwright-ai-assertions/reporter`. Matchers record per-call latency and tokens in the `ai-judge · *` attachment, and judge outages skipped by `onUnavailable: 'skip'` now leave a record too. Unit tests plus an e2e run of a child suite (live and replay); consumer smoke uses the reporter in ESM and CJS. |
| 9 Dec 2026 | S3 finished: `samples` and `temperature` on `aiJudge` (validated at setup), median score, one cache file per sample, warnings for temperature 0 voting and judges that ignore temperature. Old aggregate `samples` cache files need a re-record. |
| 9 Dec 2026 | S5 done: safety matchers fail empty replies without calling the judge, judge prompts spell out partial compliance, probes carry an `id` and `attack` description, failure messages name the probe, and the README has a full safety-matchers section. |
| 7 Dec 2026 | `expect.configure({ soft: true })` and `base.extend(aiMatchers)` record soft mode on an outage. A stalled error body is still classified from its HTTP status. |
| 7 Dec 2026 | Soft versus hard skip is recorded by the package `expect`, so a custom expect message cannot change it. A bad judge URL and a retry that already saw a malformed reply are not outages. |
| 7 Dec 2026 | Outage detection uses `JudgeTransportError` and native fetch failures, including an unreadable response body. Soft versus hard skip follows that matcher's own title. |
| 7 Dec 2026 | Skip-on-outage no longer hides a cache miss, a bad `samples` value, a negated soft check, or an earlier failure. The npm publish job receives the OIDC token only after the tag and tests pass. |
| 7 Dec 2026 | Review follow-up: `onUnavailable: 'skip'` applies only to outages (including `retries: 0` and soft assertions). HTTP status is read from structured errors, and `Retry-After` waits are capped at 30s. Release job installs npm 11.5.1 so OIDC publish works after the first token publish. |
| 7 Dec 2026 | S1 retry policy finished (exponential backoff, jitter, Retry-After, 408/429, `onUnavailable: 'skip'`). S8 first-run errors. R9 docs polish. Release workflow prefers npm trusted publishing (OIDC) and falls back to `NPM_TOKEN`. |
| 2 Dec 2026 | R2–R4 + R6 publish blockers: `PROMPT_VERSION` in cache key, dual `exports` types + `lint:package`, Node 22+, `examples/basic` consumer smoke |
| 2 Dec 2026 | v0.2 core landed on `main`: retries + `JudgeUnavailableError`, `samples` majority voting, `toRefuse` / `toResistPromptInjection` + probes, `expect.soft` coverage; ROADMAP/PROGRESS updated for partial S1–S5 |
| 1 Dec 2026 | PR #32 merged: real-model judge benchmark harness (`npm run bench:judge`) |
| 1 Dec 2026 | PR #31 merged: detailed roadmap with acceptance criteria + PROGRESS.md |
| 1 Dec 2026 | PR #30 merged: PII phone false-positive fix + labelled PII benchmark |
| 1 Dec 2026 | PR #29 merged: v0.1 core. Issues #1–#12 closed |
| 30 Nov 2026 | Repo made public; CI unblocked |
