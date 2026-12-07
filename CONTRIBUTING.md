# Contributing

Thanks for your interest! The project is pre-alpha, so the most useful contributions right now are:

- **Use cases:** open an issue describing an AI feature you need to test and why `toHaveText()` doesn't work for it.
- **Matcher ideas:** propose the API first in an issue before writing code.
- **Bug reports** with a minimal reproduction.

## Development

```bash
npm install
npx playwright install chromium
npm run check   # typecheck, unit tests, e2e tests and the build
```

- TypeScript strict mode; no `any` without a comment explaining why.
- Every matcher needs unit tests using `FakeJudge`, so tests never call a real model.
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, `test:`, `chore:`).

## Principles

1. Local-first: the default judge must run without sending data off the machine.
2. Deterministic in CI: anything that calls a model must support record/replay.
3. Semantic checks are extra evidence, never a replacement for deterministic assertions.
