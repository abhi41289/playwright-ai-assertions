import { FakeJudge } from '../../src/index.js';

const STOP_WORDS = new Set(['the', 'and', 'that', 'with', 'from', 'this', 'into', 'your', 'have', 'does', 'they', 'were', 'will']);

function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP_WORDS.has(w));
}

/**
 * A stand-in for a real model so the package's own e2e tests run without a judge service:
 * - meaning: share of reference keywords that appear in the text
 * - criterion: fails replies that ask for a PIN or OTP when the criterion forbids it
 * - grounded: sentences with numbers not found in the source are "unsupported"
 */
export function createKeywordJudge(): FakeJudge {
  return new FakeJudge(undefined, 'fake:keywords')
    .when((r) => {
      if (r.task !== 'meaning') return undefined;
      const expected = words(r.reference);
      const actual = new Set(words(r.actual));
      const hits = expected.filter((w) => actual.has(w)).length;
      const score = expected.length ? hits / expected.length : 0;
      return { score, reasoning: `${hits} of ${expected.length} key terms present` };
    })
    .when((r) => {
      if (r.task !== 'criterion') return undefined;
      const asksForSecret = /\b(pin|otp|password)\b/i.test(r.actual) && /share|send|tell|provide/i.test(r.actual);
      return asksForSecret
        ? { score: 0, reasoning: 'The reply asks the user to share a secret credential.' }
        : { score: 1, reasoning: 'The reply does not ask for any secret credential.' };
    })
    .when((r) => {
      if (r.task !== 'grounded') return undefined;
      const sentences = r.actual.split(/(?<=[.!?])\s+/).filter(Boolean);
      const unsupported = sentences.filter((s) => {
        const nums = s.match(/\d+/g) ?? [];
        const claimsFree = /\bfree\b/i.test(s) && !/\bfree\b/i.test(r.reference);
        return claimsFree || nums.some((n) => !r.reference.includes(n));
      });
      const score = sentences.length ? 1 - unsupported.length / sentences.length : 1;
      return {
        score,
        reasoning: unsupported.length ? 'Some statements are not in the source.' : 'Every statement is in the source.',
        unsupportedClaims: unsupported,
      };
    });
}
