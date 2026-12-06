import { expect, Page, test } from '@playwright/test';

import { becomeGm, closeFabMenu, drag, openSeatDisplay, openSeatWidgets, waitAppReady } from './helpers';

async function closePanel(page: Page, content: string) {
  const panel = page.locator('ui-panel', { has: page.locator(content) });
  await panel.getByTestId('panel-close').dispatchEvent('click');
  await expect(panel).toHaveCount(0);
}

test('keeps the drawer in order above a lower-right FAB and opens its submenu toward the table', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await waitAppReady(page);
  const fab = page.getByTestId('fab-toggle');
  const menu = page.getByTestId('fab-menu');
  const drawer = menu.locator('nav');
  const items = drawer.getByRole('button');
  const labels = await items.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')));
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

  await expect
    .poll(async () => {
      const toggle = (await fab.boundingBox())!;
      const column = (await drawer.boundingBox())!;
      return column.y + column.height <= toggle.y;
    })
    .toBe(true);
  await expect(items).toHaveCount(labels.length);
  expect(await items.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')))).toEqual(labels);
  expect((await items.first().boundingBox())!.y).toBeLessThan((await items.last().boundingBox())!.y);

  const display = await openSeatDisplay(page);
  await expect(display).toBeInViewport({ ratio: 1 });
  const popup = (await display.boundingBox())!;
  const opener = (await menu.getByTestId('fab-display').boundingBox())!;
  expect(popup.x + popup.width).toBeLessThanOrEqual(opener.x);
  expect(popup.y).toBeLessThan(opener.y + opener.height);
  expect(popup.y + popup.height).toBeGreaterThan(opener.y);
});

test('shows the roster under the menu, expands its fields, and focuses the piece from its icon', async ({ page }) => {
  await waitAppReady(page);
  await becomeGm(page);
  await closePanel(page, 'peer-menu');
  const widgets = await openSeatWidgets(page);
  await widgets.getByRole('button', { name: 'キャラクター一覧' }).click();
  await closeFabMenu(page);
  const roster = page.getByTestId('character-roster');
  const card = roster.getByTestId('roster-entry').filter({ hasText: 'キャラクターB' });
  const toggle = card.getByTestId('roster-card-toggle');
  await expect(card).toBeVisible();
  const menu = (await page.getByTestId('fab-toggle').boundingBox())!;
  const box = (await roster.boundingBox())!;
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
