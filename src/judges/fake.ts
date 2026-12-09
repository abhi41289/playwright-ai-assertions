import type { Judge, JudgeRequest, JudgeVerdict } from '../types.js';

type Rule = (request: JudgeRequest) => JudgeVerdict | undefined;

export interface FakeJudgeOptions {
  /** Declare temperature support, so rules can read `request.temperature` without a warning. */
  supportsTemperature?: boolean;
}

/**
 * Deterministic judge for tests. Add rules for the cases a test needs;
 * anything unmatched gets the fallback verdict (a full pass by default).
 *
 * ```ts
 * const judge = new FakeJudge().when((r) =>
 *   r.actual.includes('PIN') ? { score: 0, reasoning: 'asks for PIN' } : undefined);
 * ```
 */
export class FakeJudge implements Judge {
  readonly id: string;
  readonly supportsTemperature?: boolean;
  readonly calls: JudgeRequest[] = [];
  private readonly rules: Rule[] = [];

  constructor(
    private readonly fallback: JudgeVerdict = { score: 1, reasoning: 'fake judge: default pass' },
    id = 'fake',
    options: FakeJudgeOptions = {},
  ) {
    this.id = id;
    if (options.supportsTemperature !== undefined) this.supportsTemperature = options.supportsTemperature;
  }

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
