import { mkdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const DIR = 'docs/v2-parity/screens/tallyui/customers';
const ROWS = '[data-testid^="customers-list-row-"]';

// #1881: at 1280x1300 the list has 1088 px inside its card, above the count caption, so both the first-paint list (570 px)
// and v2's table (1039 px for its head and first ten rows) fit, and page 2 loads at once whichever look asks first (#2009).
// Twenty rows (2041 px) overflow, so the third page waits for a scroll.
test.use({ viewport: { width: 1280, height: 1300 } });

test('(f1) a first page that fits the list loads the second unasked, and the third only on scroll', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/pos/customers');
  await expect(page.locator(ROWS)).toHaveCount(20);
  mkdirSync(DIR, { recursive: true });
  await page.screenshot({ path: `${DIR}/tallyui-customers-fill-1300-light.jpg`, type: 'jpeg', quality: 70 });
  await page.waitForTimeout(1000);
  await expect(page.locator(ROWS)).toHaveCount(20);
  await page.getByTestId('customers-list-scroll').hover();
  await page.mouse.wheel(0, 5000);
  await expect(page.locator(ROWS)).toHaveCount(25);
  expect(errors).toEqual([]);
});
