import { expect, test, type Page } from '@playwright/test';

test.use({ viewport: { width: 1280, height: 800 } });

const LONG = '4006381333931', ZEROS = '00000123', SHORT = '4711';
// A slow gap after the first key: the scanner's Enter is the key that closes the keypad, and the hook reports no code.
const SLOW = '0 0000123';
const HOOKS = [{ query: '', codes: [LONG, ZEROS, SLOW] }, { query: '&scanner=1', codes: [LONG, ZEROS, SLOW] }, { query: '&scanner=1&min=4', codes: [SHORT] }];

/** Opens the keypad, scans each code into it as a wedge scanner types it (a key every few ms, then Enter), alone and
 * after a typed 2, and expects the keypad gone, the stored number there, and the scan in the page's list. */
async function scans(page: Page, { query, codes }: (typeof HOOKS)[number], trigger: string, keypad: string, value: string) {
  const number = page.getByTestId(value).first();
  const stored = (await number.textContent())!;
  const heard: string[] = [];
  for (const code of codes) for (const before of ['', '2']) {
    await page.getByTestId(trigger).first().click();
    await expect(page.getByTestId(keypad)).toBeVisible();
    await page.waitForTimeout(300);
    await page.keyboard.type(before);
    await page.waitForTimeout(300);
    const parts = code.split(' ');
    if (parts.length > 1) {
      await page.keyboard.type(parts[0]);
      await page.waitForTimeout(40);
    }
    await page.keyboard.type(parts.at(-1)!, { delay: 4 });
    await page.keyboard.press('Enter');
    await page.waitForTimeout(500);
    await expect(page.getByTestId(keypad)).toHaveCount(0);
    await expect(number).toHaveText(stored);
    await page.mouse.click(1270, 790);
    await page.waitForTimeout(500);
    await expect(number).toHaveText(stored);
    if (code !== SLOW) heard.push(code);
    if (query) await expect(page.getByTestId('scanned-codes')).toHaveText(heard.join(' '));
    else await expect(page.getByTestId('scanned-codes')).toHaveCount(0);
  }
}

for (const hook of HOOKS) {
  for (const commit of ['close', 'apply']) for (const part of ['price', 'quantity']) {
    test(`a scan into the cart ${part} keypad changes nothing (commit=${commit}${hook.query})`, async ({ page }) => {
      await page.goto(`/pos/sale-charges?editor=popover&commit=${commit}${hook.query}`);
      await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
      await scans(page, hook, `${part}-popover-trigger`, `${part}-popover`, `${part}-popover-trigger-value`);
    });
  }
  for (const cell of ['stockOnHand', 'basePrice']) {
    test(`a scan into the ${cell} cell's keypad changes nothing (${hook.query || 'no hook'})`, async ({ page }) => {
      await page.goto(`/pos/products-edit?${hook.query}`);
      await expect(page.getByTestId('product-row-beanie')).toBeVisible();
      const name = `product-edit-${cell}`;
      await scans(page, hook, name, `${name}-value`, name);
    });
  }
}
