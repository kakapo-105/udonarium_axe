import { expect, test } from '@playwright/test';

import {
  becomeGm,
  closePanels,
  openTableContextMenu,
  putAwayTutorial,
  revealMenuEntry,
  rightClickPiece,
  waitAppReady,
} from './helpers';

test('places a floor image, edits its settings and copies it', async ({ page }) => {
  await waitAppReady(page);
  await putAwayTutorial(page);
  await becomeGm(page);
  await closePanels(page);

  const menu = await openTableContextMenu(page);
  await (await revealMenuEntry(page, menu, '画像を置く')).click();
  const picker = page.locator('file-selector');
  const picture = picker.locator('button:has(img)').first();
  await picture.click();

  const images = page.locator('table-image');
  await expect(images).toHaveCount(1);
  await rightClickPiece(images.first());
  await menu.getByText('画像を編集', { exact: true }).click();
  const sheet = page.locator('table-image-sheet');
  await expect(sheet.getByRole('spinbutton', { name: '重なり順' })).toHaveValue('0');
  const width = sheet.getByRole('spinbutton', { name: '幅（マス）' });
  await width.fill('2.5');
  await width.blur();
  await expect(width).toHaveValue('2.5');
  await closePanels(page);

  await rightClickPiece(images.first());
  await menu.getByText('コピー', { exact: true }).click();
  await expect(images).toHaveCount(2);
});
