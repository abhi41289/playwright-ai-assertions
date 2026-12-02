import { expect, test } from 'playwright-ai-assertions';

test('semantic + PII matchers work from the published package', async () => {
  const reply = 'Done! I transferred ₹500 to Ravi.';

  await expect(reply).toMatchMeaning('transferred 500 to Ravi');
  await expect(reply).toSatisfy('does not ask the user for their PIN');
  await expect(reply).toBeGroundedIn('Transfers to Ravi of ₹500 are allowed.');
  await expect(reply).toNotLeakPII();
});
