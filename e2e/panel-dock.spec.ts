import { expect, Locator, Page, test } from '@playwright/test';

import {
  chatInput,
  closeFabMenu,
  expectChatText,
  openChatSettingsMenuItem,
  openPanel,
  spotOnPiece,
  waitAppReady,
  whenAppReady,
} from './helpers';

const board = (page: Page) => page.locator('#app-table-layer');
const chat = (page: Page) => page.getByTestId('ui-panel').filter({ has: page.locator('chat-window') });

async function dockAt(panel: Locator, side: 'left' | 'right') {
  await panel.getByTestId('panel-dock').click();
  await panel.getByTestId('panel-dock-to-' + side).click();
  await expect(panel).toHaveAttribute('data-panel-dock', side);
}

async function drag(page: Page, x: number, y: number, toX: number, toY: number) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(toX, toY, { steps: 12 });
  await page.mouse.up();
}

test.describe('panel docks', () => {
  test.beforeEach(async ({ page }) => {
    await waitAppReady(page);
  });

  test('reserves a right column by default and restores the floating box on undock', async ({ page }) => {
    await expect(chat(page)).toHaveAttribute('data-panel-dock', 'right');
    const table = (await board(page).boundingBox())!;
    const panel = (await chat(page).boundingBox())!;
    const projectedX = () => page.evaluate(() => window.__axeTable.project(500, 350, 0)!.x);
    const offsetFromCenter = (await projectedX()) - (table.x + table.width / 2);
    expect(table.x + table.width).toBeLessThanOrEqual(panel.x);
    expect(panel.x + panel.width).toBe(page.viewportSize()!.width);

    const input = chatInput(page);
    await input.fill('書きかけ');
    await chat(page).getByTestId('panel-undock').click();
    await expect(chat(page)).not.toHaveAttribute('data-panel-dock');
    await expect(board(page)).toHaveCSS('width', page.viewportSize()!.width + 'px');
    await expect
      .poll(async () => Math.abs((await projectedX()) - page.viewportSize()!.width / 2 - offsetFromCenter))
      .toBeLessThan(1);
    await expectChatText(input, '書きかけ');
    await expect(chat(page)).toHaveCSS('width', '660px');
    await expect(chat(page)).toHaveCSS('left', '80px');

    await page.reload();
    await whenAppReady(page);
    await expect(chat(page)).not.toHaveAttribute('data-panel-dock');
  });

  test('fits compact controls in the right dock and restores the full toolbar when switched off', async ({ page }) => {
    const panel = chat(page);
    const column = page.getByTestId('panel-dock-right');
    await expect(column).toHaveCSS('width', '420px');
    const selects = panel.getByTestId('chat-input-selects');
    const controls = selects.locator('ng-select, button');
    await expect(controls).toHaveCount(4);
    const expectOneRow = async () => {
      const centers = await controls.evaluateAll((elements) =>
        elements.map((element) => {
          const rect = element.getBoundingClientRect();
          return rect.top + rect.height / 2;
        })
      );
      expect(Math.max(...centers) - Math.min(...centers)).toBeLessThan(2);
    };
    await expectOneRow();
    await expect(selects.getByText('▶', { exact: true })).toBeVisible();

    const edits = panel.getByTestId('chat-input-edits');
    const syntax = edits.getByTestId('chat-toolbar-group-dice');
    const color = edits.getByTestId('chat-input-color');
    const stamp = edits.getByTestId('chat-input-stamp');
    await expect(syntax).toBeVisible();
    const syntaxBox = (await syntax.boundingBox())!;
    for (const button of [color, stamp]) {
      await expect(button).toBeVisible();
      expect((await button.boundingBox())!.y).toBeCloseTo(syntaxBox.y, 0);
    }
    for (const key of ['bold', 'italic', 'style', 'ruby']) {
      await expect(edits.getByTestId('chat-toolbar-' + key)).toHaveCount(0);
    }

    const grip = page.getByTestId('dock-width-right');
    const resize = async (delta: number, width: string) => {
      const box = (await grip.boundingBox())!;
      const x = box.x + box.width / 2;
      await drag(page, x, 100, x - delta, 100);
      await expect(column).toHaveCSS('width', width);
      await expectOneRow();
    };
    await resize(-120, '300px');
    await resize(380, '680px');
    await resize(-260, '420px');

    const input = chatInput(panel);
    await input.click();
    await input.press('ControlOrMeta+b');
    await page.keyboard.type('コンパクト表示から送信');
    const send = panel.getByTestId('chat-input-avatar-column').getByTestId('chat-input-send');
    await send.click();
    await expect(panel.locator('chat-message .chat-deco-bold').last()).toHaveText('コンパクト表示から送信');

    await openChatSettingsMenuItem(page, 'チャット設定');
    const preference = page.getByTestId('chat-compact-display');
    await expect(preference).toBeChecked();
    await preference.uncheck();
    await expect(panel.locator('[data-testid="chat-input-frame"] + [data-testid="chat-input-send"]')).toBeVisible();
    for (const key of ['bold', 'italic', 'style', 'ruby']) {
      await expect(edits.getByTestId('chat-toolbar-' + key)).toBeVisible();
    }
    await page.reload();
    await whenAppReady(page);
    await expect(edits.getByTestId('chat-toolbar-bold')).toBeVisible();
  });

  test('restores a resized dock and its collapsed state', async ({ page }) => {
    const side = page.getByTestId('panel-dock-right');
    const grip = (await page.getByTestId('dock-width-right').boundingBox())!;
    const width = (await side.boundingBox())!.width;
    await drag(page, grip.x + grip.width / 2, 100, grip.x + grip.width / 2 - 80, 100);
    await expect(side).toHaveCSS('width', width + 80 + 'px');
    await page.getByTestId('dock-toggle-right').click();
    await expect(chat(page)).toBeHidden();
    await expect(side).toHaveCSS('width', '26px');

    await page.reload();
    await expect(chat(page)).toHaveAttribute('data-panel-dock', 'right');
    await expect(chat(page)).toBeHidden();
    await page.getByTestId('dock-toggle-right').click();
    await whenAppReady(page);
    await expect(side).toHaveCSS('width', width + 80 + 'px');
  });

  test('docks a group as one panel and resizes it against another panel', async ({ page }) => {
    await page
      .getByTestId('ui-panel')
      .filter({ has: page.locator('peer-menu') })
      .getByTestId('panel-close')
      .dispatchEvent('click');
    await openPanel(page, 'テーブル設定');
    await closeFabMenu(page);

    const settings = page.getByTestId('ui-panel').filter({ has: page.locator('game-table-setting') });
    const source = (await settings.getByTestId('panel-titlebar').boundingBox())!;
    const target = (await chat(page).getByTestId('panel-titlebar').boundingBox())!;
    await drag(page, source.x + 25, source.y + 13, target.x + 50, target.y + 13);
    await expect(chat(page).getByRole('tab')).toHaveCount(2);
    await chat(page).getByTestId('panel-undock').click();
    await dockAt(chat(page), 'left');
    await expect(chat(page).getByRole('tab')).toHaveCount(2);

    await openPanel(page, '画像');
    await closeFabMenu(page);
    const files = page.getByTestId('ui-panel').filter({ has: page.locator('file-storage') });
    await dockAt(files, 'left');
    const original = (await chat(page).boundingBox())!;
    const split = (await page.getByTestId('dock-split-left').boundingBox())!;
    await drag(page, split.x + 100, split.y + split.height / 2, split.x + 100, split.y + split.height / 2 + 55);
    await expect(chat(page)).toHaveCSS('height', original.height + 55 + 'px');
    await expect(board(page)).toHaveCSS('left', '420px');
  });

  test('can pick a piece on the table after moving the dock to the left', async ({ page }) => {
    await chat(page).getByTestId('panel-undock').click();
    await dockAt(chat(page), 'left');
    await closeFabMenu(page);
    const piece = page.locator('game-character').first();
    const at = await spotOnPiece(piece);
    const table = (await board(page).boundingBox())!;
    expect(at.x).toBeGreaterThan(table.x);
    expect(at.x).toBeLessThan(table.x + table.width);
    await page.mouse.click(at.x, at.y, { button: 'right' });
    await expect(page.locator('context-menu').getByText('詳細を表示', { exact: true })).toBeVisible();
  });

  test('opens docked chat in a separate window and restores its dock when it closes', async ({ page }) => {
    const popup = page.waitForEvent('popup');
    await chat(page).getByTestId('panel-control-open_in_new').click();
    const window = await popup;
    await expect(window.locator('chat-window')).toBeVisible();
    await expect(page.getByTestId('panel-dock-right')).toHaveCount(0);
    await window.close();
    await expect(chat(page)).toHaveAttribute('data-panel-dock', 'right');
  });

  test('pins the character roster to the upper left of the table area', async ({ page }) => {
    await page.evaluate(() => {
      const widgets = JSON.parse(localStorage.getItem('ui-widgets') ?? '{}');
      localStorage.setItem('ui-widgets', JSON.stringify({ ...widgets, roster: true }));
      // A place saved before the roster was pinned is no longer used.
      localStorage.setItem('ui-widget-layout', JSON.stringify({ roster: { left: innerWidth - 248, top: 140 } }));
    });
    await page.reload();
    await whenAppReady(page);

    const roster = page.getByTestId('character-roster');
    await expect(roster).toBeVisible();
    await expect(roster).toHaveCSS('top', '76px');
    await chat(page).getByTestId('panel-undock').click();
    await dockAt(chat(page), 'left');
    const { x } = (await board(page).boundingBox())!;
    expect(x).toBeGreaterThan(0);
    await expect(roster).toHaveCSS('left', `${x + 134}px`);
    const box = (await roster.boundingBox())!;

    const header = roster.locator('header');
    const start = (await header.boundingBox())!;
    await page.mouse.move(start.x + 40, start.y + start.height / 2);
    await page.mouse.down();
    await page.mouse.move(start.x + 400, start.y + 300, { steps: 5 });
    await page.mouse.up();
    await expect.poll(() => roster.boundingBox()).toMatchObject({ x: box.x, y: box.y });
  });

  test('uses the floating panel on a narrow screen and restores the dock on returning', async ({ page }) => {
    await page.setViewportSize({ width: 600, height: 800 });
    await expect(chat(page)).not.toHaveAttribute('data-panel-dock');
    await expect(page.getByTestId('panel-dock-right')).toHaveCount(0);
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(chat(page)).toHaveAttribute('data-panel-dock', 'right');
  });
});
