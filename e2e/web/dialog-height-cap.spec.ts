import { expect, test, type Locator } from '@playwright/test';

async function expectOnScreen(control: Locator, size: { width: number; height: number }) {
  await expect(control).toBeVisible();
  const box = (await control.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(-1);
  expect(box.x + box.width).toBeLessThanOrEqual(size.width + 1);
  expect(box.y).toBeGreaterThanOrEqual(-1);
  expect(box.y + box.height).toBeLessThanOrEqual(size.height + 1);
}

for (const size of [{ width: 390, height: 844 }, { width: 844, height: 390 }, { width: 1280, height: 800 }]) {
  for (const [component, action] of [['MovementSheet', 'Confirm'], ['OrderNoteSheet', 'Close']]) {
    test(`${component} keeps its title and ${action} on screen at ${size.width}x${size.height}`, async ({ page }) => {
      await page.setViewportSize(size);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      const movement = component === 'MovementSheet';
      if (movement) {
        await page.goto('/pos/register/movement');
        await page.getByTestId('open-paid-out').click();
      } else {
        await page.goto('/pos/sale-note?json=0');
        await page.getByRole('button', { name: 'Add Shirt', exact: true }).click();
        await page.getByTestId('cart-foot-more').click();
      }

      const sheet = page.getByTestId(movement ? 'movement-sheet' : 'order-note-sheet');
      await expect(sheet).toBeVisible();
      const title = movement ? sheet.getByText('Paid out', { exact: true }).first() : sheet.getByText('Order details', { exact: true });
      const button = sheet.getByTestId(movement ? 'movement-confirm' : 'order-note-close');
      const body = sheet.getByTestId(movement ? 'movement-body' : 'order-note-body');
      const field = sheet.getByTestId(movement ? 'movement-reason' : 'order-custom-field-add');
      const height = (await sheet.boundingBox())!.height;
      if (component === 'OrderNoteSheet' && size.width === 390) expect(height).toBeLessThanOrEqual(size.height + 1);
      else expect(height).toBeLessThanOrEqual(size.height - 16 + 1);
      expect(await body.evaluate((el) => getComputedStyle(el).flexGrow)).toBe('0');
      expect(await body.evaluate((el) => (el.firstElementChild as HTMLElement).offsetHeight >= el.clientHeight - 1)).toBe(true);
      if (size.height === 390) {
        expect(await body.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
      }

      for (const phase of ['before', 'after']) {
        if (phase === 'after') {
          if (size.height === 390) {
            const box = (await body.boundingBox())!;
            await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
            await page.mouse.wheel(0, 200);
            await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
          }
          await field.scrollIntoViewIfNeeded();
          const fieldBox = (await field.boundingBox())!;
          const bodyBox = (await body.boundingBox())!;
          expect(fieldBox.x).toBeGreaterThanOrEqual(bodyBox.x - 1);
          expect(fieldBox.x + fieldBox.width).toBeLessThanOrEqual(bodyBox.x + bodyBox.width + 1);
          expect(fieldBox.y).toBeGreaterThanOrEqual(bodyBox.y - 1);
          expect(fieldBox.y + fieldBox.height).toBeLessThanOrEqual(bodyBox.y + bodyBox.height + 1);
        }
        for (const control of [title, button]) await expectOnScreen(control, size);
      }
    });
  }
}

test('ClosureSheet keeps its title and Done on screen at 844x390', async ({ page }) => {
  const size = { width: 844, height: 390 };
  await page.setViewportSize(size);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/pos/register/closure');
  const sheet = page.getByTestId('closure-sheet');
  await expect(sheet).toBeVisible();
  await expectOnScreen(sheet.getByTestId('closure-title'), size);
  await expectOnScreen(sheet.getByTestId('closure-done'), size);
  expect(await sheet.getByTestId('closure-body').evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
});

test('MovementSheet keeps its overdraw warning on screen at 844x390', async ({ page }) => {
  const size = { width: 844, height: 390 };
  await page.setViewportSize(size);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/pos/register/movement');
  await page.getByTestId('open-paid-out').click();
  await page.getByTestId('movement-amount').fill('250');
  await page.getByTestId('movement-reason').fill('Bank');
  const confirm = page.getByTestId('movement-confirm');
  await confirm.click();
  await expectOnScreen(page.getByTestId('movement-overdraw-armed'), size);
  await expectOnScreen(confirm, size);
});
