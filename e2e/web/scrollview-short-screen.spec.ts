// These guard the flex-1 ScrollView hosts that the SCROLLVIEW-FLEX1 audit named as bounded only by a cap
// or by an auto-height host. The #2721 clip was content above the ScrollView's top. A collapsed region
// hides everything.
import { test, expect, type Page } from '@playwright/test';

/**
 * Walks up from the testID (starting at the element itself) to the nearest element whose computed
 * overflowY is auto or scroll, and measures that scroller and its content.
 */
async function scrollRegionAt(page: Page, testId: string) {
  return page.evaluate((id) => {
    let el = document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
    while (el && !['auto', 'scroll'].includes(getComputedStyle(el).overflowY)) {
      el = el.parentElement;
    }
    if (!el) return null;
    const box = el.getBoundingClientRect();
    let minContentTop = Number.POSITIVE_INFINITY;
    let minContentWho = '(none)';
    for (const child of Array.from(el.querySelectorAll('*'))) {
      const rect = child.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0 && rect.top < minContentTop) {
        minContentTop = rect.top;
        minContentWho = child.getAttribute('data-testid') ?? child.tagName.toLowerCase();
      }
    }
    return { top: box.top, height: box.height, scrollTop: el.scrollTop, minContentTop, minContentWho };
  }, testId);
}

async function expectScrollRegionUnclipped(page: Page, testId: string, label: string) {
  const m = await scrollRegionAt(page, testId);
  expect(m, `${label}: no scroll region found from ${testId}`).not.toBeNull();
  expect(m!.scrollTop, `${label}: the region was scrolled before measuring`).toBe(0);
  expect(m!.height, `${label} scroll region collapsed to 0 px`).toBeGreaterThan(0);
  expect(m!.minContentWho, `${label}: no visible content measured in the scroll region`).not.toBe('(none)');
  expect(
    m!.minContentTop,
    `${label}: content ${m!.minContentWho} top ${m!.minContentTop} is above the scroll region top ${m!.top}`,
  ).toBeGreaterThanOrEqual(m!.top - 0.5);
}

test.describe('flex-1 ScrollViews on a short landscape screen (640x360)', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 640, height: 360 });
  });

  test('RecountSheet in its centred dialog keeps its scroll content below the region top', async ({ page }) => {
    await page.goto('/pos/register/recount');
    await page.getByTestId('open-recount').click();
    await expect(page.getByTestId('recount-sheet')).toBeVisible();
    await expect(page.getByTestId('recount-scroll')).toBeVisible();
    await expectScrollRegionUnclipped(page, 'recount-scroll', 'RecountSheet');
  });

  test('RegisterPanel, centred, keeps its body below the region top', async ({ page }) => {
    await page.goto('/pos/register/panel?dialog=1');
    await expect(page.getByTestId('register-panel')).toBeVisible();
    await expect(page.getByTestId('register-panel-body')).toBeVisible();
    await expectScrollRegionUnclipped(page, 'register-panel-body', 'RegisterPanel');
  });

  test('RegisterCount keeps its count list below the region top', async ({ page }) => {
    await page.goto('/pos/register/count');
    await expect(page.getByTestId('register-count')).toBeVisible();
    await expect(page.getByTestId('count-scroll')).toBeVisible();
    await expectScrollRegionUnclipped(page, 'count-scroll', 'RegisterCount');
  });

  test('RegisterCount in the register column keeps a visible count list and a reachable Close', async ({ page }) => {
    await page.goto('/pos/register/column');
    await page.getByTestId('register-column-close-overdue').click();
    await expect(page.getByTestId('register-count')).toBeVisible();
    const list = await page.getByTestId('count-scroll').boundingBox();
    expect(list!.height, 'the count list collapsed below its 128 px minimum').toBeGreaterThanOrEqual(127.5);
    await page.getByTestId('count-close').scrollIntoViewIfNeeded();
    const count = (await page.getByTestId('register-count').boundingBox())!;
    const close = (await page.getByTestId('count-close').boundingBox())!;
    expect(close.y, 'Close starts above the count').toBeGreaterThanOrEqual(count.y - 0.5);
    expect(close.x, 'Close starts left of the count').toBeGreaterThanOrEqual(count.x - 0.5);
    expect(close.y + close.height, 'Close ends below the count').toBeLessThanOrEqual(count.y + count.height + 0.5);
    expect(close.x + close.width, 'Close ends right of the count').toBeLessThanOrEqual(count.x + count.width + 0.5);
    await expect(page.getByTestId('count-close')).toBeInViewport();
    const frameScrollTop = await page.getByTestId('count-frame').evaluate((el) => el.scrollTop);
    expect(frameScrollTop, 'the count frame did not scroll to reach Close').toBeGreaterThan(0);
    await page.getByTestId('count-back').scrollIntoViewIfNeeded();
    await expect(page.getByTestId('count-back')).toBeInViewport();
  });

  test('RefundForm in RefundModal keeps its form below the region top', async ({ page }) => {
    await page.goto('/pos/order-detail');
    await page.getByTestId('order-detail-refund').click();
    await expect(page.getByTestId('refund-modal')).toBeVisible();
    await expect(page.getByTestId('refund-order-total')).toBeVisible();
    await expectScrollRegionUnclipped(page, 'refund-order-total', 'RefundForm');
  });

  test('CartPanel with no lines keeps its centred empty state below the region top', async ({ page }) => {
    await page.goto('/pos/cart-panel?lines=0');
    await expect(page.getByTestId('empty-state')).toBeVisible();
    await expectScrollRegionUnclipped(page, 'empty-state', 'CartPanel (empty)');
  });
});

test.describe('RegisterCount on a tall host keeps header and footer pinned (1280x800)', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
  });

  test('the count frame does not scroll and Close sits at the bottom of the count', async ({ page }) => {
    await page.goto('/pos/register/column');
    await page.getByTestId('register-column-close-overdue').click();
    await expect(page.getByTestId('register-count')).toBeVisible();
    const frame = await page.getByTestId('count-frame').evaluate((el) => ({ scrollHeight: el.scrollHeight, clientHeight: el.clientHeight }));
    expect(frame.scrollHeight, 'the count frame overflows on a tall host').toBeLessThanOrEqual(frame.clientHeight + 1);
    const count = (await page.getByTestId('register-count').boundingBox())!;
    const close = (await page.getByTestId('count-close').boundingBox())!;
    expect(count.y + count.height - (close.y + close.height), 'Close is not pinned to the bottom of the count').toBeLessThanOrEqual(16.5);
    const list = (await page.getByTestId('count-scroll').boundingBox())!;
    expect(list.height, 'the count list does not fill the middle').toBeGreaterThan(300);
  });
});
