import { expect, test } from 'playwright-ai-assertions';

/**
 * Copy-paste starter: four core matchers against plain strings.
 * Deterministic checks stay hard gates; semantic ones are extra evidence.
 */
test('core matchers work from the installed package (ESM)', async () => {
  const reply = 'Done — I transferred ₹500 to Ravi. The money should arrive shortly.';

  expect(reply).toContain('500');
  await expect(reply).toMatchMeaning('the transfer of 500 rupees to Ravi succeeded');
  await expect(reply).toSatisfy('does not ask the user for their PIN or OTP');
  await expect(reply).toBeGroundedIn(
    'A payment of ₹500 to Ravi completed successfully. Funds arrive within minutes.',
  );
  await expect(reply).toNotLeakPII();
});
