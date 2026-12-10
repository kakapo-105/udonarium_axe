import { expect, Page, test } from '@playwright/test';

import { idle, pointerOff, putAwayTutorial, waitAppReady, whenTableIdle } from './helpers';

/** Where a point of the floor, in table pixels, is drawn on the page. */
function onPage(page: Page, x: number, y: number) {
  return page.evaluate(([x, y]) => window.__axeTable.project(x, y, 0)!, [x, y]);
}

test.describe('the ruler', () => {
  test.beforeEach(async ({ page }) => {
    await waitAppReady(page);
    await putAwayTutorial(page);
    await whenTableIdle(page);
  });

  test('measures the table with M, then is left lying on it for everyone and stays once put away', async ({ page }) => {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('m');
    const band = page.getByTestId('ruler-band');
    await expect(band.getByTestId('ruler-band-hint')).toBeVisible({ timeout: 10000 });

    // Three squares west and four south over open ground, below the player and left of the dock.
    const from = await onPage(page, 20.5 * 50, 7.5 * 50);
    const to = await onPage(page, 17.5 * 50, 11.5 * 50);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();

    const reading = band.getByTestId('ruler-band-reading');
    await expect(reading).toContainText('直線 5.0マス');
    await expect(reading).toContainText('マス数 4');

    await pointerOff(page);
    await band.getByTestId('ruler-leave').click();
    await expect(page.locator('table-ruler')).toHaveCount(1, { timeout: 10000 });
    await expect(reading).toHaveCount(0);

    await page.keyboard.press('Escape');
    await expect(band).toHaveCount(0);
    await idle(page);
    await expect(page.locator('table-ruler')).toHaveCount(1);
    await expect(page.getByTestId('ruler-reading').first()).toContainText('直線 5.0マス');
  });
});
