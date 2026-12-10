import { test, expect, type Page } from '@playwright/test';

// The handle between the panes is 12 px wide (resizable-split.tsx HANDLE).
const HANDLE = 12;

const box = async (page: Page, testID: string) => (await page.getByTestId(testID).boundingBox())!;
const width = async (page: Page, pane: 'start' | 'end') => (await box(page, `resizable-split-${pane}`)).width;
const near = (actual: number, expected: number) => expect(Math.abs(actual - expected)).toBeLessThanOrEqual(3);

/** Press the handle's centre and drag `distance` px right (left when negative) in 10 steps, then let go. */
async function dragHandle(page: Page, distance: number) {
  const handle = await box(page, 'resizable-split-handle');
  const x = handle.x + handle.width / 2;
  const y = handle.y + handle.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + distance, y, { steps: 10 });
  await page.mouse.up();
}

test.describe('ResizableSplit (#2023)', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/pos/resizable-split');
    await expect(page.getByTestId('resizable-split-screen')).toBeVisible();
  });

  test('E1: the start pane opens at 60 % of the width left after the handle', async ({ page }) => {
    const root = await box(page, 'resizable-split');
    near(await width(page, 'start'), 0.6 * (root.width - HANDLE));
    await expect(page.getByTestId('split-ratio')).toHaveText('0.60');
  });

  test('E2: a 100 px drag right widens the start pane by 100 px and commits once', async ({ page }) => {
    const before = await width(page, 'start');
    await expect(page.getByTestId('split-commits')).toHaveText('0');
    await dragHandle(page, 100);
    near(await width(page, 'start'), before + 100);
    await expect(page.getByTestId('split-commits')).toHaveText('1');
  });

  test('E3: a drag past the end stops at minEnd', async ({ page }) => {
    await dragHandle(page, 1000);
    near(await width(page, 'end'), 280);
  });

  test('E4: the keys step the handle and go to the limits', async ({ page }) => {
    await page.getByTestId('resizable-split-handle').focus();
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByTestId('split-ratio')).toHaveText('0.55');
    await page.keyboard.press('Home');
    near(await width(page, 'start'), 240);
    await page.keyboard.press('End');
    near(await width(page, 'end'), 280);
  });

  test('E5: in row-reverse the start pane is on the right and a drag right shrinks it', async ({ page }) => {
    await page.getByTestId('split-direction').click();
    await expect.poll(async () => (await box(page, 'resizable-split-start')).x).toBeGreaterThan((await box(page, 'resizable-split-end')).x);
    const before = await width(page, 'start');
    await dragHandle(page, 100);
    near(await width(page, 'start'), before - 100);
  });

  test('E6: the handle is a separator named Resize panes carrying the share', async ({ page }) => {
    await dragHandle(page, 100);
    const ratio = Number(await page.getByTestId('split-ratio').textContent());
    await expect(page.getByRole('separator', { name: 'Resize panes' })).toHaveAttribute('aria-valuenow', String(Math.round(ratio * 100)));
  });

  test('E7: the bar darkens on hover', async ({ page }) => {
    const bar = page.getByTestId('resizable-split-bar');
    const colour = () => bar.evaluate((node) => getComputedStyle(node).backgroundColor);
    const rest = await colour();
    await page.getByTestId('resizable-split-handle').hover();
    await expect.poll(colour).not.toBe(rest);
  });

  test('E-sel: a handle drag across both panes\' text selects none of it (#2033)', async ({ page }) => {
    const selection = () => page.evaluate(() => window.getSelection()?.toString() ?? '');
    const handle = await box(page, 'resizable-split-handle');
    const texts = [await box(page, 'split-text-start'), await box(page, 'split-text-end')];
    // The pointer sweeps the band both paragraphs fill while it drags 150 px right and back.
    const top = Math.min(...texts.map((text) => text.y)) + 2;
    const bottom = Math.max(...texts.map((text) => text.y + text.height)) - 2;
    const x = handle.x + handle.width / 2;
    await page.evaluate(() => window.getSelection()?.removeAllRanges());
    await page.mouse.move(x, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(x + 75, top, { steps: 5 });
    await page.mouse.move(x + 150, bottom, { steps: 5 });
    expect(await selection()).toBe('');
    await page.mouse.move(x + 75, top, { steps: 5 });
    await page.mouse.move(x, bottom, { steps: 5 });
    await page.mouse.up();
    expect(await selection()).toBe('');
    // The same sweep pressed on the text itself does select, so the empty selection above is the handle's doing.
    const text = texts[0];
    await page.mouse.move(text.x + 4, text.y + 4);
    await page.mouse.down();
    await page.mouse.move(text.x + text.width - 4, text.y + text.height - 4, { steps: 5 });
    await page.mouse.up();
    expect(await selection()).not.toBe('');
  });
});
