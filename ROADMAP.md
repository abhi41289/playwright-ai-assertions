# Roadmap

Each milestone maps to a GitHub milestone. Items become issues.

## v0.0 — Foundation (done in the first commit)
- [x] Repo, MIT licence, README with target API
- [x] TypeScript strict, tsup build (ESM + CJS), Vitest, GitHub Actions CI
- [x] Judge interface and a fake judge for the package's own tests
- [x] `toNotLeakPII` pattern engine (no model needed) with unit tests

## v0.1 — First usable release (code done on `feat/v0.1-core`; publishing pending)
**Goal:** someone can `npm i -D playwright-ai-assertions` and test a chatbot reply.
- [x] Extended `test`/`expect` export with an `aiJudge` option in `playwright.config.ts`
- [x] Judges: Ollama (default), OpenAI-compatible, Anthropic
- [x] `toMatchMeaning(expected, { threshold })`
- [x] `toSatisfy(rubric)`
- [x] `toBeGroundedIn(context)` for hallucination checks
- [x] `toNotLeakPII()` exposed as a Playwright matcher (Locator and string)
- [x] Locator support with auto-retry and "wait until the text stops changing" for streamed replies
- [x] Verdict cache: `record` locally, `replay` in CI (JSON files committed with tests)
- [x] Attach score, reasoning and tokens to the HTML report via `testInfo.attach`
- [x] Demo chat page + Playwright end-to-end tests using the fake judge
- [x] Release workflow: npm publish with provenance when a GitHub release is published (needs the NPM_TOKEN secret)
- [ ] First publish to npm (`0.1.0-alpha.0` on the `next` tag)
- [ ] README GIF of a run

## v0.2 — Safety and reliability
- [ ] `toRefuse()` / prompt-injection resistance matchers
- [ ] Majority voting (`samples: 3`) and pass-rate reporting for live runs
- [ ] Cost and latency summary reporter
- [ ] Judge timeouts, retries and a clear "judge unavailable" failure mode
- [ ] `expect.soft` support so semantic checks can be non-blocking

## v0.3 — Credibility
- [ ] Judge agreement benchmark: labelled dataset, agreement % and Cohen's kappa per model
- [ ] Docs site (examples, recipes for RAG apps, chatbots, BFSI flows)
- [ ] RFC in Playwright GitHub Discussions on semantic assertions
- [ ] Submit to awesome-playwright

## Visibility checklist
- [ ] Make the repo public, pin it on the GitHub profile, add topics
- [ ] dev.to article: "Testing AI chatbots with Playwright without flaky tests"
- [ ] LinkedIn launch post with the demo GIF
- [ ] Update CV and LinkedIn wording to match what has actually shipped

## Out of scope (for now)
- Visual or screenshot-based AI assertions
- Self-healing locators or test generation (Playwright's own agents cover this)
