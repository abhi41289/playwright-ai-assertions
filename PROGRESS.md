# Progress

Where the project stands right now. For what comes next and the acceptance criteria for each task, see [ROADMAP.md](ROADMAP.md).
Update this file in every PR that changes the status of a roadmap task.

_Last updated: 2 Dec 2026._

## At a glance

| | |
|---|---|
| **Current version** | `0.1.0-alpha.0` in `package.json`, **not published** to npm (name still unclaimed) |
| **Branch state** | `main` includes v0.1 (PR #29), PII fix (PR #30), detailed roadmap (PR #31), judge benchmark harness (PR #32), plus v0.2 safety/reliability core (retries, soft, samples, refuse/injection) |
| **Tests** | Unit + e2e suites green locally after v0.2 work (44 unit / 27 e2e at last check on the feature branch) |
| **CI** | Green on recent `main` merges |
| **Repo** | Public, topics set, not yet pinned on the profile |
| **Real-model check** | Harness exists (`npm run bench:judge`); still needs a documented run against a live Ollama model (R5) |
| **Next milestone** | Merge R2–R4 review branches, then R5 notes / R6 / R7 publish |

## Milestone progress

| Milestone | Tasks done | Open | Notes |
|---|---|---|---|
| v0.0 Foundation | 4 / 4 | 0 | Done |
| v0.1 First usable release | ~14 / 20 | ~6 | R1 on main; R2–R4 on review branches; R5 harness on main; publish still needs R6/R7 |
| v0.2 Safety and reliability | ~4 / 8 partial | remaining | S1/S2/S3/S5 core shipped; full acceptance criteria still open; S4 not started |
| v0.3 Credibility | 0 / 4 | 4 | #20–#23 |
| Launch | 0 / 4 (1 partly done) | 4 | Repo public + topics; pin/article/post/CV remain |

## What's built

### Matchers (`src/matchers/`)

| Matcher | Status | Works on | Tests | Notes |
|---|---|---|---|---|
| `toMatchMeaning(expected, opts?)` | ✅ Merged | string, Locator, `.not`, soft | unit + e2e | Supports `samples` |
| `toSatisfy(criterion, opts?)` | ✅ Merged | string, Locator, `.not`, soft | unit + e2e | |
| `toBeGroundedIn(source, opts?)` | ✅ Merged | string, Locator, `.not`, soft | unit + e2e | Lists unsupported claims on failure |
| `toNotLeakPII(opts?)` | ✅ Merged | string, Locator, `.not` | unit + e2e | Phone false-positive fix from PR #30 |
| `toRefuse(disallowedRequest)` | 🟡 Merged (S5 partial) | string, Locator, `.not` | e2e + keyword judge | Task `refuse` |
| `toResistPromptInjection(injection)` | 🟡 Merged (S5 partial) | string, Locator, `.not` | e2e + keyword judge | Uses `PROMPT_INJECTION_PROBES` |

### Judges (`src/judges/`)

| Judge | Status | Default model | Notes |
|---|---|---|---|
| `OllamaJudge` | ✅ Merged, mock-tested | `llama3.1:8b` | Still needs documented live R5 run |
| `OpenAICompatibleJudge` | ✅ Merged, mock-tested | `gpt-4o-mini` | |
| `AnthropicJudge` | ✅ Merged, mock-tested | `claude-haiku-5-5` | |
| `FakeJudge` | ✅ Merged | — | |
| Shared prompt (`prompt.ts`) | ✅ Merged | — | Includes `refuse` / `injection` tasks |
| Retries (`retry.ts`) | 🟡 Partial (S1) | — | Default 2 retries → `JudgeUnavailableError`. Missing: exponential+jitter, Retry-After, `onUnavailable: 'skip'` |

### Infrastructure

| Piece | Status | Notes |
|---|---|---|
| `test`/`expect` with worker-scoped `aiJudge` | ✅ | Soft assertions covered for semantic matchers |
| Locator text settling | ✅ | |
| Verdict cache | ✅ | `samples` folded into key for majority aggregates; prompt version still missing (R2) |
| HTML report attachments | ✅ | Can include `samples` / `passRate` / `scores` |
| Majority voting (`samples`) | 🟡 Partial (S3) | Strict majority + pass-rate; mean score (not median yet) |
| Build / CI / release workflow | ✅ / ✅ / 🟡 | Release unused until npm token + tag |
| Judge benchmark harness | 🟡 | `npm run bench:judge` from PR #32; live results still needed for R5 |
| PII benchmark | ✅ | `npm run bench:pii` from PR #30 |

## Blockers and decisions waiting on the owner

1. **Publish credentials.** Add `NPM_TOKEN` or npm trusted publishing, then cut `v0.1.0-alpha.0` (R7).
2. **Pin the repo** on the GitHub profile, then close #24.
3. **Housekeeping:** close #13/#25 after the real publish; keep #15–#19 open until remaining S1–S5 acceptance boxes are done (or close with notes if partial ship is accepted).
4. **Review/merge** branches: `cursor/r2-prompt-version-cache-84ec`, `cursor/r3-package-exports-types-84ec`, `cursor/r4-node22-engines-84ec`.

## Known gaps and risks

| Risk | Impact | Mitigation |
|---|---|---|
| Live judge quality still not written up | Users may distrust defaults | Finish R5 notes from `bench:judge` |
| Prompt changes don't invalidate saved verdicts | Stale replay | R2 |
| Retry policy incomplete vs roadmap | Occasional avoidable flakes / less polite unavailable handling | Finish S1 leftovers |
| No cost reporter | Hard to budget live runs | S4 |
| CJS type resolution | TS CJS users may see type errors | R3 |

## Log

| Date | What happened |
|---|---|
| 2 Dec 2026 | R4: require Node 22+ (engines, tsup target, README); CI already on 22/24 |
| 2 Dec 2026 | R3 + R2 review branches pushed (exports types; PROMPT_VERSION cache keys) |
| 2 Dec 2026 | v0.2 core landed on `main`: retries + `JudgeUnavailableError`, `samples` majority voting, `toRefuse` / `toResistPromptInjection` + probes, `expect.soft` coverage; ROADMAP/PROGRESS updated for partial S1–S5 |
| 1 Dec 2026 | PR #32 merged: real-model judge benchmark harness (`npm run bench:judge`) |
| 1 Dec 2026 | PR #31 merged: detailed roadmap with acceptance criteria + PROGRESS.md |
| 1 Dec 2026 | PR #30 merged: PII phone false-positive fix + labelled PII benchmark |
| 1 Dec 2026 | PR #29 merged: v0.1 core. Issues #1–#12 closed |
| 30 Nov 2026 | Repo made public; CI unblocked |
