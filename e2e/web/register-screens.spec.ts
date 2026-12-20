import { join } from 'node:path';
import { test, expect, type Page } from '@playwright/test';

const sizes = [
  { width: 360, height: 640, label: '360x640' },
  { width: 1280, height: 800, label: '1280x800' },
];
// A machine-local path doesn't belong in the repo, and CI has no such directory: screenshots are
// taken only when this names a folder to write them into (the Front desk review, 2026-09-28).
const SHOT_DIR = process.env.REGISTER_SCREENSHOT_DIR;

async function shoot(page: Page, name: string, label: string) {
  if (!SHOT_DIR) return;
  await page.screenshot({ path: join(SHOT_DIR, `${name}-${label}.png`), fullPage: true });
}

/**
 * Proves an element is not just intersecting the viewport (`toBeInViewport()`) but genuinely
 * uncovered: the real point at its centre resolves back to it (or a descendant), not to
 * whatever is painted on top (a header, an overlay). The Front desk review, 2026-09-28.
 */
async function expectUncovered(page: Page, testId: string) {
  const covered = await page.evaluate((id) => {
    const el = document.querySelector(`[data-testid="${id}"]`);
    if (!el) return 'missing';
    const { left, top, width, height } = el.getBoundingClientRect();
    const hit = document.elementFromPoint(left + width / 2, top + height / 2);
    const ok = hit === el || (hit !== null && el.contains(hit));
    return ok ? null : (hit ? hit.outerHTML.slice(0, 200) : 'nothing (off-screen)');
  }, testId);
  expect(covered, `element at [data-testid="${testId}"]'s centre is covered by: ${covered}`).toBeNull();
}

/**
 * No two denomination tiles' boxes overlap, and each tile's own label sits inside its own box
 * (the Front desk fix round, 2026-09-28): a narrow viewport must not let a long note label spill
 * into the next tile.
 */
async function expectTilesDontOverlap(page: Page) {
  const tiles = await page.evaluate(() =>
    Array.from(document.querySelectorAll('[data-testid^="den-tile-"]')).map((el) => {
      const box = el.getBoundingClientRect();
      const label = el.firstElementChild?.getBoundingClientRect();
      return {
        id: el.getAttribute('data-testid'),
        box: { left: box.left, top: box.top, right: box.right, bottom: box.bottom },
        label: label && { left: label.left, top: label.top, right: label.right, bottom: label.bottom },
      };
    }),
  );
  for (let i = 0; i < tiles.length; i++) {
    for (let j = i + 1; j < tiles.length; j++) {
      const a = tiles[i].box, b = tiles[j].box;
      const overlaps = a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      expect(overlaps, `${tiles[i].id} overlaps ${tiles[j].id}`).toBe(false);
    }
    const { id, box, label } = tiles[i];
    if (label) {
      const inside = label.left >= box.left - 1 && label.right <= box.right + 1;
      expect(inside, `${id}'s label (${label.left}-${label.right}) overflows its tile (${box.left}-${box.right})`).toBe(true);
    }
  }
}

for (const size of sizes) {
  test.describe(`register screens at ${size.label}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize(size);
    });

    test('RegisterPicker renders every register and picks on tap', async ({ page }) => {
      await page.goto('/pos/register/picker');
      await expect(page.getByTestId('register-picker')).toBeVisible();
      await expect(page.getByTestId('register-picker-row-front')).toBeVisible();
      await expect(page.getByTestId('register-picker-row-back')).toBeVisible();
      await page.getByTestId('register-picker-row-back').click();
      await expect(page.getByTestId('picked-register')).toHaveText('Picked: back');
      await shoot(page, 'picker', size.label);
    });

    // The Front desk review (2026-09-28): a row fixed at h-11 clipped its second line ("Not
    // opened"). Rows now size to their content with a minimum height, so both lines fit inside
    // the row's own box at every width.
    test('RegisterPicker rows are tall enough for their second line', async ({ page }) => {
      await page.goto('/pos/register/picker');
      const row = page.getByTestId('register-picker-row-front');
      const status = page.getByTestId('register-picker-row-front-status');
      const rowBox = await row.boundingBox();
      const statusBox = await status.boundingBox();
      expect(rowBox).not.toBeNull();
      expect(statusBox).not.toBeNull();
      expect(statusBox!.y).toBeGreaterThanOrEqual(rowBox!.y - 0.5);
      expect(statusBox!.y + statusBox!.height).toBeLessThanOrEqual(rowBox!.y + rowBox!.height + 0.5);
    });

    test('RegisterPicker keeps a long status line inside its row', async ({ page }) => {
      await page.goto('/pos/register/picker');
      const row = page.getByTestId('register-picker-row-side');
      const status = page.getByTestId('register-picker-row-side-status');
      const rowBox = await row.boundingBox();
      const statusBox = await status.boundingBox();
      expect(rowBox).not.toBeNull();
      expect(statusBox).not.toBeNull();
      expect(statusBox!.x).toBeGreaterThanOrEqual(rowBox!.x - 0.5);
      expect(statusBox!.x + statusBox!.width).toBeLessThanOrEqual(rowBox!.x + rowBox!.width + 0.5);
      expect(statusBox!.y).toBeGreaterThanOrEqual(rowBox!.y - 0.5);
      expect(statusBox!.y + statusBox!.height).toBeLessThanOrEqual(rowBox!.y + rowBox!.height + 0.5);
      expect(await status.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), 'the status line overflows its own box').toBe(true);
    });

    test('RegisterPicker draws the unreachable gate card', async ({ page }) => {
      await page.goto('/pos/register/picker?state=unreachable');
      await expect(page.getByTestId('register-picker-unreachable')).toBeVisible();
      await expect(page.getByTestId('register-picker-unreachable-title')).toHaveText("Can't reach this store's registers");
      await page.getByTestId('register-picker-unreachable-retry').click();
      await expect(page.getByTestId('register-picker-note')).toHaveText('retried');
      await page.getByTestId('register-picker-unreachable-guide').click();
      await expect(page.getByTestId('register-picker-note')).toHaveText('guide');
      await shoot(page, 'picker-unreachable', size.label);
    });

    test('RegisterPicker centres the unreachable gate card in its column', async ({ page }) => {
      await page.goto('/pos/register/picker?state=unreachable');
      const gate = page.getByTestId('register-picker-unreachable');
      await expect(gate).toBeVisible();
      const picker = await page.getByTestId('register-picker').boundingBox();
      const card = await gate.boundingBox();
      expect(picker).not.toBeNull();
      expect(card).not.toBeNull();
      const pickerCentre = picker!.y + picker!.height / 2;
      const cardCentre = card!.y + card!.height / 2;
      expect(Math.abs(cardCentre - pickerCentre), `Gate card centre ${cardCentre}, picker centre ${pickerCentre}`).toBeLessThanOrEqual(2);
    });

    test('RegisterPicker centres the no-registers empty state in its column', async ({ page }) => {
      await page.goto('/pos/register/picker?state=empty');
      const empty = page.getByTestId('register-picker-empty');
      await expect(empty).toBeVisible();
      const picker = await page.getByTestId('register-picker').boundingBox();
      const card = await empty.boundingBox();
      expect(picker).not.toBeNull();
      expect(card).not.toBeNull();
      const pickerCentre = picker!.y + picker!.height / 2;
      const cardCentre = card!.y + card!.height / 2;
      expect(Math.abs(cardCentre - pickerCentre), `Empty state centre ${cardCentre}, picker centre ${pickerCentre}`).toBeLessThanOrEqual(2);
    });

    test('OpenRegisterCard prefills the last count and opens', async ({ page }) => {
      await page.goto('/pos/register/open');
      await expect(page.getByTestId('open-register-card')).toBeVisible();
      await expect(page.getByTestId('open-register-chip-last')).toBeVisible();
      await expect(page.getByTestId('open-register-amount')).toHaveValue('200.00');
      await shoot(page, 'open', size.label);
      await page.getByTestId('open-register-chip-last').click();
      await expect(page.getByTestId('open-register-amount')).toHaveValue('570.10');
      await expect(page.getByTestId('opening-variance')).toBeVisible();
    });

    test('RegisterBar shows the register name', async ({ page }) => {
      await page.goto('/pos/register/bar');
      await expect(page.getByTestId('register-bar-name')).toHaveText('Front counter');
      await expect(page.getByTestId('register-bar-pill')).toHaveCount(0);
    });

    // Every pill describeRegisterBarPill can return (register-bar.helpers.ts), reviewed by the
    // Front desk from these screenshots. `approval` has no writer in TallyUI yet (a manager
    // approval flow is a later job); the demo page patches the field directly to render it.
    for (const [state, pill] of [
      ['choose', 'Choose register'],
      ['offline', 'Offline'],
      ['approval', 'Approval needed'],
      ['counting', 'Counting'],
      ['overdue', 'Overdue'],
      ['closed', 'Register closed'],
      ['unreachable', 'Offline'],
      ['no-register', 'No register'],
      ['none', null],
    ] as const) {
      test(`RegisterBar pill for state=${state} reads ${pill ?? 'no pill'}`, async ({ page }) => {
        await page.goto(`/pos/register/bar?state=${state}`);
        await expect(page.getByTestId('register-bar-state')).toHaveText(`state=${state}`);
        if (pill) {
          await expect(page.getByTestId('register-bar-pill')).toHaveText(pill);
        } else {
          await expect(page.getByTestId('register-bar-pill')).toHaveCount(0);
        }
        await shoot(page, `bar-${state}`, size.label);
      });
    }

    test('MovementSheet records a paid out with a reason', async ({ page }) => {
      await page.goto('/pos/register/movement');
      await page.getByTestId('open-paid-out').click();
      await page.getByTestId('movement-amount').fill('20');
      await page.getByTestId('movement-reason').fill('Milk');
      await shoot(page, 'movement', size.label);
      await page.getByTestId('movement-confirm').click();
      await expect(page.getByTestId('last-recorded')).toContainText('paid_out 2000');
    });

    test('RegisterPanel shows a paid out with its reason, and Undo hides it', async ({ page }) => {
      await page.goto('/pos/register/panel?dialog=1');
      await expect(page.getByTestId('register-panel')).toBeVisible();
      await page.getByTestId('register-panel-paid-out').click();
      await page.getByTestId('movement-amount').fill('20');
      await page.getByTestId('movement-reason').fill('Stamps');
      await page.getByTestId('movement-confirm').click();
      await page.getByTestId('register-panel-movements').click();
      // The heading must be genuinely uncovered, not merely intersecting the viewport (the
      // Front desk review, 2026-09-28): toBeInViewport() alone missed it sitting under the
      // header once the taller, expanded movements list shrinks the centred dialog's own top.
      await expectUncovered(page, 'register-panel-amount');
      const row = page.locator('[data-testid^="movement-row-"]', { hasText: 'Stamps' });
      await expect(row).toBeVisible();
      await shoot(page, 'panel', size.label);
      const rowTestId = await row.getAttribute('data-testid');
      const movementId = rowTestId!.replace('movement-row-', '');
      await page.getByTestId(`movement-void-${movementId}`).click();
      await expect(row).toHaveCount(0);
    });

    test("RegisterPanel side sheet head draws v2's cash-register glyph", async ({ page }) => {
      await page.goto('/pos/register/panel');
      const mark = page.getByTestId('register-panel-mark');
      await expect(mark).toBeInViewport();
      await expect(page.getByTestId('register-panel-title')).toHaveText('Front counter');
      await expect(page.getByTestId('register-panel-description')).toHaveText(/^Demo store · open since \d{2}:\d{2} · .+ · Cashier$/);
      await expect(page.getByTestId('register-panel-opened-by')).toHaveCount(0);
      await expect(mark.locator('svg rect')).toHaveCount(0);
      await expect(mark.locator('svg path')).toHaveCount(2);
      await expect(mark.locator('svg path').first()).toHaveAttribute('d', /^M21 15h-2\.5/);
      // The sheet slides in from the right, so wait for it to arrive before taking the shot.
      const sheet = page.getByTestId('register-panel');
      await expect.poll(async () => {
        const box = (await sheet.boundingBox())!;
        return Math.abs(box.x + box.width - size.width);
      }, { message: 'side sheet right edge' }).toBeLessThanOrEqual(1);
      await shoot(page, 'side-glyph', size.label);
    });

    test('RegisterPanel side sheet starts a paid in and a paid out from its tiles and undoes one in the ledger', async ({ page }) => {
      await page.goto('/pos/register/panel');
      await expect(page.getByTestId('register-panel-movements')).toHaveCount(0);
      await page.getByTestId('register-panel-paid-in').click();
      await page.getByTestId('movement-amount').fill('12');
      await page.getByTestId('movement-reason').fill('Float top');
      await page.getByTestId('movement-confirm').click();
      await page.getByTestId('register-panel-paid-out').click();
      await page.getByTestId('movement-amount').fill('5');
      await page.getByTestId('movement-reason').fill('Stamps');
      await page.getByTestId('movement-confirm').click();
      await page.getByTestId('register-panel-expected').click();
      const floatTop = page.locator('[data-testid^="movement-row-"]', { hasText: 'Float top' });
      const stamps = page.locator('[data-testid^="movement-row-"]', { hasText: 'Stamps' });
      await expect(floatTop).toBeVisible();
      await expect(stamps).toBeVisible();
      await shoot(page, 'side-movements', size.label);
      const rowTestId = await stamps.getAttribute('data-testid');
      const movementId = rowTestId!.replace('movement-row-', '');
      await page.getByTestId(`movement-void-${movementId}`).click();
      await expect(stamps).toHaveCount(0);
      await expect(floatTop).toBeVisible();
    });

    test('RegisterColumn offers Close register when overdue with an empty cart', async ({ page }) => {
      await page.goto('/pos/register/column');
      await expect(page.getByTestId('register-column-overdue')).toBeVisible();
      await expect(page.getByTestId('cart-slot')).toBeVisible();
      await shoot(page, 'column', size.label);
      await page.getByTestId('toggle-cart-empty').click();
      await expect(page.getByTestId('register-column-overdue')).toHaveCount(0);
    });

    test('RegisterPanel in blind mode shows no amounts', async ({ page }) => {
      await page.goto('/pos/register/blind');
      await expect(page.getByTestId('register-panel')).toBeVisible();
      await expectUncovered(page, 'register-panel-amount');
      await page.getByTestId('register-panel-movements').click();
      await shoot(page, 'blind', size.label);
      const text = await page.getByTestId('register-panel').textContent();
      expect(text).not.toContain('€');
    });

    test('RegisterCount counts two notes, and the total updates', async ({ page }) => {
      await page.goto('/pos/register/count');
      await expect(page.getByTestId('register-count')).toBeVisible();
      await page.getByTestId('count-denominations').click();
      await page.getByTestId('den-tile-5000').click();
      await page.getByTestId('den-tile-5000').click();
      await expect(page.getByTestId('den-count-5000')).toHaveText('2');
      await expect(page.getByTestId('count-amount')).toHaveValue('100.00');
      await expectTilesDontOverlap(page);
      await shoot(page, 'count', size.label);
    });

    test("RegisterCount keys are filled and the empty amount's placeholder is normal weight", async ({ page }) => {
      await page.goto('/pos/register/count');
      await expect(page.getByTestId('register-count')).toBeVisible();
      // The keypad shows from the start (keypadOpen starts true in register-count.tsx).
      const key = await page.getByTestId('count-key-1').evaluate((el) => {
        const style = getComputedStyle(el);
        return { border: style.borderTopWidth, background: style.backgroundColor };
      });
      expect(key.border).toBe('0px');
      expect(key.background).toBe('rgb(243, 244, 246)');
      const amount = page.getByTestId('count-amount');
      await amount.fill('');
      await expect(amount).toHaveValue('');
      expect(await amount.evaluate((el) => getComputedStyle(el, '::placeholder').fontWeight)).toBe('400');
      expect(await amount.evaluate((el) => getComputedStyle(el).fontWeight)).toBe('700');
    });

    test('RegisterCount labels whole notes without decimals', async ({ page }) => {
      await page.goto('/pos/register/count');
      await page.getByTestId('count-denominations').click();
      await expect(page.getByTestId('den-tile-5000')).toHaveAttribute('aria-label', '€50');
      await expect(page.getByTestId('den-tile-1')).toHaveAttribute('aria-label', '€0.01');
    });

    test('RegisterCount keeps Close reachable and uncovered once scrolled into view', async ({ page }) => {
      await page.goto('/pos/register/count');
      await page.getByTestId('count-close').scrollIntoViewIfNeeded();
      await expectUncovered(page, 'count-close');
      await expectUncovered(page, 'count-back');
    });

    test('RegisterCount typing an amount clears the tiles', async ({ page }) => {
      await page.goto('/pos/register/count');
      await page.getByTestId('count-denominations').click();
      await page.getByTestId('den-tile-5000').click();
      await expect(page.getByTestId('den-count-5000')).toHaveText('1');
      await page.getByTestId('count-amount').fill('123.45');
      await expect(page.getByTestId('den-count-5000')).toHaveText('0');
    });

    test('RegisterCount opens notes and coins with one press after typing by keys', async ({ page }) => {
      await page.goto('/pos/register/count');
      await page.getByTestId('count-key-5').click();
      await page.getByTestId('count-denominations').click();
      await expect(page.getByTestId('count-denomination-tiles')).toBeVisible();
    });

    test('RegisterCount opens other tenders with one press after typing by keys', async ({ page }) => {
      await page.goto('/pos/register/count');
      await page.getByTestId('count-key-5').click();
      await page.getByTestId('count-other-tenders').click();
      await expect(page.getByTestId('count-tender-external')).toBeVisible();
    });

    test('RegisterCount counts a tile with one press after typing by keys', async ({ page }) => {
      await page.goto('/pos/register/count');
      await page.getByTestId('count-denominations').click();
      await page.getByTestId('count-key-5').click();
      await page.getByTestId('den-tile-5000').click();
      await expect(page.getByTestId('den-count-5000')).toHaveText('1');
    });

    test('RegisterCount folds the keypad after a press outside the entry', async ({ page }) => {
      await page.goto('/pos/register/count');
      await page.getByTestId('count-key-5').click();
      await page.getByTestId('count-variance').click();
      await expect(page.getByTestId('count-tap-to-change')).toBeVisible();
    });

    test('RegisterCount blind mode shows no variance', async ({ page }) => {
      await page.goto('/pos/register/count-blind');
      await expect(page.getByTestId('register-count')).toBeVisible();
      await page.getByTestId('count-amount').fill('50.00');
      await expect(page.getByTestId('count-variance')).toHaveCount(0);
      await shoot(page, 'count-blind', size.label);
    });

    test('RegisterCount refuses Close over the threshold without approve', async ({ page }) => {
      await page.goto('/pos/register/count');
      await page.getByTestId('count-amount').fill('1.00');
      await page.getByTestId('count-close').click();
      await expect(page.getByTestId('count-manager-line')).toHaveText(
        'Manager approval needed. Ask a manager to approve, or count again.',
      );
    });

    test('RegisterCount closes within threshold, and the closure sheet shows its number', async ({ page }) => {
      await page.goto('/pos/register/count');
      await page.getByTestId('count-amount').fill('200.00');
      await page.getByTestId('count-close').click();
      await expect(page.getByTestId('closure-sheet')).toBeVisible();
      await expect(page.getByTestId('closure-title')).toHaveText('Register closed');
      await expect(page.getByTestId('closure-number')).toHaveText('Closure #1');
    });

    test('ClosureSheet shows the local closure number and figures per tender', async ({ page }) => {
      await page.goto('/pos/register/closure');
      await expect(page.getByTestId('closure-sheet')).toBeVisible();
      await expect(page.getByTestId('closure-title')).toHaveText('Register closed');
      await expect(page.getByTestId('closure-number')).toHaveText('Closure #1');
      await expect(page.getByTestId('closure-counted-cash')).toBeVisible();
      await shoot(page, 'closure', size.label);
    });
  });
}

test.describe('register picker on a short landscape screen (640x360)', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 640, height: 360 });
  });

  test("RegisterPicker never clips the unreachable gate card's top, and the guide link scrolls into reach", async ({ page }) => {
    await page.goto('/pos/register/picker?state=unreachable');
    const gate = page.getByTestId('register-picker-unreachable');
    await expect(gate).toBeVisible();
    const picker = await page.getByTestId('register-picker').boundingBox();
    const card = await gate.boundingBox();
    expect(picker).not.toBeNull();
    expect(card).not.toBeNull();
    expect(card!.y, `Gate card top ${card!.y} is above the picker top ${picker!.y}`).toBeGreaterThanOrEqual(picker!.y - 0.5);

    const guide = page.getByTestId('register-picker-unreachable-guide');
    await guide.scrollIntoViewIfNeeded();
    await expect(guide).toBeInViewport();
    await expectUncovered(page, 'register-picker-unreachable-guide');
    await shoot(page, 'picker-unreachable', '640x360');
    await guide.click();
    await expect(page.getByTestId('register-picker-note')).toHaveText('guide');
  });
});
