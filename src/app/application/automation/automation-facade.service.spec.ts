import { TestBed } from '@angular/core/testing';
import { AutomationCommand, AutomationResult } from '@axe/application/automation/automation-contract';
import { AutomationFacadeService } from '@axe/application/automation/automation-facade.service';
import { AutomationPolicyService } from '@axe/application/automation/automation-policy.service';
import { ChatWaitService } from '@axe/application/automation/chat-wait.service';
import { ChatMessageService } from '@axe/application/chat/chat-message.service';
import { SaveDataService } from '@axe/application/file/save-data.service';
import { GameClockService } from '@axe/application/game-clock/game-clock.service';
import { ConcealmentService } from '@axe/application/tabletop/concealment.service';
import { SharedFocusService } from '@axe/application/tabletop/shared-focus.service';
import { VisionService } from '@axe/application/tabletop/vision.service';
import { LocalModePreferenceService } from '@axe/application/ui/local-mode-preference.service';
import { TabletopDisplayPreferenceService } from '@axe/application/ui/tabletop-display-preference.service';
import { ROOM_ARCHIVE_CHUNK_BYTES } from '@axe/core/agent/room-archive-transfer';
import { Network } from '@axe/core/network/network';
import { setNetworkIsolated } from '@axe/core/network/network-isolation';
import { localDispatch, networkMessage$ } from '@axe/core/network/network-messaging';
import { IPeerContext } from '@axe/core/network/peer-context';
import { resetPeerContextProvider, setPeerContextProvider } from '@axe/core/network/peer-context-source';
import { AudioStorage } from '@axe/core/storage/audio-storage';
import { calcSHA256Async } from '@axe/core/storage/file-reader-util';
import { ImageStorage } from '@axe/core/storage/image-storage';
import { ObjectContext } from '@axe/core/sync/game-object';
import { ObjectStore } from '@axe/core/sync/object-store';
import { ObjectSynchronizer } from '@axe/core/sync/object-synchronizer';
import { waitZeroTimeout } from '@axe/core/util/zero-timeout';
import { GameCharacter } from '@axe/domain/character/game-character';
import { ChatMessage } from '@axe/domain/chat/chat-message';
import { ChatTab } from '@axe/domain/chat/chat-tab';
import { ChatTabList } from '@axe/domain/chat/chat-tab-list';
import { DataElement } from '@axe/domain/data/data-element';
import { DiceBot } from '@axe/domain/dice/dice-bot';
import { EffectPreset } from '@axe/domain/effect/effect-preset';
import { CutIn } from '@axe/domain/media/cut-in';
import { Jukebox } from '@axe/domain/media/jukebox';
import { Config } from '@axe/domain/peer/config';
import { PeerCursor } from '@axe/domain/peer/peer-cursor';
import { PeerRole } from '@axe/domain/peer/peer-role';
import { cellGridOf, cellIndexOf } from '@axe/domain/tabletop/fog/cell-grid';
import { fogMemoryOn } from '@axe/domain/tabletop/fog/fog-memory';
import { GameTable } from '@axe/domain/tabletop/game-table';
import { LightSource } from '@axe/domain/tabletop/light-source';
import { RangeArea } from '@axe/domain/tabletop/range';
import { TableAmbience } from '@axe/domain/tabletop/table-ambience';
import { TableSelecter } from '@axe/domain/tabletop/table-selecter';
import { TableTrigger } from '@axe/domain/tabletop/table-trigger';
import { TABLETOP_MODE_SETTINGS } from '@axe/domain/tabletop/tabletop-display';
import { DoorStyle, Terrain } from '@axe/domain/tabletop/terrain';
import { TextNote } from '@axe/domain/tabletop/text-note';
import { TurnState } from '@axe/domain/tabletop/turn-state';
import { decodeVnEmote } from '@axe/domain/visual-novel/vn-emote';
import { VN_ROOM_MODE_EVENT } from '@axe/domain/visual-novel/vn-mode-event';
import { VnStage } from '@axe/domain/visual-novel/vn-stage';
import { TEST_PROVIDERS } from '@axe/testing/test-providers';

describe('AutomationFacadeService', () => {
  let facade: AutomationFacadeService;
  let policy: AutomationPolicyService;
  let piece: GameCharacter;
  let tab: ChatTab;
  let table: GameTable;
  const store = ObjectStore.instance;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [...TEST_PROVIDERS] });
    TestBed.inject(LocalModePreferenceService).enabled.set(true);
    Config.instance.initialize();
    table = new GameTable();
    table.width = 20;
    table.height = 20;
    table.gridSize = 50;
    table.initialize();
    PeerCursor.createMyCursor();
    PeerCursor.myCursor.userId = 'operator';
    PeerCursor.myCursor.role = 'pl';
    piece = GameCharacter.create('Piece', 1, '');
    piece.owner = 'operator';
    piece.location = { name: 'table', x: 50, y: 50 };
    tab = new ChatTab();
    tab.name = 'Public';
    tab.initialize();
    ChatTabList.instance.addChatTab(tab);
    if (!store.get('DiceBot')) new DiceBot('DiceBot').initialize();
    facade = TestBed.inject(AutomationFacadeService);
    policy = TestBed.inject(AutomationPolicyService);
    facade.health();
    policy.enable();
    policy.setScope('move_piece', true);
    policy.setScope('send_chat', true);
    vi.spyOn(DiceBot, 'loadGameSystemAsync').mockResolvedValue(null as never);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    ObjectSynchronizer.instance.destroy();
    for (const obj of store.getObjects()) store.remove(obj);
    store.clearDeleteHistory();
  });
  function call(
    command: AutomationCommand,
    args: Record<string, unknown> = {},
    requestId: string = crypto.randomUUID()
  ) {
    return facade.invoke({ sessionId: policy.sessionId(), requestId, command, arguments: args });
  }
  describe('room ZIP export', () => {
    it('refuses a player before building an archive', async () => {
      policy.setScope('prepare_room', true);
      const archive = vi.spyOn(TestBed.inject(SaveDataService), 'createRoomSaveArchiveAsync');
      error(await call('room_save'), 'FORBIDDEN');
      error(await call('room_save_chunk', { id: 'transfer', offset: 0 }), 'FORBIDDEN');
      expect(archive).not.toHaveBeenCalled();
    });

    it('returns consecutive bounded slices and releases the completed download', async () => {
      PeerCursor.myCursor.role = PeerRole.GameMaster;
      facade.health();
      policy.enable();
      policy.setScope('prepare_room', true);
      const bytes = ROOM_ARCHIVE_CHUNK_BYTES + 2;
      vi.spyOn(TestBed.inject(SaveDataService), 'createRoomSaveArchiveAsync').mockResolvedValue(
        new Blob([new Uint8Array(ROOM_ARCHIVE_CHUNK_BYTES), Uint8Array.of(42, 255)])
      );
      const result = await call('room_save');
      expect(result).toMatchObject({ ok: true, data: { bytes } });
      const { id } = (result as { data: { id: string } }).data;
      error(await call('room_save_chunk', { id, offset: 1 }), 'INVALID_ARGUMENT');
      const first = await call('room_save_chunk', { id, offset: 0 });
      expect(atob((first as { data: { data: string } }).data.data)).toHaveLength(ROOM_ARCHIVE_CHUNK_BYTES);
      const last = { id, offset: ROOM_ARCHIVE_CHUNK_BYTES };
      expect(await call('room_save_chunk', last)).toEqual({ ok: true, data: { data: 'Kv8=' } });
      error(await call('room_save_chunk', last), 'NOT_FOUND');
    });
  });

  function move(args: Record<string, unknown> = {}, id?: string) {
    return call('piece_move', { identifier: piece.identifier, x: 3, y: 2, ...args }, id);
  }
  function error(result: AutomationResult, code: string) {
    expect(result).toMatchObject({ ok: false, error: { code } });
  }

  it('moves once through sync updates and accepts an identical retry', async () => {
    const version = piece.version;
    const first = await move({ expectedVersion: version }, 'retry');
    expect(first.ok).toBe(true);
    expect(piece.location).toMatchObject({ x: 150, y: 100 });
    const movedVersion = piece.version;
    expect(await move({ expectedVersion: version }, 'retry')).toEqual(first);
    expect(piece.version).toBe(movedVersion);
    error(await move({ x: 4 }, 'retry'), 'CONFLICT');
  });
  it('checks a dry run without changing the piece or consuming a later request', async () => {
    const version = piece.version;
    expect((await move({ dryRun: true })).ok).toBe(true);
    expect(piece.version).toBe(version);
    expect((await move()).ok).toBe(true);
  });

  it('does not expose mutable scope grants through the browser result', async () => {
    policy.setScope('move_piece', false);
    const result = await call('session_get');
    const data = (result as { data: { scopes: string[] } }).data;
    data.scopes.push('move_piece');
    error(await move(), 'FORBIDDEN');
  });
  it('reads what this screen shows: its role, the view, the music and novel mode', async () => {
    const result = await call('view_get');
    expect(result).toMatchObject({
      ok: true,
      data: {
        view: { mode: expect.any(String), flat: expect.any(Boolean), ccfoliaMode: { enabled: false, active: false } },
        bgm: { playing: expect.any(Boolean) },
        novel: { open: false, cast: null },
        volumes: { bgm: expect.any(Number) },
        clock: { shown: expect.any(Boolean) },
        ambience: { weather: null, areas: [] },
      },
    });
    expect(await call('view_get', { area: { x: 0, y: 0, w: 2, h: 3 } })).toMatchObject({
      ok: true,
      data: { fog: { x: 0, y: 0, w: 2, h: 3, cells: 6, hidden: expect.any(Number) } },
    });
    error(await call('view_get', { extra: true }), 'INVALID_ARGUMENT');
    error(await call('view_get', { area: { x: 0, y: 0, w: 0, h: 1 } }), 'INVALID_ARGUMENT');
  });
  it.each([NaN, Infinity, -1, 9999999, '3', null])('rejects invalid coordinates %s', async (x) => {
    error(await move({ x }), 'INVALID_ARGUMENT');
    expect(piece.location.x).toBe(50);
  });
  it('rejects an oversized footprint, unknown options and wall placements', async () => {
    piece.size = 3;
    error(await move({ x: 19 }), 'INVALID_ARGUMENT');
    error(await move({ arbitrary: true }), 'INVALID_ARGUMENT');
    piece.location = { ...piece.location, surface: 'north-wall' };
    error(await move(), 'FORBIDDEN');
  });
  it('stands a piece put inside a building on the open cell nearest it, and says so', async () => {
    Config.instance.moveStrict = false;
    const building = Terrain.create('Building', 2, 2, 2, '', '');
    building.location = { name: 'table', x: 150, y: 100 };
    table.appendChild(building);

    const moved = await move();

    expect(moved).toMatchObject({ ok: true, data: { adjusted: true } });
    expect(piece.location).not.toMatchObject({ x: 150, y: 100 });
    expect(piece.location.x < 150 || piece.location.x >= 250 || piece.location.y < 100 || piece.location.y >= 200).toBe(
      true
    );
    building.destroy();
  });
  it('lists a piece a player set down inside a building as inside, and one on open ground without the mark', async () => {
    const building = Terrain.create('Building', 2, 2, 2, '', '');
    building.location = { name: 'table', x: 150, y: 100 };
    table.appendChild(building);
    const listed = async () =>
      ((await call('scene_list')) as { data: { objects: { identifier: string; inside?: true }[] } }).data.objects.find(
        (each) => each.identifier === piece.identifier
      );

    expect(await listed()).not.toHaveProperty('inside');
    piece.location = { name: 'table', x: 150, y: 100 };
    expect(await listed()).toMatchObject({ inside: true });
    building.destroy();
  });
  it('rejects locked pieces, guests, missing scopes and stale versions', async () => {
    piece.isLock = true;
    expect((await move()).ok).toBe(true); // a lock keeps others out, not the one who owns the piece
    piece.owner = 'another';
    Config.instance.automationOwnedOnly = false;
    error(await move(), 'LOCKED');
    piece.owner = PeerCursor.myCursor.userId;
    Config.instance.automationOwnedOnly = true;
    piece.isLock = false;
    error(await move({ expectedVersion: 0 }), 'CONFLICT');
    policy.setScope('move_piece', false);
    error(await move(), 'FORBIDDEN');
    PeerCursor.myCursor.role = 'guest';
    facade.health();
    policy.enable();
    policy.setScope('move_piece', true);
    error(await move(), 'FORBIDDEN');
  });
  it('uses the shared ownership rule even for a GM and defaults to owned pieces', async () => {
    piece.owner = 'another';
    error(await move(), 'FORBIDDEN');
    Config.instance.automationOwnedOnly = false;
    expect((await move()).ok).toBe(true);
  });
  it('lists an undisclosed piece as the board shows it but keeps it from being read, and hides fog-hidden ones', async () => {
    piece.owner = '';
    piece.disclosureMode = 'gm';
    // The board shows a monster not yet identified, name and all; only its sheet is the master's.
    expect(await call('scene_list')).toMatchObject({ ok: true, data: { objects: [{ identifier: piece.identifier }] } });
    error(await call('object_get', { identifier: piece.identifier }), 'NOT_FOUND');
    error(await call('character_sheet_get', { identifier: piece.identifier }), 'NOT_FOUND');
    piece.disclosureMode = 'all';
    vi.spyOn(TestBed.inject(VisionService), 'isTokenVisible').mockReturnValue(false);
    expect(await call('scene_list', { name: 'Piece' })).toMatchObject({ ok: true, data: { objects: [] } });
  });
  it('does not disclose hidden names or reuse old read results after visibility changes', async () => {
    piece.hideName = true;
    expect(await call('object_get', { identifier: piece.identifier }, 'read')).toMatchObject({
      ok: true,
      data: { name: '' },
    });
    piece.owner = '';
    piece.disclosureMode = 'gm';
    error(await call('object_get', { identifier: piece.identifier }, 'read'), 'NOT_FOUND');
  });
  it('pages duplicate names using identifiers', async () => {
    const second = GameCharacter.create('Piece', 1, '');
    const result = await call('scene_list', { limit: 1 });
    expect(result.ok).toBe(true);
    const data = (result as { data: { objects: { identifier: string }[]; next: string } }).data;
    expect(data.objects).toHaveLength(1);
    const next = await call('scene_list', { after: data.next, limit: 1 });
    expect(next.ok).toBe(true);
    expect(JSON.stringify(next)).toContain(
      data.objects[0].identifier === piece.identifier ? second.identifier : piece.identifier
    );
  });
  it('hands over a dice bot answer that comes after a line, once, with how the roll came out', async () => {
    const waiter = TestBed.inject(ChatWaitService);
    const before = waiter.linesOf(tab);
    setTimeout(() => {
      tab.addMessage({
        name: 'SwordWorld2.5',
        from: 'System-BCDice',
        tag: 'system',
        text: 'SwordWorld2.5 : (2D6) → 2[1,1] → 自動的失敗',
        dicebot: JSON.stringify({
          system: 'SwordWorld2.5',
          faces: [{ sides: 6, value: 1, kind: 'normal' }],
          outcome: 'fumble',
        }),
      });
    }, 150);

    const rolls = await waiter.rollsSince(tab, before, '2d6+5', () => {});
    expect(rolls).toHaveLength(1);
    expect(rolls[0]).toMatchObject({ outcome: 'fumble' });
    expect(rolls[0].text).toContain('自動的失敗');
    // handed over already, so the next wait does not tell it again; and a line with no dice is not waited for
    expect(await waiter.rollsSince(tab, before, '2d6+5', () => {})).toEqual([]);
    expect(await waiter.rollsSince(tab, waiter.linesOf(tab), 'こんにちは', () => {})).toEqual([]);
  });
  it('hands over the answer to its own secret roll, marked secret, but not to anyone else’s', async () => {
    const waiter = TestBed.inject(ChatWaitService);
    const before = waiter.linesOf(tab);
    const secretAnswer = (originFrom: string, text: string) => ({
      name: '<Secret-BCDice：KP>',
      from: 'System-BCDice',
      originFrom,
      tag: 'system secret',
      text,
      dicebot: JSON.stringify({ system: 'Cthulhu7th', faces: [], outcome: 'success' }),
    });
    setTimeout(() => {
      tab.addMessage(secretAnswer('someone-else', 'Cthulhu7th : (1D100<=60) → 99 → 失敗'));
      tab.addMessage(secretAnswer(Network.peerContext.userId, 'Cthulhu7th : (1D100<=60) → 12 → ハード成功'));
    }, 150);

    // The line is a command of the game system's own (its pattern takes the S in front), not NdN dice.
    const rolls = await waiter.rollsSince(tab, before, 'SCC<=60', () => {}, /^S?CC/i);
    expect(rolls).toHaveLength(1);
    expect(rolls[0]).toMatchObject({ secret: true, outcome: 'success', text: expect.stringContaining('ハード成功') });
  });
  it('excludes secret and direct messages, and refuses unreadable tabs', async () => {
    tab.addMessage({ name: 'Public', text: 'hello' });
    tab.addMessage({ name: 'Secret', text: 'secret value', tag: 'secret' });
    tab.addMessage({ name: 'Whisper', text: 'whisper value', to: 'operator', from: 'operator' });
    const read = await call('chat_read_recent', { tabId: tab.identifier });
    expect(JSON.stringify(read)).toContain('hello');
    expect(JSON.stringify(read)).not.toContain('secret value');
    expect(JSON.stringify(read)).not.toContain('whisper value');
    tab.plCanView = false;
    error(await call('chat_read_recent', { tabId: tab.identifier }), 'NOT_FOUND');
    error(await call('chat_send', { tabId: tab.identifier, text: 'hello' }), 'NOT_FOUND');
  });
  it('marks a line said for the AI link as the AI’s, and a line said for anyone else as the seat’s', async () => {
    const said = async () => {
      const result = await call('chat_send', { tabId: tab.identifier, text: 'hello' });
      const { identifier } = (result as { data: { identifier: string } }).data;
      return store.get<ChatMessage>(identifier);
    };
    expect((await said())?.isByAi).toBe(false);
    expect((await policy.throughAiLink(said))?.isByAi).toBe(true);
    expect(policy.viaAiLink).toBe(false);
  });
  it('respects tab speaking permissions and prevents command scope escalation', async () => {
    tab.plCanSpeak = false;
    error(await call('chat_send', { tabId: tab.identifier, text: 'hello' }), 'FORBIDDEN');
    tab.plCanSpeak = true;
    const effect = new EffectPreset();
    effect.name = 'damage';
    effect.initialize();
    for (const text of [':HP-5', 't:HP-5', 'ｓｔ：HP-5', '{秘密}', '《damage》', '&buff+1', '笑う @smile']) {
      error(await call('chat_send', { tabId: tab.identifier, characterId: piece.identifier, text }), 'FORBIDDEN');
    }
    policy.setScope('edit_resource', true);
    expect((await call('chat_send', { tabId: tab.identifier, characterId: piece.identifier, text: ':HP-5' })).ok).toBe(
      true
    );
  });
  it('lets a game master speak as any visible piece while resource writes still obey ownership', async () => {
    piece.owner = 'another';
    Config.instance.automationOwnedOnly = true;
    const args = { tabId: tab.identifier, characterId: piece.identifier, text: 'Hello' };
    error(await call('chat_send', args), 'FORBIDDEN');

    PeerCursor.myCursor.role = PeerRole.GameMaster;
    facade.health();
    policy.enable();
    policy.setScope('send_chat', true);
    policy.setScope('edit_resource', true);

    expect(await call('chat_send', args)).toMatchObject({ ok: true });
    expect(tab.chatMessages[0]?.sendFrom).toBe(piece.identifier);
    error(await call('chat_send', { ...args, text: ':HP-1' }), 'FORBIDDEN');
  });

  it('changes several resources of the speaking piece in one line, but never with talk mixed in', async () => {
    policy.setScope('edit_resource', true);
    // The amounts are worked out by the dice bot, so the real one is loaded here.
    vi.mocked(DiceBot.loadGameSystemAsync).mockRestore();
    const hp = DataElement.findElementByReference(piece.rootDataElement!, 'HP')!;
    const mp = DataElement.findElementByReference(piece.rootDataElement!, 'MP')!;
    hp.value = 30;
    hp.currentValue = 10;
    mp.value = 30;
    mp.currentValue = 10;
    const send = (text: string, characterId: string | null = piece.identifier) =>
      call('chat_send', { tabId: tab.identifier, text, ...(characterId ? { characterId } : {}) });

    expect((await send(':HP+6 :MP+3')).ok).toBe(true);

    await vi.waitFor(() => expect([hp.currentValue, mp.currentValue]).toEqual([16, 13]));
    for (const text of [':HP+6 休息した', '休息した :HP+6', ':HP+6 t:MP+3']) error(await send(text), 'FORBIDDEN');
    error(await send(':HP+6 :MP+3', null), 'FORBIDDEN');
    error(await send(Array.from({ length: 11 }, () => ':HP+1').join(' ')), 'FORBIDDEN');
  });
  it('says a feat in 《》 and an @ inside a sentence, and tells how to say what it refuses', async () => {
    const effect = new EffectPreset();
    effect.name = '爆発';
    effect.initialize();
    const send = (text: string) => call('chat_send', { tabId: tab.identifier, characterId: piece.identifier, text });

    for (const text of [
      '《斬り返しI》で切り返す！',
      '|漢字《かんじ》',
      'メールは a@b にどうぞ。',
      '@ がつく',
      '2d6+5 《全力攻撃I》',
    ]) {
      expect((await send(text)).ok, text).toBe(true);
    }
    const refused = await send('《爆発》！');
    error(refused, 'FORBIDDEN');
    expect(JSON.stringify(refused)).toContain('〈爆発〉');
  });
  it('stages a line as narration, a place heading or a scene heading when asked', async () => {
    const sent = await call('chat_send', { tabId: tab.identifier, text: '古い遺跡の入口', style: 'location' });

    expect(sent.ok).toBe(true);
    const message = store.get<ChatMessage>((sent as { data: { identifier: string } }).data.identifier)!;
    expect(decodeVnEmote(message.vnEmote).kind).toBe('location');
    const plain = await call('chat_send', { tabId: tab.identifier, text: 'ふつうの発言' });
    expect(store.get<ChatMessage>((plain as { data: { identifier: string } }).data.identifier)!.vnEmote ?? '').toBe('');
    error(await call('chat_send', { tabId: tab.identifier, text: 'x', style: 'shout' }), 'INVALID_ARGUMENT');
  });
  it('sets the name and picture automation speaks under as itself', async () => {
    const bytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 4]);
    const identifier = await calcSHA256Async(bytes.buffer);
    vi.spyOn(ImageStorage.instance, 'addAsync').mockResolvedValue(null as never);

    const result = await call('self_set', {
      name: 'GM',
      image: identifier,
      images: [{ identifier, type: 'image/webp', data: btoa(String.fromCharCode(...bytes)) }],
    });

    expect(result).toMatchObject({ ok: true, data: { name: 'GM', image: identifier } });
    expect(PeerCursor.myCursor.name).toBe('GM');
    expect(PeerCursor.myCursor.imageIdentifier).toBe(identifier);
    error(await call('self_set', { image: 'gm.png' }), 'INVALID_ARGUMENT');
    policy.setScope('send_chat', false);
    error(await call('self_set', { name: 'X' }), 'FORBIDDEN');
  });

  it('lets a resource amount roll dice and branch with if() and $n, but never reach a reference', async () => {
    policy.setScope('edit_resource', true);
    const send = (text: string) => call('chat_send', { tabId: tab.identifier, characterId: piece.identifier, text });
    for (const text of [':HP-2d6', ':HP-[k10]+3', ':HP-if([2d6]>=10,5,0)', ':MP-if([2d6]>=12,10,if($1>=7,5,0))L']) {
      expect((await send(text)).ok, text).toBe(true);
    }
    for (const text of [':HP-if({HP}<=5,3,0)', ':HP-[{秘密}]', ':HP-if(1, 2, 3)', ':HP=5']) {
      error(await send(text), 'FORBIDDEN');
    }
  });
  it('cancels a delayed chat when its grant is withdrawn before sending', async () => {
    let release!: () => void;
    vi.mocked(DiceBot.loadGameSystemAsync).mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => resolve(null as never);
        })
    );
    const send = vi.spyOn(TestBed.inject(ChatMessageService), 'sendMessage');
    const pending = call('chat_send', { tabId: tab.identifier, text: 'hello' });
    policy.setScope('send_chat', false);
    release();
    error(await pending, 'FORBIDDEN');
    expect(send).not.toHaveBeenCalled();
  });
  it('deduplicates concurrent chat sends and refuses overlapping writes', async () => {
    let release!: () => void;
    vi.mocked(DiceBot.loadGameSystemAsync).mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => resolve(null as never);
        })
    );
    const args = { tabId: tab.identifier, text: 'hello' };
    const first = call('chat_send', args, 'send');
    const again = call('chat_send', args, 'send');
    error(await move(), 'CONFLICT');
    release();
    expect(await first).toEqual(await again);
    expect(tab.chatMessages.filter((m) => m.text === 'hello')).toHaveLength(1);
  });
  it('expires pending work without permitting late writes or automatic retries', async () => {
    vi.useFakeTimers();
    let release!: () => void;
    vi.mocked(DiceBot.loadGameSystemAsync).mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => resolve(null as never);
        })
    );
    const send = vi.spyOn(TestBed.inject(ChatMessageService), 'sendMessage');
    const args = { tabId: tab.identifier, text: 'late' };
    const pending = call('chat_send', args, 'timeout');
    await vi.advanceTimersByTimeAsync(15001);
    error(await pending, 'TIMEOUT');
    release();
    await Promise.resolve();
    await Promise.resolve();
    expect(send).not.toHaveBeenCalled();
    error(await call('chat_send', args, 'timeout'), 'TIMEOUT');
  });
  it('invalidates old requests on stop and on a role change', async () => {
    const sessionId = policy.sessionId();
    policy.stop();
    policy.enable();
    error(await facade.invoke({ sessionId, requestId: 'old', command: 'session_get', arguments: {} }), 'NOT_READY');
    PeerCursor.myCursor.role = 'gm';
    expect(facade.health().ready).toBe(false);
    expect(policy.enabled()).toBe(false);
  });
  it('refuses use before joining unless explicitly offline', async () => {
    TestBed.inject(LocalModePreferenceService).enabled.set(false);
    facade.health();
    policy.enable();
    const refused = await call('session_get');
    error(refused, 'NOT_READY');
    // Said so the AI can tell the person what to do, which a stale session's refusal does not.
    expect(refused).toMatchObject({ error: { message: expect.stringContaining('not in a room') } });
  });
  it('walks around walls under strict rules and never teleports through an unreachable wall', async () => {
    Config.instance.moveStrict = true;
    DataElement.findElementByReference(piece.rootDataElement!, '移動')!.value = 5;
    // Taller than one cell, so the piece cannot simply step up onto it and walk across the top.
    const wall = Terrain.create('Wall', 1, 20, 3, '', '');
    wall.location = { name: 'table', x: 100, y: 0 };
    table.appendChild(wall);
    error(await move(), 'FORBIDDEN');
    expect(piece.location.x).toBe(50);
    wall.destroy();
    expect((await move()).ok).toBe(true);
    expect(piece.location).toMatchObject({ x: 150, y: 100 });
  });
  it('sets a piece up on terrain down on the ground by a plain move, and walks it by a strict one', async () => {
    // A block one cell high to stand on; with nothing under it, gravity would drop the piece to the floor.
    const block = Terrain.create('Block', 1, 1, 1, '', '');
    block.location = { name: 'table', x: 50, y: 50 };
    table.appendChild(block);
    piece.posZ = 50;
    // Config outlives each test, so a strict rule left on by another one is switched off here.
    Config.instance.moveStrict = false;
    expect((await move()).ok).toBe(true);
    expect(piece.location).toMatchObject({ x: 150, y: 100 });
    expect(piece.posZ).toBe(0);
    piece.location = { ...piece.location, x: 50, y: 50 };
    piece.posZ = 50;
    Config.instance.moveStrict = true;
    DataElement.findElementByReference(piece.rootDataElement!, '移動')!.value = 5;
    expect((await move()).ok).toBe(true);
    expect(piece.location).toMatchObject({ x: 150, y: 100 });
  });
  it('stops a strict walk after permission revocation, keeping the last reached cell', async () => {
    Config.instance.moveStrict = true;
    DataElement.findElementByReference(piece.rootDataElement!, '移動')!.value = 10;
    const pending = move({ x: 6, y: 1 });
    policy.stop();
    error(await pending, 'NOT_READY');
    expect(piece.location.x).toBeLessThan(300);
  });

  it('spike: replays emitted movement and chat through the receiving sync engine', async () => {
    const packets: { eventName: string; data: ObjectContext }[] = [];
    await waitZeroTimeout();
    const send = vi.spyOn(Network.instance, 'send').mockImplementation((packet) => {
      // Network queues the context by reference until the current turn finishes, allowing
      // ObjectStore to coalesce a newly created message with its subsequent parent link.
      packets.push(packet as { eventName: string; data: ObjectContext });
    });
    const originals = store.getObjects().map((o) => JSON.parse(JSON.stringify(o.toContext())) as ObjectContext);
    expect((await move()).ok).toBe(true);
    expect((await call('chat_send', { tabId: tab.identifier, text: 'sync spike' })).ok).toBe(true);
    await waitZeroTimeout();
    const delivered = JSON.parse(JSON.stringify(packets)) as typeof packets;
    expect(packets.some((p) => p.eventName === 'UPDATE_GAME_OBJECT' && p.data.identifier === piece.identifier)).toBe(
      true
    );
    const pieceId = piece.identifier;
    const tabId = tab.identifier;
    send.mockImplementation(() => {});
    for (const object of store.getObjects()) store.remove(object);
    ObjectSynchronizer.instance.initialize();
    for (const context of originals) localDispatch('UPDATE_GAME_OBJECT', context, 'sender-peer');
    for (const packet of delivered) localDispatch(packet.eventName, packet.data, 'sender-peer');
    expect(store.get<GameCharacter>(pieceId)?.location).toMatchObject({ x: 150, y: 100 });
    expect(store.get<ChatTab>(tabId)?.chatMessages.some((m) => m.text === 'sync spike')).toBe(true);
    expect(store.getObjects<ChatMessage>(ChatMessage).filter((m) => m.text === 'sync spike')).toHaveLength(1);
  });
  describe('the palette', () => {
    let enemy: GameCharacter;
    beforeEach(() => {
      DataElement.findElementByReference(piece.rootDataElement!, '移動')!.value = 5;
      piece.chatPalette!.setPalette('◆攻撃\n2d6+{移動} 攻撃\n//威力=3\nt:HP-{威力}\nボルト\\n　t:HP-{威力}\\n　:MP-5');
      enemy = GameCharacter.create('Enemy', 1, '');
      enemy.location = { name: 'table', x: 300, y: 300 };
    });
    function say(args: Record<string, unknown>) {
      return call('palette_send', { characterId: piece.identifier, tabId: tab.identifier, ...args });
    }
    function said(): string[] {
      return tab.chatMessages.map((m) => m.text);
    }

    it('reads every line with its index and kind, headings and variables included', async () => {
      const result = await call('palette_get', { identifier: piece.identifier });

      expect(result).toMatchObject({
        ok: true,
        data: {
          lines: [
            { lineIndex: 0, kind: 'heading', heading: '攻撃', level: 1 },
            { lineIndex: 1, kind: 'command', text: '2d6+{移動} 攻撃' },
            { lineIndex: 2, kind: 'variable', text: '//威力=3' },
            { lineIndex: 3, kind: 'command', text: 't:HP-{威力}' },
            { lineIndex: 4, kind: 'command', text: 'ボルト\\n　t:HP-{威力}\\n　:MP-5' },
          ],
          untrustedContent: true,
        },
      });
    });

    it('needs its own grant before a line is said', async () => {
      error(await say({ lineIndex: 1 }), 'FORBIDDEN');
      expect(said()).toEqual([]);
    });

    it('says a line as the piece with its references filled in, as clicking it would', async () => {
      policy.setScope('use_palette', true);

      const result = await say({ lineIndex: 1 });

      expect(result).toMatchObject({ ok: true, data: { text: '2d6+5 攻撃' } });
      expect(said()).toEqual(['2d6+5 攻撃']);
      expect(tab.chatMessages[0].name).toBe('Piece');
    });

    it('aims a t: line at the targets named', async () => {
      policy.setScope('use_palette', true);

      expect((await say({ lineIndex: 3, targetIds: [enemy.identifier] })).ok).toBe(true);

      expect(said()).toEqual(['t:HP-3 [Enemy]']);
    });

    it('parts a line at each written \\n, as clicking it does, so a spell hits its target and is paid for', async () => {
      policy.setScope('use_palette', true);
      const spell = await say({ lineIndex: 4, targetIds: [enemy.identifier] });

      expect(spell).toMatchObject({ ok: true });
      expect(said()[0]).not.toContain('\\n');
      expect(said()[0].split('\n')).toEqual(['ボルト', '　t:HP-3', '　:MP-5 [Enemy]']);
    });

    it('says only command lines, and refuses a line edited since it was read', async () => {
      policy.setScope('use_palette', true);

      error(await say({ lineIndex: 0 }), 'NOT_FOUND');
      error(await say({ lineIndex: 2 }), 'NOT_FOUND');
      error(await say({ lineIndex: 99 }), 'NOT_FOUND');
      error(await say({ lineIndex: 1, expectedText: '2d6 攻撃' }), 'CONFLICT');
      expect(said()).toEqual([]);
    });

    it('checks a line without saying it on a dry run', async () => {
      policy.setScope('use_palette', true);

      expect(await say({ lineIndex: 1, dryRun: true })).toMatchObject({ ok: true, data: { dryRun: true } });
      expect(said()).toEqual([]);
    });

    it('speaks only for a piece the operator may control', async () => {
      policy.setScope('use_palette', true);
      // Config outlives each test, so the room's limit is set here rather than taken as left.
      Config.instance.automationOwnedOnly = true;
      piece.owner = 'someone-else';

      error(await say({ lineIndex: 1 }), 'FORBIDDEN');
    });
  });

  it('reads a sheet field by field, resources with what is left', async () => {
    const hp = DataElement.findElementByReference(piece.rootDataElement!, 'HP')!;
    hp.value = 20;
    hp.currentValue = 12;

    const result = await call('character_sheet_get', { identifier: piece.identifier });

    expect(result.ok).toBe(true);
    const fields = (result as { data: { fields: { path: string; value: string; current?: string }[] } }).data.fields;
    expect(fields.find((f) => f.path.endsWith('/HP'))).toMatchObject({ value: '20', current: '12' });
  });

  describe('buffs', () => {
    function run(commands: unknown, extra: Record<string, unknown> = {}) {
      return call('buff_send', { characterId: piece.identifier, tabId: tab.identifier, commands, ...extra });
    }

    it('reads the buffs on one piece as plain data', async () => {
      piece.buffs.addRound('猛攻撃', '攻撃+2', 3);

      const result = await call('buff_list', { identifier: piece.identifier });

      expect(result).toMatchObject({
        ok: true,
        data: { identifier: piece.identifier, buffs: [{ name: '猛攻撃', value: 3, info: '攻撃+2' }] },
      });
    });

    it('lists every visible piece carrying a buff when no piece is named', async () => {
      const bare = GameCharacter.create('Bare', 1, '');
      bare.location = { name: 'table', x: 300, y: 300 };
      piece.buffs.addRound('毒', '', 2);

      const result = await call('buff_list');

      expect(result).toMatchObject({ ok: true, data: { pieces: [{ identifier: piece.identifier }] } });
      expect((result as { data: { pieces: unknown[] } }).data.pieces).toHaveLength(1);
    });

    it('needs its own grant before a buff command is run', async () => {
      error(await run(['&猛攻撃']), 'FORBIDDEN');
      expect(tab.chatMessages).toHaveLength(0);
    });

    it('says the buff commands as the piece and carries them out, as typing them into chat would', async () => {
      policy.setScope('edit_buff', true);

      expect(await run(['&猛攻撃/攻撃+2/3'])).toMatchObject({ ok: true, data: { text: '&猛攻撃/攻撃+2/3' } });

      expect(tab.chatMessages[0]).toMatchObject({ name: 'Piece', text: '&猛攻撃/攻撃+2/3' });
      await vi.waitFor(() => expect(piece.buffs.snapshot()).toMatchObject([{ name: '猛攻撃', value: 3 }]));
    });

    it('counts a buff sent with a trigger down at the start of that turn', async () => {
      policy.setScope('edit_buff', true);

      expect((await run(['&マッスルベアー/筋力+2/3/@Piece', '&!ガゼルフット/回避/+/1/3//@Piece'])).ok).toBe(true);

      await vi.waitFor(() =>
        expect(piece.buffs.snapshot().map((buff) => buff.appearance)).toMatchObject([
          { timing: 'turnStart', trigger: 'Piece' },
          { timing: 'turnStart', trigger: 'Piece' },
        ])
      );
    });

    it('aims a t& command at the targets named', async () => {
      policy.setScope('edit_buff', true);
      const enemy = GameCharacter.create('Enemy', 1, '');
      enemy.location = { name: 'table', x: 300, y: 300 };

      expect((await run(['t&毒/継続2/3'], { targetIds: [enemy.identifier] })).ok).toBe(true);

      expect(tab.chatMessages[0].text).toBe('t&毒/継続2/3 [Enemy]');
      await vi.waitFor(() => expect(enemy.buffs.snapshot()).toMatchObject([{ name: '毒', value: 3 }]));
      expect(piece.buffs.snapshot()).toEqual([]);
    });

    it('refuses anything that is not a buff command, so nothing else reaches the room', async () => {
      policy.setScope('edit_buff', true);

      for (const commands of [['hello'], [':HP-5'], ['&猛攻撃 hello'], [], 'not a list']) {
        error(await run(commands), 'INVALID_ARGUMENT');
      }
      expect(tab.chatMessages).toHaveLength(0);
    });
  });

  describe('buffs across the table', () => {
    let other: GameCharacter;
    beforeEach(() => {
      // Config outlives each test, so the room's limit is set here rather than taken as left.
      Config.instance.automationOwnedOnly = true;
      other = GameCharacter.create('Other', 1, '');
      other.owner = 'someone-else';
      other.location = { name: 'table', x: 300, y: 300 };
      other.buffs.addRound('毒', '継続2', 3);
    });
    function buffId(piece: GameCharacter, index = 0): string {
      return (piece.buffDataElement!.children[0].children[index] as DataElement).identifier;
    }
    function edit(args: Record<string, unknown>) {
      return call('buff_edit', { identifier: buffId(other), ...args });
    }
    /** A change of role withdraws every grant by design, so the operator enables them again. */
    function becomeRole(role: PeerRole) {
      PeerCursor.myCursor.role = role;
      facade.health();
      policy.enable();
      policy.setScope('edit_buff', true);
    }

    it('gives each buff the identifier an edit takes it by', async () => {
      const result = await call('buff_list', { identifier: other.identifier });

      expect(result).toMatchObject({
        ok: true,
        data: { buffs: [{ identifier: buffId(other), name: '毒', value: 3 }] },
      });
    });

    it('edits a buff on a piece somebody else owns, as the buff manager lets anyone do', async () => {
      policy.setScope('edit_buff', true);

      const result = await edit({ name: ' 猛毒 ', info: '継続3', rounds: 1.6, timing: 'turnStart', trigger: 'Other' });

      expect(result).toMatchObject({ ok: true, data: { name: '猛毒', info: '継続3', value: 2 } });
      expect(other.buffs.snapshot()[0].appearance).toMatchObject({ timing: 'turnStart', trigger: 'Other' });
    });

    it('counts a buff given a trigger and no timing down at the start of that turn', async () => {
      policy.setScope('edit_buff', true);
      // As the buff was put on: a trigger with no timing, which counted down at the end of the round.
      other.buffs.addRound('マッスルベアー', '筋力+2', 3, { trigger: 'Other' });
      other.buffs.find('マッスルベアー')!.setAttribute('cs-buff-timing', 'roundEnd');
      const id = (other.buffDataElement!.children[0].children[1] as DataElement).identifier;

      await call('buff_edit', { identifier: id, trigger: 'Other' });

      expect(other.buffs.snapshot()[1].appearance).toMatchObject({ timing: 'turnStart', trigger: 'Other' });
    });

    it('drops the trigger when the buff goes back to counting down at the end of the round', async () => {
      policy.setScope('edit_buff', true);
      await edit({ timing: 'turnStart', trigger: 'Other' });

      await edit({ timing: 'roundEnd' });

      expect(other.buffs.snapshot()[0].appearance.trigger).toBeFalsy();
    });

    it('takes a buff off', async () => {
      policy.setScope('edit_buff', true);

      expect(await edit({ remove: true })).toMatchObject({ ok: true, data: { removed: true } });
      expect(other.buffs.snapshot()).toEqual([]);
    });

    it('needs its grant, refuses guests, and finds nothing that is not a buff', async () => {
      error(await edit({ rounds: 1 }), 'FORBIDDEN');
      policy.setScope('edit_buff', true);
      error(await call('buff_edit', { identifier: other.identifier, rounds: 1 }), 'NOT_FOUND');
      error(await edit({}), 'INVALID_ARGUMENT');
      error(await edit({ timing: 'sometime' }), 'INVALID_ARGUMENT');
      becomeRole(PeerRole.Guest);
      error(await edit({ rounds: 1 }), 'FORBIDDEN');
      expect(other.buffs.snapshot()[0].value).toBe(3);
    });

    it('runs the round piece by piece, counting down the buffs whose turn it is', async () => {
      const state = TurnState.instance;
      Object.assign(state, { round: 0, phase: 'idle', currentIdentifier: '', actedIdentifiers: [], history: '[]' });
      state.buffDecay = true;
      // マッスルベアー counts down as its caster starts a turn; 毒 at the end of each round.
      piece.buffs.addRound('マッスルベアー', '筋力+2', 3, { timing: 'turnStart', trigger: 'Piece' });
      const rounds = () => [piece.buffs.find('マッスルベアー')?.value, other.buffs.find('毒')?.value];
      error(await call('turn_set', { identifier: piece.identifier }), 'FORBIDDEN');
      becomeRole(PeerRole.GameMaster);

      expect(await call('turn_set', { identifier: piece.identifier })).toMatchObject({
        ok: true,
        data: { round: 1, phase: 'acting', current: { identifier: piece.identifier, name: 'Piece' } },
      });
      expect(rounds()).toEqual([2, 3]);
      await call('turn_set', { identifier: other.identifier });
      expect(await call('turn_set', { endRound: true })).toMatchObject({ data: { phase: 'roundEnd', current: null } });
      expect(rounds()).toEqual([2, 2]);
      expect(await call('turn_get')).toMatchObject({
        data: { order: expect.arrayContaining([{ identifier: piece.identifier, name: 'Piece', acted: true }]) },
      });

      await call('turn_set', { identifier: piece.identifier });
      expect(rounds()).toEqual([1, 2]);
      expect(await call('turn_set', { undo: true })).toMatchObject({ data: { round: 1, phase: 'roundEnd' } });
      expect(rounds()).toEqual([2, 2]);
      error(await call('turn_set', { identifier: piece.identifier, endRound: true }), 'INVALID_ARGUMENT');
      error(await call('turn_set', {}), 'INVALID_ARGUMENT');
    });

    it('sweeps the table only for the game master, counting first on a dry run', async () => {
      policy.setScope('edit_buff', true);
      piece.buffs.addRound('毒', '', 2);
      error(await call('buff_sweep', { kind: 'name', name: '毒' }), 'FORBIDDEN');

      becomeRole(PeerRole.GameMaster);
      expect(await call('buff_sweep', { kind: 'name', name: '毒', dryRun: true })).toMatchObject({
        ok: true,
        data: { characters: 2, buffs: 2, dryRun: true },
      });
      expect(other.buffs.snapshot()).toHaveLength(1);

      expect(await call('buff_sweep', { kind: 'name', name: '毒' })).toMatchObject({
        ok: true,
        data: { characters: 2, buffs: 2 },
      });
      expect([...piece.buffs.snapshot(), ...other.buffs.snapshot()]).toEqual([]);
      expect(tab.chatMessages.at(-1)?.text).toContain('（2体・2件）');
    });
  });

  it('reads only the sheet fields asked for, whole sections included', async () => {
    const read = async (paths: string[]) =>
      (
        (await call('character_sheet_get', { identifier: piece.identifier, paths })) as {
          data: { fields: { path: string }[] };
        }
      ).data.fields.map((f) => f.path);

    expect(await read(['リソース/基本/HP'])).toEqual(['リソース/基本/HP']);
    expect(await read(['リソース'])).toEqual(expect.arrayContaining(['リソース/基本/HP', 'リソース/基本/MP']));
    expect(await read(['リソース/基'])).toEqual([]);
    error(await call('character_sheet_get', { identifier: piece.identifier, paths: [] }), 'INVALID_ARGUMENT');
  });

  describe('waiting for chat', () => {
    let at = 1000;
    function say(text: string, from = 'player') {
      return tab.addMessage({ name: 'Player', text, from, timestamp: at++ });
    }
    async function wait(args: Record<string, unknown> = {}) {
      const pending = call('chat_wait', { waitSeconds: 2, ...args });
      // The wait may set its timers only after work the fake clock does not run, as under a busy
      // test run; so the clock is moved on in steps until the wait has answered.
      let settled = false;
      void pending.finally(() => (settled = true));
      for (let step = 0; step < 100 && !settled; step++) await vi.advanceTimersByTimeAsync(100);
      return (await pending) as { ok: true; data: { messages: { text: string }[]; timedOut: boolean; more: boolean } };
    }
    beforeEach(() => vi.useFakeTimers());

    it('does not hand over the answers to what it said itself, but does hand over a player roll', async () => {
      const me = 'automation-user';
      setPeerContextProvider({
        peerContext: { userId: me } as IPeerContext,
        peerContexts: [],
        peerIds: [],
        peerId: 'peer',
      });
      try {
        say('prime');
        await wait({ waitSeconds: 1 });
        tab.addMessage({
          name: '<BCDice：GM>',
          text: 'own answer',
          from: 'System-BCDice',
          originFrom: me,
          tag: 'system',
          timestamp: at++,
        });
        tab.addMessage({
          name: '<BCDice：Player>',
          text: 'player answer',
          from: 'System-BCDice',
          originFrom: 'player',
          tag: 'system',
          timestamp: at++,
        });
        const result = await wait();
        expect(result).toMatchObject({ ok: true, data: { messages: [{ text: 'player answer' }] } });
      } finally {
        resetPeerContextProvider();
      }
    });
    it('gathers speech that arrives in pieces when asked to settle', async () => {
      await wait();

      const pending = call('chat_wait', { waitSeconds: 30, settleSeconds: 3 });
      await vi.advanceTimersByTimeAsync(1000);
      say('ちょっと');
      await vi.advanceTimersByTimeAsync(2000);
      say('進めてください');
      await vi.advanceTimersByTimeAsync(2000);
      let answered = false;
      void pending.finally(() => (answered = true));
      await vi.advanceTimersByTimeAsync(0);
      expect(answered).toBe(false);
      await vi.advanceTimersByTimeAsync(1500);

      expect((await pending) as unknown).toMatchObject({
        ok: true,
        data: { messages: [{ text: 'ちょっと' }, { text: '進めてください' }], timedOut: false },
      });
    });

    it('refuses a settle time that is out of range', async () => {
      error(await call('chat_wait', { settleSeconds: 11 }), 'INVALID_ARGUMENT');
    });

    it('hands over what arrives after the first wait began, each message once', async () => {
      say('before');
      expect((await wait()).data).toMatchObject({ messages: [], timedOut: true });

      const pending = call('chat_wait', { waitSeconds: 10 });
      await vi.advanceTimersByTimeAsync(1000);
      say('first');
      say('second');
      await vi.advanceTimersByTimeAsync(1000);

      expect((await pending) as unknown).toMatchObject({
        ok: true,
        data: { messages: [{ text: 'first' }, { text: 'second' }], timedOut: false },
      });
      expect((await wait()).data.timedOut).toBe(true);
    });

    it('hands over at most the limit, keeping the rest for the next wait', async () => {
      await wait();
      say('one');
      say('two');
      expect((await wait({ limit: 1 })).data).toMatchObject({ messages: [{ text: 'one' }], more: true });
      expect((await wait()).data.messages).toMatchObject([{ text: 'two' }]);
    });

    it('leaves out secret rolls and what automation said, but not a person at the same browser', async () => {
      await wait();
      tab.addMessage({ name: 'Secret', text: 'secret value', tag: 'secret', timestamp: at++ });
      const sent = call('chat_send', { tabId: tab.identifier, text: 'said by automation' });
      await vi.advanceTimersByTimeAsync(100);
      expect((await sent).ok).toBe(true);
      expect((await wait()).data.messages).toEqual([]);

      say('typed by hand', Network.peerContext.userId);
      expect((await wait()).data.messages).toMatchObject([{ text: 'typed by hand' }]);
    });

    it('hands over a player’s piece once it has come to rest somewhere new', async () => {
      piece.owner = 'player';
      expect((await wait({ pieces: true })).data.timedOut).toBe(true);

      piece.location = { ...piece.location, x: 150, y: 100 };
      const moved = (await wait({ pieces: true })).data as unknown as { moves: unknown[]; timedOut: boolean };

      expect(moved).toMatchObject({
        timedOut: false,
        moves: [{ identifier: piece.identifier, fromX: 1, fromY: 1, x: 3, y: 2, unit: 'grid' }],
      });
      expect((await wait({ pieces: true })).data.timedOut).toBe(true);
      // Without asking, moves are not waited for.
      piece.location = { ...piece.location, x: 200, y: 100 };
      expect((await wait()).data.timedOut).toBe(true);
    });

    it('hands over a piece moved by hand even when it counts as automation’s own, but not one it moved itself', async () => {
      // Offline, a player's piece belongs to nobody, which is what automation's own count as.
      piece.owner = 'operator';
      expect((await wait({ pieces: true })).data.timedOut).toBe(true);

      piece.location = { ...piece.location, x: 250, y: 50 };
      const moved = (await wait({ pieces: true })).data as unknown as { moves: { identifier: string }[] };
      expect(moved.moves).toMatchObject([{ identifier: piece.identifier, x: 5, y: 1 }]);

      const sent = move({ x: 1, y: 1 });
      let settled = false;
      void sent.finally(() => (settled = true));
      for (let step = 0; step < 100 && !settled; step++) await vi.advanceTimersByTimeAsync(100);
      expect((await sent).ok).toBe(true);
      expect((await wait({ pieces: true })).data.timedOut).toBe(true);
    });

    it('waits only on the tabs named, and refuses tabs it cannot read', async () => {
      const other = new ChatTab();
      other.name = 'Chatter';
      other.initialize();
      ChatTabList.instance.addChatTab(other);
      await wait();
      other.addMessage({ name: 'Player', text: 'off topic', from: 'player', timestamp: at++ });
      expect((await wait({ tabIds: [tab.identifier] })).data.timedOut).toBe(true);
      other.plCanView = false;
      error(await call('chat_wait', { tabIds: [other.identifier] }), 'NOT_FOUND');
    });

    it('bounds the wait and forgets what it handed over when the session starts again', async () => {
      error(await call('chat_wait', { waitSeconds: 301 }), 'INVALID_ARGUMENT');
      error(await call('chat_wait', { waitSeconds: 0.5 }), 'INVALID_ARGUMENT');
      await wait();
      say('during the old session');
      policy.enable();
      expect((await wait()).data.timedOut).toBe(true);
    });

    it('ends the wait when automation is stopped', async () => {
      const pending = call('chat_wait', { waitSeconds: 10 });
      await vi.advanceTimersByTimeAsync(500);
      policy.stop();
      await vi.advanceTimersByTimeAsync(1000);
      error(await pending, 'NOT_READY');
    });
  });

  describe('pieces made by automation', () => {
    const goblin = (name = 'ゴブリン') => ({
      kind: 'character',
      data: {
        name,
        status: [{ label: 'HP', value: '16', max: '16' }],
        params: [{ label: 'LV', value: '1' }],
        commands: '2d+3【命中力／武器】',
      },
    });
    function grant() {
      policy.setScope('create_piece', true);
    }
    function created(result: AutomationResult) {
      expect(result).toMatchObject({ ok: true });
      return (result as { data: { pieces: { identifier: string; name: string; x: number; y: number }[] } }).data.pieces;
    }

    it('puts pieces from sheets in a row from the cell asked for, owned by the operator', async () => {
      grant();
      const pieces = created(
        await call('character_create', { pieces: [goblin('ゴブリンA'), goblin('ゴブリンB')], x: 2, y: 3 })
      );

      expect(pieces).toMatchObject([
        { name: 'ゴブリンA', x: 100, y: 150 },
        { name: 'ゴブリンB', x: 150, y: 150 },
      ]);
      const made = store.get<GameCharacter>(pieces[0].identifier)!;
      expect(made.owner).toBe('operator');
      expect(made.location.name).toBe('table');
      expect(made.disclosureMode).toBe('all');
    });

    it('creates one concealed body with its sheets centred at the same cell, then moves and removes it whole', async () => {
      PeerCursor.myCursor.role = PeerRole.GameMaster;
      facade.health();
      policy.enable();
      policy.setScope('move_piece', true);
      grant();
      const args = {
        pieces: [
          { ...goblin('Dragon'), data: { ...goblin('Dragon').data, width: 2, height: 2 } },
          goblin('Head'),
          goblin('Wing'),
        ],
        asParts: true,
        concealed: true,
        x: 18,
        y: 18,
      };
      expect(await call('character_create', { ...args, dryRun: true })).toMatchObject({
        ok: true,
        data: {
          pieces: [
            { name: 'Dragon', x: 900, y: 900 },
            { name: 'Head', x: 925, y: 925, bodyIndex: 0 },
            { name: 'Wing', x: 925, y: 925, bodyIndex: 0 },
          ],
        },
      });
      const all = created(await call('character_create', args));
      const [body, head, wing] = all.map(({ identifier, name }) => ({ identifier, name }));
      const identifiers = [body.identifier];
      expect(all).toMatchObject([
        { ...body, parts: [head, wing] },
        { ...head, body },
        { ...wing, body },
      ]);
      expect(await call('scene_list', { place: 'concealed' })).toMatchObject({
        ok: true,
        data: { objects: expect.arrayContaining([expect.objectContaining({ ...body, parts: [head, wing] })]) },
      });
      expect(await call('piece_reveal', { identifiers })).toMatchObject({
        ok: true,
        data: { revealed: all.map(({ identifier, x, y }) => ({ identifier, x, y })) },
      });
      expect(await call('object_get', { identifier: head.identifier })).toMatchObject({
        ok: true,
        data: { ...head, body, place: 'table' },
      });
      expect(await call('character_sheet_get', { identifier: head.identifier })).toMatchObject({
        ok: true,
        data: { ...head, body },
      });
      const headPiece = store.get<GameCharacter>(head.identifier)!;
      const bodyPiece = store.get<GameCharacter>(body.identifier)!;
      vi.mocked(DiceBot.loadGameSystemAsync).mockRestore();
      policy.setScope('send_chat', true);
      policy.setScope('edit_resource', true);
      policy.setScope('use_palette', true);
      expect(
        await call('chat_send', { tabId: tab.identifier, characterId: head.identifier, text: ':HP-5' })
      ).toMatchObject({ ok: true });
      await vi.waitFor(() => expect(headPiece.status.getValue('HP', 'now')).toBe(11));
      bodyPiece.chatPalette!.setPalette('t:HP-3');
      expect(
        await call('palette_send', {
          characterId: body.identifier,
          tabId: tab.identifier,
          lineIndex: 0,
          targetIds: [head.identifier],
        })
      ).toMatchObject({ ok: true });
      expect(tab.chatMessages.at(-1)?.text).toBe('t:HP-3 [Head]');
      await vi.waitFor(() => expect(headPiece.status.getValue('HP', 'now')).toBe(8));
      expect(bodyPiece.status.getValue('HP', 'now')).toBe(16);

      expect(await call('piece_rename', { identifier: body.identifier, name: 'Great Dragon' })).toMatchObject({
        ok: true,
      });
      expect(await call('object_get', { identifier: head.identifier })).toMatchObject({
        ok: true,
        data: { ...head, body: { ...body, name: 'Great Dragon' } },
      });
      for (const stealth of [true, false]) {
        expect(await call('piece_stealth', { identifiers, stealth })).toMatchObject({
          ok: true,
          data: { identifiers: all.map(({ identifier }) => identifier), stealth },
        });
        expect(all.map(({ identifier }) => store.get<GameCharacter>(identifier)?.stealth)).toEqual(
          Array(3).fill(stealth ? '1' : '')
        );
      }
      Config.instance.moveStrict = false;
      expect(await call('piece_move', { identifier: body.identifier, x: 4, y: 5 })).toMatchObject({ ok: true });
      expect(all.map(({ identifier }) => store.get<GameCharacter>(identifier)?.location)).toMatchObject([
        { name: 'table', x: 200, y: 250 },
        { name: 'table', x: 225, y: 275 },
        { name: 'table', x: 225, y: 275 },
      ]);
      expect(await call('piece_conceal', { identifiers })).toMatchObject({
        ok: true,
        data: { concealed: all.map(({ identifier }) => identifier) },
      });
      expect(await call('piece_remove', { identifiers })).toMatchObject({
        ok: true,
        data: { removed: all.map(({ identifier }) => identifier) },
      });
      expect(all.map(({ identifier }) => store.get<GameCharacter>(identifier)?.location.name)).toEqual([
        'graveyard',
        'graveyard',
        'graveyard',
      ]);
    });

    it('lays out source groups in a row by body without reordering the returned sheets', async () => {
      grant();
      const args = {
        pieces: [goblin('Head'), goblin('Dragon A'), goblin('Dragon B'), goblin('Wing'), goblin('Tail')],
        groups: [
          { body: 1, parts: [0] },
          { body: 2, parts: [3, 4] },
        ],
        asParts: true,
        disclosure: 'all',
        unit: 'px',
        x: 900,
        y: 950,
      };
      expect(await call('character_create', { ...args, dryRun: true })).toMatchObject({
        ok: true,
        data: {
          pieces: [
            { name: 'Head', x: 900, y: 950, bodyIndex: 1 },
            { name: 'Dragon A', x: 900, y: 950 },
            { name: 'Dragon B', x: 950, y: 950 },
            { name: 'Wing', x: 950, y: 950, bodyIndex: 2 },
            { name: 'Tail', x: 950, y: 950, bodyIndex: 2 },
          ],
        },
      });
      const [head, first, second, wing, tail] = created(await call('character_create', args));
      const ref = ({ identifier, name }: { identifier: string; name: string }) => ({ identifier, name });
      expect([head, first, second, wing, tail]).toMatchObject([
        { body: ref(first) },
        { parts: [ref(head)] },
        { parts: [ref(wing), ref(tail)] },
        { body: ref(second) },
        { body: ref(second) },
      ]);
      expect(store.get<GameCharacter>(tail.identifier)?.disclosureMode).toBe('all');
    });

    it('refuses overlapping, nested and out-of-range group indexes before creating anything', async () => {
      grant();
      const args = { pieces: [goblin('Body'), goblin('First'), goblin('Second')], asParts: true, x: 2, y: 3 };
      for (const groups of [
        [{ body: 0, parts: [1, 1] }],
        [
          { body: 0, parts: [1] },
          { body: 1, parts: [2] },
        ],
        [{ body: 0, parts: [3] }],
        [{ body: 0, parts: ['1'] }],
        null,
      ]) {
        error(await call('character_create', { ...args, groups }), 'INVALID_ARGUMENT');
      }
      expect(store.getObjects(GameCharacter)).toEqual([piece]);
    });

    it('checks the master role, the room ownership limit, and the attach rules before changing any links', async () => {
      grant();
      const [part] = created(await call('character_create', { pieces: [goblin('Part')], x: 4, y: 5 }));
      const args = { identifier: part.identifier, bodyIdentifier: piece.identifier };
      error(await call('piece_part_set', args), 'FORBIDDEN');

      PeerCursor.myCursor.role = PeerRole.GameMaster;
      facade.health();
      policy.enable();
      grant();
      Config.instance.automationOwnedOnly = true;
      const character = store.get<GameCharacter>(part.identifier)!;
      error(await call('piece_part_set', args), 'INVALID_ARGUMENT');
      character.location = { ...piece.location };
      piece.owner = 'player';
      error(await call('piece_part_set', args), 'NOT_FOUND');
      Config.instance.automationOwnedOnly = false;

      expect(await call('piece_part_set', { ...args, dryRun: true })).toMatchObject({
        ok: true,
        data: { body: { identifier: piece.identifier }, dryRun: true },
      });
      expect(character.ridingOn).toBe('');
      expect(await call('piece_part_set', args)).toMatchObject({ ok: true });
      expect(character.ridingOn).toBe(piece.identifier);
      error(
        await call('piece_part_set', { identifier: piece.identifier, bodyIdentifier: part.identifier }),
        'INVALID_ARGUMENT'
      );

      Config.instance.automationOwnedOnly = true;
      piece.owner = 'operator';
      character.owner = 'player';
      error(await call('piece_conceal', { identifiers: [piece.identifier] }), 'NOT_FOUND');
      error(await call('piece_stealth', { identifiers: [piece.identifier], stealth: true }), 'NOT_FOUND');
      expect(piece.location.name).toBe('table');
      expect(piece.stealth).toBe('');
      character.owner = 'operator';
      expect(await call('piece_part_set', { identifier: part.identifier, bodyIdentifier: null })).toMatchObject({
        ok: true,
        data: { body: null },
      });
      expect(character.isWrittenAsPart).toBe(false);
    });

    it('dresses every piece in the picture asked for, as an NPC drawn for the scene', async () => {
      grant();
      const bytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 3]);
      const identifier = await calcSHA256Async(bytes.buffer);
      vi.spyOn(ImageStorage.instance, 'addAsync').mockResolvedValue(null as never);

      const [npc] = created(
        await call('character_create', {
          pieces: [goblin('店主')],
          x: 1,
          y: 1,
          image: identifier,
          images: [{ identifier, type: 'image/webp', data: btoa(String.fromCharCode(...bytes)) }],
        })
      );

      const made = store.get<GameCharacter>(npc.identifier)!;
      expect(made.imageDataElement?.getFirstElementByName('imageIdentifier')?.value).toBe(identifier);
      error(
        await call('character_create', { pieces: [goblin('x')], x: 1, y: 1, image: 'face.png' }),
        'INVALID_ARGUMENT'
      );
    });

    it('updates a piece where it stands after it grows, keeping its identifier', async () => {
      grant();
      const [made] = created(
        await call('character_create', { pieces: [goblin('ノア')], x: 1, y: 1, imageHeight: 150 })
      );
      const piece = store.get<GameCharacter>(made.identifier)!;
      expect([piece.specifyKomaImageFlag, piece.komaImageHeight]).toEqual([true, 150]);

      const updated = await call('character_update', {
        identifier: made.identifier,
        status: [
          { label: 'HP', max: 22 },
          { label: 'MP', value: 9, max: 12 },
        ],
        commands: ['2d+5【命中力／武器】', 'k20+6【ダメージ】'].join('\n'),
        imageHeight: 0,
      });

      expect(updated).toMatchObject({
        ok: true,
        data: {
          identifier: made.identifier,
          status: [
            { label: 'HP', value: 16, max: 22 },
            { label: 'MP', value: 9, max: 12 },
          ],
          paletteLines: 2,
          imageHeight: 0,
        },
      });
      expect(piece.chatPalette?.getPalette()).toEqual(['2d+5【命中力／武器】', 'k20+6【ダメージ】']);
      expect(piece.specifyKomaImageFlag).toBe(false);
      error(
        await call('character_update', { identifier: made.identifier, status: [{ label: 'LV', max: 2 }] }),
        'INVALID_ARGUMENT'
      );
      error(
        await call('character_update', { identifier: made.identifier, status: [{ label: '運', value: 1 }] }),
        'INVALID_ARGUMENT'
      );
      error(await call('character_update', { identifier: made.identifier }), 'INVALID_ARGUMENT');
      expect(DataElement.findElementByReference(piece.rootDataElement!, 'HP')?.value).toBe(22);
      // A maximum lowered below what is left takes what is left down with it.
      expect(
        await call('character_update', { identifier: made.identifier, status: [{ label: 'HP', max: 10 }] })
      ).toMatchObject({
        data: { status: [{ label: 'HP', value: 10, max: 10 }] },
      });
      policy.setScope('create_piece', false);
      error(await call('character_update', { identifier: made.identifier, imageHeight: 100 }), 'FORBIDDEN');
    });

    describe('from this tool’s own XML', () => {
      // happy-dom cannot read dotted attribute names such as location.name, which browsers read; the
      // end-to-end test reads a piece with them.
      const xml = (name: string, image = '') => `<character disclosureMode="all" owner="someone">
  <data name="character">
    <data name="image"><data type="image" name="imageIdentifier">${image}</data></data>
    <data name="common"><data name="name">${name}</data><data name="size">2</data><data name="altitude">0</data></data>
    <data name="detail">
      <data role="section" name="パラメータ"><data role="group" name="基本">
        <data fieldType="number" role="field" name="命中力修正">1</data>
        <data fieldType="calc" role="field" name="命中力固定値" formula="10+命中力修正">10</data>
      </data></data>
    </data>
  </data>
  <chat-palette dicebot="SwordWorld2.5">2d6+3 【命中力判定】</chat-palette>
</character>`;

      it('builds a piece as a dropped file would, owned by the operator and placed as asked', async () => {
        grant();
        const [made] = created(
          await call('character_create', { pieces: [xml('トロール')], x: 2, y: 3, disclosure: 'gm', concealed: false })
        );

        const piece = store.get<GameCharacter>(made.identifier)!;
        expect(made).toMatchObject({ name: 'トロール', x: 100, y: 150, size: 2 });
        expect(piece.owner).toBe('operator');
        expect(piece.disclosureMode).toBe('gm');
        expect(piece.chatPalette?.dicebot).toBe('SwordWorld2.5');
        const sheet = await call('character_sheet_get', { identifier: made.identifier, paths: ['パラメータ'] });
        expect(JSON.stringify(sheet)).toContain('"path":"パラメータ/基本/命中力固定値","type":"calc","value":"11"');
      });

      it('takes only a piece, never room data or a chat tab', async () => {
        grant();
        const before = store.getObjects(GameCharacter).length;
        for (const sheet of ['<chat-tab name="x"></chat-tab>', '<room></room>', 'not xml at all']) {
          error(await call('character_create', { pieces: [xml('ゴブリン'), sheet], x: 0, y: 0 }), 'INVALID_ARGUMENT');
        }
        expect(store.getObjects(GameCharacter)).toHaveLength(before);
      });

      it('adds the picture a piece wears under the identifier it names, after checking the bytes', async () => {
        grant();
        const bytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4]);
        const identifier = await calcSHA256Async(bytes.buffer);
        const data = btoa(String.fromCharCode(...bytes));
        // A test DOM cannot decode a picture to make its thumbnail, so the storage itself is left out.
        const added = vi.spyOn(ImageStorage.instance, 'addAsync').mockResolvedValue(null as never);

        error(
          await call('character_create', {
            pieces: [xml('ゴブリン', identifier)],
            x: 0,
            y: 0,
            images: [{ identifier: 'f'.repeat(64), type: 'image/webp', data }],
          }),
          'INVALID_ARGUMENT'
        );
        expect(added).not.toHaveBeenCalled();

        const [made] = created(
          await call('character_create', {
            pieces: [xml('ゴブリン', identifier)],
            x: 0,
            y: 0,
            images: [{ identifier, type: 'image/webp', data }],
          })
        );
        expect(added).toHaveBeenCalledTimes(1);
        expect((added.mock.calls[0][0] as File).name).toBe(`${identifier}.webp`);
        const worn = store
          .get<GameCharacter>(made.identifier)!
          .imageDataElement?.getFirstElementByName('imageIdentifier');
        expect(worn?.value).toBe(identifier);
      });
    });

    it('gives the pieces the dice bot asked for, which a sheet from another tool does not name', async () => {
      grant();
      const [made] = created(
        await call('character_create', { pieces: [goblin()], x: 0, y: 0, dicebot: 'SwordWorld2.5' })
      );
      expect(store.get<GameCharacter>(made.identifier)!.chatPalette?.dicebot).toBe('SwordWorld2.5');
    });

    it('keeps what a piece says about itself to the game master by default when run by one', async () => {
      PeerCursor.myCursor.role = PeerRole.GameMaster;
      facade.health();
      policy.enable();
      grant();
      const [piece] = created(await call('character_create', { pieces: [goblin()], x: 0, y: 0 }));
      expect(store.get<GameCharacter>(piece.identifier)!.disclosureMode).toBe('gm');

      expect(await call('piece_disclose', { identifier: piece.identifier, disclosure: 'all' })).toMatchObject({
        ok: true,
        data: { disclosure: 'all' },
      });
      expect(store.get<GameCharacter>(piece.identifier)!.disclosureMode).toBe('all');
    });

    it('renames a character, so what speaks for it follows, and refuses an empty name', async () => {
      PeerCursor.myCursor.role = PeerRole.GameMaster;
      facade.health();
      policy.enable();
      grant();
      const [piece] = created(await call('character_create', { pieces: [goblin()], x: 0, y: 0 }));

      expect(await call('piece_rename', { identifier: piece.identifier, name: '  青い肌の巨人 ' })).toMatchObject({
        ok: true,
        data: { name: '青い肌の巨人' },
      });
      expect(store.get<GameCharacter>(piece.identifier)!.name).toBe('青い肌の巨人');
      error(await call('piece_rename', { identifier: piece.identifier, name: '   ' }), 'INVALID_ARGUMENT');
      expect(await call('piece_rename', { identifier: piece.identifier, name: 'x', dryRun: true })).toMatchObject({
        ok: true,
        data: { dryRun: true },
      });
      expect(store.get<GameCharacter>(piece.identifier)!.name).toBe('青い肌の巨人');
    });

    it('locks and unlocks its own pieces, and still moves a piece it locked', async () => {
      PeerCursor.myCursor.role = PeerRole.GameMaster;
      facade.health();
      policy.enable();
      grant();
      const [piece] = created(await call('character_create', { pieces: [goblin()], x: 0, y: 0 }));

      expect(await call('piece_lock', { identifiers: [piece.identifier] })).toMatchObject({
        ok: true,
        data: { locked: true },
      });
      expect(store.get<GameCharacter>(piece.identifier)!.isLock).toBe(true);
      policy.setScope('move_piece', true);
      // Whatever the table's movement rules say, the lock is not what stops the one who owns the piece.
      expect(await call('piece_move', { identifier: piece.identifier, x: 3, y: 3 })).not.toMatchObject({
        error: { code: 'LOCKED' },
      });

      await call('piece_lock', { identifiers: [piece.identifier], locked: false });
      expect(store.get<GameCharacter>(piece.identifier)!.isLock).toBe(false);
    });

    it('builds nothing when a sheet cannot be read, the row runs off the table, or on a dry run', async () => {
      grant();
      const before = store.getObjects(GameCharacter).length;
      error(await call('character_create', { pieces: [goblin(), { nonsense: true }], x: 0, y: 0 }), 'INVALID_ARGUMENT');
      error(await call('character_create', { pieces: [goblin(), goblin()], x: 19, y: 0 }), 'INVALID_ARGUMENT');
      expect(await call('character_create', { pieces: [goblin()], x: 0, y: 0, dryRun: true })).toMatchObject({
        ok: true,
        data: { pieces: [{ name: 'ゴブリン', x: 0, y: 0 }], dryRun: true },
      });
      expect(store.getObjects(GameCharacter)).toHaveLength(before);
    });

    it('needs its own grant and refuses guests', async () => {
      error(await call('character_create', { pieces: [goblin()], x: 0, y: 0 }), 'FORBIDDEN');
      PeerCursor.myCursor.role = 'guest';
      facade.health();
      policy.enable();
      grant();
      error(await call('character_create', { pieces: [goblin()], x: 0, y: 0 }), 'FORBIDDEN');
    });

    describe('out of sight', () => {
      function beGameMaster() {
        PeerCursor.myCursor.role = PeerRole.GameMaster;
        facade.health();
        policy.enable();
        grant();
      }
      async function hide(name = 'ドレイク') {
        const [made] = created(await call('character_create', { pieces: [goblin(name)], x: 4, y: 5, concealed: true }));
        return made;
      }
      const names = async (args: Record<string, unknown>) =>
        ((await call('scene_list', args)) as { data: { objects: { name: string }[] } }).data.objects.map(
          (object) => object.name
        );

      it('keeps a piece put out early off every table, where it stood, yet readable to the master', async () => {
        beGameMaster();
        const made = await hide();

        const piece = store.get<GameCharacter>(made.identifier)!;
        expect(piece.location).toMatchObject({ name: 'concealed', x: 200, y: 250 });
        expect(await names({})).not.toContain('ドレイク');
        expect(await names({ place: 'concealed' })).toEqual(['ドレイク']);
        expect(await call('object_get', { identifier: made.identifier })).toMatchObject({
          ok: true,
          data: { place: 'concealed' },
        });
        expect((await call('character_sheet_get', { identifier: made.identifier, paths: ['リソース'] })).ok).toBe(true);
        expect((await call('palette_get', { identifier: made.identifier })).ok).toBe(true);
      });

      it('puts a piece on the table into stealth and brings it out, for the master alone', async () => {
        beGameMaster();
        const made = await hide();
        await call('piece_reveal', { identifiers: [made.identifier] });
        const piece = store.get<GameCharacter>(made.identifier)!;

        expect(
          await call('piece_stealth', { identifiers: [made.identifier], stealth: true, dryRun: true })
        ).toMatchObject({ ok: true, data: { dryRun: true } });
        expect(piece.stealth).not.toBe('1');

        expect(await call('piece_stealth', { identifiers: [made.identifier], stealth: true })).toMatchObject({
          ok: true,
          data: { stealth: true, identifiers: [made.identifier] },
        });
        expect(piece.stealth).toBe('1');
        expect((await call('piece_stealth', { identifiers: [made.identifier], stealth: false })).ok).toBe(true);
        expect(piece.stealth).toBe('');
        error(await call('piece_stealth', { identifiers: [made.identifier], stealth: 'yes' }), 'INVALID_ARGUMENT');
      });

      it('checks a line against the room without saying it', async () => {
        beGameMaster();
        const said = TestBed.inject(ObjectStore).getObjects(ChatMessage).length;

        const fine = await call('chat_check', { text: 'こんにちは' });
        expect(fine).toMatchObject({ ok: true, data: { ok: true, problems: [] } });

        const made = await hide();
        const checked = await call('chat_check', { text: ':存在しない項目-5', characterId: made.identifier });
        expect(checked).toMatchObject({
          ok: true,
          data: { problems: [{ code: 'res.unknownStatus', line: 1 }] },
        });
        expect(TestBed.inject(ObjectStore).getObjects(ChatMessage)).toHaveLength(said);
      });

      it('moves the story clock, and only answers the time when given nothing', async () => {
        beGameMaster();
        policy.setScope('prepare_room', true);
        const clock = TestBed.inject(GameClockService);
        const periods = clock.periods();

        const before = await call('game_clock_set', {});
        expect(before).toMatchObject({ ok: true, data: { periods: [...periods] } });

        expect(await call('game_clock_set', { day: 3, period: periods[0] })).toMatchObject({ ok: true });
        expect(clock.clock()).toMatchObject({ day: 3, period: 0 });

        expect((await call('game_clock_set', { steps: 1 })).ok).toBe(true);
        expect(clock.clock().period).toBe(1);

        error(await call('game_clock_set', { period: 'no such hour' }), 'INVALID_ARGUMENT');
        error(await call('game_clock_set', { steps: 99 }), 'INVALID_ARGUMENT');
      });

      it('brings it back where it stood, and puts it out of sight again', async () => {
        beGameMaster();
        const made = await hide();

        expect(await call('piece_reveal', { identifiers: [made.identifier] })).toMatchObject({
          ok: true,
          data: { revealed: [{ identifier: made.identifier, x: 200, y: 250 }] },
        });
        expect(store.get<GameCharacter>(made.identifier)!.location.name).toBe('table');
        error(await call('piece_reveal', { identifiers: [made.identifier] }), 'NOT_FOUND');

        expect((await call('piece_conceal', { identifiers: [made.identifier] })).ok).toBe(true);
        expect(store.get<GameCharacter>(made.identifier)!.location).toMatchObject({ name: 'concealed', x: 200 });
      });

      it('limits concealment to the GM and respects ownership when the limit is on', async () => {
        grant();
        error(await call('character_create', { pieces: [goblin()], x: 0, y: 0, concealed: true }), 'FORBIDDEN');
        error(await call('piece_conceal', { identifiers: [piece.identifier] }), 'FORBIDDEN');

        beGameMaster();
        const players = GameCharacter.create('PC', 1, '');
        players.owner = 'player';
        players.location = { name: 'table', x: 100, y: 100 };
        error(await call('piece_conceal', { identifiers: [players.identifier] }), 'NOT_FOUND');
        expect(players.location.name).toBe('table');
      });

      it.each(['player', ''])('lets an unrestricted GM conceal and reveal with owner %j', async (owner) => {
        beGameMaster();
        Config.instance.automationOwnedOnly = false;
        piece.owner = owner;
        const args = { identifiers: [piece.identifier] };
        expect(await call('piece_conceal', args)).toMatchObject({ ok: true });
        expect(piece.location.name).toBe('concealed');
        expect(await call('piece_rename', { identifier: piece.identifier, name: 'Renamed' })).toMatchObject({
          ok: true,
        });
        expect(await call('piece_reveal', args)).toMatchObject({ ok: true });
        expect(piece.location.name).toBe('table');
        expect(piece.owner).toBe(owner);
      });

      it('lets an unrestricted GM reveal and lock a note owned by a different seat', async () => {
        beGameMaster();
        Config.instance.automationOwnedOnly = false;
        policy.setScope('prepare_room', true);
        const created = await call('note_create', { title: 'Handout', text: '', x: 0, y: 0, concealed: true });
        expect(created.ok).toBe(true);
        const note = store.get<TextNote>((created as { data: { identifier: string } }).data.identifier)!;
        note.owner = 'player';
        const args = { identifiers: [note.identifier] };
        expect(await call('piece_reveal', args)).toMatchObject({ ok: true });
        expect(await call('piece_lock', args)).toMatchObject({ ok: true });
        expect(note.isLock).toBe(true);
      });

      it.each([
        ['pl', false],
        ['gm', true],
      ] as const)('keeps ownership required for %s with the limit set to %s', async (role, limit) => {
        PeerCursor.myCursor.role = role;
        facade.health();
        policy.enable();
        grant();
        Config.instance.automationOwnedOnly = limit;
        piece.owner = 'player';
        const args = { identifiers: [piece.identifier] };
        error(await call('piece_lock', args), 'NOT_FOUND');
        piece.location = { ...piece.location, name: 'concealed' };
        error(await call('piece_rename', { identifier: piece.identifier, name: 'Renamed' }), 'NOT_FOUND');
      });

      it('lets an owner who is not the master read what is theirs out of sight, but nobody else’s', async () => {
        beGameMaster();
        const made = await hide();
        const others = GameCharacter.create('Other', 1, '');
        others.owner = 'someone';
        others.location = { name: 'concealed', x: 0, y: 0 };

        PeerCursor.myCursor.role = 'pl';
        facade.health();
        policy.enable();
        expect(await names({ place: 'concealed' })).toEqual(['ドレイク']);
        error(await call('character_sheet_get', { identifier: others.identifier }), 'NOT_FOUND');
        expect((await call('character_sheet_get', { identifier: made.identifier })).ok).toBe(true);
      });
    });

    it('treats what nobody owns as its own when offline, where there is no user id to own it by', async () => {
      PeerCursor.myCursor.userId = '';
      facade.health();
      policy.enable();
      grant();
      const [made] = created(await call('character_create', { pieces: [goblin()], x: 0, y: 0, disclosure: 'gm' }));
      const someones = GameCharacter.create('PC', 1, '');
      someones.owner = 'someone';
      someones.location = { name: 'table', x: 100, y: 100 };

      expect((await call('piece_disclose', { identifier: made.identifier, disclosure: 'all' })).ok).toBe(true);
      expect((await call('piece_remove', { identifiers: [made.identifier] })).ok).toBe(true);
      expect(store.get<GameCharacter>(made.identifier)!.location.name).toBe('graveyard');
      error(await call('piece_remove', { identifiers: [someones.identifier] }), 'NOT_FOUND');
    });

    it('clears away its own pieces to the graveyard, and never a player’s', async () => {
      grant();
      const [made] = created(await call('character_create', { pieces: [goblin()], x: 0, y: 0 }));
      const players = GameCharacter.create('PC', 1, '');
      players.owner = 'player';
      players.location = { name: 'table', x: 100, y: 100 };

      error(await call('piece_remove', { identifiers: [made.identifier, players.identifier] }), 'NOT_FOUND');
      error(await call('piece_disclose', { identifier: players.identifier, disclosure: 'gm' }), 'NOT_FOUND');
      expect(store.get<GameCharacter>(made.identifier)!.location.name).toBe('table');

      expect(await call('piece_remove', { identifiers: [made.identifier] })).toMatchObject({
        ok: true,
        data: { removed: [made.identifier] },
      });
      expect(store.get<GameCharacter>(made.identifier)!.location.name).toBe('graveyard');
      expect(players.location.name).toBe('table');
    });
  });

  describe('preparing the room', () => {
    function beGameMaster() {
      PeerCursor.myCursor.role = PeerRole.GameMaster;
      facade.health();
      policy.enable();
      policy.setScope('prepare_room', true);
      policy.setScope('create_piece', true);
    }

    it('lists every table with the one in view', async () => {
      const other = new GameTable();
      other.name = 'Town';
      other.initialize();

      const result = await call('table_list');

      expect(result).toMatchObject({ ok: true });
      const tables = (result as { data: { tables: { identifier: string; viewing: boolean }[] } }).data.tables;
      expect(tables.find((t) => t.identifier === table.identifier)?.viewing).toBe(true);
      expect(tables.find((t) => t.identifier === other.identifier)?.viewing).toBe(false);
    });

    it('leaves setting the room up to the game master with its own grant', async () => {
      policy.setScope('prepare_room', true);
      error(await call('chat_tab_create', { name: 'メイン' }), 'FORBIDDEN');

      PeerCursor.myCursor.role = PeerRole.GameMaster;
      facade.health();
      policy.enable();
      error(await call('chat_tab_create', { name: 'メイン' }), 'FORBIDDEN');
    });

    it('points everyone at a piece or a cell of the table in view', async () => {
      beGameMaster();
      const sent: unknown[] = [];
      const focus = TestBed.inject(SharedFocusService);
      vi.spyOn(focus, 'showPoint').mockImplementation((x, y) => {
        sent.push({ x, y });
        return { table: table.identifier, x, y };
      });
      vi.spyOn(focus, 'showPiece').mockImplementation((object) => {
        sent.push(object.identifier);
        return { table: table.identifier, x: 0, y: 0, identifier: object.identifier };
      });

      expect((await call('view_focus', { x: 2, y: 3 })).ok).toBe(true);
      expect((await call('view_focus', { identifier: piece.identifier })).ok).toBe(true);
      expect(sent).toEqual([{ x: 125, y: 175 }, piece.identifier]);
      error(await call('view_focus', { x: 99, y: 0 }), 'INVALID_ARGUMENT');
      error(await call('view_focus', { identifier: 'nothing' }), 'NOT_FOUND');
    });

    describe('exploring the board', () => {
      function door(name = '扉'): Terrain {
        const terrain = Terrain.create(name, 1, 0.2, 2, '', '');
        terrain.doorStyle = DoorStyle.SWING;
        terrain.location = { ...terrain.location, x: 100, y: 50 };
        table.appendChild(terrain);
        return terrain;
      }

      it('lifts the fog from a room as if the party had seen it', async () => {
        beGameMaster();
        table.fogEnabled = true;

        expect(await call('fog_reveal', { x: 1, y: 1, w: 3, h: 2 })).toMatchObject({ ok: true, data: { revealed: 6 } });
        expect(await call('fog_reveal', { x: 1, y: 1, w: 3, h: 2 })).toMatchObject({ ok: true, data: { revealed: 0 } });
        const grid = cellGridOf(table.width, table.height, table.gridSize, table.gridType);
        expect(
          fogMemoryOn(table)!
            .read(grid)
            .get(cellIndexOf(grid, 2, 2))
        ).toBe(true);
        error(await call('fog_reveal', { x: 19, y: 0, w: 3, h: 1 }), 'INVALID_ARGUMENT');
        table.fogMode = 'hard';
        error(await call('fog_reveal', { x: 0, y: 0, w: 1, h: 1 }), 'INVALID_ARGUMENT');
      });

      it('lists the doors and opens one, bringing a hidden one out first', async () => {
        beGameMaster();
        const hidden = door('隠し扉');
        TestBed.inject(ConcealmentService).conceal(hidden);

        const listed = await call('terrain_list');
        expect(listed).toMatchObject({
          ok: true,
          data: { items: [{ identifier: hidden.identifier, kind: 'door', x: 2, y: 1, open: false, concealed: true }] },
        });
        expect(await call('door_set', { identifier: hidden.identifier, open: true })).toMatchObject({
          ok: true,
          data: { open: true, found: true },
        });
        expect(hidden.isDoorOpen).toBe(true);
        expect(TestBed.inject(ConcealmentService).isConcealed(hidden)).toBe(false);
        error(await call('door_set', { identifier: piece.identifier, open: true }), 'NOT_FOUND');
      });

      it('locks a door so it stays shut, and says so in the listing', async () => {
        beGameMaster();
        const sealed = door('結晶の扉');

        expect(await call('door_set', { identifier: sealed.identifier, open: false, locked: true })).toMatchObject({
          ok: true,
          data: { open: false, locked: true },
        });
        expect(sealed.canSwingDoor).toBe(false);
        expect(await call('terrain_list')).toMatchObject({
          data: { items: [{ identifier: sealed.identifier, kind: 'door', locked: true }] },
        });
        expect(await call('door_set', { identifier: sealed.identifier, locked: false })).toMatchObject({
          data: { locked: false },
        });
        error(await call('door_set', { identifier: sealed.identifier, locked: 'yes' }), 'INVALID_ARGUMENT');
      });

      it('lets a player press a door as clicking it does: it swings, unless it is locked', async () => {
        const plain = door('扉');
        // Pressing is a table interaction, granted with moving pieces.
        policy.setScope('move_piece', true);

        expect(await call('door_press', { x: 2, y: 1 })).toMatchObject({ ok: true, data: { open: true, swung: true } });
        expect(plain.isDoorOpen).toBe(true);
        plain.isDoorLocked = true;
        plain.isDoorOpen = false;
        expect(await call('door_press', { x: 2, y: 1 })).toMatchObject({
          ok: true,
          data: { open: false, locked: true, swung: false },
        });
        expect(plain.isDoorOpen).toBe(false);
        error(await call('door_press', { x: 9, y: 9 }), 'NOT_FOUND');
        error(await call('door_press', { x: -1, y: 1 }), 'INVALID_ARGUMENT');
      });

      it('has nothing to press a switch with where the board has not handed it in', async () => {
        policy.setScope('move_piece', true);
        error(await call('switch_press', { x: 1, y: 1 }), 'NOT_READY');
      });

      it('gives the ground a building covers, so a cell beside it can be picked', async () => {
        beGameMaster();
        const building = Terrain.create('建物', 2, 3, 2, '', '');
        building.location = { name: 'table', x: 250, y: 200 };
        table.appendChild(building);

        const listed = (await call('terrain_list', { walls: true })) as { data: { items: Record<string, unknown>[] } };

        expect(listed.data.items.find((item) => item['identifier'] === building.identifier)).toMatchObject({
          x: 5,
          y: 4,
          w: 2,
          h: 3,
        });
        building.destroy();
      });

      it('lists a wall that starts outside the rectangle and runs into it, but not one beside it', async () => {
        beGameMaster();
        // A wall from x 0 to 6 along row 3, and another wholly west of the rectangle.
        const long = Terrain.create('壁', 6, 1, 3, '', '');
        long.location = { name: 'table', x: 0, y: 150 };
        const beside = Terrain.create('壁', 2, 1, 3, '', '');
        beside.location = { name: 'table', x: 0, y: 250 };
        table.appendChild(long);
        table.appendChild(beside);

        const listed = (await call('terrain_list', { x: 4, y: 2, w: 4, h: 4, walls: true })) as {
          data: { items: Record<string, unknown>[] };
        };

        const ids = listed.data.items.map((item) => item['identifier']);
        expect(ids).toContain(long.identifier);
        expect(ids).not.toContain(beside.identifier);
        long.destroy();
        beside.destroy();
      });

      it('lists the notes on the table and those put out of sight, with the cells they cover', async () => {
        beGameMaster();
        const out = TextNote.create('パン屋', '', 14, 3, 1);
        out.location = { name: 'table', x: 100, y: 150 };
        const away = TextNote.create('古物商', '', 14, 3, 1);
        away.location = { name: 'table', x: 300, y: 150 };
        TestBed.inject(ConcealmentService).conceal(away);

        expect(await call('scene_list')).toMatchObject({
          ok: true,
          data: { notes: [{ identifier: out.identifier, title: 'パン屋', x: 2, y: 3, w: 3, h: 1, unit: 'grid' }] },
        });
        expect(await call('scene_list', { place: 'concealed' })).toMatchObject({
          ok: true,
          data: { notes: [{ identifier: away.identifier, title: '古物商' }] },
        });
        out.destroy();
        away.destroy();
      });

      it('stands a light that everyone sees', async () => {
        beGameMaster();

        const placed = await call('light_place', { x: 4, y: 5, kind: 'brazier', name: '祭壇の火' });
        expect(placed).toMatchObject({ ok: true, data: { name: '祭壇の火', x: 4, y: 5 } });
        const light = store.get<LightSource>((placed as { data: { identifier: string } }).data.identifier)!;
        expect(light.lightRevealToAll).toBe(true);
        expect(light.parent).toBe(table);
        error(await call('light_place', { x: 4, y: 5, kind: 'laser' }), 'INVALID_ARGUMENT');
      });

      it('lays ground that does something when pressed, and takes it away again', async () => {
        beGameMaster();

        const laid = await call('switch_set', {
          x: 2,
          y: 3,
          w: 2,
          name: '古い宝箱',
          shownTo: 'room',
          repeat: 'once',
          range: 2,
          actions: [
            { kind: 'say', text: '蓋がきしむ' },
            { kind: 'secret', text: '底に鍵がある', to: 'presser', delayMs: 500 },
          ],
        });
        expect(laid).toMatchObject({ ok: true, data: { kind: 'ground', name: '古い宝箱', x: 2, y: 3, w: 2, h: 1 } });
        const identifier = (laid as { data: { identifier: string } }).data.identifier;
        const ground = store.get<TableTrigger>(identifier)!;
        expect(ground.parent).toBe(table);
        expect(ground.moment).toBe('press');
        expect(ground.pressSwitch?.def).toMatchObject({
          repeat: 'once',
          range: 2,
          actions: [
            { kind: 'say', text: '蓋がきしむ' },
            { kind: 'secret', to: 'presser', delayMs: 500 },
          ],
        });

        expect(await call('switch_list')).toMatchObject({
          ok: true,
          data: { items: [{ identifier, kind: 'ground', name: '古い宝箱', repeat: 'once', pressed: false }] },
        });

        expect(await call('switch_set', { identifier, label: '調べる' })).toMatchObject({
          ok: true,
          data: { label: '調べる', repeat: 'once' },
        });

        expect(await call('switch_set', { identifier, remove: true })).toMatchObject({
          ok: true,
          data: { removed: true },
        });
        expect(store.get(identifier)).toBeNull();
      });

      it('lays an area effect and sets the weather', async () => {
        beGameMaster();

        const laid = await call('ambience_set', {
          kind: 'swamp',
          x: 3,
          y: 2,
          w: 5,
          h: 4,
          density: 'thick',
          shownTo: 'sight',
          blocksSight: true,
          name: '毒の沼',
        });
        expect(laid).toMatchObject({ ok: true, data: { kind: 'swamp', name: '毒の沼', x: 3, y: 2, w: 5, h: 4 } });
        const identifier = (laid as { data: { identifier: string } }).data.identifier;
        const area = store.get<TableAmbience>(identifier)!;
        expect(area.parent).toBe(table);
        expect(area.ambienceDensity).toBe(1);
        expect(area.shows).toBe('sight');
        expect(area.blocksSight).toBe(true);

        expect(
          await call('ambience_set', { identifier, kind: 'water', surfaceHeight: 1.5, brightness: 'dim' })
        ).toMatchObject({
          ok: true,
          data: { kind: 'water' },
        });
        expect(area.surface).toBe(1.5);
        expect(area.shade).toBe('dim');
        expect(await call('ambience_list')).toMatchObject({
          ok: true,
          data: { weather: null, areas: [{ identifier, kind: 'water', surfaceHeight: 1.5, brightness: 'dim' }] },
        });

        expect(await call('ambience_set', { weather: 'rain', weatherDensity: 'thin' })).toMatchObject({
          ok: true,
          data: { weather: 'rain', density: 0.3 },
        });
        expect(table.weatherKind).toBe('rain');
        await call('ambience_set', { weather: 'none' });
        expect(table.weatherKind).toBe('');

        expect(await call('ambience_set', { identifier, remove: true })).toMatchObject({
          ok: true,
          data: { removed: true },
        });
        expect(store.get(identifier)).toBeNull();
      });

      it('refuses an area effect that is not one', async () => {
        beGameMaster();

        error(await call('ambience_set', { x: 1, y: 1 }), 'INVALID_ARGUMENT');
        error(await call('ambience_set', { kind: 'rain', x: 1, y: 1 }), 'INVALID_ARGUMENT');
        error(await call('ambience_set', { kind: 'swamp', x: 1, y: 1, w: 500 }), 'INVALID_ARGUMENT');
        error(await call('ambience_set', { weather: 'swamp' }), 'INVALID_ARGUMENT');
        error(await call('ambience_set', { identifier: 'nothing', density: 'thin' }), 'NOT_FOUND');
      });

      it('refuses a switch that is not a switch', async () => {
        beGameMaster();

        error(await call('switch_set', { x: 1, y: 1, name: 'x' }), 'INVALID_ARGUMENT');
        error(await call('switch_set', { x: 1, y: 1, name: 'x', actions: [{ kind: 'carry' }] }), 'INVALID_ARGUMENT');
        error(
          await call('switch_set', { x: 1, y: 1, name: 'x', repeat: 'often', actions: [{ kind: 'say', text: 'a' }] }),
          'INVALID_ARGUMENT'
        );
        error(await call('switch_set', { identifier: 'nothing', label: 'a' }), 'NOT_FOUND');
      });

      it('keeps the ground plan and the doors to the game master', async () => {
        policy.setScope('prepare_room', true);
        error(await call('terrain_list'), 'FORBIDDEN');
        error(await call('fog_reveal', { x: 0, y: 0, w: 1, h: 1 }), 'FORBIDDEN');
        error(await call('light_place', { x: 0, y: 0 }), 'FORBIDDEN');
        error(await call('switch_list'), 'FORBIDDEN');
        error(await call('ambience_list'), 'FORBIDDEN');
        error(await call('ambience_set', { weather: 'rain' }), 'FORBIDDEN');
        error(await call('switch_set', { x: 0, y: 0, name: 'a', actions: [{ kind: 'say', text: 'a' }] }), 'FORBIDDEN');
      });
    });

    it('sets a picture behind the speakers and opens novel mode on every screen', async () => {
      beGameMaster();
      const stage = new VnStage('VnStage');
      stage.initialize();
      const bytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 7]);
      const identifier = await calcSHA256Async(bytes.buffer);
      vi.spyOn(ImageStorage.instance, 'addAsync').mockResolvedValue(null as never);
      const opened: unknown[] = [];
      let faded = 0;
      const listening = networkMessage$.subscribe((message) => {
        if (message.eventName === VN_ROOM_MODE_EVENT) opened.push(message.data);
        if (message.eventName === 'SCENE_FADE') faded++;
      });
      setNetworkIsolated(true);
      try {
        expect((await call('vn_stage', { fade: true })).ok).toBe(true);
        expect(faded).toBe(1);
        const result = await call('vn_stage', {
          open: true,
          background: identifier,
          transition: 'wipe',
          images: [{ identifier, type: 'image/webp', data: btoa(String.fromCharCode(...bytes)) }],
        });
        expect(result).toMatchObject({ ok: true, data: { background: identifier, transition: 'wipe', open: true } });
        expect(stage.backgroundImageIdentifier).toBe(identifier);
        expect(opened).toEqual([{ active: true }]);
        expect((await call('vn_stage', { open: false, background: '' })).ok).toBe(true);
        expect(stage.backgroundImageIdentifier).toBe('');
        error(await call('vn_stage', { transition: 'spin' }), 'INVALID_ARGUMENT');
        error(await call('vn_stage', { bgm: 'not-a-sound' }), 'INVALID_ARGUMENT');
        error(await call('vn_stage', { fade: 'yes' }), 'INVALID_ARGUMENT');
      } finally {
        setNetworkIsolated(false);
        listening();
      }
    });

    it('clears the speakers of the scene before when it opens or closes novel mode', async () => {
      beGameMaster();
      const stage = new VnStage('VnStage');
      stage.initialize();
      const listening = networkMessage$.subscribe(() => undefined);
      setNetworkIsolated(true);
      try {
        // The first wait only takes note of what is already said, so one is run before the notice.
        await call('chat_wait', { tabIds: [tab.identifier], waitSeconds: 1 });
        const opened = await call('vn_stage', { open: true, tabId: tab.identifier });
        expect(opened).toMatchObject({ ok: true, data: { open: true, castReset: tab.identifier } });
        expect(tab.vnPortraitResetAt).toBeGreaterThan(0);
        // The notice it leaves is automation's own, not something a player said.
        expect(await call('chat_wait', { tabIds: [tab.identifier], waitSeconds: 1 })).toMatchObject({
          ok: true,
          data: { messages: [], timedOut: true },
        });

        const before = tab.vnPortraitResetAt;
        const kept = await call('vn_stage', { open: false, resetCast: false, tabId: tab.identifier });
        expect((kept as { data: Record<string, unknown> }).data['castReset']).toBeUndefined();
        expect(tab.vnPortraitResetAt).toBe(before);
      } finally {
        setNetworkIsolated(false);
        listening();
      }
    });

    it('brings a range out of the shared inventory, moves it, lets it follow a piece and puts it away', async () => {
      beGameMaster();
      const melee = RangeArea.create('乱戦エリア（2〜5人）', 7, 11, 100);
      melee.location = { ...melee.location, name: 'common', x: 1525, y: 275 };

      expect(await call('range_list')).toMatchObject({
        ok: true,
        data: { ranges: [{ identifier: melee.identifier, place: 'common', width: 7 }] },
      });
      expect(await call('range_set', { identifier: melee.identifier, x: 4, y: 5, place: 'table' })).toMatchObject({
        ok: true,
        data: { place: 'table', x: 4, y: 5 },
      });
      expect(melee.location).toMatchObject({ name: 'table', x: 225, y: 275 });

      piece.location = { ...piece.location, x: 400, y: 100 };
      expect((await call('range_set', { identifier: melee.identifier, follow: piece.identifier })).ok).toBe(true);
      expect(melee.followingCharacterIdentifier).toBe(piece.identifier);
      expect(melee.location).toMatchObject({ x: 425, y: 125 });

      expect((await call('range_set', { identifier: melee.identifier, follow: '', place: 'common' })).ok).toBe(true);
      expect(melee.location.name).toBe('common');
      expect(melee.followingCharacterIdentifier).toBe('');
      error(await call('range_set', { identifier: melee.identifier, x: 99, y: 0 }), 'INVALID_ARGUMENT');
      error(await call('range_set', { identifier: melee.identifier, place: 'graveyard' }), 'INVALID_ARGUMENT');
      error(await call('range_set', { identifier: piece.identifier, place: 'table' }), 'NOT_FOUND');
    });

    it('places, lists, changes and removes a floor image on the active table', async () => {
      beGameMaster();
      const file = ImageStorage.instance.add('https://example.invalid/panel.png');
      const placed = await call('image_place', {
        image: file!.identifier,
        x: -1.5,
        y: 2,
        width: 4,
        height: 2,
        isLock: true,
      });
      expect(placed).toMatchObject({ ok: true, data: { x: -1.5, y: 2, width: 4, height: 2, isLock: true } });
      const identifier = table.images[0].identifier;
      error(await call('image_set', { identifier, x: 0, y: 0 }), 'LOCKED');
      error(await call('image_set', { identifier, x: 0 }), 'INVALID_ARGUMENT');
      expect(
        await call('image_set', {
          identifier,
          isLock: false,
          x: 1,
          y: 0.5,
          rotate: 90,
          opacityPercent: 25,
          zIndex: -3,
          playersCanMove: true,
        })
      ).toMatchObject({
        ok: true,
        data: { x: 1, y: 0.5, rotate: 90, opacityPercent: 25, zIndex: -3, playersCanMove: true, isLock: false },
      });
      expect(await call('image_list')).toMatchObject({ ok: true, data: { items: [{ identifier }] } });
      expect(await call('scene_list')).toMatchObject({ ok: true, data: { images: [{ identifier }] } });
      expect(await call('image_remove', { identifier })).toMatchObject({ ok: true, data: { identifier } });
      expect(table.images).toHaveLength(0);
    });

    it('leaves floor image tools to the master', async () => {
      policy.setScope('prepare_room', true);
      for (const command of ['image_list', 'image_place', 'image_set', 'image_remove'] as const) {
        error(await call(command), 'FORBIDDEN');
      }
    });

    it('leaves the ranges to the game master', async () => {
      policy.setScope('prepare_room', true);
      error(await call('range_list'), 'FORBIDDEN');
    });

    it('dresses a table in pictures, a background filter and its own music', async () => {
      beGameMaster();
      const picture = new Uint8Array([0x52, 0x49, 0x46, 0x46, 9]);
      const pictureId = await calcSHA256Async(picture.buffer);
      const music = new Uint8Array([0x49, 0x44, 0x33, 9]);
      const musicId = await calcSHA256Async(music.buffer);
      vi.spyOn(ImageStorage.instance, 'addAsync').mockResolvedValue(null as never);

      const result = await call('table_set', {
        identifier: table.identifier,
        surface: pictureId,
        background: pictureId,
        filter: 'black',
        bgm: musicId,
        images: [{ identifier: pictureId, type: 'image/webp', data: btoa(String.fromCharCode(...picture)) }],
        audios: [
          { identifier: musicId, type: 'audio/mpeg', name: 'battle.mp3', data: btoa(String.fromCharCode(...music)) },
        ],
      });

      expect(result).toMatchObject({ ok: true, data: { filter: 'black', bgm: musicId } });
      expect(table.imageIdentifier).toBe(pictureId);
      expect(table.backgroundImageIdentifier).toBe(pictureId);
      expect(table.backgroundFilterType).toBe('black');
      expect([table.tableBgm, table.tableBgmIdentifier]).toEqual(['play', musicId]);

      expect((await call('table_set', { identifier: table.identifier, bgm: 'stop', filter: 'none' })).ok).toBe(true);
      expect([table.tableBgm, table.tableBgmIdentifier]).toEqual(['stop', '']);
      expect(table.backgroundFilterType).toBe('');
      error(await call('table_set', { identifier: table.identifier, bgm: 'f'.repeat(64) }), 'NOT_FOUND');
      error(await call('table_set', { identifier: table.identifier, filter: 'sepia' }), 'INVALID_ARGUMENT');
      error(await call('table_set', { identifier: table.identifier, background: 'tavern.webp' }), 'INVALID_ARGUMENT');
      for (const audio of AudioStorage.instance.audios) AudioStorage.instance.delete(audio.identifier);
    });

    it('toggles the shared CCFOLIA setting and reports whether it applies to this screen', async () => {
      beGameMaster();
      await call('view_get');

      expect(await call('room_mode_set', { ccfoliaMode: true })).toEqual({
        ok: true,
        data: { enabled: true, active: true },
      });
      expect(Config.instance.ccfoliaMode).toBe(true);
      expect(await call('view_get')).toMatchObject({
        data: { view: { ccfoliaMode: { enabled: true, active: true } } },
      });
      expect(await call('room_mode_set', { ccfoliaMode: false })).toEqual({
        ok: true,
        data: { enabled: false, active: false },
      });
      expect(Config.instance.ccfoliaMode).toBe(false);

      TestBed.inject(TabletopDisplayPreferenceService).set(TABLETOP_MODE_SETTINGS);
      expect(await call('room_mode_set', { ccfoliaMode: true })).toEqual({
        ok: true,
        data: { enabled: true, active: false },
      });
      error(await call('room_mode_set'), 'INVALID_ARGUMENT');
      error(await call('room_mode_set', { ccfoliaMode: 'false' }), 'INVALID_ARGUMENT');
      expect(Config.instance.ccfoliaMode).toBe(true);
    });

    it.each([PeerRole.Player, PeerRole.Guest])('refuses to change the room mode for role %s', async (role) => {
      PeerCursor.myCursor.role = role;
      facade.health();
      policy.enable();
      policy.setScope('prepare_room', true);

      const existingGmRefusal = await call('table_view', { identifier: table.identifier, flat: true });
      error(existingGmRefusal, 'FORBIDDEN');
      expect(await call('room_mode_set', { ccfoliaMode: true })).toEqual(existingGmRefusal);
      expect(Config.instance.ccfoliaMode).toBe(false);
    });

    it('changes whether a table recommends being viewed laid flat', async () => {
      beGameMaster();

      expect(await call('table_view', { identifier: table.identifier, flat: true })).toMatchObject({
        ok: true,
        data: { flat: true },
      });
      expect(table.mode2d).toBe(true);
      expect(table.viewRecommendationExplicit).toBe(true);
      expect((await call('table_view', { identifier: table.identifier, flat: false })).ok).toBe(true);
      expect(table.mode2d).toBe(false);
      error(await call('table_view', { identifier: table.identifier }), 'INVALID_ARGUMENT');
      error(
        await call('table_create', { kind: 'dungeon', atmosphere: 'crypt', floor: 'moon_rock' }),
        'INVALID_ARGUMENT'
      );
    });

    it('puts another table in view for the room', async () => {
      beGameMaster();
      const town = new GameTable();
      town.name = 'Town';
      town.initialize();

      const note = TextNote.create('Bakery', '', 14, 3, 1);
      note.location = { name: 'table', x: 0, y: 0 };

      expect(await call('table_select', { identifier: town.identifier })).toMatchObject({
        ok: true,
        data: {
          identifier: town.identifier,
          standing: expect.arrayContaining([
            { identifier: note.identifier, name: 'Bakery', kind: 'note' },
            { identifier: piece.identifier, name: 'Piece', kind: 'piece' },
          ]),
        },
      });
      expect(TableSelecter.instance.viewTableIdentifier).toBe(town.identifier);
      error(await call('table_select', { identifier: piece.identifier }), 'NOT_FOUND');
    });

    it('sets the view a table recommends as it puts the table in view, when asked', async () => {
      beGameMaster();
      const town = new GameTable();
      town.name = 'Town';
      town.initialize();
      town.mode2d = false;

      expect(await call('table_select', { identifier: town.identifier, flat: true })).toMatchObject({
        ok: true,
        data: { identifier: town.identifier, flat: true },
      });
      expect(town.mode2d).toBe(true);
      expect(town.viewRecommendationExplicit).toBe(true);
      expect(await call('table_select', { identifier: table.identifier })).toMatchObject({
        data: { flat: table.mode2d },
      });
      expect(table.viewRecommendationExplicit).toBe(false);
      error(await call('table_select', { identifier: town.identifier, flat: 'yes' }), 'INVALID_ARGUMENT');
    });

    it('opens a chat tab the players cannot read, for the master’s own notes', async () => {
      beGameMaster();

      const result = await call('chat_tab_create', { name: 'GM', playersRead: false, guestsRead: false });

      expect(result).toMatchObject({ ok: true, data: { plCanView: false, plCanSpeak: false, guestCanView: false } });
      const made = store.get<ChatTab>((result as { data: { identifier: string } }).data.identifier)!;
      expect(made.name).toBe('GM');
      expect(ChatTabList.instance.chatTabs).toContain(made);
    });

    it('puts a note on the table, or keeps it out of sight until it is revealed', async () => {
      beGameMaster();

      const shown = await call('note_create', { title: '依頼書', text: 'ゴブリン退治', x: 1, y: 2 });
      expect(shown).toMatchObject({ ok: true, data: { x: 50, y: 100, concealed: false } });
      const note = store.get<TextNote>((shown as { data: { identifier: string } }).data.identifier)!;
      expect(note.text).toBe('ゴブリン退治');
      expect(note.owner).toBe('operator');

      const hidden = await call('note_create', { title: '地図', text: '', x: 0, y: 0, concealed: true });
      const id = (hidden as { data: { identifier: string } }).data.identifier;
      expect(store.get<TextNote>(id)!.location.name).toBe('concealed');
      expect((await call('piece_reveal', { identifiers: [id] })).ok).toBe(true);
      expect(store.get<TextNote>(id)!.location.name).toBe('table');

      error(await call('note_create', { title: '大きすぎる', text: '', x: 18, y: 0, width: 5 }), 'INVALID_ARGUMENT');
    });

    it('builds a plain table from a board template, wearing its picture and laid flat', async () => {
      beGameMaster();
      const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 9, 9]);
      const identifier = await calcSHA256Async(bytes.buffer);
      // A test DOM cannot decode a picture to make its thumbnail, so the storage itself is left out.
      const added = vi.spyOn(ImageStorage.instance, 'addAsync').mockResolvedValue(null as never);

      const result = await call('table_create', {
        kind: 'board',
        name: '基本戦闘',
        width: 30,
        height: 12,
        background: identifier,
        flat: true,
        images: [{ identifier, type: 'image/png', data: btoa(String.fromCharCode(...bytes)) }],
      });

      expect(result).toMatchObject({ ok: true, data: { name: '基本戦闘', width: 30, height: 12 } });
      const board = store.get<GameTable>((result as { data: { identifier: string } }).data.identifier)!;
      expect(board.imageIdentifier).toBe(identifier);
      expect(board.mode2d).toBe(true);
      expect(board.viewRecommendationExplicit).toBe(true);
      expect((added.mock.calls[0][0] as File).name).toBe(`${identifier}.png`);
      error(
        await call('table_create', { kind: 'board', name: '大きすぎる', width: 999, height: 10 }),
        'INVALID_ARGUMENT'
      );
    });

    it('keeps a board default implicit when flat was left out', async () => {
      beGameMaster();
      const result = await call('table_create', { kind: 'board', name: 'A board', defaultFlat: true });

      expect(result).toMatchObject({ ok: true });
      const board = store.get<GameTable>((result as { data: { identifier: string } }).data.identifier)!;
      expect(board.mode2d).toBe(true);
      expect(board.viewRecommendationExplicit).toBe(false);
    });

    it('says plainly when this build cannot generate maps', async () => {
      beGameMaster();
      error(await call('table_create', { kind: 'dungeon', atmosphere: 'crypt' }), 'NOT_READY');
      error(await call('table_create', { kind: 'cave', atmosphere: 'crypt' }), 'INVALID_ARGUMENT');
      error(await call('table_create', { kind: 'dungeon', atmosphere: 'crypt', roomCount: 99 }), 'INVALID_ARGUMENT');
    });
    describe('from a room template', () => {
      async function sound(seed: number) {
        const bytes = new Uint8Array([0x49, 0x44, 0x33, seed, seed, seed]);
        const identifier = await calcSHA256Async(bytes.buffer);
        return { identifier, type: 'audio/mpeg', name: `bgm-${seed}.mp3`, data: btoa(String.fromCharCode(...bytes)) };
      }
      function room(scene: string, battle: string) {
        return (
          '<room>' +
          `<game-table name="シナリオ前" width="20" height="15" bgm="${scene}"></game-table>` +
          `<game-table name="上級戦闘" width="50" height="11" bgm="${battle}" cutInIdentifiers="template-cut-in"></game-table>` +
          '<cut-in name="戦闘開始" identifier="template-cut-in"></cut-in>' +
          '<effect-preset name="炎"></effect-preset>' +
          '</room>'
        );
      }
      const tables = () => store.getObjects<GameTable>(GameTable).filter((t) => t !== table);
      afterEach(() => {
        for (const audio of AudioStorage.instance.audios) AudioStorage.instance.delete(audio.identifier);
      });

      it('builds the tables asked for with their cut-ins, taking in the music they point at', async () => {
        beGameMaster();
        const battle = await sound(1);
        const scene = await sound(2);

        const result = await call('room_template_load', {
          room: room(scene.identifier, battle.identifier),
          tables: ['上級戦闘'],
          audios: [battle],
        });

        expect(result).toMatchObject({
          ok: true,
          data: {
            tables: [{ name: '上級戦闘', width: 50, height: 11, cutIns: ['template-cut-in'] }],
            missingAudio: [],
          },
        });
        expect(tables().map((t) => t.name)).toEqual(['上級戦闘']);
        // A template saved by an older version names the music in `bgm`; the table takes it the newer way.
        expect([tables()[0].tableBgm, tables()[0].tableBgmIdentifier]).toEqual(['play', battle.identifier]);
        expect(store.get<CutIn>('template-cut-in')?.name).toBe('戦闘開始');
        expect(AudioStorage.instance.get(battle.identifier)?.name).toBe('bgm-1.mp3');
        expect(store.getObjects(EffectPreset)).toHaveLength(0);

        // Loaded again, what it keeps under its own identifier is there already, and the sound left behind is named.
        const again = await call('room_template_load', { room: room(scene.identifier, battle.identifier) });
        expect(again).toMatchObject({ ok: true, data: { skipped: 1, missingAudio: [scene.identifier] } });
        expect(tables()).toHaveLength(3);
      });

      it('lends what was owned in the save to nobody, or makes it the loader’s own with adopt', async () => {
        beGameMaster();
        const saved = (name: string) =>
          '<room><character owner="someone-who-saved"><data name="character"><data name="common">' +
          `<data name="name">${name}</data></data></data></character></room>`;
        const named = (name: string) =>
          store.getObjects<GameCharacter>(GameCharacter).find((piece) => piece.name === name);

        expect((await call('room_template_load', { room: saved('貸し') })).ok).toBe(true);
        expect(named('貸し')?.owner).toBe('');

        const adopted = await call('room_template_load', { room: saved('引き取り'), adopt: true });
        expect(named('引き取り')?.owner).toBe(PeerCursor.myCursor.userId);
        // A save keeps no identifiers; the answer names what was built with the ones it was given.
        expect(adopted).toMatchObject({
          ok: true,
          data: { pieces: [{ identifier: named('引き取り')?.identifier, name: '引き取り' }], notes: [] },
        });
        error(await call('room_template_load', { room: saved('x'), adopt: 'yes' }), 'INVALID_ARGUMENT');
      });

      it('takes the rules of play from the template, but not how far automation may reach', async () => {
        beGameMaster();
        Config.instance.automationOwnedOnly = false;

        const result = await call('room_template_load', {
          room: room('', ''),
          tables: ['シナリオ前'],
          config:
            '<config automationOwnedOnly="true" _defaultDiceBot="SwordWorld2.5" _roomVolume="0.1" _ccfoliaMode="1"></config>',
        });

        expect(result).toMatchObject({ ok: true, data: { config: true } });
        expect(Config.instance.defaultDiceBot).toBe('SwordWorld2.5');
        expect(Config.instance.automationOwnedOnly).toBe(false);
        expect(Config.instance.ccfoliaMode).toBe(true);
        expect(await call('view_get')).toMatchObject({
          ok: true,
          data: { view: { flat: true, ccfoliaMode: { enabled: true, active: true } } },
        });
      });

      it('builds nothing from a template it cannot take whole', async () => {
        beGameMaster();
        const battle = await sound(1);

        error(await call('room_template_load', { room: room('', ''), tables: ['城'] }), 'NOT_FOUND');
        error(
          await call('room_template_load', { room: room('', ''), audios: [{ ...battle, identifier: 'f'.repeat(64) }] }),
          'INVALID_ARGUMENT'
        );
        error(await call('room_template_load', { room: '<config></config>' }), 'INVALID_ARGUMENT');
        expect(tables()).toHaveLength(0);
        expect(store.get('template-cut-in')).toBeNull();
      });

      it('takes back the sounds a loaded room names but was saved without', async () => {
        beGameMaster();
        const battle = await sound(4);
        await call('room_template_load', { room: room('', battle.identifier), tables: ['上級戦闘'] });

        expect(await call('audio_restore')).toMatchObject({
          ok: true,
          data: { added: 0, missingAudio: [battle.identifier] },
        });
        expect(await call('audio_restore', { audios: [battle] })).toMatchObject({
          ok: true,
          data: { added: 1, missingAudio: [] },
        });
      });

      it('plays a sound it brings as the room music, and stops it', async () => {
        beGameMaster();
        const jukebox = new Jukebox('Jukebox');
        jukebox.initialize();
        const play = vi.spyOn(jukebox, 'play').mockImplementation(() => undefined);
        const stop = vi.spyOn(jukebox, 'stop').mockImplementation(() => undefined);
        const battle = await sound(3);

        error(await call('bgm_play', { identifier: battle.identifier }), 'NOT_FOUND');
        expect(await call('bgm_play', { identifier: battle.identifier, audios: [battle] })).toMatchObject({
          ok: true,
          data: { playing: battle.identifier, loop: true },
        });
        expect(play).toHaveBeenCalledWith(battle.identifier, true);
        const once = vi.spyOn(jukebox, 'playOnce').mockImplementation(() => undefined);
        jukebox.audioIdentifier = 'town';
        jukebox.isPlaying = true;
        expect((await call('bgm_play', { identifier: battle.identifier, loop: false })).ok).toBe(true);
        expect(once).toHaveBeenCalledWith(battle.identifier, 'town');
        error(await call('bgm_play', { identifier: battle.identifier, then: 'town' }), 'INVALID_ARGUMENT');
        error(
          await call('bgm_play', { identifier: battle.identifier, loop: false, then: 'f'.repeat(64) }),
          'NOT_FOUND'
        );
        expect((await call('bgm_play', { stop: true })).ok).toBe(true);
        expect(stop).toHaveBeenCalled();
        error(await call('bgm_play', {}), 'INVALID_ARGUMENT');
      });

      it('plays the music of a novel scene with its stage, carrying on the same track', async () => {
        beGameMaster();
        new VnStage('VnStage').initialize();
        const jukebox = new Jukebox('Jukebox');
        jukebox.initialize();
        const play = vi.spyOn(jukebox, 'play').mockImplementation(() => undefined);
        const stop = vi.spyOn(jukebox, 'stop').mockImplementation(() => undefined);
        const town = await sound(4);

        expect(await call('vn_stage', { bgm: town.identifier, audios: [town] })).toMatchObject({
          ok: true,
          data: { music: { playing: town.identifier, loop: true } },
        });
        expect(play).toHaveBeenCalledTimes(1);

        jukebox.audioIdentifier = town.identifier;
        jukebox.isPlaying = true;
        expect(await call('vn_stage', { bgm: town.identifier })).toMatchObject({
          ok: true,
          data: { music: { playing: town.identifier, kept: true } },
        });
        expect(play).toHaveBeenCalledTimes(1);

        expect((await call('vn_stage', { bgm: 'stop' })).ok).toBe(true);
        expect(stop).toHaveBeenCalled();
      });

      it('darkens every screen before the table changes when asked', async () => {
        beGameMaster();
        const faded: string[] = [];
        const listening = networkMessage$.subscribe((message) => {
          if (message.eventName === 'SCENE_FADE') faded.push(message.eventName);
        });
        setNetworkIsolated(true);
        try {
          expect((await call('table_select', { identifier: table.identifier, fade: true })).ok).toBe(true);
          expect(faded).toHaveLength(1);
          expect((await call('table_select', { identifier: table.identifier })).ok).toBe(true);
          expect(faded).toHaveLength(1);
        } finally {
          setNetworkIsolated(false);
          listening();
        }
      });

      it('leaves templates and music to the game master', async () => {
        policy.setScope('prepare_room', true);
        error(await call('room_template_load', { room: room('', '') }), 'FORBIDDEN');
        error(await call('bgm_play', { stop: true }), 'FORBIDDEN');
        error(await call('audio_restore'), 'FORBIDDEN');
      });
    });
  });
});
