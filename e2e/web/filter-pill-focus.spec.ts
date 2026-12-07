import { test, expect, type Locator, type Page, type TestInfo } from '@playwright/test';

// COMBOBOX-FOCUS: a focused filter pill draws its ring on the rounded pill, inset so the filter bar's horizontal
// ScrollView cannot clip it; the trigger inside the pill draws no ring of its own.

// The trigger, its pill (the Chip view, the trigger's parent) and the nearest ancestor that clips overflow.
async function measure(trigger: Locator) {
  return trigger.evaluate((el) => {
    const pill = el.parentElement!;
    let clip: HTMLElement | null = pill.parentElement;
    while (clip && getComputedStyle(clip).overflowX === 'visible' && getComputedStyle(clip).overflowY === 'visible') clip = clip.parentElement;
    const box = (e: Element) => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; };
    return {
      focused: el.matches(':focus'),
      triggerShadow: getComputedStyle(el).boxShadow,
      pillShadow: getComputedStyle(pill).boxShadow,
      trigger: box(el),
      pill: box(pill),
      clip: clip ? box(clip) : null,
    };
  });
}

async function expectFocusRing(page: Page, testInfo: TestInfo, barTestId: string, id: string) {
  const trigger = page.getByTestId(id);
  await trigger.focus();
  const m = await measure(trigger);
  await testInfo.attach(`${id}-focus.json`, { body: JSON.stringify(m, null, 2), contentType: 'application/json' });
  await testInfo.attach(`${id}-focus.png`, { body: await page.getByTestId(barTestId).screenshot(), contentType: 'image/png' });
  expect(m.focused).toBe(true);
  expect(m.triggerShadow).toBe('none');
  expect(m.pillShadow).not.toBe('none');
  expect(m.pillShadow).toContain('inset');
  expect(m.clip).not.toBeNull();
  expect(m.pill.top).toBeGreaterThanOrEqual(m.clip!.top);
  expect(m.pill.bottom).toBeLessThanOrEqual(m.clip!.bottom);
}

test('F1: a focused term pill rings the pill, inside the product filter bar', async ({ page }, testInfo) => {
  await page.goto('/pos/catalogue-terms');
  await expect(page.getByTestId('catalogue-terms-screen')).toBeVisible();
  await expectFocusRing(page, testInfo, 'product-filter-bar', 'filter-chip-group-brand');
  await expect(page.getByTestId('filter-chip-group-brand-menu')).toHaveCount(0);
});

test('F2: focused order select and combobox pills ring the pill, inside the order filter bar', async ({ page }, testInfo) => {
  await page.goto('/pos/order-table');
  await expect(page.getByTestId('order-filter-status')).toBeVisible();
  await expectFocusRing(page, testInfo, 'order-filter-bar', 'order-filter-status');
  await expectFocusRing(page, testInfo, 'order-filter-bar', 'order-filter-customer');

  // The date pill (a PopoverTrigger in a Chip) draws the pill ring only: no browser outline on its trigger inside it.
  await expectFocusRing(page, testInfo, 'order-filter-bar', 'order-filter-date');
  expect(await page.getByTestId('order-filter-date').evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('none');
});

test('F3: an unfocused pill has no ring', async ({ page }) => {
  await page.goto('/pos/catalogue-terms');
  await expect(page.getByTestId('catalogue-terms-screen')).toBeVisible();
  const trigger = page.getByTestId('filter-chip-group-brand');
  await trigger.focus();
  await page.getByTestId('filter-chip-group-colour').focus();
  const m = await measure(trigger);
  expect(m.focused).toBe(false);
  expect(m.pillShadow).toBe('none');
});

test('F4: a focused Remove button rings no pill and shows its own focus', async ({ page }, testInfo) => {
  await page.goto('/pos/catalogue-terms');
  await expect(page.getByTestId('catalogue-terms-screen')).toBeVisible();
  await page.getByTestId('filter-chip-group-brand').click();
  await page.getByTestId('filter-chip-group-brand-acme').click();
  await expect(page.getByTestId('filter-chip-group-brand-menu')).toHaveCount(0);
  // Tab from the trigger to Remove, as a cashier would: after the mouse pick, only keyboard focus is focus-visible.
  await page.getByTestId('filter-chip-group-brand').focus();
  await page.keyboard.press('Tab');
  const remove = page.getByTestId('filter-chip-group-brand-remove');
  await expect(remove).toBeFocused();
  const m = await remove.evaluate((el) => {
    const pill = el.parentElement!;
    const s = getComputedStyle(el);
    return { pillShadow: getComputedStyle(pill).boxShadow, removeOutline: s.outlineStyle,
      removeOutlineFull: `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor}`, removeShadow: s.boxShadow };
  });
  await testInfo.attach('filter-chip-group-brand-remove-focus.json', { body: JSON.stringify(m, null, 2), contentType: 'application/json' });
  await testInfo.attach('filter-chip-group-brand-remove-focus.png', { body: await page.getByTestId('product-filter-bar').screenshot(), contentType: 'image/png' });
  expect(m.pillShadow).toBe('none');
  expect(m.removeOutline).not.toBe('none');
});
