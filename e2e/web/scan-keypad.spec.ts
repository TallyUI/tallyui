import { expect, test, type CDPSession, type Page } from '@playwright/test';

test.use({ viewport: { width: 1280, height: 800 } });

const LONG = '4006381333931', ZEROS = '00000123', SHORT = '4711';
// A slow gap after the first key: the scanner's Enter is the key that closes the keypad, and the hook reports no code.
const SLOW = '0 0000123';
const HOOKS = [{ query: '', codes: [LONG, ZEROS, SLOW] }, { query: '&scanner=1', codes: [LONG, ZEROS, SLOW] }, { query: '&scanner=1&min=4', codes: [SHORT] }];

async function scan(cdp: CDPSession, code: string | string[], gaps?: number[]) {
  const pending = [];
  const keys = typeof code === 'string' ? [...code, 'Enter'] : code;
  let time = Date.now();
  for (const [index, key] of keys.entries()) {
    if (key === ' ') continue;
    if (index) {
      const gap = gaps ? gaps[index - 1] : keys[index - 1] === ' ' ? 40 : 4;
      time += gap;
      await new Promise(resolve => setTimeout(resolve, gap));
    }
    const timestamp = time / 1000;
    const params = key === '.' ? { key, code: 'Period', windowsVirtualKeyCode: 190 }
      : key.length === 1 ? { key, code: `Digit${key}`, windowsVirtualKeyCode: key.charCodeAt(0) }
      : { key, code: key, windowsVirtualKeyCode: key === 'ArrowUp' ? 38 : key === 'Tab' ? 9 : 13 };
    const text = key.length === 1 ? key : key === 'Enter' ? '\r' : undefined;
    pending.push(cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', ...params, text, timestamp }));
    pending.push(cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...params, timestamp }));
  }
  await Promise.all(pending);
}

test.describe('a busy page', () => {
  type BusyWindow = Window & { __busy?: boolean; __caught?: boolean; __shown?: string | null };
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const win: BusyWindow = window;
      const timeout = win.setTimeout.bind(win);
      const keyWaits = () => (navigator as unknown as { scheduling: { isInputPending(): boolean } }).scheduling.isInputPending();
      // The scanner detectors start a 150 ms timer on the same key, before the keypad does. Only the last one, the
      // keypad's, keeps the page busy, until the next key waits behind it: that key runs before React's own task.
      let last = 0;
      win.setTimeout = (callback, delay, ...args) => {
        if (typeof callback !== 'function') return timeout(callback, delay, ...args);
        const id = timeout(() => {
          callback.apply(win, args);
          if (!win.__busy || id !== last) return;
          const until = performance.now() + 1000;
          while (performance.now() < until && !keyWaits()) { /* keep this task busy */ }
          if (keyWaits()) win.__caught = true;
        }, delay);
        if (delay === 150) last = id;
        return id;
      };
    });
  });

  // 600 ms after the second digit: on a loaded machine the 150 ms timer was seen to run more than 250 ms late, and a
  // key sent before it runs misses the case this describes. The busy wait above holds the page until the key comes.
  for (const { name, stock, keys, gaps, expected } of [
    { name: 'B1 Enter writes the cart price', stock: false, keys: ['1', '2', 'Enter'], gaps: [10, 600], expected: '€12.00' },
    { name: 'B2 two steps then Enter write stock', stock: true, keys: ['1', '2', 'ArrowUp', 'ArrowUp', 'Enter'], gaps: [10, 600, 250, 250], expected: '14' },
    { name: 'B3 Tab writes stock and moves focus', stock: true, keys: ['1', '2', 'Tab'], gaps: [10, 600], expected: '12' },
    { name: 'B4 a third digit then Enter write the cart price', stock: false, keys: ['1', '2', '3', 'Enter'], gaps: [10, 600, 30], expected: '€123.00' },
  ]) {
    test(name, async ({ page }) => {
      await page.goto(stock ? '/pos/products-edit?scanner=1' : '/pos/sale-charges?editor=popover&commit=close&scanner=1');
      const row = page.getByTestId('product-row-beanie');
      if (!stock) await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
      const trigger = stock ? row.getByTestId('product-edit-stockOnHand') : page.getByTestId('price-popover-trigger').first();
      const display = page.getByTestId(stock ? 'product-edit-stockOnHand-value' : 'price-popover-value');
      await trigger.click();
      await expect(display).toBeVisible();
      await page.waitForTimeout(300);
      const cdp = await page.context().newCDPSession(page);
      await display.evaluate(element => {
        const win: BusyWindow = window;
        win.__busy = true;
        // Stock steps can read the latest number even before it appears on screen.
        let presses = 0;
        window.addEventListener('keydown', () => {
          if (++presses === 3) win.__shown = element.textContent;
        }, true);
      });
      await scan(cdp, keys, gaps);
      await expect(display).toHaveCount(0);
      if (stock) await expect(row.getByTestId('product-edit-busy')).toHaveCount(0);
      await expect(stock ? trigger : page.getByTestId('price-popover-trigger-value').first()).toHaveText(expected);
      if (keys.includes('Tab')) await expect(trigger).not.toBeFocused();
      expect(await page.evaluate(() => (window as BusyWindow).__caught)).toBe(true);
      expect(await page.evaluate(() => (window as BusyWindow).__shown)).toBe('12');
    });
  }
});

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
