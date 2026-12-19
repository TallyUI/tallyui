// Browser proof for TallyUI#2890: a cart with no payment survives a reload, on storage that persists (SQLite-wasm
// on OPFS). The page (page/cart.tsx) mounts the real useSale hook with the same register and session id on every
// load, so a reload is a till's restart.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { test as base, expect, webkit, type Page } from '@playwright/test';

// Copied from sqlite-wasm.spec.ts: WebKit runs in a persistent profile with the origin's OPFS emptied first;
// Chromium keeps the default context, a fresh storage partition per test.
const test = base.extend({
  context: async ({ browserName, context, baseURL }, use, testInfo) => {
    if (browserName !== 'webkit') return use(context);
    const persistent = await webkit.launchPersistentContext(testInfo.outputPath('profile'), { baseURL });
    const blank = persistent.pages()[0] ?? (await persistent.newPage());
    await blank.goto('/');
    await blank.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      for await (const name of (root as any).keys()) await root.removeEntry(name, { recursive: true });
    });
    await blank.close();
    await use(persistent);
    await persistent.close();
  },
});

// Copied from sqlite-wasm.spec.ts: rxdb-premium installs only with the RXDB_PREMIUM token.
const rxdbPremiumInstalled = existsSync(path.resolve('packages/storage-sqlite/node_modules/rxdb-premium'));

interface Drawn { saleId: string; lines: string[]; total: string; payments: string; restored: string }
// Type-only: erased at run time, and it is how knip reaches the page, which only build-and-serve.mjs bundles.
import type { DraftRow } from './page/cart';

async function open(page: Page): Promise<void> {
  await page.goto('/cart.html');
  await expect(page.getByTestId('sale-id')).not.toBeEmpty();
}

async function drawn(page: Page): Promise<Drawn> {
  return {
    saleId: (await page.getByTestId('sale-id').textContent()) ?? '',
    lines: await page.getByTestId('lines').locator('li').allTextContents(),
    total: (await page.getByTestId('total').textContent()) ?? '',
    payments: (await page.getByTestId('payments').textContent()) ?? '',
    restored: (await page.getByTestId('restored').textContent()) ?? '',
  };
}

const rows = (page: Page): Promise<DraftRow[]> => page.evaluate(() => (window as any).cart.rows());

/** Waits until the stored draft for `saleId` holds `lines` and `payments` legs; never a fixed wait. */
async function waitForSave(page: Page, saleId: string, lines: string[], payments: number): Promise<void> {
  await expect.poll(async () => {
    const row = (await rows(page)).find((draft) => draft.id === saleId);
    if (!row) return null;
    const data = JSON.parse(row.data) as { lineItems: { name: string }[]; payments: unknown[] };
    return { lines: data.lineItems.map((line) => line.name), payments: data.payments.length };
  }).toEqual({ lines, payments });
}

async function addTwoLines(page: Page): Promise<Drawn> {
  await page.getByTestId('add-line').click();
  await page.getByTestId('add-line').click();
  await expect(page.getByTestId('lines').locator('li')).toHaveText(['Line 1', 'Line 2']);
  return drawn(page);
}

test.describe('a cart with no payment survives a reload (real Chromium, SQLite-wasm on OPFS, #2890)', () => {
  test.skip(!rxdbPremiumInstalled, 'rxdb-premium is not installed (needs the RXDB_PREMIUM token; see docs/CONTRIBUTING.md)');
  test.skip(
    ({ browserName }) => browserName === 'webkit' && process.platform !== 'darwin',
    "Playwright's Linux WebKit has no navigator.storage (no OPFS), as seen on the CI runner for #293; the WebKit proof is a macOS run"
  );

  test('CR1: two lines and no payment come back after a reload, with no restored notice', async ({ page }) => {
    await open(page);
    const before = await addTwoLines(page);
    expect(before.payments).toBe('0');
    await waitForSave(page, before.saleId, ['Line 1', 'Line 2'], 0);

    await page.reload();
    await expect(page.getByTestId('sale-id')).toHaveText(before.saleId);
    expect(await drawn(page)).toEqual({ ...before, payments: '0', restored: 'no' });
  });

  test('CR2: two lines and a part cash payment come back after a reload, with the restored notice', async ({ page }) => {
    await open(page);
    const lines = await addTwoLines(page);
    await page.getByTestId('pay-part').click();
    await expect(page.getByTestId('payments')).toHaveText('1');
    await waitForSave(page, lines.saleId, ['Line 1', 'Line 2'], 1);

    await page.reload();
    await expect(page.getByTestId('sale-id')).toHaveText(lines.saleId);
    await expect(page.getByTestId('restored')).toHaveText('yes');
    expect(await drawn(page)).toEqual({ ...lines, payments: '1', restored: 'yes' });
  });

  test('CR3: a page with nothing added reloads to an empty cart and leaves no draft row', async ({ page }) => {
    await open(page);
    expect(await rows(page)).toEqual([]);
    await page.reload();
    await expect(page.getByTestId('sale-id')).not.toBeEmpty();
    expect(await drawn(page)).toMatchObject({ lines: [], total: '0', payments: '0', restored: 'no' });
    expect(await rows(page)).toEqual([]);
  });
});
