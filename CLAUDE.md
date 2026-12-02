# CLAUDE.md — playwright-ai-assertions

Context for any Claude session working on this repo. Read PROGRESS.md for current status, ROADMAP.md for the plan, and open issues for the work queue.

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

## Status and next steps
Live status is in **PROGRESS.md**; the prioritised task list with acceptance criteria is in **ROADMAP.md** (task IDs R1–R9, S1–S8, C1–C4, L1–L4).
Update PROGRESS.md in every PR that changes a task's status. Snapshot on 2 Dec 2026:
- v0.1 core + PII fix + judge-benchmark harness are on `main`. Repo is public; CI works. Not yet on npm (R7).
- v0.2 core also on `main` (retries / soft / samples / refuse+injection), but S1–S5 acceptance criteria are only partly done; S4 cost reporter still open.
- Before first publish: R3 (`exports` types), R4 (Node engines), and a documented live Ollama run for R5. R2 (prompt version in cache key) is done.

## Contributing to Playwright itself (separate track)
Fork: `abhi41289/playwright` (last synced April 2026, so sync it first). Playwright needs an issue that's assigned or approved
before any PR; unsolicited or low-quality AI-generated PRs are closed. Branch per issue, never commit to the fork's `main`.
