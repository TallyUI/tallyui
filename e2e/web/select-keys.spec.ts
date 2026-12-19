import { expect, type Locator, test } from '@playwright/test';

async function expectListUnder(trigger: Locator, list: Locator) {
  const box = await trigger.boundingBox();
  if (!box) throw new Error('Trigger has no bounding box');
  await expect
    .poll(async () => (await list.boundingBox())?.y ?? -Infinity)
    .toBeGreaterThanOrEqual(box.y + box.height - 1);
}

test('SE1 navigate the fruit options and select Cherry by keyboard', async ({ page }) => {
  await page.goto('/ui/select');
  const trigger = page.getByRole('combobox').filter({ hasText: 'Pick a fruit' });
  await trigger.focus();
  await page.keyboard.press('Enter');
  const apple = page.getByRole('option', { name: 'Apple' });
  const list = page.getByRole('listbox').filter({ has: apple });
  await expect(list).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(apple).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('End');
  await expect(page.getByRole('option', { name: 'Mango' })).toBeFocused();
  await expectListUnder(trigger, list);
  await page.screenshot({ path: 'test-results/select-keys-fruit.png' });
  await page.keyboard.press('Home');
  await expect(apple).toBeFocused();
  await page.keyboard.press('c');
  await expect(page.getByRole('option', { name: 'Cherry' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(list).toHaveCount(0);
  await expect(page.getByText('Selected: Cherry', { exact: true })).toBeVisible();
  await expect(page.getByRole('combobox').filter({ hasText: 'Cherry' })).toBeFocused();
});

test('SE2 ArrowDown opens on Medium and Escape returns focus to the Fixed Width trigger', async ({ page }) => {
  await page.goto('/ui/select');
  const trigger = page.getByRole('combobox').filter({ hasText: 'Medium' });
  await trigger.focus();
  await page.keyboard.press('ArrowDown');
  const medium = page.getByRole('option', { name: 'Medium' });
  await expect(medium).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('option', { name: 'Large', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('listbox').filter({ has: medium })).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test('SE3 choose a Shipping Method by keyboard in Add charge', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/pos/sale-charges');
  await page.getByRole('button', { name: 'Add Shirt' }).click();
  await page.getByRole('button', { name: 'Add charge', exact: true }).click();
  const form = page.getByTestId('charge-form');
  await form.getByRole('button', { name: 'Shipping', exact: true }).click();
  const method = form.getByTestId('charge-form-method');
  await expect(method).toHaveText('Select Shipping Method');
  await method.focus();
  await page.keyboard.press('ArrowDown');
  const flatRate = page.getByTestId('charge-form-method-flat_rate');
  await expect(page.getByRole('listbox').filter({ has: flatRate })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(flatRate).toBeFocused();
  await expectListUnder(method, page.getByRole('listbox').filter({ has: flatRate }));
  await page.screenshot({ path: 'test-results/select-keys-shipping.png' });
  await page.keyboard.press('Enter');
  await expect(method).toHaveText('Flat rate');
  await expect(form).toBeVisible();
});

test('SE4 Tab and Shift+Tab keep focus in the open fruit list', async ({ page }) => {
  await page.goto('/ui/select');
  const trigger = page.getByRole('combobox').filter({ hasText: 'Pick a fruit' });
  await trigger.focus();
  await page.keyboard.press('Enter');
  const apple = page.getByRole('option', { name: 'Apple' });
  const list = page.getByRole('listbox').filter({ has: apple });
  await expect(list).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(apple).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(apple).toBeFocused();
  await expect(list).toBeVisible();
  await page.keyboard.press('Shift+Tab');
  await expect(apple).toBeFocused();
  await expectListUnder(trigger, list);
  await page.screenshot({ path: 'test-results/select-keys-tab.png' });
  await page.keyboard.press('Escape');
  await expect(list).toHaveCount(0);
  await expect(trigger).toBeFocused();
});
