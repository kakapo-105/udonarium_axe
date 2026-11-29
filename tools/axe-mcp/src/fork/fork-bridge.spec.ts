import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { AGENT_TOOLS } from '@axe/core/agent/agent-tools';
import { FORK_BRIDGE_TOOL_NAME } from '@axe/core/agent/fork-agent-tools';
import { ROOM_ARCHIVE_CHUNK_BYTES } from '@axe/core/agent/room-archive-transfer';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

import { ForkBridge, type TabCall, type TabOutcome, withForkBridgeTools } from './fork-bridge';
import { FORK_BRIDGE_TOOLS } from './fork-bridge-tools';

/** What a tool answered, read back from its JSON text. */
function answerOf(result: CallToolResult): Record<string, unknown> {
  const [first] = result.content as { type: string; text: string }[];
  expect(result.isError, first?.text).toBeFalsy();
  return JSON.parse(first.text) as Record<string, unknown>;
}

function textOf(result: CallToolResult): string {
  return (result.content as { type: string; text: string }[])[0].text;
}

describe('ForkBridge', () => {
  let root: string;
  let calls: { tool: string; command: string; args: Record<string, unknown>; timeout: number }[];
  let answerWith: (command: string, args: Record<string, unknown>) => TabOutcome;
  let slept: number[];
  let bridge: ForkBridge;
  const tab: TabCall = async (tool, input, timeout) => {
    const command = String(input['command']);
    const args = JSON.parse(String(input['payload'])) as Record<string, unknown>;
    calls.push({ tool, command, args, timeout });
    return answerWith(command, args);
  };

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'fork-bridge-'));
    for (const folder of ['audio', 'images', 'scenarios', 'templates']) await mkdir(path.join(root, folder));
    await writeFile(path.join(root, 'audio', 'battle.mp3'), Buffer.from('not really music'));
    await writeFile(path.join(root, 'images', 'tavern.png'), Buffer.from('not really a picture'));
    await writeFile(
      path.join(root, 'scenarios', 'lines.json'),
      JSON.stringify({ opening: [{ text: '港町へようこそ', style: 'scene' }, { text: '潮の香りがする' }] })
    );
    calls = [];
    slept = [];
    answerWith = (command) => ({ ok: true, value: { done: command } });
    bridge = new ForkBridge({
      templates: {
        templates: path.join(root, 'templates'),
        audio: [path.join(root, 'audio')],
        images: path.join(root, 'images'),
        scenarios: path.join(root, 'scenarios'),
      },
      sleep: async (ms) => {
        slept.push(ms);
      },
    });
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('offers its tools in place of the one the tab keeps for it', () => {
    const names = withForkBridgeTools(AGENT_TOOLS).map((tool) => tool.name);
    expect(names).not.toContain(FORK_BRIDGE_TOOL_NAME);
    for (const tool of FORK_BRIDGE_TOOLS) expect(names).toContain(tool.name);
    expect(new Set(names).size).toBe(names.length);
    for (const tool of FORK_BRIDGE_TOOLS) {
      expect(Object.keys(tool.inputSchema['properties'] as object)).not.toContain('sessionId');
    }
  });

  describe('room_save', () => {
    function sendArchive(bytes: Buffer) {
      answerWith = (command, args) => {
        if (command === 'room_save') return { ok: true, value: { id: 'archive', bytes: bytes.length } };
        const offset = Number(args['offset']);
        return {
          ok: true,
          value: { data: bytes.subarray(offset, offset + ROOM_ARCHIVE_CHUNK_BYTES).toString('base64') },
        };
      };
    }

    it('writes all chunks and only replaces the template ZIP with explicit permission', async () => {
      const bytes = Buffer.alloc(ROOM_ARCHIVE_CHUNK_BYTES + 17, 42);
      sendArchive(bytes);
      const args = { template: 'session' };
      const file = path.join(root, 'templates', 'session.zip');
      expect(answerOf(await bridge.call('room_save', args, tab))).toEqual({
        path: 'session.zip',
        bytes: bytes.length,
        overwritten: false,
      });
      expect(calls.map(({ args }) => args['offset'])).toEqual([undefined, 0, ROOM_ARCHIVE_CHUNK_BYTES]);
      expect((await readFile(file)).equals(bytes)).toBe(true);

      sendArchive(Buffer.from('second'));
      expect(textOf(await bridge.call('room_save', args, tab))).toContain('overwrite: true');
      expect(calls).toHaveLength(3);
      expect((await readFile(file)).equals(bytes)).toBe(true);
      expect(answerOf(await bridge.call('room_save', { ...args, overwrite: true }, tab))).toEqual({
        path: 'session.zip',
        bytes: 6,
        overwritten: true,
      });
      expect(await readFile(file, 'utf8')).toBe('second');
    });

    it('writes a nested ZIP under the scenario root', async () => {
      await mkdir(path.join(root, 'scenarios', 'campaign'));
      sendArchive(Buffer.from('archive bytes'));
      expect(answerOf(await bridge.call('room_save', { scenarioPath: 'campaign\\room.zip' }, tab))).toEqual({
        path: 'campaign/room.zip',
        bytes: 13,
        overwritten: false,
      });
      expect(await readFile(path.join(root, 'scenarios', 'campaign', 'room.zip'), 'utf8')).toBe('archive bytes');
    });

    it.each([
      {},
      { template: 'name', scenarioPath: 'name.zip' },
      { template: '../room' },
      { template: 'room.zip' },
      { scenarioPath: '../room.zip' },
      { scenarioPath: '/room.zip' },
      { scenarioPath: 'C:room.zip' },
      { scenarioPath: 'C:/room.zip' },
      { scenarioPath: 'folder/../room.zip' },
      { scenarioPath: 'room.xml' },
      { scenarioPath: 'room.zip:alternate.zip' },
      { scenarioPath: 'missing/room.zip' },
    ])('refuses invalid or missing destinations before asking the tab: %j', async (args) => {
      expect((await bridge.call('room_save', args, tab)).isError).toBe(true);
      expect(calls).toHaveLength(0);
    });

    it('refuses directory and file links for scenario saves and loads', async () => {
      const outside = path.join(root, 'audio');
      const scenarios = path.join(root, 'scenarios');
      // Junctions can be created by an unprivileged Windows user.
      await symlink(outside, path.join(scenarios, 'linked'), 'junction');
      await symlink(outside, path.join(scenarios, 'linked.zip'), 'junction');
      for (const scenarioPath of ['linked/room.zip', 'linked.zip']) {
        expect((await bridge.call('room_save', { scenarioPath, overwrite: true }, tab)).isError).toBe(true);
        expect((await bridge.call('room_template_load', { scenarioPath }, tab)).isError).toBe(true);
      }
      expect(calls).toHaveLength(0);
    });

    it('reports which environment variable is missing', async () => {
      const unconfigured = new ForkBridge();
      expect(textOf(await unconfigured.call('room_save', { template: 'room' }, tab))).toContain(
        'UDONARIUM_TEMPLATE_DIR'
      );
      expect(textOf(await unconfigured.call('room_save', { scenarioPath: 'room.zip' }, tab))).toContain(
        'UDONARIUM_SCENARIO_DIR'
      );
      expect(textOf(await unconfigured.call('room_template_load', { scenarioPath: 'room.zip' }, tab))).toContain(
        'UDONARIUM_SCENARIO_DIR'
      );
      expect(calls).toHaveLength(0);
    });

    it('does not write a ZIP when the tab refuses a non-GM', async () => {
      answerWith = () => ({ ok: false, error: { code: 'not_allowed', message: 'Game master only.' } });
      expect(textOf(await bridge.call('room_save', { template: 'room' }, tab))).toContain('not_allowed');
      expect(await readdir(path.join(root, 'templates'))).toEqual([]);
    });

    it('keeps the previous save and removes staging files if the transfer fails', async () => {
      const folder = path.join(root, 'templates');
      const file = path.join(folder, 'room.zip');
      await writeFile(file, 'previous');
      answerWith = (command) =>
        command === 'room_save'
          ? { ok: true, value: { id: 'archive', bytes: 10 } }
          : { ok: false, error: { code: 'not_connected', message: 'Disconnected.' } };
      expect(textOf(await bridge.call('room_save', { template: 'room', overwrite: true }, tab))).toContain(
        'not_connected'
      );
      expect(await readFile(file, 'utf8')).toBe('previous');
      expect(await readdir(folder)).toEqual(['room.zip']);
    });
  });

  it('lists the four image tools once and prepares a local picture for placement', async () => {
    const names = withForkBridgeTools(AGENT_TOOLS).map((tool) => tool.name);
    expect(names.filter((name) => name.startsWith('image_')).sort()).toEqual([
      'image_list',
      'image_place',
      'image_remove',
      'image_set',
    ]);
    const result = await bridge.call('image_place', { imageFile: 'tavern.png', x: -1, y: 2 }, tab);
    expect(answerOf(result)).toEqual({ done: 'image_place' });
    const identifier = createHash('sha256').update('not really a picture').digest('hex');
    expect(calls[0]).toMatchObject({
      command: 'image_place',
      args: { image: identifier, name: 'tavern.png', images: [{ identifier, type: 'image/png' }], x: -1, y: 2 },
    });
    expect(calls[0].args).not.toHaveProperty('imageFile');
    expect(
      (await bridge.call('image_place', { imageFile: 'tavern.png', image: identifier, x: 0, y: 0 }, tab)).isError
    ).toBe(true);
  });

  it('distinguishes a picture board default from an explicit 3D recommendation', async () => {
    const board = { kind: 'board', name: 'Tavern', backgroundFile: 'tavern.png' };
    expect(answerOf(await bridge.call('table_create', board, tab))).toEqual({ done: 'table_create' });
    expect(calls[0].args).toMatchObject({ defaultFlat: true });
    expect(calls[0].args).not.toHaveProperty('flat');

    expect(answerOf(await bridge.call('table_create', { ...board, flat: false }, tab))).toEqual({
      done: 'table_create',
    });
    expect(calls[1].args).toMatchObject({ flat: false });
    expect(calls[1].args).not.toHaveProperty('defaultFlat');
  });

  it('reads the music and the picture a novel scene names, and hands the tab them by their hashes', async () => {
    const result = await bridge.call(
      'vn_stage',
      { open: true, bgmFile: 'battle.mp3', backgroundFile: 'tavern.png' },
      tab
    );
    expect(answerOf(result)).toEqual({ done: 'vn_stage' });
    const [{ tool, command, args, timeout }] = calls;
    expect(tool).toBe(FORK_BRIDGE_TOOL_NAME);
    expect(command).toBe('vn_stage');
    const music = createHash('sha256').update('not really music').digest('hex');
    const picture = createHash('sha256').update('not really a picture').digest('hex');
    expect(args).toMatchObject({ open: true, bgm: music, background: picture });
    expect(args).not.toHaveProperty('bgmFile');
    expect((args['audios'] as { identifier: string }[])[0].identifier).toBe(music);
    expect((args['images'] as { identifier: string; data: string }[])[0]).toMatchObject({
      identifier: picture,
      data: Buffer.from('not really a picture').toString('base64'),
    });
    expect(timeout).toBeGreaterThan(60_000);
  });

  it('says prepared lines one at a time, waiting for each to be read', async () => {
    const result = answerOf(
      await bridge.call('chat_send', { tabId: 'MainTab', linesFile: 'lines.json', linesKey: 'opening' }, tab)
    );
    expect(calls.map((call) => call.args)).toEqual([
      { tabId: 'MainTab', text: '港町へようこそ', style: 'scene' },
      { tabId: 'MainTab', text: '潮の香りがする' },
    ]);
    expect(slept).toHaveLength(1);
    expect(slept[0]).toBeGreaterThan(2000);
    expect(result['sent']).toHaveLength(2);
  });

  it('stops at the first line the tab refuses, and says which', async () => {
    answerWith = (_, args) =>
      args['text'] === '二行目'
        ? { ok: false, error: { code: 'not_allowed', message: 'no' } }
        : { ok: true, value: {} };
    const result = answerOf(
      await bridge.call(
        'chat_send',
        { tabId: 'MainTab', lines: [{ text: '一行目' }, { text: '二行目' }, { text: '三行目' }] },
        tab
      )
    );
    expect(result).toMatchObject({ sent: [{}], failed: { index: 1, error: { code: 'not_allowed' } } });
    expect(calls).toHaveLength(2);
  });

  it('lists the files of this machine without asking the tab', async () => {
    const listed = answerOf(await bridge.call('room_template_list', {}, tab));
    expect(listed['sounds']).toMatchObject([{ file: 'battle.mp3' }]);
    expect(listed['images']).toMatchObject([{ file: 'tavern.png' }]);
    expect(calls).toHaveLength(0);
  });

  it('refuses a file that is not there, and an input that does not fit, before reaching the tab', async () => {
    expect(textOf(await bridge.call('bgm_play', { file: 'missing.mp3' }, tab))).toMatch(/^NOT_FOUND:/);
    expect(textOf(await bridge.call('vn_stage', { open: 'yes' }, tab))).toMatch(/^invalid_input:.*open/);
    expect(textOf(await bridge.call('character_create', { x: 1, y: 1, pieces: 3 }, tab))).toMatch(/^invalid_input:/);
    expect(calls).toHaveLength(0);
  });

  it('hands sheets given inline straight on, as text or as objects', async () => {
    answerOf(await bridge.call('character_create', { x: 1, y: 1, pieces: ['<character/>'] }, tab));
    answerOf(await bridge.call('character_create', { x: 1, y: 1, pieces: [{ name: 'ゴブリン' }] }, tab));
    expect(calls.map((call) => call.args['pieces'])).toEqual([['<character/>'], [{ name: 'ゴブリン' }]]);
  });

  it('offers multipart creation and forwards the ordered sheets with the concealment option', async () => {
    const args = { x: 1, y: 1, pieces: [{ name: 'Body' }, { name: 'Wing' }], asParts: true, concealed: true };
    answerOf(await bridge.call('character_create', args, tab));
    expect(calls[0]).toMatchObject({ command: 'character_create', args });
    expect(textOf(await bridge.call('character_create', { ...args, asParts: 'yes' }, tab))).toMatch(/^invalid_input:/);
    expect(calls).toHaveLength(1);
  });

  it('forwards split source groups only when requested, alongside the picture override and placement options', async () => {
    const sourceUrl = 'https://rules.test/api/udonarium?name=Dragon&parts=1&count=2';
    const pieces = ['<character/>', '<character/>', '<character/>', '<character/>'];
    const groups = [
      { body: 0, parts: [1] },
      { body: 2, parts: [3] },
    ];
    let split = true;
    const fetchText = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: JSON.stringify({ pieces, groups, split, warnings: ['example warning'] }),
    }));
    bridge = new ForkBridge({
      templates: { images: path.join(root, 'images'), audio: [] },
      pieceSources: ['https://rules.test'],
      fetchText,
    });
    const args = { x: 2, y: 3, concealed: true, disclosure: 'gm', sourceUrl, imageFile: 'tavern.png' };
    const result = answerOf(await bridge.call('character_create', { ...args, asParts: true }, tab));
    expect(fetchText).toHaveBeenCalledWith(new URL(sourceUrl));
    const image = createHash('sha256').update('not really a picture').digest('hex');
    expect(calls[0]).toMatchObject({
      command: 'character_create',
      args: { pieces, groups, image, asParts: true, concealed: true, disclosure: 'gm', x: 2, y: 3 },
    });
    expect(result.sourceWarnings).toEqual(['example warning']);
    answerOf(await bridge.call('character_create', args, tab));
    expect(calls[1].args).not.toHaveProperty('groups');
    split = false;
    answerOf(await bridge.call('character_create', { ...args, asParts: true }, tab));
    expect(calls[2].args).not.toHaveProperty('groups');
  });

  it('forwards an attachment, a null body or an omitted body, and refuses a non-string body id', async () => {
    for (const args of [
      { identifier: 'wing', bodyIdentifier: 'dragon' },
      { identifier: 'wing', bodyIdentifier: null },
      { identifier: 'wing' },
    ]) {
      answerOf(await bridge.call('piece_part_set', args, tab));
      expect(calls.at(-1)).toMatchObject({ command: 'piece_part_set', args });
    }
    expect(textOf(await bridge.call('piece_part_set', { identifier: 'wing', bodyIdentifier: 42 }, tab))).toMatch(
      /^invalid_input:/
    );
    expect(calls).toHaveLength(3);
  });

  it('tells a refusal of the tab as the link tells its own', async () => {
    answerWith = () => ({ ok: false, error: { code: 'not_allowed', message: "Only the game master's seat." } });
    const result = await bridge.call('self_set', { name: 'GM', imageFile: 'tavern.png' }, tab);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe("not_allowed: Only the game master's seat.");
  });
});
