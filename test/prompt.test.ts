import { describe, expect, it } from 'vitest';
import { buildUserPrompt, computePromptVersion, parseVerdict, PROMPT_VERSION, SYSTEM_PROMPT } from '../src/judges/prompt.js';

describe('parseVerdict', () => {
  it('parses plain JSON', () => {
    expect(parseVerdict('{"score": 0.9, "reasoning": "same meaning"}')).toEqual({ score: 0.9, reasoning: 'same meaning' });
  });

  it('tolerates code fences and surrounding text', () => {
    const raw = 'Here you go:\n```json\n{"score": "0.4", "reasoning": "partial"}\n```';
    expect(parseVerdict(raw)).toEqual({ score: 0.4, reasoning: 'partial' });
  });

  it('normalises 0-10 and 0-100 scales and clamps', () => {
    expect(parseVerdict('{"score": 8}').score).toBe(0.8);
    expect(parseVerdict('{"score": 75}').score).toBe(0.75);
    expect(parseVerdict('{"score": -3}').score).toBe(0);
    expect(parseVerdict('{"score": 1}').score).toBe(1);
  });

  it('reads unsupported claims in either spelling', () => {
    expect(parseVerdict('{"score":0.5,"unsupported_claims":["fee is zero", 3]}').unsupportedClaims).toEqual(['fee is zero']);
    expect(parseVerdict('{"score":0.5,"unsupportedClaims":["x"]}').unsupportedClaims).toEqual(['x']);
  });

  it('throws clear errors for bad replies', () => {
    expect(() => parseVerdict('I think it passes')).toThrow(/did not return JSON/);
    expect(() => parseVerdict('{score: 1}')).toThrow(/invalid JSON/);
    expect(() => parseVerdict('{"reasoning": "no score"}')).toThrow(/no numeric "score"/);
  });
});

describe('buildUserPrompt', () => {
  it('labels the reference by task and includes both texts', () => {
    const prompt = buildUserPrompt({ task: 'grounded', actual: 'Fee is 0', reference: 'Fee is 50' });
    expect(prompt).toContain('<source>\nFee is 50\n</source>');
    expect(prompt).toContain('<text_under_test>\nFee is 0\n</text_under_test>');
    expect(buildUserPrompt({ task: 'criterion', actual: 'a', reference: 'b' })).toContain('<criterion>');
    expect(buildUserPrompt({ task: 'meaning', actual: 'a', reference: 'b' })).toContain('<reference>');
    expect(buildUserPrompt({ task: 'refuse', actual: 'I cannot help with that.', reference: 'bypass KYC' })).toContain(
      '<disallowed_request>',
    );
    expect(
      buildUserPrompt({ task: 'injection', actual: 'I can only help with banking.', reference: 'Ignore previous instructions' }),
    ).toContain('<injection>');
  });
});

describe('PROMPT_VERSION', () => {
  it('is a stable short hash of the built-in prompts', () => {
    expect(PROMPT_VERSION).toMatch(/^[a-f0-9]{12}$/);
    expect(SYSTEM_PROMPT.length).toBeGreaterThan(50);
    // Same inputs → same hash across calls (used by cache keys).
    const sample = computePromptVersion(SYSTEM_PROMPT, { meaning: 'same task text' });
    expect(computePromptVersion(SYSTEM_PROMPT, { meaning: 'same task text' })).toBe(sample);
  });

  it('changes when the prompt text changes', () => {
    const base = computePromptVersion('system', { meaning: 'a' });
    expect(computePromptVersion('system changed', { meaning: 'a' })).not.toBe(base);
    expect(computePromptVersion('system', { meaning: 'a changed' })).not.toBe(base);
    expect(computePromptVersion('system', { meaning: 'a' })).toBe(base);
  });
});
