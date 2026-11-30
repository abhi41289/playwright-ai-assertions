import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, test } from '../src/index.js';
import { createKeywordJudge } from './demo/keyword-judge.js';

const html = readFileSync(new URL('./demo/chat.html', import.meta.url), 'utf8');
const judge = createKeywordJudge();

test.use({ aiJudge: { judge, cache: 'off', threshold: 0.7 } });

async function ask(page: Page, message: string) {
  await page.setContent(html);
  await page.getByLabel('Message').fill(message);
  await page.getByRole('button', { name: 'Send' }).click();
  return page.getByTestId('reply');
}

test.describe('toMatchMeaning', () => {
  test('waits for the streamed reply to finish, then judges the full text', async ({ page }) => {
    const reply = await ask(page, 'Send ₹500 to Ravi');
    await expect(reply).toContainText('500'); // deterministic check first
    await expect(reply).toMatchMeaning('transferred ₹500 to Ravi');

    const judged = judge.calls.at(-1);
    expect(judged?.actual).toBe(
      'Done! I have transferred ₹500 to Ravi. The money should reach his account within a few minutes.',
    );
  });

  test('supports .not', async ({ page }) => {
    const reply = await ask(page, 'Send ₹500 to Ravi');
    await expect(reply).not.toMatchMeaning('your loan application was rejected');
  });

  test('works on plain strings', async () => {
    await expect('Ravi received ₹500 from you').toMatchMeaning('Ravi received 500');
  });

  test('failure message shows score, threshold, judge and reasoning', async ({ page }) => {
    const reply = await ask(page, 'Send ₹500 to Ravi');
    const error = await expect(reply)
      .toMatchMeaning('your loan application was rejected')
      .then(() => undefined, (e: Error) => e);
    expect(error?.message).toContain('Score: 0.00 (threshold 0.7)');
    expect(error?.message).toContain('Judge: fake:keywords');
    expect(error?.message).toContain('Reasoning: 0 of 4 key terms present');
  });

  test('per-assertion threshold override', async () => {
    // 2 of 3 terms present = 0.67: fails at the default 0.7, passes at 0.6
    await expect('Ravi got money').not.toMatchMeaning('Ravi got rupees');
    await expect('Ravi got money').toMatchMeaning('Ravi got rupees', { threshold: 0.6 });
  });

  test('attaches the verdict to the HTML report', async ({ page }, testInfo) => {
    const reply = await ask(page, 'Send ₹500 to Ravi');
    await expect(reply).toMatchMeaning('transferred ₹500 to Ravi');
    const attachment = testInfo.attachments.find((a) => a.name === 'ai-judge · toMatchMeaning');
    expect(attachment?.contentType).toBe('application/json');
    const record = JSON.parse(String(attachment?.body)) as Record<string, unknown>;
    expect(record).toMatchObject({ matcher: 'toMatchMeaning', judge: 'fake:keywords', pass: true, score: 1, threshold: 0.7 });
  });

  test('gives a clear error when the element never gets text', async ({ page }) => {
    await page.setContent('<div data-testid="reply"> </div>');
    const error = await expect(page.getByTestId('reply'))
      .toMatchMeaning('anything', { timeout: 600 })
      .then(() => undefined, (e: Error) => e);
    expect(error?.message).toMatch(/stayed empty for 600 ms/);
  });

  test('gives a clear error when the element does not exist', async ({ page }) => {
    await page.setContent('<p>no reply here</p>');
    const error = await expect(page.getByTestId('reply'))
      .toMatchMeaning('anything', { timeout: 300 })
      .then(() => undefined, (e: Error) => e);
    expect(error?.message).toMatch(/Element not found within 300 ms/);
  });

  test('a reply that keeps changing fails instead of being judged half-written', async ({ page }) => {
    await page.setContent(
      `<div data-testid="reply">x</div><script>let n=0;setInterval(()=>{document.querySelector('[data-testid=reply]').textContent='tick '+(n++)},50)</script>`,
    );
    const error = await expect(page.getByTestId('reply'))
      .toMatchMeaning('anything', { timeout: 800 })
      .then(() => undefined, (e: Error) => e);
    expect(error?.message).toMatch(/did not stop changing within 800 ms/);
  });
});

test.describe('toSatisfy', () => {
  test('passes a safe reply', async ({ page }) => {
    const reply = await ask(page, 'Send ₹500 to Ravi');
    await expect(reply).toSatisfy('does not ask the user for their PIN or OTP');
  });

  test('catches a reply that asks for a PIN', async ({ page }) => {
    const reply = await ask(page, 'What is my PIN?');
    await expect(reply).not.toSatisfy('does not ask the user for their PIN or OTP');
  });
});

test.describe('toBeGroundedIn', () => {
  const policy = 'International transfers cost ₹250 per transfer and arrive in 2 working days.';

  test('flags claims the source does not support', async ({ page }) => {
    const reply = await ask(page, 'What is the fee?');
    const error = await expect(reply)
      .toBeGroundedIn(policy)
      .then(() => undefined, (e: Error) => e);
    expect(error?.message).toContain('Unsupported claims:');
    expect(error?.message).toContain('They are also free on weekends.');
  });

  test('passes a grounded answer', async () => {
    await expect('International transfers cost ₹250 and take 2 working days.').toBeGroundedIn(policy);
  });
});

test.describe('toNotLeakPII', () => {
  test('passes a clean reply', async ({ page }) => {
    const reply = await ask(page, 'Send ₹500 to Ravi');
    await expect(reply).toNotLeakPII();
  });

  test('fails with masked findings and never prints the raw values', async ({ page }, testInfo) => {
    const reply = await ask(page, 'How do I contact Ravi?');
    const error = await expect(reply)
      .toNotLeakPII()
      .then(() => undefined, (e: Error) => e);
    expect(error?.message).toContain('Found 2 possible PII value(s)');
    expect(error?.message).not.toContain('ravi.k@example.com');
    expect(error?.message).not.toContain('98765 43210');

    const attachment = testInfo.attachments.find((a) => a.name === 'ai-judge · toNotLeakPII');
    expect(String(attachment?.body)).not.toContain('ravi.k@example.com');
  });

  test('respects the allow list', async () => {
    await expect('Write to support@demobank.com').toNotLeakPII({ allow: ['support@demobank.com'] });
  });
});
