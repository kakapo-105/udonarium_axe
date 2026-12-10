import { expect, test } from '@playwright/test';

import { openPanel, waitAppReady } from './helpers';

/** The smallest MP3 header, listed as a track without being decoded. */
const TINY_MP3 = Buffer.from(
  'SUQzBAAAAAAAI1RTU0UAAAAPAAADTGF2ZjU4Ljc2LjEwMAAAAAAAAAAAAAAA//tQwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  'base64'
);

test.describe('background music for a table', () => {
  test('offers uploaded tracks as background music when switching to the table', async ({ page }) => {
    await waitAppReady(page);
    await openPanel(page, 'ジュークボックス');
    const jukebox = page.locator('jukebox');
    await jukebox.getByTestId('jukebox-file-input').setInputFiles({
      name: 'battle.mp3',
      mimeType: 'audio/mpeg',
      buffer: TINY_MP3,
    });
    await expect(jukebox.getByText('battle.mp3', { exact: true })).toBeVisible({ timeout: 15000 });

    await openPanel(page, 'テーブル設定');
    const bgm = page.locator('game-table-setting').getByTestId('table-bgm');
    await bgm.selectOption({ label: 'battle' });
    await expect(bgm.locator('option:checked')).toHaveText('battle');
  });
});
