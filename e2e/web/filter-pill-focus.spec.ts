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

  // Out of scope, measured only: a toggle pill (a Pressable, not a Chip) and its focus outline against the bar.
  const toggle = page.getByTestId('filter-chip-inStock');
  await toggle.focus();
  const outline = await toggle.evaluate((el) => {
    let clip: HTMLElement | null = el.parentElement;
    while (clip && getComputedStyle(clip).overflowX === 'visible' && getComputedStyle(clip).overflowY === 'visible') clip = clip.parentElement;
    const s = getComputedStyle(el); const r = el.getBoundingClientRect(); const c = clip!.getBoundingClientRect();
    return { outline: `${s.outlineStyle} ${s.outlineWidth} ${s.outlineOffset}`, boxShadow: s.boxShadow,
      pillTop: r.top, pillBottom: r.bottom, clipTop: c.top, clipBottom: c.bottom };
  });
  await testInfo.attach('filter-chip-inStock-focus.json', { body: JSON.stringify(outline, null, 2), contentType: 'application/json' });
  await testInfo.attach('filter-chip-inStock-focus.png', { body: await page.getByTestId('product-filter-bar').screenshot(), contentType: 'image/png' });
});

test('F2: focused order select and combobox pills ring the pill, inside the order filter bar', async ({ page }, testInfo) => {
  await page.goto('/pos/order-table');
  await expect(page.getByTestId('order-filter-status')).toBeVisible();
  await expectFocusRing(page, testInfo, 'order-filter-bar', 'order-filter-status');
  await expectFocusRing(page, testInfo, 'order-filter-bar', 'order-filter-customer');

  // The date pill (a PopoverTrigger in a Chip) gains the pill ring; measured for the report.
  const date = page.getByTestId('order-filter-date');
  await date.focus();
  await testInfo.attach('order-filter-date-focus.json', { body: JSON.stringify({ ...(await measure(date)),
    triggerOutline: await date.evaluate((el) => getComputedStyle(el).outlineStyle) }, null, 2), contentType: 'application/json' });
  await testInfo.attach('order-filter-date-focus.png', { body: await page.getByTestId('order-filter-bar').screenshot(), contentType: 'image/png' });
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
