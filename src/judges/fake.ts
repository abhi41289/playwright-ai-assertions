import type { Judge, JudgeRequest, JudgeVerdict } from '../types.js';

type Rule = (request: JudgeRequest) => JudgeVerdict | undefined;

/**
 * Deterministic judge for unit and end-to-end tests of this package.
 * Add rules for the cases a test needs; anything unmatched uses the fallback.
 */
export class FakeJudge implements Judge {
  readonly id = 'fake';
  readonly calls: JudgeRequest[] = [];
  private readonly rules: Rule[] = [];

  constructor(
    private readonly fallback: JudgeVerdict = { pass: true, score: 1, reasoning: 'fake judge: default pass' },
  ) {}

  when(rule: Rule): this {
    this.rules.push(rule);
    return this;
  }

  async evaluate(request: JudgeRequest): Promise<JudgeVerdict> {
    this.calls.push(request);
    for (const rule of this.rules) {
      const verdict = rule(request);
      if (verdict) return verdict;
    }
    return this.fallback;
  }
}
