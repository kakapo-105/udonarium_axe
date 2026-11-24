import { expect, Page, test } from '@playwright/test';

import { drag, openSeatDisplay, openSeatWidgets, waitAppReady, whenAppReady } from './helpers';

async function closePanel(page: Page, content: string) {
  const panel = page.locator('ui-panel', { has: page.locator(content) });
  await panel.getByTestId('panel-close').dispatchEvent('click');
  await expect(panel).toHaveCount(0);
}

test('opens the FAB in one row with a submenu below, then restores the vertical choice on reload', async ({ page }) => {
  await waitAppReady(page);
  const menu = page.getByTestId('fab-menu');
  const toggle = menu.getByTestId('fab-toggle');
  const items = menu.locator('nav > ul > li');
  const row = menu.locator('nav');

  await toggle.click();
  await expect(row).toHaveAttribute('inert');
  await toggle.click();
  await expect(row).toHaveAttribute('data-direction', 'horizontal');
  const first = (await items.first().boundingBox())!;
  const last = (await items.last().boundingBox())!;
  expect(last.x).toBeGreaterThan(first.x);
  expect(last.y).toBe(first.y);
  const toolbar = (await page.locator('pl-toolbar .pl-toolbar').boundingBox())!;
  const table = (await page.locator('#app-table-layer').boundingBox())!;
  expect(toolbar.x).toBeGreaterThanOrEqual(last.x + last.width);
  expect(toolbar.x + toolbar.width).toBeLessThanOrEqual(table.x + table.width);

  const display = await openSeatDisplay(page);
  const popup = (await display.boundingBox())!;
  expect(popup.y).toBeGreaterThan(first.y + first.height);
  expect(popup.x + popup.width).toBeLessThanOrEqual(page.viewportSize()!.width);

  await display.getByTestId('seat-fab-direction').click();
  await expect(row).toHaveAttribute('data-direction', 'vertical');
  await expect.poll(async () => (await items.last().boundingBox())!.y).toBeGreaterThan(first.y);
  await expect
    .poll(async () => {
      const item = (await menu.getByTestId('fab-display').boundingBox())!;
      const submenu = (await display.boundingBox())!;
      return Math.min(Math.abs(submenu.y - item.y), Math.abs(submenu.y + submenu.height - (item.y + item.height)));
    })
    .toBeLessThanOrEqual(2);
  await page.reload();
  await whenAppReady(page);
  await expect(row).toHaveAttribute('data-direction', 'vertical');
});

test('keeps the same item order beside a lower-right FAB and opens a submenu above it', async ({ page }) => {
  await waitAppReady(page);
  const fab = page.getByTestId('fab-toggle');
  const menu = page.getByTestId('fab-menu');
  const table = (await page.locator('#app-table-layer').boundingBox())!;
  const origin = (await fab.boundingBox())!;
  await drag(
    page,
    { x: origin.x + 24, y: origin.y + 24 },
    {
      x: table.x + table.width - 35,
      y: page.viewportSize()!.height - 30,
    }
  );

  const toggle = (await fab.boundingBox())!;
  const items = menu.locator('nav > ul > li');
  await expect.poll(async () => (await items.last().boundingBox())!.x).toBeLessThan(toggle.x);
  expect((await items.first().boundingBox())!.x).toBeLessThan((await items.last().boundingBox())!.x);

  const display = await openSeatDisplay(page);
  const popup = (await display.boundingBox())!;
  const opener = (await menu.getByTestId('fab-display').boundingBox())!;
  expect(popup.y + popup.height).toBeLessThan(opener.y);
});

test('shows the roster under the menu, expands its fields, and focuses the piece from its icon', async ({ page }) => {
  await waitAppReady(page);
  await closePanel(page, 'peer-menu');
  const widgets = await openSeatWidgets(page);
  await widgets.getByRole('button', { name: 'キャラクター一覧' }).click();
  await page.keyboard.press('Escape');
  const roster = page.getByTestId('character-roster');
  const card = roster.getByTestId('roster-entry').filter({ hasText: 'キャラクターB' });
  const toggle = card.getByTestId('roster-card-toggle');
  await expect(card).toBeVisible();
  const menu = (await page.getByTestId('fab-menu').locator('nav').boundingBox())!;
  const box = (await roster.boundingBox())!;
  expect(box.x).toBeLessThan(menu.x);
  expect(box.y).toBeGreaterThan(menu.y + menu.height);
  await expect(card.getByTestId('roster-resource').first()).toHaveText(/\d+ \/ \d+/);

  // Mark the ability section on the sample sheet so its fields have more than two lines.
  await toggle.dblclick();
  const sheet = page.locator('game-character-sheet');
  const ability = sheet.getByTestId('sheet-card-title').filter({ hasText: '能力' }).locator('..');
  await ability.getByTestId('sheet-card-edit').click();
  await ability.getByTitle('ポップアップ表示').click();
  await closePanel(page, 'game-character-sheet');

  const fields = card.getByTestId('roster-values');
  await expect(fields).toContainText('精神力');
  const summary = (await fields.boundingBox())!;
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect((await fields.boundingBox())!.height).toBeGreaterThan(summary.height);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');

  const camera = () => page.evaluate(() => window.__axeTable.camera());
  const before = await camera();
  await card.getByTestId('roster-focus').click();
  await expect.poll(camera).not.toEqual(before);
});
