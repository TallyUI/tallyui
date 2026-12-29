import { expect, test, type CDPSession } from '@playwright/test';

test.use({ viewport: { width: 1280, height: 800 } });

const FAST_LAST = [120, 120, 10];

async function sendKeys(cdp: CDPSession, keys: string[], gaps: number[]) {
  const pending = [];
  let time = Date.now();
  for (const [index, key] of keys.entries()) {
    if (index) {
      const gap = gaps[index - 1];
      time += gap;
      await new Promise(resolve => setTimeout(resolve, gap));
    }
    const timestamp = time / 1000;
    const capital = /^[A-Z]$/.test(key);
    const params = key === 'Enter' ? { key, code: key, windowsVirtualKeyCode: 13 }
      : key === 'Shift' ? { key, code: 'ShiftLeft', windowsVirtualKeyCode: 16 }
      : { key, code: `${capital ? 'Key' : 'Digit'}${key}`, windowsVirtualKeyCode: key.charCodeAt(0), modifiers: capital ? 8 : 0 };
    const text = key === 'Enter' ? '\r' : key === 'Shift' ? undefined : key;
    pending.push(cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', ...params, text, timestamp }));
    pending.push(cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...params, timestamp }));
  }
  await Promise.all(pending);
}

test.beforeEach(async ({ page }) => {
  await page.goto('/pos/sale-charges?scanner=1');
  await page.getByRole('button', { name: 'Add Mug' }).click();
  await page.getByTestId('cart-checkout').click();
  const cash = page.getByTestId('tender-method-cash');
  await cash.click();
  await expect(cash).toBeFocused();
  await expect(page.getByTestId('tender-entry-amount')).toHaveText('€10.00');
});

test('B1: the last fast zero reaches the entry without Enter', async ({ page }) => {
  await sendKeys(await page.context().newCDPSession(page), [...'5000'], FAST_LAST);
  await expect(page.getByTestId('tender-entry-amount')).toHaveText('€50.00');
});

test('B2: only the second Enter on Take records the €50.00 handed over', async ({ page }) => {
  const take = page.getByTestId('tender-take');
  const ledger = page.getByTestId('cart-payments');
  await take.focus();
  await expect(take).toBeFocused();
  await sendKeys(await page.context().newCDPSession(page), [...'5000', 'Enter'], [...FAST_LAST, 10]);
  const nextEnter = new Promise(resolve => setTimeout(resolve, 300));
  await expect(page.getByTestId('tender-entry-amount')).toHaveText('€50.00');
  await expect(page.getByTestId('tender-pane')).toBeVisible();
  await expect(ledger.getByTestId(/^tender-leg-.*-status$/)).toHaveCount(0);
  await nextEnter;
  await page.keyboard.press('Enter');
  await expect(ledger.getByTestId(/^tender-leg-.*-tendered$/)).toHaveText('Tendered €50.00 · change €40.00');
});

test('B3: a scan restores the original cash entry', async ({ page }) => {
  const code = '9780201379624';
  await sendKeys(await page.context().newCDPSession(page), [...code, 'Enter'], Array(code.length).fill(4));
  await expect(page.getByTestId('tender-entry-scanned')).toBeVisible();
  await expect(page.getByTestId('tender-entry-amount')).toHaveText('€10.00');
});

test('B4: a scan with Shift before each capital leaves the amount typed before it', async ({ page }) => {
  const cdp = await page.context().newCDPSession(page);
  await sendKeys(cdp, [...'5000'], [120, 120, 120]);
  await expect(page.getByTestId('tender-entry-amount')).toHaveText('€50.00');
  await new Promise(resolve => setTimeout(resolve, 300));
  const keys = [...'AB12CD3456'].flatMap(key => /[A-Z]/.test(key) ? ['Shift', key] : [key]);
  await sendKeys(cdp, [...keys, 'Enter'], Array(keys.length).fill(4));
  await expect(page.getByTestId('tender-entry-scanned')).toBeVisible();
  await expect(page.getByTestId('tender-entry-amount')).toHaveText('€50.00');
});
