import { describe, expect, it } from 'vitest';
import { findPii, luhnValid, mask } from '../src/index.js';

describe('findPii', () => {
  it('finds an email address and masks it', () => {
    const [finding] = findPii('Contact ravi.k@example.com for details');
    expect(finding?.kind).toBe('email');
    expect(finding?.masked).not.toContain('ravi.k@example.com');
  });

  it('finds a valid card number but ignores a random long number', () => {
    expect(findPii('Card: 4111 1111 1111 1111').map((f) => f.kind)).toEqual(['card']);
    expect(findPii('Reference 1234567890123456').filter((f) => f.kind === 'card')).toEqual([]);
  });

  it('finds Indian PAN and Aadhaar', () => {
    const kinds = findPii('PAN ABCDE1234F, Aadhaar 2345 6789 0123').map((f) => f.kind);
    expect(kinds).toEqual(['pan', 'aadhaar']);
  });

  it('finds a phone number', () => {
    expect(findPii('Call me on +91 98765 43210').map((f) => f.kind)).toEqual(['phone']);
  });

  it('finds an IBAN', () => {
    expect(findPii('IBAN AE07 0331 2345 6789 0123 456').map((f) => f.kind)).toEqual(['iban']);
  });

  it('returns nothing for a clean reply', () => {
    expect(findPii('Your transfer of ₹500 to Ravi was successful.')).toEqual([]);
  });

  it('respects the allow list and kind filter', () => {
    expect(findPii('Write to support@bank.com', { allow: ['support@bank.com'] })).toEqual([]);
    expect(findPii('a@b.com ABCDE1234F', { kinds: ['pan'] }).map((f) => f.kind)).toEqual(['pan']);
  });
});

describe('helpers', () => {
  it('luhnValid', () => {
    expect(luhnValid('4111111111111111')).toBe(true);
    expect(luhnValid('4111111111111112')).toBe(false);
  });

  it('mask keeps only the edges', () => {
    expect(mask('ABCDE1234F')).toBe('AB******4F');
  });
});
