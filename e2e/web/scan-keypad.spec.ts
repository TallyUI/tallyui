import { expect, test, type CDPSession, type Page } from '@playwright/test';

test.use({ viewport: { width: 1280, height: 800 } });

const LONG = '4006381333931', ZEROS = '00000123', SHORT = '4711';
// A slow gap after the first key: the scanner's Enter is the key that closes the keypad, and the hook reports no code.
const SLOW = '0 0000123';
const HOOKS = [{ query: '', codes: [LONG, ZEROS, SLOW] }, { query: '&scanner=1', codes: [LONG, ZEROS, SLOW] }, { query: '&scanner=1&min=4', codes: [SHORT] }];

async function scan(cdp: CDPSession, code: string, gaps?: number[]) {
  const pending = [];
  const keys = [...code, 'Enter'];
  for (const [index, key] of keys.entries()) {
    if (key === ' ') continue;
    if (index) await new Promise(resolve => setTimeout(resolve, gaps ? gaps[index - 1] : keys[index - 1] === ' ' ? 40 : 4));
    const digit = key !== 'Enter';
    const params = key === '.' ? { key, code: 'Period', windowsVirtualKeyCode: 190 }
      : { key, code: digit ? `Digit${key}` : 'Enter', windowsVirtualKeyCode: digit ? key.charCodeAt(0) : 13 };
    pending.push(cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', ...params, text: digit ? key : '\r' }));
    pending.push(cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...params }));
  }
  await Promise.all(pending);
}

/** Opens the keypad, scans each code into it as a wedge scanner types it (a key every few ms, then Enter), alone and
 * after a typed 2, and expects the keypad gone, the stored number there, and the scan in the page's list. */
async function scans(page: Page, { query, codes }: (typeof HOOKS)[number], trigger: string, keypad: string, value: string, slow = false) {
  const cdp = await page.context().newCDPSession(page);
  if (slow) await cdp.send('Emulation.setCPUThrottlingRate', { rate: 8 });
  const number = page.getByTestId(value).first();
  const stored = (await number.textContent())!;
  const heard: string[] = [];
  for (const code of codes) for (const before of ['', '2']) {
    await page.getByTestId(trigger).first().click();
    await expect(page.getByTestId(keypad)).toBeVisible();
    await page.waitForTimeout(300);
    await page.keyboard.type(before);
    await page.waitForTimeout(300);
    await scan(cdp, code);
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

test('a scan on a slow till leaves the cart price unchanged', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/pos/sale-charges?editor=popover&commit=apply&scanner=1');
  await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
  await expect(page.getByTestId('price-popover-trigger').first()).toBeVisible();
  await scans(page, { query: '&scanner=1', codes: [LONG] }, 'price-popover-trigger', 'price-popover', 'price-popover-trigger-value', true);
});

test('a scan on a slow till leaves the stockOnHand cell unchanged', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/pos/products-edit?scanner=1');
  await expect(page.getByTestId('product-row-beanie')).toBeVisible();
  const name = 'product-edit-stockOnHand';
  await scans(page, { query: '&scanner=1', codes: [LONG] }, name, `${name}-value`, name, true);
});

for (const hook of HOOKS) {
  if (!hook.query || hook.query === '&scanner=1') {
    test(`a fast pair at the start of a typed price still writes the whole price (${hook.query || 'no hook'})`, async ({ page }) => {
      await page.goto(`/pos/sale-charges?editor=popover&commit=close${hook.query}`);
      await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
      await page.getByTestId('price-popover-trigger').first().click();
      await expect(page.getByTestId('price-popover')).toBeVisible();
      await page.waitForTimeout(300);
      await scan(await page.context().newCDPSession(page), '1234.56', [12, 123, 122, 123, 120, 123, 124]);
      await expect(page.getByTestId('price-popover')).toHaveCount(0);
      await expect(page.getByTestId('price-popover-trigger-value').first()).toContainText('1,234.56');
    });
  }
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
