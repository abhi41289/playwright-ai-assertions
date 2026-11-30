# CLAUDE.md — playwright-ai-assertions

Context for any Claude session working on this repo. Read ROADMAP.md for the plan and open issues for the work queue.

## What this is
An npm package that adds semantic assertions to Playwright's `expect()` for testing AI/LLM features:
`toMatchMeaning`, `toSatisfy`, `toBeGroundedIn` (hallucination check), `toNotLeakPII` (pattern-based).
Owner: Abhishek Raj P (GitHub `abhi41289`). It's his flagship portfolio project for moving into AI Quality Engineering / LLMOps.

## Positioning (decided; don't drift from it)
- **Local-first:** Ollama is the default judge. OpenAI-compatible and Anthropic are optional.
- **CI-stable:** record verdicts locally, replay them in CI (`.ai-judge-cache/`).
- **Locator-native:** wait for streamed text to settle, then judge once.
- **Honest:** semantic checks are extra evidence, never the only gate. Never overclaim in docs.
- Competitors exist (`@llmassert/playwright`, `playwright-ai-matchers`, `@heilgar/pest-playwright`). Differentiate on the points above; don't copy them.

## Layout
- `src/types.ts` public types · `src/config.ts` per-worker judge context · `src/cache.ts` record/replay
- `src/judges/` ollama, openai, anthropic (fetch only, no SDKs), fake, shared `prompt.ts`
- `src/text.ts` Locator/string → text with settling · `src/report.ts` HTML report attachments
- `src/matchers/` semantic + PII · `src/fixture.ts` extended `test`/`expect` with the `aiJudge` worker option
- `test/` Vitest unit tests (mock `fetch`, never call real models) · `e2e/` Playwright tests with a demo chat page and a mock Ollama server

## Commands
- `npm run check` runs typecheck, unit tests, e2e tests and the build. Must pass before any push.
- `npx playwright install chromium` once, before e2e.

## Conventions
- TypeScript strict, `exactOptionalPropertyTypes`; no new runtime dependencies without discussing it first.
- Every matcher change needs a unit or e2e test that uses `FakeJudge` (or the keyword judge in `e2e/demo/`).
- Conventional Commits (`feat:`, `fix:`, `docs:`, `test:`, `chore:`); reference issues (`Closes #n`).
- Work on a branch and open a PR to `main`; don't push to `main` directly.
- PII must never appear unmasked in messages, attachments or logs.

## Status (1 Dec 2026)
- v0.1 code complete on branch `feat/v0.1-core`, PR #29 open. 35 unit + 20 e2e tests pass locally.
- CI can't start: GitHub Actions billing/spending limit on the account. Fix: make the repo public or check billing.
- Not yet verified against a real Ollama model.
- Not yet on npm. Needs the `NPM_TOKEN` secret, then a GitHub release `v0.1.0-alpha.0` (pre-release) triggers `.github/workflows/release.yml`.

## Next up
1. Owner: make the repo public, add topics (#24), merge PR #29, publish `0.1.0-alpha.0` (#25).
2. Run against a real Ollama model and tune the prompt in `src/judges/prompt.ts` if verdicts are off.
3. v0.2 issues: #15 `toRefuse`/prompt injection, #16 majority voting, #17 cost reporter, #18 judge retries, #19 `expect.soft`.
4. v0.3: #20 judge agreement benchmark (ties into the owner's MSc), #21 docs site, #22 Playwright RFC, #23 awesome-playwright.
5. Launch tasks: #26 dev.to article, #27 LinkedIn post, #28 CV wording.

## Contributing to Playwright itself (separate track)
Fork: `abhi41289/playwright` (last synced April 2026, so sync it first). Playwright needs an issue that's assigned or approved
before any PR; unsolicited or low-quality AI-generated PRs are closed. Branch per issue, never commit to the fork's `main`.
