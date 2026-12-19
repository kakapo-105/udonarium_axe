import { expect, Page, test } from '@playwright/test';

import {
  closeFabMenu,
  closePanels,
  openFabMenu,
  openPanel,
  openSaveLoad,
  openSeatDisplay,
  tableMenuSpot,
  waitAppReady,
} from './helpers';
import { piece, pointsOnPicture, settle } from './see-through-helpers';

async function takeRole(page: Page, role: 'GM' | 'PL' | '見学') {
  const connection = page.locator('peer-menu');
  if (!(await connection.isVisible())) await openPanel(page, '接続');
  await connection.getByRole('button', { name: role, exact: true }).click();
  await closePanels(page);
}

async function setRoomMode(page: Page, enabled: boolean) {
  await openPanel(page, '部屋設定');
  await page.getByTestId('room-settings-tab-ui').click();
  await page.getByTestId('room-settings-ui-tab-shared').click();
  await page.getByTestId('ccfolia-mode').setChecked(enabled);
  await closePanels(page);
}

async function dragToRotate(page: Page) {
  const board = (await page.locator('#app-table-layer').boundingBox())!;
  const spot = await tableMenuSpot(page);
  const x = board.x + spot.x;
  const y = board.y + spot.y;
  await page.mouse.move(x, y);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(x + 80, y - 72, { steps: 8 });
  await page.mouse.up({ button: 'right' });
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => done())));
}

test('centers the name and resource bars below the picture in 2D and 3D', async ({ page }) => {
  await waitAppReady(page);
  await takeRole(page, 'GM');
  await setRoomMode(page, true);
  const character = piece(page, 'モンスターC');
  const picture = character.locator('[data-part="picture"]');
  const label = character.getByTestId('ccfolia-piece-label');
  const name = label.getByTestId('piece-name');
  const hp = label.getByTestId('piece-gauge').filter({ hasText: 'HP' });

  const expectLabelBelowPicture = async () => {
    await expect(name).toHaveText('モンスターC');
    await expect(hp).toHaveText(/HP\s*\d+\/\d+/);
    await expect
      .poll(async () => {
        const image = await picture.boundingBox();
        const caption = await name.boundingBox();
        const gauge = await hp.boundingBox();
        if (!image || !caption || !gauge) return false;
        const centerOffset = caption.x + caption.width / 2 - (image.x + image.width / 2);
        return (
          Math.abs(centerOffset) < 1 && caption.y >= image.y + image.height && gauge.y >= caption.y + caption.height
        );
      })
      .toBe(true);
  };

  await expectLabelBelowPicture();
  await openSeatDisplay(page);
  await page.getByTestId('seat-view').click();
  await closeFabMenu(page);
  await expect.poll(() => page.evaluate(() => window.__axeTable.camera()?.rotateX ?? 0)).toBeGreaterThan(0);
  await expectLabelBelowPicture();

  await setRoomMode(page, false);
  await expect(label).toHaveCount(0);
});

test('applies the room mode by role, moves a piece by its transparent image area and restores the usual view', async ({
  page,
}) => {
  await waitAppReady(page);
  await takeRole(page, 'GM');
  const character = piece(page, 'モンスターC');
  const picture = character.locator('[data-part="picture"]');
  await expect(character.locator('[data-part="pedestal"]')).not.toHaveCount(0);

  await setRoomMode(page, true);
  await openFabMenu(page);
  await expect(page.getByTestId('fab-entry-roomSettings')).toBeVisible();

  await takeRole(page, 'PL');
  await openFabMenu(page);
  await expect(page.getByTestId('fab-entry-roomSettings')).toHaveCount(0);
  await page.getByTestId('fab-entry-table').click();
  await expect(page.getByTestId('fab-entry-tabletopDisplay')).toBeVisible();
  await expect(page.getByTestId('fab-entry-tableSetting')).toHaveCount(0);
  await page.getByTestId('fab-entry-media').click();
  await expect(page.getByTestId('fab-entry-images')).toBeVisible();
  for (const key of ['models', 'jukebox', 'cutIn']) await expect(page.getByTestId('fab-entry-' + key)).toHaveCount(0);
  await page.getByTestId('fab-entry-gameResources').click();
  // The player's toolbar carries an inventory button of its own, so only the drawer's is looked at.
  await expect(page.getByTestId('fab-menu').getByTestId('fab-entry-inventory')).toBeVisible();
  await expect(page.getByTestId('fab-entry-diceTableSetting')).toHaveCount(0);
  await openSaveLoad(page);
  await expect(page.getByTestId('save-load-import-character')).toBeVisible();
  for (const key of ['save', 'load', 'start-room-keep', 'start-room-forget']) {
    await expect(page.getByTestId('save-load-' + key)).toHaveCount(0);
  }
  await openSeatDisplay(page);
  const view = page.getByTestId('seat-view');
  await expect(view).toHaveAccessibleName('視点: 自動（2D）');
  await closeFabMenu(page);

  const camera = () => page.evaluate(() => window.__axeTable.camera());

  await expect.poll(camera).toMatchObject({ rotateX: 0, rotateY: 0, rotateZ: 0 });
  await dragToRotate(page);
  expect(await camera()).toMatchObject({ rotateX: 0, rotateY: 0, rotateZ: 0 });

  await openSeatDisplay(page);
  await view.click();
  await openSeatDisplay(page);
  await expect(view).toHaveAccessibleName('3D 表示（クリックでアイソメ）');
  await closeFabMenu(page);
  await expect.poll(async () => (await camera())?.rotateX ?? 0).toBeGreaterThan(0);
  const oblique = (await camera())!;
  await dragToRotate(page);
  const rotated = (await camera())!;
  expect(rotated.rotateZ).toBeLessThan(oblique.rotateZ);
  await expect(character.locator('[data-part="pedestal"]')).toHaveCount(0);
  // Back to auto through the isometric and 2D views.
  await openSeatDisplay(page);
  await view.click();
  await openSeatDisplay(page);
  await view.click();
  await openSeatDisplay(page);
  await view.click();
  await openSeatDisplay(page);
  await expect(view).toHaveAccessibleName('視点: 自動（2D）');
  await closeFabMenu(page);

  await expect(character.locator('[data-part="pedestal"]')).toHaveCount(0);
  await expect(character.getByTestId('turn-ring')).toHaveCount(0);
  await expect(picture).toBeVisible();
  await settle(character);
  const id = (await character.getAttribute('data-object-id'))!;
  const points = await pointsOnPicture(page, 'モンスターC', { frontAlpha: 'clear', beneath: 'table' });
  expect(points.length).toBeGreaterThan(0);
  const { x, y } = points[Math.floor(points.length / 2)];
  expect(await page.evaluate(({ x, y }) => window.__axeTable.pressedAt(x, y), { x, y })).toBe(id);
  const before = (await picture.boundingBox())!;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 110, y + 30, { steps: 12 });
  await page.mouse.up();
  await expect.poll(async () => before.x - (await picture.boundingBox())!.x).toBeGreaterThan(40);

  await takeRole(page, '見学');
  await openFabMenu(page);
  await expect(page.getByTestId('fab-ai-link')).toHaveCount(0);
  await page.getByTestId('fab-entry-gameResources').click();
  const resources = page.getByTestId('fab-submenu-gameResources');
  await expect(resources.getByTestId('fab-entry-minigames')).toBeVisible();
  for (const key of ['inventory', 'characterRoster', 'statusAilment', 'handOverview', 'diceTableSetting']) {
    await expect(resources.getByTestId('fab-entry-' + key)).toHaveCount(0);
  }
  await expect(page.getByTestId('fab-entry-media')).toHaveCount(0);

  await takeRole(page, 'GM');
  await setRoomMode(page, false);
  await takeRole(page, 'PL');
  await openFabMenu(page);
  await expect(page.getByTestId('fab-entry-roomSettings')).toBeVisible();
  await openSeatDisplay(page);
  await expect(view).toHaveAccessibleName('視点: 自動（3D）');
  await expect(character.locator('[data-part="pedestal"]')).not.toHaveCount(0);
  await expect.poll(camera).toMatchObject({ rotateX: rotated.rotateX, rotateZ: rotated.rotateZ });
});
