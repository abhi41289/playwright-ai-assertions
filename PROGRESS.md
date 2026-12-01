# Progress

Where the project stands right now. For what comes next and the acceptance criteria for each task, see [ROADMAP.md](ROADMAP.md).
Update this file in every PR that changes the status of a roadmap task.

_Last updated: 1 Dec 2026._

## At a glance

| | |
|---|---|
| **Current version** | `0.1.0-alpha.0` in `package.json`, **not published** to npm (name still unclaimed) |
| **Branch state** | v0.1 core merged to `main` (PR #29, 1 Dec 2026). PR #30 (PII fix) open, CI green |
| **Tests** | 35 unit (Vitest) + 20 e2e (Playwright), all passing on `main` |
| **CI** | Working: last `main` run green on 30 Nov 2026 (Node 22 and 24 + e2e job), PR #30 green on 1 Dec |
| **Repo** | Public, 12 topics set, not yet pinned on the profile |
| **Real-model check** | Not done yet. Only `FakeJudge`, a keyword judge and a mock Ollama server have been used |
| **Next milestone** | v0.1 publish: R1–R7 in the roadmap |

## Milestone progress

| Milestone | Tasks done | Open | Notes |
|---|---|---|---|
| v0.0 Foundation | 4 / 4 | 0 | Done |
| v0.1 First usable release | 11 / 20 | 9 | All features merged; remaining work is pre-publish fixes (R1–R6), the publish itself (R7), GIF (R8) and docs (R9) |
| v0.2 Safety and reliability | 0 / 8 | 8 | 5 have issues (#15–#19); 3 are new (S6–S8) |
| v0.3 Credibility | 0 / 4 | 4 | #20–#23 |
| Launch | 0 / 4 (1 partly done) | 4 | Repo public and topics added; profile pin, article, post and CV wording remain |

GitHub milestones (1 Dec 2026): v0.1 has 12 closed / 2 open issues (#13, #14); v0.2 has 5 open; v0.3 has 4 open.
Visibility issues #24–#28 have no milestone.

## What's built

### Matchers (`src/matchers/`)

| Matcher | Status | Works on | Tests | Notes |
|---|---|---|---|---|
| `toMatchMeaning(expected, opts?)` | ✅ Merged | string, Locator, `.not` | unit + e2e | Failure shows score, threshold, judge id, reasoning |
| `toSatisfy(criterion, opts?)` | ✅ Merged | string, Locator, `.not` | unit + e2e | |
| `toBeGroundedIn(source, opts?)` | ✅ Merged | string, Locator, `.not` | unit + e2e | Lists unsupported claims on failure |
| `toNotLeakPII(opts?)` | ✅ Merged | string, Locator, `.not` | unit + e2e | No model. Email, phone, Luhn-checked card, PAN, Aadhaar, IBAN; always masked; `kinds` and `allow` options |
| `toRefuse()` / injection checks | ⚪ Planned | | | Roadmap S5, #15 |

### Judges (`src/judges/`)

| Judge | Status | Default model | Notes |
|---|---|---|---|
| `OllamaJudge` | ✅ Merged, mock-tested | `llama3.1:8b` | `/api/chat`, `format: 'json'`, temperature 0, `OLLAMA_HOST` honoured. Never run against a real Ollama (R5) |
| `OpenAICompatibleJudge` | ✅ Merged, mock-tested | `gpt-4o-mini` | `baseUrl` for Azure, LM Studio, vLLM, OpenRouter |
| `AnthropicJudge` | ✅ Merged, mock-tested | `claude-haiku-5-5` | Messages API over `fetch`, no SDK |
| `FakeJudge` | ✅ Merged | — | For users' own tests and ours |
| Shared prompt (`prompt.ts`) | ✅ Merged | — | Tolerant `parseVerdict` (code fences, 0–10 / 0–100 scales). Not yet tuned on real models |
| HTTP layer (`http.ts`) | 🟡 Partial | — | Timeout and readable errors. No retries yet (S1) |

### Infrastructure

| Piece | Status | Notes |
|---|---|---|
| `test`/`expect` with worker-scoped `aiJudge` option (`fixture.ts`) | ✅ | Also `aiMatchers` + `configureJudge` for custom setups |
| Locator text settling (`text.ts`) | ✅ | Waits until text is non-empty and unchanged for `settle` ms (default 500) |
| Verdict cache (`cache.ts`) | ✅ | `record` / `replay` / `off`, one file per verdict, atomic writes. Key does **not** include the prompt version yet (R2) |
| HTML report attachments (`report.ts`) | ✅ | JSON per assertion: score, threshold, reasoning, tokens, cache hit |
| Build (tsup, ESM + CJS + d.ts/d.cts) | ✅ | `exports` lacks `types` conditions (R3) |
| CI (`ci.yml`) | ✅ | Node 22/24 typecheck + unit + build, plus a Chromium e2e job |
| Release (`release.yml`) | 🟡 Ready, unused | Publishes with provenance on a GitHub release; needs `NPM_TOKEN` or trusted publishing (R7) |
| Demo chat page + keyword judge (`e2e/demo/`) | ✅ | Includes a streamed reply |
| PII benchmark (`bench/pii-labelled.ts`) | 🟡 In PR #30 | 40 cases; precision 0.905 → 1.000, recall 0.950 (one UPI miss) |

## Open pull requests

| PR | What | State | Next step |
|---|---|---|---|
| #30 | `fix(pii)`: stop flagging timestamps and reference numbers as phone numbers; adds PII benchmark | CI green, mergeable | Owner review and merge (R1) |

## Blockers and decisions waiting on the owner

1. **Publish credentials.** Add the `NPM_TOKEN` secret or set up npm trusted publishing, then create the `v0.1.0-alpha.0` pre-release (R7).
2. **Merge PR #30** (R1).
3. **Node support.** Drop Node 20 (end of life April 2026) or test it in CI (R4). Recommendation: require Node 22+.
4. **Pin the repo** on the GitHub profile, then close #24.
5. **Housekeeping:** #13 mentions changesets, which weren't used; #25 asks for a `0.0.1` name-reservation publish that the real `0.1.0-alpha.0` publish replaces. Close both after R7.

## Known gaps and risks

| Risk | Impact | Mitigation |
|---|---|---|
| Judge quality on small local models is unmeasured | Users may get wrong verdicts with the default model | R5 now, C1 benchmark later; README stays honest |
| Prompt changes don't invalidate saved verdicts | Replay keeps passing on verdicts the current prompt wouldn't give | R2, before first publish |
| No retries | A network blip or a cold-loading Ollama model fails a test | S1 |
| CJS type resolution | TypeScript CJS users may see type errors | R3 |
| Prompt injection inside the text under test | A malicious reply could sway the judge | Prompt tells the judge to ignore instructions; README says this reduces but doesn't remove the risk; S5 adds tests |
| PII detection is pattern-based | Misses names, addresses, UPI IDs | Documented; S6 adds UPI, Verhoeff, custom patterns |
| Competitors already on npm | Less novelty | Differentiate on local-first, record/replay, Locator settling, honesty (see CLAUDE.md) |

## Log

| Date | What happened |
|---|---|
| 1 Dec 2026 | Roadmap rewritten with task IDs and acceptance criteria; this file added. Local check: typecheck, 35 unit, 20 e2e and build all pass |
| 1 Dec 2026 | PR #30 opened: PII phone false-positive fix and labelled PII benchmark |
| 1 Dec 2026 | PR #29 merged: v0.1 core (four matchers, three judges, record/replay cache, report attachments, demo page, release workflow). Issues #1–#12 closed |
| 30 Nov 2026 | CI blocked by the Actions spending limit was unblocked (repo is now public with topics); first green CI run on `main` |
| 30 Nov 2026 | Initial scaffold, roadmap and PII engine |
