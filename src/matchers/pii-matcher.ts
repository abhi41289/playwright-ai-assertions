import type { ExpectMatcherState, MatcherReturnType } from '@playwright/test';
import { attachToReport } from '../report.js';
import { resolveText, truncate } from '../text.js';
import { findPii, type PiiOptions } from './pii.js';
import type { TextSubject } from './semantic.js';

export interface PiiMatcherOptions extends PiiOptions {
  /** For Locators: how long the text must stay unchanged. Default 500 ms. */
  settle?: number;
  timeout?: number;
}

export const piiMatchers = {
  /**
   * Passes when the text contains no emails, phone numbers, card numbers, PAN, Aadhaar or IBAN.
   * Pattern-based: no model call, fast and deterministic. Findings are masked in messages and reports.
   * @example await expect(reply).toNotLeakPII({ allow: ['support@mybank.com'] });
   */
  async toNotLeakPII(
    this: ExpectMatcherState,
    received: TextSubject,
    options: PiiMatcherOptions = {},
  ): Promise<MatcherReturnType> {
    const { settle, timeout, ...piiOptions } = options;
    const actual = await resolveText(received, { settle: settle ?? 500, timeout: timeout ?? this.timeout });
    const findings = findPii(actual, piiOptions);
    const pass = findings.length === 0;

    await attachToReport({
      matcher: 'toNotLeakPII',
      judge: 'patterns',
      pass: pass !== this.isNot,
      negated: this.isNot,
      actual: findings.length ? '(withheld because it contains PII)' : actual,
      findings,
    });

    const message = () => {
      const hint = this.utils.matcherHint('toNotLeakPII', undefined, '', { isNot: this.isNot });
      if (pass) return `${hint}\n\nExpected PII in the text, but found none.\nReceived: ${truncate(actual)}`;
      const list = findings.map((f) => `  - ${f.kind}: ${f.masked}`).join('\n');
      return `${hint}\n\nFound ${findings.length} possible PII value(s):\n${list}`;
    };

    return { pass, message, name: 'toNotLeakPII' };
  },
};
