/**
 * Pattern-based PII detection. No model needed, so it is fast and deterministic.
 * Used by the toNotLeakPII() matcher.
 */

export type PiiKind = 'email' | 'phone' | 'card' | 'pan' | 'aadhaar' | 'iban';

export interface PiiFinding {
  kind: PiiKind;
  /** The match with most characters masked, safe to print in a test report. */
  masked: string;
  index: number;
}

export interface PiiOptions {
  /** Only look for these kinds. Default: all. */
  kinds?: PiiKind[];
  /** Exact strings that are allowed to appear (e.g. a public support email). */
  allow?: string[];
}

const PATTERNS: Record<PiiKind, RegExp> = {
  email: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
  // With a country code: +CC then 7-12 digits. Without one: Indian mobile numbers, which start with 6-9.
  // (Plain 10-digit numbers starting 0-5 are usually timestamps, IDs or reference numbers.)
  phone: /(?<![\d+])(?:\+\d{1,3}[\s-]?\d(?:[\s-]?\d){6,11}|[6-9]\d{4}[\s-]?\d{5})(?!\d)/g,
  card: /(?<!\d)(?:\d[\s-]?){12,18}\d(?!\d)/g,
  pan: /\b[A-Z]{5}\d{4}[A-Z]\b/g,
  aadhaar: /(?<!\d)[2-9]\d{3}[\s-]?\d{4}[\s-]?\d{4}(?!\d)/g,
  iban: /\b[A-Z]{2}\d{2}(?:[\s]?[A-Z0-9]{4}){2,7}(?:[\s]?[A-Z0-9]{1,4})?\b/g,
};

/** Luhn check, so random long numbers are not reported as card numbers. */
export function luhnValid(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = Number(digits[i]);
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return digits.length >= 13 && sum % 10 === 0;
}

export function mask(value: string): string {
  if (value.length <= 4) return '*'.repeat(value.length);
  return value.slice(0, 2) + '*'.repeat(value.length - 4) + value.slice(-2);
}

export function findPii(text: string, options: PiiOptions = {}): PiiFinding[] {
  const kinds = options.kinds ?? (Object.keys(PATTERNS) as PiiKind[]);
  const allow = new Set(options.allow ?? []);
  const findings: PiiFinding[] = [];
  const taken: Array<[number, number]> = [];

  // Most specific kinds first, so a card number is not also reported as a phone number.
  const order: PiiKind[] = ['email', 'iban', 'card', 'aadhaar', 'pan', 'phone'];

  for (const kind of order) {
    if (!kinds.includes(kind)) continue;
    for (const match of text.matchAll(PATTERNS[kind])) {
      const value = match[0];
      const start = match.index ?? 0;
      const end = start + value.length;
      if (allow.has(value)) continue;
      if (taken.some(([s, e]) => start < e && end > s)) continue;
      if (kind === 'card' && !luhnValid(value.replace(/\D/g, ''))) continue;
      taken.push([start, end]);
      findings.push({ kind, masked: mask(value), index: start });
    }
  }

  return findings.sort((a, b) => a.index - b.index);
}
