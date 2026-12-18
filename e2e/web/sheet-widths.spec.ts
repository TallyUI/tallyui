import { test, expect, type Locator, type Page } from '@playwright/test';

// v2 draws the receipt sheet and every record panel at size="xl" (w-160: 640 px at the Regular step a 1280x800 window uses)
// and the other side sheets at the shared 512 px. On a phone every sheet takes the full width.
type Sheet = { name: string; testID: string; edge: 'left' | 'right'; xl: boolean; open: (page: Page) => Promise<void> };

const SHEETS: Sheet[] = [
  { name: 'receipt', testID: 'receipt-dialog', edge: 'right', xl: true, open: async (page) => { await page.goto('/pos/receipt-sheet?open=1'); } },
  { name: 'Order details', testID: 'order-note-sheet', edge: 'left', xl: true, open: async (page) => {
    await page.goto('/pos/sale-note');
    await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
    await page.getByTestId('cart-foot-more').click();
  } },
  { name: 'product edit', testID: 'product-edit-sheet', edge: 'right', xl: true, open: async (page) => {
    await page.goto('/pos/products-edit');
    await page.getByTestId('products-edit-open-beanie').click();
  } },
  { name: 'cashier', testID: 'cashier-sheet', edge: 'right', xl: false, open: async (page) => {
    await page.goto('/pos/register/cashier');
    await page.getByTestId('register-bar-cashier').click();
  } },
  { name: 'plain right', testID: 'demo-side-sheet', edge: 'right', xl: false, open: async (page) => {
    await page.goto('/ui/dialog');
    await page.getByTestId('open-side-sheet').click();
  } },
  { name: 'plain left', testID: 'demo-left-sheet', edge: 'left', xl: false, open: async (page) => {
    await page.goto('/ui/dialog');
    await page.getByTestId('open-left-sheet').click();
  } },
];

/** The sheet slides in, so wait until it touches its edge before reading the width. */
async function settledWidth(sheet: Locator, edge: Sheet['edge'], viewportWidth: number): Promise<number> {
  await expect(sheet).toBeVisible();
  await expect.poll(async () => {
    const box = (await sheet.boundingBox())!;
    return Math.abs(edge === 'left' ? box.x : box.x + box.width - viewportWidth);
  }, { message: `${edge} edge` }).toBeLessThanOrEqual(1);
  return (await sheet.boundingBox())!.width;
}

for (const size of [{ width: 1280, height: 800 }, { width: 360, height: 740 }]) {
  test.describe(`side sheet widths at ${size.width}x${size.height}`, () => {
    test.use({ viewport: size });
    for (const sheet of SHEETS) {
      const want = size.width === 360 ? 360 : sheet.xl ? 640 : 512;
      test(`the ${sheet.name} sheet is ${want} px wide`, async ({ page }) => {
        await sheet.open(page);
        const width = await settledWidth(page.getByTestId(sheet.testID), sheet.edge, size.width);
        expect(Math.abs(width - want)).toBeLessThanOrEqual(1);
      });
    }
  });
}
