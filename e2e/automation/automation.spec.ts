import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { BrowserContext, expect, Page, test } from '@playwright/test';

import type { BrowserAutomationApi } from '../../src/app/application/automation/automation-contract';
import { BRIDGE, buildBridgeIfStale } from '../ai-bridge';
import { closePanels, openFabMenu, openPanel, openSeatDisplay, whenAppReady } from '../helpers';

async function invoke(page: Page, command: string, args = {}, requestId: string = crypto.randomUUID()) {
  return page.evaluate(
    async ({ command, args, requestId }) => {
      const api = (window as unknown as { udonariumAxeAutomation: BrowserAutomationApi }).udonariumAxeAutomation;
      const { sessionId } = await api.health();
      return api.invoke({ sessionId, requestId, command, arguments: args });
    },
    { command, args, requestId }
  );
}
async function ready(page: Page, seat: string, search = '') {
  await page.goto(`/?automation=1&seat=${seat}${search}`);
  await expect(page.locator('textarea.chat-input')).toBeVisible({ timeout: 20000 });
  await page.evaluate((role) => window.__automationTest.prepare(role), seat === 'a' ? 'gm' : 'pl');
  await page.getByTestId('automation-enable').click();
  await expect.poll(() => page.evaluate(() => window.udonariumAxeAutomation?.health())).toMatchObject({ ready: true });
}

test.describe('the shared room mode', () => {
  test.use({ locale: 'ja-JP' });

  async function prepareRoomSeats(context: BrowserContext) {
    const gm = await context.newPage();
    const player = await context.newPage();
    for (const [page, seat, role] of [
      [gm, 'a', 'gm'],
      [player, 'b', 'pl'],
    ] as const) {
      await page.goto('/?seat=' + seat);
      await whenAppReady(page);
      await page.evaluate((role) => window.__automationTest.prepare(role), role);
      await closePanels(page);
    }

    return { gm, player };
  }

  test('the GM room mode reaches a separate player screen on enable and disable', async ({ context }) => {
    const { gm, player } = await prepareRoomSeats(context);
    await openFabMenu(player);
    await expect(player.getByTestId('fab-entry-roomSettings')).toBeVisible();
    await openSeatDisplay(player);
    const view = player.getByTestId('seat-view');
    await expect(view).toHaveAttribute('data-label', '視点: 自動（3D）');

    await openPanel(gm, '部屋設定');
    await gm.getByTestId('room-settings-tab-ui').click();
    await gm.getByTestId('room-settings-ui-tab-shared').click();
    const mode = gm.getByTestId('ccfolia-mode');
    await mode.check();
    await expect(player.getByTestId('fab-entry-roomSettings')).toHaveCount(0);
    await expect(view).toHaveAttribute('data-label', '視点: 自動（2D）');

    await mode.uncheck();
    await expect(player.getByTestId('fab-entry-roomSettings')).toBeVisible();
    await expect(view).toHaveAttribute('data-label', '視点: 自動（3D）');
  });

  test('MCP room mode and table recommendations reach the player camera', async ({ context }, info) => {
    buildBridgeIfStale();
    const port = 47820 + info.parallelIndex;
    const { gm, player } = await prepareRoomSeats(context);

    const client = new Client({ name: 'e2e', version: '1' });
    await client.connect(
      new StdioClientTransport({
        command: 'node',
        args: [BRIDGE, '--port', String(port), '--allow-origin', new URL(gm.url()).origin],
        stderr: 'ignore',
      })
    );
    try {
      await openFabMenu(gm);
      await gm.getByTestId('fab-ai-link').click();
      const panel = gm.locator('ai-link-panel');
      const portInput = panel.getByTestId('ai-link-port');
      await portInput.fill(String(port));
      await portInput.press('Tab');
      await panel.getByTestId('ai-link-toggle').click();
      await expect(panel.getByTestId('ai-link-state')).toHaveAttribute('data-state', 'connected', { timeout: 15000 });
      await panel.getByTestId('ai-link-scope-write').check();

      const tool = async (name: string, args = {}) => {
        const result = await client.callTool({ name, arguments: args });
        const [first] = result.content as { type: string; text: string }[];
        expect(result.isError, first?.text).toBeFalsy();
        return JSON.parse(first.text);
      };
      const { table } = await tool('view_get');

      await openSeatDisplay(player);
      const view = player.getByTestId('seat-view');
      const camera = () => player.evaluate(() => window.__axeTable.camera());
      await expect(view).toHaveAttribute('data-label', '視点: 自動（3D）');

      expect(await tool('room_mode_set', { ccfoliaMode: true })).toEqual({ enabled: true, active: true });
      await expect(player.getByTestId('fab-entry-roomSettings')).toHaveCount(0);
      await expect(view).toHaveAttribute('data-label', '視点: 自動（2D）');
      await expect.poll(camera).toMatchObject({ rotateX: 0, rotateY: 0, rotateZ: 0 });

      await tool('table_view', { identifier: table.identifier, flat: false });
      await expect(view).toHaveAttribute('data-label', '視点: 自動（3D）');
      await expect.poll(async () => (await camera())?.rotateX ?? 0).toBeGreaterThan(0);
      await expect(player.getByTestId('fab-entry-roomSettings')).toHaveCount(0);

      await tool('table_view', { identifier: table.identifier, flat: true });
      await expect(view).toHaveAttribute('data-label', '視点: 自動（2D）');
      await expect.poll(camera).toMatchObject({ rotateX: 0, rotateY: 0, rotateZ: 0 });

      expect(await tool('room_mode_set', { ccfoliaMode: false })).toEqual({ enabled: false, active: false });
      await expect(player.getByTestId('fab-entry-roomSettings')).toBeVisible();
    } finally {
      await client.close();
    }
  });
});

test('a GM with the ownership limit off can conceal and reveal a player’s piece', async ({ context }) => {
  const gm = await context.newPage();
  const player = await context.newPage();
  await ready(gm, 'a');
  await ready(player, 'b');
  const { pieceId } = await player.evaluate(() => window.__automationTest.seed());
  const position = () => gm.evaluate((id) => window.__automationTest.position(id), pieceId);
  await expect.poll(position).toMatchObject({ name: 'table' });
  await gm.getByTestId('automation-scope-create_piece').check();
  const args = { identifiers: [pieceId] };
  expect(await invoke(gm, 'piece_conceal', args)).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  await gm.getByTestId('automation-owned-only').uncheck();
  expect(await invoke(gm, 'piece_conceal', args)).toMatchObject({ ok: true });
  await expect.poll(position).toMatchObject({ name: 'concealed' });
  expect(await invoke(gm, 'piece_reveal', args)).toMatchObject({ ok: true });
  await expect.poll(position).toMatchObject({ name: 'table' });
});

test.describe('room ZIP persistence', () => {
  test.use({ locale: 'ja-JP' });

  test('MCP loads both save_room ZIP variants as templates and scenario files', async ({ context, browser }, info) => {
    test.slow();
    buildBridgeIfStale();
    const gm = await context.newPage();
    await ready(gm, 'a', '&samples=0');
    const { images, bgm } = await gm.evaluate(() => window.__automationTest.seedArchive());
    const root = await mkdtemp(path.join(os.tmpdir(), 'axe-room-e2e-'));
    const restored = await browser.newContext({ locale: 'ja-JP' });
    const client = new Client({ name: 'e2e', version: '1' });
    try {
      const templates = path.join(root, 'templates');
      await mkdir(templates);
      const port = 47830 + info.parallelIndex;
      await client.connect(
        new StdioClientTransport({
          command: 'node',
          args: [BRIDGE, '--port', String(port), '--allow-origin', new URL(gm.url()).origin, '--files-dir', root],
          env: { UDONARIUM_TEMPLATE_DIR: templates, UDONARIUM_SCENARIO_DIR: root, UDONARIUM_AUDIO_DIR: templates },
          stderr: 'ignore',
        })
      );
      await closePanels(gm);
      await openFabMenu(gm);
      await gm.getByTestId('menu-sheet-favorites').getByTestId('fab-ai-link').click();
      const panel = gm.locator('ai-link-panel');
      const portInput = panel.getByTestId('ai-link-port');
      await portInput.fill(String(port));
      await portInput.press('Tab');
      await panel.getByTestId('ai-link-toggle').click();
      await expect(panel.getByTestId('ai-link-state')).toHaveAttribute('data-state', 'connected', { timeout: 15000 });
      await panel.getByTestId('ai-link-scope-write').check();

      const tool = async (name: string, args: Record<string, unknown>) => {
        const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 90_000 });
        const [first] = result.content as { type: string; text: string }[];
        expect(result.isError, first?.text).toBeFalsy();
        return JSON.parse(first.text);
      };

      const archives = [
        { template: 'session', scenarioPath: 'templates/session.zip', everything: false },
        { template: 'complete', scenarioPath: 'templates/complete.zip', everything: true },
      ];
      for (const { scenarioPath, everything } of archives) {
        const file = path.join(root, scenarioPath);
        const { saved } = await tool('save_room', { path: scenarioPath, ...(everything ? { everything } : {}) });
        expect(saved.path).toBe(file);
        expect(saved.bytes).toBeGreaterThan(20 * 1024 * 1024);
        expect((await stat(file)).size).toBe(saved.bytes);
      }
      for (const { template, scenarioPath, everything } of archives) {
        for (const source of [{ template }, { scenarioPath }]) {
          const loaded = await tool('room_template_load', source);
          expect(loaded.tables).toEqual(expect.arrayContaining([expect.objectContaining({ bgm })]));
          expect(loaded.pieces).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'Archive piece 0' })]));
          const warnings = JSON.stringify(loaded.sourceWarnings ?? []);
          expect(warnings).not.toMatch(/Picture .*left out/);
          const missing = 'No sound file for ' + bgm;
          if (everything) expect(warnings).not.toContain(missing);
          else expect(warnings).toContain(missing);
        }
      }

      const page = await restored.newPage();
      await page.goto(new URL('/?seat=restored&samples=0', gm.url()).href);
      await whenAppReady(page);
      await page.evaluate(() => window.__automationTest.prepare('gm'));
      await closePanels(page);
      page.once('dialog', (dialog) => dialog.accept());
      await page.getByTestId('fab-zip-input').setInputFiles(path.join(templates, 'complete.zip'));
      await expect
        .poll(() => page.evaluate(() => window.__automationTest.pieceNamed('Archive piece 0')), { timeout: 20_000 })
        .toMatchObject({
          owner: '',
          place: 'concealed',
        });
      await expect.poll(() => page.evaluate((id) => window.__automationTest.imageState(id), images[0])).toBe(2);
      await expect.poll(() => page.evaluate((id) => window.__automationTest.audioState(id), bgm)).toBe(1);
    } finally {
      await client.close();
      await restored.close();
      await rm(root, { recursive: true, force: true });
    }
  });
});

test('two clients receive movement and chat, while the PL facade excludes private content', async ({ context }) => {
  const sender = await context.newPage();
  const receiver = await context.newPage();
  await ready(sender, 'a');
  await ready(receiver, 'b');
  const ids = await sender.evaluate(() => window.__automationTest.seed());
  await sender.evaluate(() => window.__automationTest.snapshot());
  await expect
    .poll(() => receiver.evaluate((id) => window.__automationTest.position(id), ids.pieceId))
    .toMatchObject({ x: 50, y: 50 });
  await sender.getByTestId('automation-scope-move_piece').check();
  await sender.getByTestId('automation-scope-send_chat').check();
  const move = await invoke(sender, 'piece_move', { identifier: ids.pieceId, x: 4, y: 3 }, 'move-once');
  expect(move.ok).toBe(true);
  await expect
    .poll(() => receiver.evaluate((id) => window.__automationTest.position(id), ids.pieceId))
    .toMatchObject({ x: 200, y: 150 });
  expect(await invoke(sender, 'piece_move', { identifier: ids.pieceId, x: 4, y: 3 }, 'move-once')).toEqual(move);
  expect((await invoke(sender, 'chat_send', { tabId: ids.tabId, text: 'Hello from MCP' })).ok).toBe(true);
  await expect
    .poll(() => receiver.evaluate((id) => window.__automationTest.messages(id), ids.tabId))
    .toContain('Hello from MCP');
  const scene = JSON.stringify(await invoke(receiver, 'scene_list'));
  expect(scene).toContain(ids.pieceId);
  expect(scene).not.toContain(ids.hiddenId);
  expect(scene).not.toContain('Private GM piece');
  const chat = JSON.stringify(await invoke(receiver, 'chat_read_recent', { tabId: ids.tabId }));
  expect(chat).toContain('Hello from MCP');
  expect(chat).not.toContain('private roll result');
  expect(chat).not.toContain('private whisper');
});

test('a GM puts monsters out, discloses and clears them, and hears the players through a wait', async ({ context }) => {
  const gm = await context.newPage();
  const player = await context.newPage();
  await ready(gm, 'a');
  await ready(player, 'b');
  const ids = await gm.evaluate(() => window.__automationTest.seed());
  await gm.evaluate(() => window.__automationTest.snapshot());
  await gm.getByTestId('automation-scope-create_piece').check();
  await gm.getByTestId('automation-scope-send_chat').check();
  await player.getByTestId('automation-scope-send_chat').check();
  const sheet = (name: string) => ({
    kind: 'character',
    data: { name, status: [{ label: 'HP', value: '16', max: '16' }] },
  });

  const created = await invoke(gm, 'character_create', {
    pieces: [sheet('ゴブリンA'), sheet('ゴブリンB')],
    x: 6,
    y: 1,
  });
  expect(created.ok).toBe(true);
  const [first] = (created as { data: { pieces: { identifier: string }[] } }).data.pieces;
  const seen = () => invoke(player, 'scene_list').then((result) => JSON.stringify(result));
  // Kept to the game master, the monster's numbers are not for the players to read yet.
  await expect
    .poll(() => player.evaluate((id) => window.__automationTest.position(id), first.identifier))
    .toMatchObject({ x: 300, y: 50 });
  expect(await seen()).not.toContain(first.identifier);
  expect((await invoke(gm, 'piece_disclose', { identifier: first.identifier, disclosure: 'all' })).ok).toBe(true);
  await expect.poll(seen).toContain(first.identifier);

  expect(await invoke(gm, 'chat_wait', { tabIds: [ids.tabId], waitSeconds: 1 })).toMatchObject({
    ok: true,
    data: { timedOut: true },
  });
  const waiting = invoke(gm, 'chat_wait', { tabIds: [ids.tabId], waitSeconds: 20 });
  expect((await invoke(gm, 'chat_send', { tabId: ids.tabId, text: 'GM narration' })).ok).toBe(true);
  expect((await invoke(player, 'chat_send', { tabId: ids.tabId, text: '攻撃します' })).ok).toBe(true);
  expect(await waiting).toMatchObject({ ok: true, data: { messages: [{ text: '攻撃します' }], timedOut: false } });

  expect((await invoke(gm, 'piece_remove', { identifiers: [first.identifier] })).ok).toBe(true);
  await expect.poll(seen).not.toContain(first.identifier);

  // Set out early, out of sight: on the player's side it is in the store, yet nowhere to be found.
  const hidden = await invoke(gm, 'character_create', {
    pieces: [sheet('ドレイク')],
    x: 2,
    y: 2,
    disclosure: 'all',
    concealed: true,
  });
  const [drake] = (hidden as { data: { pieces: { identifier: string }[] } }).data.pieces;
  await expect
    .poll(() => player.evaluate((id) => window.__automationTest.position(id), drake.identifier))
    .toMatchObject({ name: 'concealed', x: 100, y: 100 });
  expect(await seen()).not.toContain(drake.identifier);
  expect(JSON.stringify(await invoke(player, 'scene_list', { place: 'concealed' }))).not.toContain(drake.identifier);
  expect((await invoke(gm, 'piece_reveal', { identifiers: [drake.identifier] })).ok).toBe(true);
  await expect.poll(seen).toContain(drake.identifier);
});

test('a GM sets the room up: a generated dungeon in view, a tab of its own and a handout kept back', async ({
  context,
}) => {
  const gm = await context.newPage();
  const player = await context.newPage();
  await ready(gm, 'a');
  await ready(player, 'b');
  await gm.evaluate(() => window.__automationTest.seed());
  await gm.evaluate(() => window.__automationTest.snapshot());
  await gm.getByTestId('automation-scope-prepare_room').check();
  // Bringing a handout out is done as for any piece, so it needs that grant too.
  await gm.getByTestId('automation-scope-create_piece').check();
  const viewing = (page: Page) =>
    invoke(page, 'session_get').then((result) => (result as { data: { table: { identifier: string } } }).data.table);

  const created = await invoke(gm, 'table_create', {
    kind: 'dungeon',
    atmosphere: 'crypt',
    roomCount: 4,
    seed: 11,
    name: '地下墓地',
  });
  expect(created).toMatchObject({ ok: true, data: { name: '地下墓地', unit: 'grid' } });
  const dungeon = (created as { data: { identifier: string; rooms: { x: number; w: number }[]; width: number } }).data;
  expect(dungeon.rooms.length).toBeGreaterThanOrEqual(3);
  for (const room of dungeon.rooms) expect(room.x + room.w).toBeLessThanOrEqual(dungeon.width);

  expect((await invoke(gm, 'table_select', { identifier: dungeon.identifier })).ok).toBe(true);
  await expect.poll(() => viewing(player).then((table) => table.identifier)).toBe(dungeon.identifier);

  const tab = await invoke(gm, 'chat_tab_create', { name: 'GM', playersRead: false, guestsRead: false });
  const tabId = (tab as { data: { identifier: string } }).data.identifier;
  await expect.poll(() => invoke(gm, 'session_get').then((result) => JSON.stringify(result))).toContain(tabId);
  expect(JSON.stringify(await invoke(player, 'session_get'))).not.toContain(tabId);

  const note = await invoke(gm, 'note_create', { title: '依頼書', text: '墓地の調査', x: 1, y: 1, concealed: true });
  const noteId = (note as { data: { identifier: string } }).data.identifier;
  await expect
    .poll(() => player.evaluate((id) => window.__automationTest.position(id), noteId))
    .toMatchObject({ name: 'concealed' });
  expect((await invoke(gm, 'piece_reveal', { identifiers: [noteId] })).ok).toBe(true);
  await expect
    .poll(() => player.evaluate((id) => window.__automationTest.position(id), noteId))
    .toMatchObject({ name: 'table', x: 50, y: 50 });
});

test('a GM puts out a piece of this tool’s own, wearing a picture the players receive', async ({ context }) => {
  const gm = await context.newPage();
  const player = await context.newPage();
  await ready(gm, 'a');
  await ready(player, 'b');
  await gm.evaluate(() => window.__automationTest.seed());
  await gm.evaluate(() => window.__automationTest.snapshot());
  await gm.getByTestId('automation-scope-create_piece').check();
  // A picture drawn in the browser, identified by its SHA-256 as save data names pictures.
  const png = Buffer.from(
    await gm.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 8;
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#3a6';
      context.fillRect(0, 0, 8, 8);
      return canvas.toDataURL('image/png').split(',')[1];
    }),
    'base64'
  );
  const identifier = createHash('sha256').update(png).digest('hex');
  // Dotted attributes such as location.name are what save data carries; a browser reads them.
  const xml = `<character location.name="graveyard" location.x="0" location.y="0" posZ="0" disclosureMode="all" owner="">
  <data name="character">
    <data name="image"><data type="image" name="imageIdentifier">${identifier}</data></data>
    <data name="common"><data name="name">トロール</data><data name="size">1</data><data name="altitude">0</data></data>
    <data name="detail"><data role="section" name="リソース"><data role="group" name="基本">
      <data fieldType="resource" type="numberResource" currentValue="30" role="field" name="HP">30</data>
    </data></data></data>
  </data>
  <chat-palette dicebot="SwordWorld2.5">2d6+5 【命中力判定】</chat-palette>
</character>`;

  const created = await invoke(gm, 'character_create', {
    pieces: [xml],
    x: 3,
    y: 3,
    disclosure: 'all',
    images: [{ identifier, type: 'image/png', data: png.toString('base64') }],
  });
  expect(created).toMatchObject({ ok: true, data: { pieces: [{ name: 'トロール', x: 150, y: 150 }] } });
  const [troll] = (created as { data: { pieces: { identifier: string }[] } }).data.pieces;
  await expect
    .poll(() => player.evaluate((id) => window.__automationTest.position(id), troll.identifier))
    .toMatchObject({ name: 'table', x: 150, y: 150 });
  expect(await gm.evaluate((id) => window.__automationTest.imageState(id), identifier)).toBeGreaterThanOrEqual(2);
  await expect
    .poll(() => player.evaluate((id) => window.__automationTest.imageState(id), identifier))
    .toBeGreaterThanOrEqual(2);
  expect(JSON.stringify(await invoke(player, 'scene_list'))).toContain('トロール');
});

test('a GM builds a battlefield from a room template, with its range, cut-in and music', async ({ context }) => {
  const gm = await context.newPage();
  const player = await context.newPage();
  await ready(gm, 'a');
  await ready(player, 'b');
  await gm.evaluate(() => window.__automationTest.seed());
  await gm.evaluate(() => window.__automationTest.snapshot());
  await gm.getByTestId('automation-scope-prepare_room').check();
  // The template supplies the music under the identifier its table names.
  const music = Buffer.from('ID3 template battle music');
  const bgm = createHash('sha256').update(music).digest('hex');
  const room =
    '<room>' +
    `<game-table name="上級戦闘" width="50" height="11" gridSize="50" bgm="${bgm}" cutInIdentifiers="e2e-cut-in"></game-table>` +
    '<game-table name="シナリオ前" width="20" height="15" gridSize="50"></game-table>' +
    '<range location.name="common" location.x="1525" location.y="275" posZ="0"></range>' +
    '<cut-in name="戦闘開始" identifier="e2e-cut-in"></cut-in>' +
    '</room>';

  const loaded = await invoke(gm, 'room_template_load', {
    room,
    tables: ['上級戦闘'],
    config: '<config _defaultDiceBot="SwordWorld2.5" _turnOrderMode="faction" automationOwnedOnly="false"></config>',
    audios: [{ identifier: bgm, type: 'audio/mpeg', name: 'battle.mp3', data: music.toString('base64') }],
  });
  expect(loaded).toMatchObject({
    ok: true,
    data: {
      tables: [{ name: '上級戦闘', bgm, cutIns: ['e2e-cut-in'] }],
      cutIns: [{ name: '戦闘開始' }],
      missingAudio: [],
    },
  });
  const battle = (loaded as { data: { tables: { identifier: string }[] } }).data.tables[0];
  await expect
    .poll(() => invoke(player, 'table_list').then((result) => JSON.stringify(result)))
    .toContain(battle.identifier);
  expect(JSON.stringify(await invoke(player, 'table_list'))).not.toContain('シナリオ前');
  await expect
    .poll(() => player.evaluate(() => window.__automationTest.ranges()))
    .toEqual([expect.objectContaining({ name: 'common', x: 1525, y: 275 })]);
  await expect
    .poll(() => player.evaluate((id) => window.__automationTest.audioState(id), bgm))
    .toBeGreaterThanOrEqual(1);
  // The template's rules come with it; how far automation reaches stays as the master set it.
  expect(await gm.evaluate(() => window.__automationTest.ownedOnly())).toBe(true);

  // The template keeps its range in the shared inventory; the GM brings it out where the melee is.
  const listed = await invoke(gm, 'range_list');
  const [melee] = (listed as { data: { ranges: { identifier: string; place: string }[] } }).data.ranges;
  expect(melee.place).toBe('common');
  expect((await invoke(gm, 'range_set', { identifier: melee.identifier, x: 10, y: 5, place: 'table' })).ok).toBe(true);
  await expect
    .poll(() => player.evaluate(() => window.__automationTest.ranges()))
    .toEqual([expect.objectContaining({ name: 'table', x: 525, y: 275 })]);

  expect((await invoke(gm, 'bgm_play', { identifier: bgm })).ok).toBe(true);
  expect((await invoke(gm, 'bgm_play', { stop: true })).ok).toBe(true);
});

test('a GM runs exploration on the board: player moves, a door, the fog, a pointed view and headings', async ({
  context,
}) => {
  const gm = await context.newPage();
  const player = await context.newPage();
  await ready(gm, 'a');
  await ready(player, 'b');
  const { pieceId, tabId } = await gm.evaluate(() => window.__automationTest.seed());
  const doorId = await gm.evaluate(() => window.__automationTest.door());
  await gm.evaluate(() => window.__automationTest.fog());
  await gm.evaluate(() => window.__automationTest.snapshot());
  await gm.getByTestId('automation-scope-move_piece').check();
  await gm.getByTestId('automation-scope-prepare_room').check();
  await gm.getByTestId('automation-scope-send_chat').check();
  // The shared piece is made the player's to move, so the GM watches it.
  await expect.poll(() => player.evaluate((id) => window.__automationTest.position(id), pieceId)).toBeTruthy();
  await player.evaluate((id) => window.__automationTest.own(id), pieceId);

  const first = await invoke(gm, 'chat_wait', { pieces: true, waitSeconds: 2 });
  expect(first).toMatchObject({ ok: true, data: { timedOut: true } });
  const waiting = invoke(gm, 'chat_wait', { pieces: true, waitSeconds: 20 });
  await player.evaluate((id) => window.__automationTest.move(id, 200, 150), pieceId);
  expect(await waiting).toMatchObject({ ok: true, data: { moves: [{ identifier: pieceId, x: 4, y: 3 }] } });

  expect(await invoke(gm, 'door_press', { x: 5, y: 2 })).toMatchObject({
    ok: true,
    data: { identifier: doorId, open: true, swung: true },
  });
  await expect.poll(() => player.evaluate((id) => window.__automationTest.doorOpen(id), doorId)).toBe(true);

  expect(await invoke(gm, 'fog_reveal', { x: 5, y: 2, w: 3, h: 3 })).toMatchObject({ ok: true, data: { fog: true } });
  await expect.poll(() => player.evaluate(() => window.__automationTest.explored(6, 3))).toBe(true);

  expect((await invoke(gm, 'view_focus', { x: 6, y: 3 })).ok).toBe(true);
  await expect.poll(() => player.evaluate(() => window.__automationTest.focuses().length)).toBe(1);

  expect((await invoke(gm, 'chat_send', { tabId, text: '地下墓地の入口', style: 'location' })).ok).toBe(true);
  await expect.poll(() => player.evaluate((id) => window.__automationTest.kinds(id), tabId)).toContain('location');
});

test('a browser started with the gm preset is the game master with every grant, until a person stops it', async ({
  page,
}) => {
  await page.goto('/?automation=1&automationPreset=gm&seat=a');
  await expect(page.locator('textarea.chat-input')).toBeVisible({ timeout: 20000 });
  await page.evaluate(() => window.__automationTest.seed());

  await expect
    .poll(() => page.evaluate(() => window.udonariumAxeAutomation?.health()), { timeout: 10000 })
    .toMatchObject({ ready: true });
  const session = (await invoke(page, 'session_get')) as { data: { role: string; scopes: string[] } };
  expect(session.data.role).toBe('gm');
  expect(session.data.scopes).toEqual(
    expect.arrayContaining(['create_piece', 'prepare_room', 'move_piece', 'edit_resource'])
  );

  await page.getByTestId('automation-stop').click();
  await page.waitForTimeout(2500);
  expect(await page.evaluate(() => window.udonariumAxeAutomation === undefined)).toBe(true);
});

test('stop and reload remove the API and discard write grants and old session IDs', async ({ page }) => {
  await ready(page, 'a');
  const old = await page.evaluate(() => window.udonariumAxeAutomation!.health());
  await page.getByTestId('automation-scope-move_piece').check();
  await page.getByTestId('automation-stop').click();
  await expect.poll(() => page.evaluate(() => !!window.udonariumAxeAutomation)).toBe(false);
  await page.getByTestId('automation-enable').click();
  await expect(page.getByTestId('automation-scope-move_piece')).not.toBeChecked();
  await expect.poll(() => page.evaluate(() => window.udonariumAxeAutomation?.health())).toMatchObject({ ready: true });
  expect(
    await page.evaluate(
      (sessionId) =>
        window.udonariumAxeAutomation!.invoke({ sessionId, requestId: 'old', command: 'session_get', arguments: {} }),
      old.sessionId
    )
  ).toMatchObject({ ok: false, error: { code: 'NOT_READY' } });
  await page.reload();
  await expect(page.getByTestId('automation-enable')).toBeVisible();
  expect(await page.evaluate(() => !!window.udonariumAxeAutomation)).toBe(false);
});

test('ordinary startup publishes neither the control UI nor the API', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('textarea.chat-input')).toBeVisible({ timeout: 20000 });
  await expect(page.getByTestId('automation-control')).toHaveCount(0);
  expect(await page.evaluate(() => !!window.udonariumAxeAutomation)).toBe(false);
});
