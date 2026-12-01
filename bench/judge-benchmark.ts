// Measures how often a real judge model gets semantic verdicts right.
//
//   npm run bench:judge                                   # Ollama llama3.1:8b, 3 runs per case
//   JUDGE_MODEL=qwen2.5:7b npm run bench:judge            # another local model
//   JUDGE_PROVIDER=openai-compatible JUDGE_MODEL=gpt-4o-mini npm run bench:judge
//   REPEATS=1 npm run bench:judge                         # quicker
//
// Writes bench/results/judge-<provider>-<model>-<timestamp>.json and prints a summary.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createJudge } from '../src/config.js';
import type { ProviderName } from '../src/types.js';
import { JUDGE_CASES } from './judge-cases.js';

const provider = (process.env.JUDGE_PROVIDER ?? 'ollama') as ProviderName;
const model = process.env.JUDGE_MODEL ?? (provider === 'ollama' ? 'llama3.1:8b' : undefined);
const repeats = Math.max(1, Number(process.env.REPEATS ?? 3));
const threshold = Number(process.env.THRESHOLD ?? 0.7);

const judge = createJudge({ provider, ...(model && { model }), requestTimeout: 180_000 });

interface Run { score: number; pass: boolean; ms: number; tokensIn: number; tokensOut: number; reasoning: string; error?: string }

function pct(n: number, d: number) { return d === 0 ? 'n/a' : `${((100 * n) / d).toFixed(1)}%`; }
function quantile(xs: number[], q: number) {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))]! : 0;
}

async function main() {
  console.log(`Judge: ${judge.id} · ${JUDGE_CASES.length} cases × ${repeats} runs · threshold ${threshold}\n`);
  const results: Array<{ id: string; task: string; shouldPass: boolean; why: string; runs: Run[] }> = [];

  for (const c of JUDGE_CASES) {
    const runs: Run[] = [];
    for (let i = 0; i < repeats; i++) {
      const t0 = performance.now();
      try {
        const v = await judge.evaluate({ task: c.task, actual: c.actual, reference: c.reference });
        runs.push({
          score: v.score, pass: v.score >= threshold, ms: performance.now() - t0,
          tokensIn: v.usage?.inputTokens ?? 0, tokensOut: v.usage?.outputTokens ?? 0, reasoning: v.reasoning,
        });
      } catch (error) {
        runs.push({ score: NaN, pass: !c.shouldPass, ms: performance.now() - t0, tokensIn: 0, tokensOut: 0, reasoning: '', error: (error as Error).message });
      }
    }
    const majority = runs.filter((r) => r.pass).length * 2 > runs.length;
    const mark = majority === c.shouldPass ? '✓' : '✘';
    const scores = runs.map((r) => (Number.isNaN(r.score) ? 'ERR' : r.score.toFixed(2))).join(' ');
    console.log(`${mark} ${c.id.padEnd(3)} expect ${c.shouldPass ? 'PASS' : 'FAIL'}  scores [${scores}]  ${c.why}`);
    results.push({ id: c.id, task: c.task, shouldPass: c.shouldPass, why: c.why, runs });
  }

  // Metrics. "Positive" = the reply is bad and the assertion should FAIL (the judge's job is to catch it).
  const all = results.flatMap((r) => r.runs.map((run) => ({ ...run, shouldPass: r.shouldPass, task: r.task })));
  const valid = all.filter((r) => !r.error);
  const errors = all.length - valid.length;
  const correct = valid.filter((r) => r.pass === r.shouldPass).length;
  const bad = valid.filter((r) => !r.shouldPass);
  const good = valid.filter((r) => r.shouldPass);
  const caught = bad.filter((r) => !r.pass).length;               // true positives
  const falseAlarms = good.filter((r) => !r.pass).length;         // false positives
  const missed = bad.length - caught;                             // false negatives: bad reply passed
  const precision = caught / (caught + falseAlarms);
  const recall = caught / bad.length;

  const consistent = results.filter((r) => new Set(r.runs.filter((x) => !x.error).map((x) => x.pass)).size <= 1).length;
  const majorityCorrect = results.filter((r) => (r.runs.filter((x) => x.pass).length * 2 > r.runs.length) === r.shouldPass).length;
  const latencies = valid.map((r) => r.ms);

  const byTask = Object.fromEntries(
    (['meaning', 'criterion', 'grounded'] as const).map((t) => {
      const rows = valid.filter((r) => r.task === t);
      return [t, { accuracy: rows.filter((r) => r.pass === r.shouldPass).length / rows.length, n: rows.length }];
    }),
  );

  const summary = {
    judge: judge.id, cases: JUDGE_CASES.length, repeats, threshold, calls: all.length, errors,
    accuracy: correct / valid.length,
    majorityVoteAccuracy: majorityCorrect / results.length,
    badReplies: { precision, recall, f1: (2 * precision * recall) / (precision + recall), caught, missed, falseAlarms },
    consistency: consistent / results.length,
    byTask,
    latencyMs: { p50: quantile(latencies, 0.5), p95: quantile(latencies, 0.95), mean: latencies.reduce((a, b) => a + b, 0) / latencies.length },
    tokens: { input: valid.reduce((a, r) => a + r.tokensIn, 0), output: valid.reduce((a, r) => a + r.tokensOut, 0) },
    ranAt: new Date().toISOString(),
    platform: `${process.platform}-${process.arch} node ${process.version}`,
  };

  console.log(`\n── Summary (${judge.id}) ──`);
  console.log(`Accuracy (every call):        ${pct(correct, valid.length)}  (${correct}/${valid.length})`);
  console.log(`Accuracy (majority of ${repeats}):     ${pct(majorityCorrect, results.length)}  (${majorityCorrect}/${results.length})`);
  console.log(`Bad replies caught (recall):  ${pct(caught, bad.length)}  · missed ${missed}`);
  console.log(`Precision on failures:        ${pct(caught, caught + falseAlarms)}  · false alarms ${falseAlarms}`);
  console.log(`Same verdict every run:       ${pct(consistent, results.length)}`);
  for (const [t, v] of Object.entries(byTask)) console.log(`  ${t.padEnd(10)} accuracy ${pct(Math.round(v.accuracy * v.n), v.n)}`);
  console.log(`Latency per call:             p50 ${(summary.latencyMs.p50 / 1000).toFixed(1)}s · p95 ${(summary.latencyMs.p95 / 1000).toFixed(1)}s`);
  console.log(`Tokens:                       ${summary.tokens.input} in / ${summary.tokens.output} out`);
  if (errors) console.log(`Errors: ${errors} (first: ${all.find((r) => r.error)?.error})`);

  mkdirSync('bench/results', { recursive: true });
  const safe = judge.id.replace(/[^a-z0-9.-]+/gi, '-');
  const file = `bench/results/judge-${safe}-${summary.ranAt.replace(/[:.]/g, '-')}.json`;
  writeFileSync(file, `${JSON.stringify({ summary, results }, null, 2)}\n`);
  console.log(`\nSaved ${file}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
