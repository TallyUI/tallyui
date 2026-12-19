import { test, expect, type Page } from '@playwright/test';

test.describe('CashierSheet demo wiring', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/pos/register/cashier');
    await page.getByTestId('register-bar-cashier').click();
    await expect(page.getByTestId('cashier-sheet-store')).toBeVisible();
  });

  test('E1: Switch on the Store row reaches the app', async ({ page }) => {
    await page.getByTestId('cashier-sheet-store-switch').click();
    await expect(page.getByTestId('cashier-sheet-sign-outs')).toHaveText('Last pressed: Switch store');
  });

  test('E2: one register: no Register row, and the header line names only the store', async ({ page }) => {
    await expect(page.getByTestId('cashier-sheet-register')).toHaveCount(0);
    await expect(page.getByTestId('cashier-sheet-description')).toHaveText(/^Main Street · since \d{2}:\d{2} · 5 m$/);
  });

  test('E3: a hand-to row passes its cashier id', async ({ page }) => {
    await page.getByTestId('cashier-sheet-hand-to-sam').click();
    await expect(page.getByTestId('cashier-sheet-sign-outs')).toHaveText('Last pressed: Hand to sam');
  });

  test('E4: the drawer door reaches the app', async ({ page }) => {
    await page.getByTestId('cashier-sheet-drawer').click();
    await expect(page.getByTestId('cashier-sheet-sign-outs')).toHaveText('Last pressed: Drawer');
  });

  test('E5: Paying holds Switch and shows the payment notice', async ({ page }) => {
    // The open sheet's scrim covers the toggle, so the hold comes from the URL (the toggle is on before the sheet opens).
    await page.goto('/pos/register/cashier?paying=1');
    await page.getByTestId('register-bar-cashier').click();
    await expect(page.getByTestId('cashier-sheet-store-switch')).toBeDisabled();
    await expect(page.getByText('Finish the payment first', { exact: true })).toBeVisible();
  });

  test('E6: Another account… reaches the app', async ({ page }) => {
    await page.getByTestId('cashier-sheet-another-account').click();
    await expect(page.getByTestId('cashier-sheet-sign-outs')).toHaveText('Last pressed: Another account');
  });

  test("E7: the foot's WordPress Admin link reaches the app", async ({ page }) => {
    await expect(page.getByTestId('cashier-sheet-foot').getByTestId('cashier-sheet-foot-admin')).toBeVisible();
    await expect(page.getByTestId('cashier-sheet-foot').getByTestId('cashier-sheet-foot-desktop')).toBeVisible();
    await page.getByTestId('cashier-sheet-foot-admin').click();
    await expect(page.getByTestId('cashier-sheet-sign-outs')).toHaveText('Last pressed: WordPress Admin');
  });

  test("E8: the foot's Desktop App link reaches the app", async ({ page }) => {
    await page.getByTestId('cashier-sheet-foot-desktop').click();
    await expect(page.getByTestId('cashier-sheet-sign-outs')).toHaveText('Last pressed: Desktop App');
  });

  test.describe('1280×560', () => {
    test.use({ viewport: { width: 1280, height: 560 } });
    test('E9: on a short window the body scrolls and the Store row is reachable', async ({ page }) => {
      const bodyScrollTop = () => page.evaluate(() => document.querySelector('[data-testid="cashier-sheet-body"]')!.scrollTop);
      // The wheel, not the click, proves the user can scroll: Playwright's click scrolls its target into view by script.
      expect(await bodyScrollTop()).toBe(0);
      await page.getByTestId('cashier-sheet-body').hover();
      await page.mouse.wheel(0, 400);
      await expect.poll(bodyScrollTop).toBeGreaterThan(0);
      await page.getByTestId('cashier-sheet-store-switch').click();
      await expect(page.getByTestId('cashier-sheet-sign-outs')).toHaveText('Last pressed: Switch store');
      const { footBottom, innerHeight } = await page.evaluate(() => ({
        footBottom: document.querySelector('[data-testid="cashier-sheet-foot"]')!.getBoundingClientRect().bottom,
        innerHeight: window.innerHeight,
      }));
      // The foot stayed on screen.
      expect(footBottom).toBeLessThanOrEqual(innerHeight);
    });
  });

  // v2's footer (dialog/index.tsx:308-380): Sign out left of Close from 640 px, Close above Sign out on a phone.
  // `test.use` sets each viewport before the beforeEach opens the sheet. Both boxes are read in one frame, as the sheet may still be sliding in.
  const boxes = (page: Page) => page.evaluate(() => {
    const box = (id: string) => { const { x, y, width } = document.querySelector(`[data-testid="cashier-sheet-${id}"]`)!.getBoundingClientRect(); return { x, y, width }; };
    const { x, width } = document.querySelector('[data-testid="cashier-sheet"]')!.getBoundingClientRect();
    return { signOut: box('sign-out'), close: box('close'), sheet: { x, width } };
  });
  for (const [row, width, height] of [['E-a', 1280, 800], ['E-b', 640, 800]] as const) {
    test.describe(`${width}×${height}`, () => {
      test.use({ viewport: { width, height } });
      test(`${row}: Sign out sits flush left, Close flush right, on one row`, async ({ page }) => {
        const { signOut, close, sheet } = await boxes(page);
        expect(signOut.x + signOut.width).toBeLessThanOrEqual(close.x);
        expect(Math.abs(signOut.y - close.y)).toBeLessThan(4);
        expect(Math.abs((signOut.x - sheet.x) - (sheet.x + sheet.width - close.x - close.width))).toBeLessThan(2);
      });
    });
  }

  test.describe('390×844', () => {
    test.use({ viewport: { width: 390, height: 844 } });
    test('E-c: Close sits above Sign out on a phone', async ({ page }) => {
      const { signOut, close } = await boxes(page);
      expect(close.y).toBeLessThan(signOut.y);
    });
  });

  test('E-d: the header ✕ closes the sheet', async ({ page }) => {
    await page.getByTestId('cashier-sheet-x').click();
    await expect(page.getByTestId('cashier-sheet')).toBeHidden();
  });

  test.describe('1280×800 insets', () => {
    test.use({ viewport: { width: 1280, height: 800 } });
    test('E-e: content 16 px in, ✕ in the corner, full-width rules, 44 px actions, neutral Sign out label', async ({ page }) => {
      await page.waitForTimeout(500);
      const { s, avatar, x, foot, footer, signOut, close, label, signOutColor, closeColor } = await page.evaluate(() => {
        const sheet = document.querySelector('[data-testid="cashier-sheet"]')!;
        const part = (id: string) => sheet.querySelector(`[data-testid="cashier-sheet-${id}"]`)!;
        const box = (element: Element) => {
          const { x, y, width, height } = element.getBoundingClientRect();
          return { x, y, width, height };
        };
        const leaf = (element: Element, text: string) => Array.from(element.querySelectorAll('*')).find(
          child => child.childElementCount === 0 && child.textContent === text,
        )!;
        const signOut = part('sign-out');
        const close = part('close');
        return {
          s: box(sheet), avatar: box(part('avatar')), x: box(part('x')),
          foot: box(part('foot')), footer: box(signOut.parentElement!),
          signOut: box(signOut), close: box(close), label: box(leaf(part('store'), 'Store')),
          signOutColor: getComputedStyle(leaf(signOut, 'Sign out')).color,
          closeColor: getComputedStyle(leaf(close, 'Close')).color,
        };
      });
      const right = (b: typeof s) => s.x + s.width - (b.x + b.width);
      expect(Math.abs(avatar.x - s.x - 16)).toBeLessThanOrEqual(2);
      expect(right(x)).toBeLessThanOrEqual(8);
      expect(x.y - s.y).toBeLessThanOrEqual(8);
      expect(Math.abs(x.height - 44)).toBeLessThanOrEqual(1);
      for (const b of [foot, footer]) {
        expect(Math.abs(b.x - s.x)).toBeLessThanOrEqual(1);
        expect(Math.abs(b.width - s.width)).toBeLessThanOrEqual(1);
      }
      expect(Math.abs(footer.y - (foot.y + foot.height))).toBeLessThanOrEqual(1);
      expect(Math.abs(signOut.height - 44)).toBeLessThanOrEqual(1);
      expect(Math.abs(close.height - 44)).toBeLessThanOrEqual(1);
      expect(Math.abs(signOut.x - s.x - 16)).toBeLessThanOrEqual(2);
      expect(Math.abs(right(close) - 16)).toBeLessThanOrEqual(2);
      expect(Math.abs(s.y + s.height - (signOut.y + signOut.height) - 16)).toBeLessThanOrEqual(2);
      expect(Math.abs(label.x - s.x - 16)).toBeLessThanOrEqual(2);
      expect(signOutColor).toBe(closeColor);
    });
  });

  // v2 cashier.jpg: Another account is a MenuRow, 44 px, an 18 px plus 10 px in, the label 8 px after it in
  // regular weight; the blue band in the shot is the hover/focus state, so the row rests transparent.
  for (const viewport of [{ width: 1280, height: 800 }, { width: 360, height: 740 }]) {
    test.describe(`${viewport.width}×${viewport.height}`, () => {
      test.use({ viewport });
      test('Another account row as v2', async ({ page }) => {
        await page.waitForTimeout(500);
        const { row, svg, label, weight, background } = await page.evaluate(() => {
          const element = document.querySelector('[data-testid="cashier-sheet-another-account"]')!;
          const box = (target: Element) => {
            const { x, width, height } = target.getBoundingClientRect();
            return { x, width, height };
          };
          const text = Array.from(element.querySelectorAll('*')).find(child => child.childElementCount === 0 && child.textContent === 'Another account…')!;
          return {
            row: box(element), svg: box(element.querySelector('svg')!), label: box(text),
            weight: getComputedStyle(text).fontWeight, background: getComputedStyle(element).backgroundColor,
          };
        });
        expect(Math.abs(row.height - 44)).toBeLessThanOrEqual(1);
        expect(Math.abs(svg.width - 18)).toBeLessThanOrEqual(1);
        expect(Math.abs(svg.x - row.x - 10)).toBeLessThanOrEqual(1);
        expect(Math.abs(label.x - (svg.x + svg.width) - 8)).toBeLessThanOrEqual(1);
        expect(weight).toBe('400');
        expect(background).toBe('rgba(0, 0, 0, 0)');
      });

      // v2 user-sheet.tsx CashierRow is a MenuRow too: the 36 px avatar 10 px in, in line with the plus, the name 8 px
      // after it in regular weight, the row at least 44 px.
      test('hand-to rows as v2', async ({ page }, testInfo) => {
        await page.waitForTimeout(500);
        const { row, avatar, svg, name, weight } = await page.evaluate(() => {
          const element = document.querySelector('[data-testid^="cashier-sheet-hand-to-"]:not([data-testid$="-avatar"])')!;
          const id = element.getAttribute('data-testid')!;
          const box = (target: Element) => {
            const { x, width, height } = target.getBoundingClientRect();
            return { x, width, height };
          };
          const avatarElement = document.querySelector(`[data-testid="${id}-avatar"]`)!;
          const text = Array.from(element.querySelectorAll('*')).find(child => child.childElementCount === 0 && child.textContent !== ''
            && !avatarElement.contains(child) && !child.closest('[data-testid^="cashier-sheet-open-carts-"]'))!;
          return {
            row: box(element), avatar: box(avatarElement), name: box(text), weight: getComputedStyle(text).fontWeight,
            svg: box(document.querySelector('[data-testid="cashier-sheet-another-account"] svg')!),
          };
        });
        console.log(`[${viewport.width}] hand-to row ${row.height} px, avatar ${avatar.x - row.x} px in (plus ${svg.x - row.x}), name ${name.x - (avatar.x + avatar.width)} px after, weight ${weight}`);
        expect(row.height).toBeGreaterThanOrEqual(44);
        expect(Math.abs(avatar.x - row.x - 10)).toBeLessThanOrEqual(1);
        expect(Math.abs(avatar.x - svg.x)).toBeLessThanOrEqual(1);
        expect(Math.abs(name.x - (avatar.x + avatar.width) - 8)).toBeLessThanOrEqual(1);
        expect(weight).toBe('400');
        if (viewport.width === 1280) {
          const shot = testInfo.outputPath('cashier-after.png');
          await page.screenshot({ path: shot });
          console.log(`[${viewport.width}] screenshot ${shot}`);
        }
      });
    });
  }
});
