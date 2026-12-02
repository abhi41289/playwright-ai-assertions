# Basic consumer example

Minimal Playwright project that installs `playwright-ai-assertions` from a packed tarball (or `file:../..` locally) and exercises the core matchers with `FakeJudge`.

```bash
# from the repo root
npm run build
npm pack
cd examples/basic
npm install ../../playwright-ai-assertions-*.tgz
npx playwright install chromium
npm test          # ESM config
npm run test:cjs  # CJS config
```
