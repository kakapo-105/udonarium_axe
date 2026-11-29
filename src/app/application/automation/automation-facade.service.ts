import { inject, Injectable, signal } from '@angular/core';
import { AmbienceAreaRequest, AmbienceCommandService } from '@axe/application/automation/ambience-command.service';
import { automationAudiosOf } from '@axe/application/automation/automation-audio.service';
import { AutomationAuditService } from '@axe/application/automation/automation-audit.service';
import {
  AUTOMATION_COMMANDS,
  AUTOMATION_WRITES,
  AutomationCommand,
  AutomationError,
  AutomationRequest,
  AutomationResult,
  fail,
  numberArgument,
  onlyKeys,
  pageSize,
  record,
  textArgument,
} from '@axe/application/automation/automation-contract';
import { automationImagesOf } from '@axe/application/automation/automation-image.service';
import { AutomationPolicyService } from '@axe/application/automation/automation-policy.service';
import { AutomationScreenService, SWITCH_PRESSER } from '@axe/application/automation/automation-screen';
import { BuffChanges, BuffCommandService } from '@axe/application/automation/buff-command.service';
import { characterSheetView } from '@axe/application/automation/character-sheet-view';
import { ChatWaitService, isPublicMessage } from '@axe/application/automation/chat-wait.service';
import {
  ExplorationCommandService,
  LIGHT_KINDS,
  LightKind,
} from '@axe/application/automation/exploration-command.service';
import { MapRequest } from '@axe/application/automation/map-generator';
import {
  MAX_CREATED_PIECES,
  PieceCommandService,
  PieceUpdate,
  ResourceChange,
} from '@axe/application/automation/piece-command.service';
import { RangeCommandService, RangePlace } from '@axe/application/automation/range-command.service';
import { RoomArchiveCommandService } from '@axe/application/automation/room-archive-command.service';
import { RoomPrepCommandService } from '@axe/application/automation/room-prep-command.service';
import { RoomTemplateCommandService } from '@axe/application/automation/room-template-command.service';
import { SessionCommandService } from '@axe/application/automation/session-command.service';
import { SwitchCommandService, SwitchRequest } from '@axe/application/automation/switch-command.service';
import { TableImageCommandService } from '@axe/application/automation/table-image-command.service';
import { VnStageCommandService } from '@axe/application/automation/vn-stage-command.service';
import { StealthService } from '@axe/application/character/stealth.service';
import { ChatLintService } from '@axe/application/chat/chat-lint.service';
import { ChatSpeakerService } from '@axe/application/chat/chat-speaker.service';
import { EffectLibraryService } from '@axe/application/effect/effect-library.service';
import { GameClockService } from '@axe/application/game-clock/game-clock.service';
import { CoordinateService } from '@axe/application/input/coordinate.service';
import { PersonalVolumeService } from '@axe/application/media/personal-volume.service';
import { PERSONAL_VOLUME_KINDS } from '@axe/application/media/personal-volumes';
import { RolePermissionService } from '@axe/application/permission/role-permission.service';
import { ObjectChangeService } from '@axe/application/sync/object-change.service';
import { visiblePartRelations } from '@axe/application/tabletop/piece-parts.service';
import { SharedFocusService } from '@axe/application/tabletop/shared-focus.service';
import { TableAmbienceService } from '@axe/application/tabletop/table-ambience.service';
import { TabletopService } from '@axe/application/tabletop/tabletop.service';
import { VisionService } from '@axe/application/tabletop/vision.service';
import { TurnOrderService } from '@axe/application/turn/turn-order.service';
import { VisualNovelModeService } from '@axe/application/ui/visual-novel-mode.service';
import { WidgetVisibilityService } from '@axe/application/ui/widget-visibility.service';
import { callSceneFade } from '@axe/core/event/domain-events';
import { ObjectStore } from '@axe/core/sync/object-store';
import { BuffRemovalRule } from '@axe/domain/character/buff-bulk-removal';
import { GameCharacter } from '@axe/domain/character/game-character';
import { parsePortraitCommand } from '@axe/domain/chat/chat-portrait-command';
import { ChatTab } from '@axe/domain/chat/chat-tab';
import { ChatTabList } from '@axe/domain/chat/chat-tab-list';
import { canRoleSpeakTab, canRoleViewTab } from '@axe/domain/chat/chat-tab-permission';
import { paletteLineAsChat, PaletteRow, paletteRowsOf } from '@axe/domain/chat/palette-rows';
import { DiceBot } from '@axe/domain/dice/dice-bot';
import { DisclosureMode } from '@axe/domain/disclosure/disclosure';
import { parseEffectChatToken } from '@axe/domain/effect/effect-chat-token';
import { Jukebox } from '@axe/domain/media/jukebox';
import { isTextureId, isWallTextureId } from '@axe/domain/media/texture-catalog';
import { Config } from '@axe/domain/peer/config';
import { PeerCursor } from '@axe/domain/peer/peer-cursor';
import { SCENE_FADE } from '@axe/domain/scene/board-scene';
import { CONCEALED_LOCATION } from '@axe/domain/tabletop/board-switch/concealment';
import { FilterType } from '@axe/domain/tabletop/game-table';
import { MapMaterial } from '@axe/domain/tabletop/map-blocks';
import { TableSelecter } from '@axe/domain/tabletop/table-selecter';
import { TabletopObject } from '@axe/domain/tabletop/tabletop-object';
import { Terrain } from '@axe/domain/tabletop/terrain';
import { terrainBoxOf } from '@axe/domain/tabletop/terrain-box';
import { TextNote } from '@axe/domain/tabletop/text-note';
import { VN_MESSAGE_KINDS, VnMessageKind } from '@axe/domain/visual-novel/vn-emote';
import { VN_STAGE_TRANSITIONS, VnStage, VnStageTransition } from '@axe/domain/visual-novel/vn-stage';

const REQUEST_TIMEOUT_MS = 15000;
const DEFAULT_WAIT_SECONDS = 60;
const MAX_WAIT_SECONDS = 300;
/** Time a wait is given beyond the wait itself, to look one last time and answer. */
const WAIT_MARGIN_MS = 5000;
const MAX_WAIT_TABS = 20;
const MAX_SHEET_PATHS = 50;
/** Building a large generated map stands thousands of blocks, which takes a while. */
const TABLE_CREATE_TIMEOUT_MS = 120000;
const MAX_NOTE_TEXT = 10000;
/** A template or a piece of music brings its pictures and up to ten sounds, which take a while to check and take in. */
const ROOM_TEMPLATE_TIMEOUT_MS = 60000;
/** A saved room's data.xml, effect library and all. */
const MAX_TEMPLATE_XML = 4_000_000;
const MAX_TEMPLATE_PART_XML = 200_000;
const MAX_TEMPLATE_TABLES = 20;
/** The most a chat_check reads, enough for a whole chat palette. */
const MAX_CHECKED_TEXT = 20_000;
const MAX_CHECK_PROBLEMS = 50;
/** The commands that set the room up, which only the game master runs. */
const ROOM_PREP_WRITES: readonly AutomationCommand[] = [
  'game_clock_set',
  'table_create',
  'table_select',
  'chat_tab_create',
  'note_create',
  'room_template_load',
  'room_save',
  'room_save_chunk',
  'room_mode_set',
  'bgm_play',
  'audio_restore',
  'table_view',
  'view_focus',
  'fog_reveal',
  'door_set',
  'light_place',
  'switch_set',
  'ambience_set',
  'vn_stage',
  'range_set',
  'image_place',
  'image_set',
  'image_remove',
  'table_set',
];
const REPLAY_WINDOW_MS = 5 * 60 * 1000;
/**
 * One resource change on the speaking piece. Besides a plain number the amount may roll dice, hold a
 * bracketed roll, branch with `if()` and read a roll again through `$n`, as a resource edit typed into
 * chat can; none of these reach any data but the dice. Spaces are not allowed, so it stays one command.
 */
const RESOURCE_COMMAND =
  /^:[^\s:：&＆+=-]+[+-](?:\d+(?:\.\d+)?|[dD]|\[[^[\]\s{}｛｝]+\]|\$\d+|if\(|[-+*/()<>=!,])+[LZlz]{0,2}$/u;
/** At most this many resource commands go in one line, each on the speaking piece. */
const MAX_RESOURCE_COMMANDS = 10;
const MAX_PALETTE_LINES = 500;
const MAX_TARGETS = 50;
const MAX_BUFF_PIECES = 100;
/** At most this many notes come with a listing of the pieces. */
const MAX_LISTED_NOTES = 60;
const MAX_BUFF_COMMANDS = 20;
/** One buff command as chat takes it: `&`, `t&`, `s&` or `st&` and the rest with no space in it. */
const BUFF_COMMAND = /^[sSｓＳ]?[tTｔＴ]?[&＆]\S+$/u;

/** The changes a buff_edit asks for, each checked for its type; values are checked by the buff service. */
function buffChangesOf(a: Record<string, unknown>): BuffChanges {
  const changes: BuffChanges = {};
  if (a['name'] !== undefined) changes.name = textArgument(a['name']);
  if (a['info'] !== undefined) {
    if (typeof a['info'] !== 'string' || a['info'].length > 500) fail('INVALID_ARGUMENT', 'Invalid info.');
    changes.info = a['info'];
  }
  if (a['rounds'] !== undefined) changes.rounds = numberArgument(a['rounds']);
  if (a['timing'] !== undefined) changes.timing = textArgument(a['timing']) as BuffChanges['timing'];
  if (a['trigger'] !== undefined) {
    if (typeof a['trigger'] !== 'string' || a['trigger'].length > 256) fail('INVALID_ARGUMENT', 'Invalid trigger.');
    changes.trigger = a['trigger'];
  }
  for (const key of ['remove', 'dryRun'] as const) {
    if (a[key] !== undefined && typeof a[key] !== 'boolean') fail('INVALID_ARGUMENT', `${key} must be boolean.`);
  }
  if (a['remove'] === true) changes.remove = true;
  return changes;
}

const MAX_STATUS_CHANGES = 30;
const MAX_PALETTE_TEXT = 100_000;

/** The resources a character_update sets, each a label with a maximum, what is left, or both. */
function resourceChangesOf(value: unknown): ResourceChange[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_STATUS_CHANGES)
    fail('INVALID_ARGUMENT', `status must list 1 to ${MAX_STATUS_CHANGES} resources.`);
  const labels = new Set<string>();
  return value.map((entry) => {
    const one = record(entry);
    onlyKeys(one, ['label', 'value', 'max']);
    const label = textArgument(one['label'], 64).trim();
    if (label.length < 1 || labels.has(label)) fail('INVALID_ARGUMENT', 'Each resource needs a label of its own.');
    labels.add(label);
    const amount = (key: string) => {
      if (one[key] === undefined) return undefined;
      const number = numberArgument(one[key]);
      if (!Number.isFinite(number) || Math.abs(number) > 1_000_000) fail('INVALID_ARGUMENT', `${key} is out of range.`);
      return number;
    };
    const change = { label, value: amount('value'), max: amount('max') };
    if (change.value === undefined && change.max === undefined)
      fail('INVALID_ARGUMENT', `Give ${label} a value, a max or both.`);
    return change;
  });
}

/** How tall a piece's picture stands, in pixels: 0 for as wide as its base, else up to 2000. */
function imageHeightOf(value: unknown): number {
  const height = numberArgument(value);
  if (!Number.isInteger(height) || height < 0 || height > 2000)
    fail('INVALID_ARGUMENT', 'imageHeight must be a whole number of pixels from 0 to 2000.');
  return height;
}

/** Which buffs a sweep takes: those held until cleared, those with so many rounds left, or one name. */
function sweepRuleOf(a: Record<string, unknown>): BuffRemovalRule {
  switch (a['kind']) {
    case 'held':
      return { kind: 'held' };
    case 'rounds': {
      const rounds = numberArgument(a['rounds']);
      if (!Number.isInteger(rounds)) fail('INVALID_ARGUMENT', 'rounds must be a whole number.');
      return { kind: 'rounds', rounds };
    }
    case 'name':
      return { kind: 'name', name: textArgument(a['name']) };
    default:
      return fail('INVALID_ARGUMENT', 'kind must be held, rounds or name.');
  }
}

/** The buff commands asked for, each checked to be one; anything else would be said to the room as it is. */
function buffCommandsOf(value: unknown): string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_BUFF_COMMANDS)
    fail('INVALID_ARGUMENT', `commands must list 1 to ${MAX_BUFF_COMMANDS} buff commands.`);
  return value.map((command) => {
    const text = textArgument(command, 500);
    if (!BUFF_COMMAND.test(text)) fail('INVALID_ARGUMENT', `Not a buff command: ${text.slice(0, 50)}`);
    return text;
  });
}

/** How long a chat_wait may wait, in seconds: a whole number from 1 to the cap, a minute when left out. */
/** How long chat must be quiet before a wait hands it over, from none to ten seconds. */
function settleSecondsOf(value: unknown): number {
  if (value === undefined) return 0;
  const seconds = numberArgument(value);
  if (!Number.isInteger(seconds) || seconds < 0 || seconds > 10)
    fail('INVALID_ARGUMENT', 'settleSeconds must be a whole number from 0 to 10.');
  return seconds;
}

function waitSecondsOf(value: unknown): number {
  if (value === undefined) return DEFAULT_WAIT_SECONDS;
  const seconds = numberArgument(value);
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > MAX_WAIT_SECONDS)
    fail('INVALID_ARGUMENT', `waitSeconds must be a whole number from 1 to ${MAX_WAIT_SECONDS}.`);
  return seconds;
}

/** How long a request may run before it is given up: a wait for chat gets its own wait and a margin. */
function timeoutFor(request: AutomationRequest): number {
  if (request.command === 'table_create') return TABLE_CREATE_TIMEOUT_MS;
  if (
    ['room_template_load', 'room_save', 'bgm_play', 'audio_restore', 'table_set', 'vn_stage', 'image_place'].includes(
      request.command
    )
  )
    return ROOM_TEMPLATE_TIMEOUT_MS;
  if (request.command !== 'chat_wait') return REQUEST_TIMEOUT_MS;
  return waitSecondsOf(request.arguments['waitSeconds']) * 1000 + WAIT_MARGIN_MS;
}

/** A whole number argument from `min` to `max`, or the fallback when left out. */
function wholeOf(value: unknown, key: string, min: number, max: number, fallback: number): number {
  if (value === undefined) return fallback;
  const number = numberArgument(value);
  if (!Number.isInteger(number) || number < min || number > max)
    fail('INVALID_ARGUMENT', `${key} must be a whole number from ${min} to ${max}.`);
  return number;
}

/** The generated map a table_create asks for, each value checked; the generator clamps the rest. */
function mapRequestOf(a: Record<string, unknown>): MapRequest {
  const kind = a['kind'];
  if (kind !== 'dungeon' && kind !== 'field') fail('INVALID_ARGUMENT', 'kind must be dungeon or field.');
  return {
    kind,
    atmosphere: textArgument(a['atmosphere'], 64),
    seed: wholeOf(a['seed'], 'seed', 0, 2 ** 31 - 1, Math.floor(Math.random() * 2 ** 31)),
    name: a['name'] === undefined ? '' : textArgument(a['name']).trim(),
    roomCount: a['roomCount'] === undefined ? undefined : wholeOf(a['roomCount'], 'roomCount', 3, 20, 8),
    trapCount: a['trapCount'] === undefined ? undefined : wholeOf(a['trapCount'], 'trapCount', 0, 30, 0),
    size: a['size'] === undefined ? undefined : wholeOf(a['size'], 'size', 1, 200, 40),
    density: a['density'] === undefined ? undefined : wholeOf(a['density'], 'density', 0, 100, 50),
    fog: booleanOf(a['fog'], 'fog'),
    flat: a['flat'] === undefined ? undefined : booleanOf(a['flat'], 'flat'),
    floor: a['floor'] === undefined ? undefined : materialOf(a['floor'], 'floor', isTextureId),
    wall: a['wall'] === undefined ? undefined : materialOf(a['wall'], 'wall', isWallTextureId),
    wallHeight: a['wallHeight'] === undefined ? undefined : wallHeightOf(a['wallHeight']),
  };
}

/** A rectangle in cells: x, y, w and h, each a finite number. */
function cellRectOf(a: Record<string, unknown>) {
  return { x: numberArgument(a['x']), y: numberArgument(a['y']), w: numberArgument(a['w']), h: numberArgument(a['h']) };
}

/** A bundled texture by its name, or a picture the room holds (or is brought along) by its SHA-256. */
function materialOf(value: unknown, key: string, bundled: (id: string) => boolean): MapMaterial {
  const id = textArgument(value, 64);
  if (/^[0-9a-f]{64}$/.test(id)) return { kind: 'library', identifier: id };
  if (!bundled(id)) fail('INVALID_ARGUMENT', `${key} is neither a bundled texture nor a picture's SHA-256.`);
  return { kind: 'texture', id };
}

function wallHeightOf(value: unknown): number {
  const height = numberArgument(value);
  if (height <= 0 || height > 10) fail('INVALID_ARGUMENT', 'wallHeight must be above 0 and at most 10 cells.');
  return height;
}

/** Who may read and speak in a new tab: by default the players both read and speak, guests only read. */
function tabPermissionOf(a: Record<string, unknown>) {
  const flag = (key: string, fallback: boolean) => (a[key] === undefined ? fallback : booleanOf(a[key], key));
  return {
    plCanView: flag('playersRead', true),
    plCanSpeak: flag('playersSpeak', true),
    guestCanView: flag('guestsRead', true),
    guestCanSpeak: flag('guestsSpeak', false),
  };
}

/** The disclosure asked for: everyone, or the game master only. */
function disclosureOf(value: unknown): DisclosureMode {
  if (value === 'all') return DisclosureMode.All;
  if (value === 'gm') return DisclosureMode.GameMaster;
  return fail('INVALID_ARGUMENT', 'disclosure must be all or gm.');
}

/** At most this many area effects are named in a view. */
const MAX_VIEW_AREAS = 50;
/** The largest rectangle whose fog a view counts, in cells on a side. */
const MAX_VIEW_FOG_SIDE = 40;

/** A cell of the table, as a whole number from 0. */
function cellOf(value: unknown, key: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 10000)
    fail('INVALID_ARGUMENT', `${key} must be a cell (a whole number from 0).`);
  return value;
}

/** A rectangle of cells, { x, y, w, h }, no wider or taller than a view counts. */
function viewAreaOf(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    fail('INVALID_ARGUMENT', 'area must be { x, y, w, h }.');
  const area = value as Record<string, unknown>;
  onlyKeys(area, ['x', 'y', 'w', 'h']);
  const [x, y, w, h] = [cellOf(area['x'], 'x'), cellOf(area['y'], 'y'), cellOf(area['w'], 'w'), cellOf(area['h'], 'h')];
  if (w < 1 || h < 1 || w > MAX_VIEW_FOG_SIDE || h > MAX_VIEW_FOG_SIDE)
    fail('INVALID_ARGUMENT', `area must be 1 to ${MAX_VIEW_FOG_SIDE} cells on a side.`);
  return { x, y, w, h };
}

function booleanOf(value: unknown, key: string): boolean {
  if (value === undefined) return false;
  if (typeof value !== 'boolean') fail('INVALID_ARGUMENT', `${key} must be boolean.`);
  return value;
}

/** A list of strings, one to `max` of them, each checked as an argument. */
function textsOf(value: unknown, key: string, max: number): string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > max)
    fail('INVALID_ARGUMENT', `${key} must list 1 to ${max} entries.`);
  return value.map((entry) => textArgument(entry));
}

/** One palette line as automation reads it: where it is, what kind of line it is and what it says. */
function paletteLineView(row: PaletteRow) {
  if (row.kind === 'heading') {
    return { lineIndex: row.lineIndex, kind: row.kind, heading: row.headingName ?? '', level: row.headingLevel ?? 1 };
  }
  return { lineIndex: row.lineIndex, kind: row.kind, text: row.text.slice(0, 2000) };
}

type Remembered = { fingerprint: string; expires: number; result: Promise<AutomationResult> };

@Injectable({ providedIn: 'root' })
export class AutomationFacadeService {
  private readonly policy = inject(AutomationPolicyService);
  private readonly session = inject(SessionCommandService);
  private readonly buffCommands = inject(BuffCommandService);
  private readonly pieceCommands = inject(PieceCommandService);
  private readonly chatWait = inject(ChatWaitService);
  private readonly roomPrep = inject(RoomPrepCommandService);
  private readonly roomArchive = inject(RoomArchiveCommandService);
  private readonly roomTemplates = inject(RoomTemplateCommandService);
  private readonly sharedFocus = inject(SharedFocusService);
  private readonly exploration = inject(ExplorationCommandService);
  private readonly vnStage = inject(VnStageCommandService);
  private readonly tableImages = inject(TableImageCommandService);
  private readonly ranges = inject(RangeCommandService);
  private readonly switches = inject(SwitchCommandService);
  private readonly ambience = inject(AmbienceCommandService);
  private readonly audit = inject(AutomationAuditService);
  private readonly effects = inject(EffectLibraryService);
  private readonly turns = inject(TurnOrderService);
  private readonly stealth = inject(StealthService);
  private readonly gameClock = inject(GameClockService);
  private readonly chatLint = inject(ChatLintService);
  private readonly tabletop = inject(TabletopService);
  private readonly objectChange = inject(ObjectChangeService);
  private readonly novelMode = inject(VisualNovelModeService);
  private readonly screen = inject(AutomationScreenService);
  private readonly speaker = inject(ChatSpeakerService);
  private readonly switchPresser = inject(SWITCH_PRESSER);
  private readonly volumes = inject(PersonalVolumeService);
  private readonly coordinates = inject(CoordinateService);
  private readonly widgets = inject(WidgetVisibilityService);
  private readonly tableAmbience = inject(TableAmbienceService);
  private readonly vision = inject(VisionService);
  private readonly rolePermission = inject(RolePermissionService);
  private readonly store = inject(ObjectStore);
  /** The room's table selecter, read through `instance` as it is replaced with the room. */
  private get tables(): TableSelecter {
    return TableSelecter.instance;
  }
  private readonly remembered = new Map<string, Remembered>();
  private identity = '';
  private epoch = '';
  private writing = false;
  private calls: number[] = [];

  health() {
    this.refreshSession();
    return {
      ready: this.policy.enabled() && this.session.ready,
      sessionId: this.policy.sessionId(),
      apiVersion: '1' as const,
    };
  }

  private refreshSession(): void {
    const identity = this.session.identity;
    if (this.identity && identity !== this.identity) this.policy.stop();
    this.identity = identity;
    if (this.epoch !== this.policy.sessionId()) {
      this.epoch = this.policy.sessionId();
      this.remembered.clear();
      this.calls = [];
      this.chatWait.reset();
      this.roomArchive.clear();
    }
  }

  async invoke(input: unknown): Promise<AutomationResult> {
    let request: AutomationRequest | undefined;
    try {
      this.refreshSession();
      const raw = record(input);
      onlyKeys(raw, ['sessionId', 'requestId', 'command', 'arguments']);
      const command = textArgument(raw['command']);
      if (!(AUTOMATION_COMMANDS as readonly string[]).includes(command)) fail('INVALID_ARGUMENT', 'Unknown command.');
      request = {
        sessionId: textArgument(raw['sessionId']),
        requestId: textArgument(raw['requestId'], 128),
        command: command as AutomationRequest['command'],
        arguments: { ...record(raw['arguments']) },
      };
      this.authorize(request);
      const now = Date.now();
      this.calls = this.calls.filter((at) => at > now - 60000);
      if (this.calls.length >= 120) fail('FORBIDDEN', 'Rate limit reached; wait one minute.');
      this.calls.push(now);
      for (const [id, entry] of this.remembered) if (entry.expires < now) this.remembered.delete(id);
      const fingerprint = JSON.stringify([
        request.command,
        Object.entries(request.arguments).sort(([a], [b]) => a.localeCompare(b)),
      ]);
      const previous = this.remembered.get(request.requestId);
      if (previous) {
        if (previous.fingerprint !== fingerprint)
          fail('CONFLICT', 'Request ID was already used for different arguments.');
        return previous.result;
      }
      const writes = AUTOMATION_WRITES.includes(request.command);
      if (writes && this.writing) fail('CONFLICT', 'Another automation write is in progress.');
      // Refuse new writes instead of evicting still-retryable IDs and permitting double execution.
      if (writes && this.remembered.size >= 256) fail('CONFLICT', 'Replay cache is full; retry later.');
      const pending = this.execute(request, writes);
      if (writes)
        this.remembered.set(request.requestId, { fingerprint, expires: now + REPLAY_WINDOW_MS, result: pending });
      return await pending;
    } catch (error) {
      const result = this.errorResult(error);
      this.log(request, result);
      return result;
    }
  }

  private async execute(request: AutomationRequest, writes: boolean): Promise<AutomationResult> {
    if (writes) this.writing = true;
    const timeout = timeoutFor(request);
    const deadline = Date.now() + timeout;
    let expired = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const guard = () => {
      if (expired || Date.now() >= deadline) fail('TIMEOUT', 'Request timed out.');
      this.refreshSession();
      this.authorize(request);
    };
    try {
      const work = this.dispatch(request, guard);
      const data = await Promise.race([
        work,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            expired = true;
            reject(new AutomationError('TIMEOUT', 'Request timed out.'));
          }, timeout);
        }),
      ]);
      const result: AutomationResult = { ok: true, data };
      this.log(request, result);
      return result;
    } catch (error) {
      const result = this.errorResult(error);
      this.log(request, result);
      return result;
    } finally {
      if (timer) clearTimeout(timer);
      if (writes) this.writing = false;
    }
  }

  private authorize(request: AutomationRequest): void {
    // A tab outside any room still reads what it holds through the AI link's own tools, so the AI is
    // told plainly that this one wants a room, which only the person at the tab can make or join.
    if (!this.session.ready)
      fail(
        'NOT_READY',
        'This tab is not in a room. Ask the person at it to create or join a room from the lobby, then call again.'
      );
    if (request.sessionId !== this.policy.sessionId()) fail('NOT_READY', 'Start a new automation session.');
    this.policy.require('read_visible');
    const args = request.arguments;
    if (request.command === 'switch_press' || request.command === 'door_press') {
      this.policy.require('move_piece');
      if (args['characterId'] !== undefined) this.policy.canControl(this.piece(textArgument(args['characterId'])));
    }
    if (request.command === 'piece_move') {
      this.policy.require('move_piece');
      this.policy.canMove(this.piece(textArgument(args['identifier'])));
    }
    if (request.command === 'chat_send') {
      this.policy.require('send_chat');
      this.tab(textArgument(args['tabId']), true);
      const speaker = args['characterId'] === undefined ? null : this.piece(textArgument(args['characterId']));
      const editsResources = this.validateChat(textArgument(args['text'], 2000), speaker !== null);
      if (speaker) {
        if (!this.speaker.canSpeakAs(speaker)) fail('FORBIDDEN', 'This seat can speak only as its own pieces.');
        if (editsResources || !PeerCursor.isMyselfGameMaster) this.policy.canControl(speaker);
      }
    }
    if (request.command === 'palette_send') {
      // A palette line is said in full, references, targets and all, as a player clicking it would.
      this.policy.require('use_palette');
      this.tab(textArgument(args['tabId']), true);
      this.policy.canControl(this.piece(textArgument(args['characterId'])));
    }
    if (request.command === 'buff_send') {
      this.policy.require('edit_buff');
      this.tab(textArgument(args['tabId']), true);
      this.policy.canControl(this.piece(textArgument(args['characterId'])));
      buffCommandsOf(args['commands']);
    }
    if (request.command === 'buff_edit') {
      // Any visible piece's buff, as the buff manager allows anyone at the table.
      this.policy.require('edit_buff');
      this.policy.canManage(this.buffCommands.find(textArgument(args['identifier'])).owner);
    }
    if (request.command === 'buff_sweep') this.policy.require('edit_buff');
    // The round is the table's clock, which counts every buff down: the master's to run.
    if (request.command === 'turn_get') this.policy.requireGameMaster();
    if (request.command === 'turn_set') {
      this.policy.require('edit_buff');
      this.policy.requireGameMaster();
    }
    // How automation speaks as itself goes with speaking.
    if (request.command === 'self_set') this.policy.require('send_chat');
    if (request.command === 'character_create') {
      this.policy.require('create_piece');
      this.policy.canCreatePieces();
      if (args['concealed'] === true) this.policy.requireGameMaster();
    }
    // The ground plan, hidden doors and all, is the master's to read.
    if (
      request.command === 'terrain_list' ||
      request.command === 'range_list' ||
      request.command === 'image_list' ||
      request.command === 'switch_list' ||
      request.command === 'ambience_list'
    )
      this.policy.requireGameMaster();
    if (ROOM_PREP_WRITES.includes(request.command)) {
      this.policy.require('prepare_room');
      this.policy.requireGameMaster();
    }
    if (request.command === 'piece_reveal' || request.command === 'piece_conceal') {
      this.policy.require('create_piece');
      this.policy.requireGameMaster();
      const from = request.command === 'piece_reveal' ? CONCEALED_LOCATION : 'table';
      this.pieceCommands.relocationGroup(textsOf(args['identifiers'], 'identifiers', MAX_CREATED_PIECES), [from]);
    }
    if (request.command === 'piece_part_set') {
      this.policy.require('create_piece');
      this.policy.requireGameMaster();
    }
    if (request.command === 'piece_stealth') {
      this.policy.require('create_piece');
      this.policy.requireGameMaster();
      this.pieceCommands.relocationGroup(textsOf(args['identifiers'], 'identifiers', MAX_CREATED_PIECES), ['table']);
    }
    if (request.command === 'character_update') {
      // A piece's sheet is rewritten, as making it again would: whoever may make pieces and control this one.
      this.policy.require('create_piece');
      this.policy.canCreatePieces();
      const piece = this.readable(textArgument(args['identifier']));
      // Pieces out of sight use the ownership rule for piece edits.
      if (piece.location.name === CONCEALED_LOCATION) this.pieceCommands.own(piece.identifier);
      else this.policy.canControl(piece);
    }
    if (request.command === 'piece_disclose') {
      this.policy.require('create_piece');
      this.policy.canCreatePieces();
      this.pieceCommands.own(textArgument(args['identifier']));
    }
    if (request.command === 'piece_rename') {
      this.policy.require('create_piece');
      this.policy.canCreatePieces();
      this.pieceCommands.own(textArgument(args['identifier']));
    }
    if (request.command === 'piece_lock') {
      this.policy.require('create_piece');
      this.policy.canCreatePieces();
      for (const identifier of textsOf(args['identifiers'], 'identifiers', MAX_CREATED_PIECES))
        this.pieceCommands.own(identifier);
    }
    if (request.command === 'piece_remove') {
      this.policy.require('create_piece');
      this.policy.canCreatePieces();
      this.pieceCommands.relocationGroup(textsOf(args['identifiers'], 'identifiers', MAX_CREATED_PIECES));
    }
  }

  private validateChat(text: string, asCharacter: boolean): boolean {
    // References can expand to private data or more commands. Targeting/effect/portrait
    // macros have side effects outside the MVP's explicitly named speaker. Each is refused only
    // in the form chat reads as such, so a feat's name in 《》 or an @ in a sentence can be said.
    if (/[{}｛｝]/u.test(text))
      fail('FORBIDDEN', 'References ({name}) are not supported; write the value itself, or say a palette line.');
    if (/(?:^|\s)[sSｓＳ]?[tTｔＴ][:&：＆]/u.test(text))
      fail('FORBIDDEN', 'Targets (t: and t&) are not supported; use palette_send or buff_send with targetIds.');
    const effect = parseEffectChatToken(text);
    if (effect && this.effects.findByName(effect.name))
      fail(
        'FORBIDDEN',
        `《${effect.name}》 names an effect of the room, which it would play; write it as 〈${effect.name}〉 or 「${effect.name}」 instead.`
      );
    if (parsePortraitCommand(text).type !== 'none')
      fail(
        'FORBIDDEN',
        'An @word at the end of a line picks a portrait; put words after it or write the @ elsewhere in the line.'
      );
    if (/(?:^|\s)[sSｓＳ]?[:：&＆]/u.test(text)) {
      this.policy.require('edit_resource');
      // A line of resource commands only, such as `:HP+6 :MP+3` after a rest; never mixed with talk.
      const commands = text.trim().split(/\s+/u);
      if (!asCharacter || commands.length > MAX_RESOURCE_COMMANDS || !commands.every((c) => RESOURCE_COMMAND.test(c))) {
        fail(
          'FORBIDDEN',
          `Resource chat supports only :name+amount or :name-amount commands (up to ${MAX_RESOURCE_COMMANDS}, separated by spaces, nothing else on the line); the amount may use numbers, dice, [rolls], if() and $n.`
        );
      }
      return true;
    }
    return false;
  }

  private async dispatch(request: AutomationRequest, guard: () => void): Promise<unknown> {
    const a = request.arguments;
    switch (request.command) {
      case 'session_get':
        onlyKeys(a, []);
        return {
          ...this.session.session(),
          apiVersion: '1',
          sessionId: this.policy.sessionId(),
          scopes: [...this.policy.scopes()],
          tabs: this.store
            .getObjects<ChatTab>(ChatTab)
            .filter((tab) => canRoleViewTab(tab, PeerCursor.myRole))
            .map((tab) => ({
              identifier: tab.identifier,
              name: tab.name.slice(0, 256),
              canSpeak: canRoleSpeakTab(tab, PeerCursor.myRole),
            })),
        };
      case 'scene_list': {
        onlyKeys(a, ['limit', 'after', 'name', 'place']);
        const limit = pageSize(a['limit']);
        const after = a['after'] === undefined ? '' : textArgument(a['after']);
        const name = a['name'] === undefined ? '' : textArgument(a['name']);
        const place = a['place'] ?? 'table';
        if (place !== 'table' && place !== 'concealed') fail('INVALID_ARGUMENT', 'place must be table or concealed.');
        const pieces = this.store
          .getObjects<GameCharacter>(GameCharacter)
          .filter((p) => (place === 'table' ? this.policy.canSeeOnBoard(p) : this.policy.canSeeConcealed(p)))
          .map((p) => ({
            ...this.describe(p),
            // Set down on a wall or a building: piece_move to the same place stands it beside.
            ...(place === 'table' && this.session.standsInside(p) ? { inside: true } : {}),
          }))
          .filter((p) => p.identifier > after && (!name || p.name.includes(name)))
          .sort((l, r) => (l.identifier < r.identifier ? -1 : l.identifier > r.identifier ? 1 : 0));
        // Notes stand on the table as pieces do and are put out of sight the same way; they come with
        // the first page, so whether one is out or put away can be read back.
        const notes =
          after.length > 0
            ? undefined
            : this.store
                .getObjects<TextNote>(TextNote)
                .filter((note) =>
                  place === 'table' ? note.location.name === 'table' : this.policy.canSeeConcealed(note)
                )
                .filter((note) => !name || note.title.includes(name))
                .slice(0, MAX_LISTED_NOTES)
                .map((note) => this.describeNote(note));
        return {
          objects: pieces.slice(0, limit),
          next: pieces.length > limit ? pieces[limit - 1].identifier : null,
          ...(notes ? { notes } : {}),
          ...(place === 'table' && !after && this.rolePermission.isGameMaster()
            ? { images: this.tableImages.list(name) }
            : {}),
        };
      }
      case 'view_get': {
        onlyKeys(a, ['area']);
        // What this seat's own screen shows, so a seat in another role can tell what its players see.
        const table = this.tables.viewTable;
        const jukebox = this.store.get<Jukebox>('Jukebox');
        const stage = this.store.get<VnStage>('VnStage');
        const track = jukebox?.audio ?? null;
        return {
          role: PeerCursor.myRole,
          table: table ? { identifier: table.identifier, name: table.name.slice(0, 256) } : null,
          view: {
            mode: this.tabletop.seatViewMode(),
            flat: this.tabletop.mode2d(),
            ccfoliaMode: {
              enabled: this.tabletop.ccfoliaModeEnabled(),
              active: this.tabletop.ccfoliaModeActive(),
            },
          },
          bgm: {
            playing: jukebox?.isPlaying === true,
            identifier: jukebox?.audioIdentifier || null,
            name: track ? track.name.slice(0, 256) : null,
          },
          novel: {
            open: this.novelMode.active(),
            background: stage?.backgroundImageIdentifier || null,
            cast: this.novelMode.active() ? this.screen.novelCast() : null,
          },
          volumes: Object.fromEntries(
            PERSONAL_VOLUME_KINDS.map((kind) => [kind, Math.round(this.volumes.get(kind) * 100)])
          ),
          camera: this.cameraCentre(table?.gridSize ?? 0),
          clock: {
            shown: this.widgets.gameClock(),
            day: this.gameClock.dayText(),
            time: this.gameClock.timeText(),
          },
          ambience: {
            weather: table?.weatherKind || null,
            areas: this.tableAmbience
              .shown()
              .slice(0, MAX_VIEW_AREAS)
              .map((area) => ({
                name: area.name.slice(0, 256),
                kind: area.ambienceKind,
                x: area.location.x / (table?.gridSize || 50),
                y: area.location.y / (table?.gridSize || 50),
                w: area.width,
                h: area.height,
              })),
          },
          ...(a['area'] === undefined ? {} : { fog: this.fogIn(viewAreaOf(a['area'])) }),
        };
      }
      case 'switch_press': {
        onlyKeys(a, ['x', 'y', 'characterId']);
        // A switch that has to be reached is pressed by the piece the seat speaks as, as a player picks
        // their character in the chat before clicking it.
        if (a['characterId'] !== undefined) this.speaker.set(this.piece(textArgument(a['characterId'])).identifier);
        const table = this.tables.viewTable;
        if (!table) fail('NOT_READY', 'No table in view.');
        if (!this.switchPresser) fail('NOT_READY', 'Switches cannot be pressed here.');
        const [x, y] = [cellOf(a['x'], 'x'), cellOf(a['y'], 'y')];
        // At the middle of the cell, as a click there would be.
        const outcome = await this.switchPresser((x + 0.5) * table.gridSize, (y + 0.5) * table.gridSize);
        guard();
        if (outcome === null) fail('NOT_FOUND', 'No switch this seat can see stands on that cell.');
        return { pressed: outcome === 'pressed', outcome };
      }
      case 'door_press': {
        onlyKeys(a, ['x', 'y']);
        const table = this.tables.viewTable;
        if (!table) fail('NOT_READY', 'No table in view.');
        const [x, y] = [cellOf(a['x'], 'x'), cellOf(a['y'], 'y')];
        const grid = table.gridSize;
        const door = table.terrains.find((terrain): terrain is Terrain => {
          if (!(terrain instanceof Terrain) || !terrain.isDoor) return false;
          // A door is thin, so one that crosses any part of the cell is the one there.
          const box = terrainBoxOf(terrain, grid);
          return box.minX < (x + 1) * grid && x * grid < box.maxX && box.minY < (y + 1) * grid && y * grid < box.maxY;
        });
        if (!door) fail('NOT_FOUND', 'No door stands on that cell.');
        // As clicking the door does: a guest may not, and a locked door rattles and stays as it is.
        if (!this.rolePermission.canEditTabletop()) fail('FORBIDDEN', 'This seat may not open doors.');
        if (!door.canSwingDoor)
          return { identifier: door.identifier, open: door.isDoorOpen, locked: true, swung: false };
        door.isDoorOpen = !door.isDoorOpen;
        return { identifier: door.identifier, open: door.isDoorOpen, locked: false, swung: true };
      }
      case 'object_get':
        onlyKeys(a, ['identifier']);
        return this.describe(this.readable(textArgument(a['identifier'])));
      case 'piece_move': {
        onlyKeys(a, ['identifier', 'x', 'y', 'unit', 'expectedVersion', 'dryRun']);
        const piece = this.piece(textArgument(a['identifier']));
        const unit = a['unit'] ?? 'grid';
        if (unit !== 'grid' && unit !== 'px') fail('INVALID_ARGUMENT', 'Unit must be grid or px.');
        if (a['dryRun'] !== undefined && typeof a['dryRun'] !== 'boolean')
          fail('INVALID_ARGUMENT', 'dryRun must be boolean.');
        if (a['expectedVersion'] !== undefined && numberArgument(a['expectedVersion']) !== piece.version) {
          fail('CONFLICT', 'Piece changed since it was read.');
        }
        const moved = await this.session.move(
          piece,
          { x: numberArgument(a['x']), y: numberArgument(a['y']), unit },
          a['dryRun'] === true,
          guard
        );
        // Moved by automation itself, so a wait does not hand it back as a player's move.
        if (a['dryRun'] !== true) this.chatWait.settle(piece);
        return moved;
      }
      case 'chat_send': {
        onlyKeys(a, ['tabId', 'text', 'characterId', 'style', 'dryRun']);
        if (a['dryRun'] !== undefined && typeof a['dryRun'] !== 'boolean')
          fail('INVALID_ARGUMENT', 'dryRun must be boolean.');
        const style = a['style'] ?? 'normal';
        if (!VN_MESSAGE_KINDS.includes(style as VnMessageKind))
          fail('INVALID_ARGUMENT', `style must be one of ${VN_MESSAGE_KINDS.join(', ')}.`);
        const tab = this.tab(textArgument(a['tabId']), true);
        const piece = a['characterId'] === undefined ? null : this.piece(textArgument(a['characterId']));
        if (a['dryRun'] === true) return { tabId: tab.identifier, dryRun: true };
        return this.session.send(tab, textArgument(a['text'], 2000), piece, guard, style as VnMessageKind);
      }
      case 'chat_read_recent': {
        onlyKeys(a, ['tabId', 'limit']);
        const tab = this.tab(textArgument(a['tabId']));
        const limit = pageSize(a['limit'], 20);
        return {
          messages: tab.chatMessages
            .filter(isPublicMessage)
            .slice(-limit)
            .map((m) => {
              const { identifier, name, text, timestamp } = this.chatWait.view(m);
              return { identifier, name, text, timestamp };
            }),
          untrustedContent: true,
        };
      }
      case 'chat_wait': {
        onlyKeys(a, ['tabIds', 'waitSeconds', 'limit', 'pieces', 'settleSeconds']);
        const visible = this.store.getObjects<ChatTab>(ChatTab).filter((tab) => canRoleViewTab(tab, PeerCursor.myRole));
        const tabs =
          a['tabIds'] === undefined
            ? visible
            : textsOf(a['tabIds'], 'tabIds', MAX_WAIT_TABS).map((identifier) => this.tab(identifier));
        // Every piece in view on the table. Who owns a piece says nothing of who moved it: offline,
        // a player's piece belongs to nobody, which is what automation's own count as there too.
        // What automation moves itself through piece_move is taken note of as it moves.
        const pieces = booleanOf(a['pieces'], 'pieces')
          ? () =>
              this.store
                .getObjects<GameCharacter>(GameCharacter)
                .filter((piece) => piece.location.name === 'table' && this.policy.canSee(piece))
          : undefined;
        const waited = await this.chatWait.wait(
          tabs,
          visible,
          {
            waitMs: waitSecondsOf(a['waitSeconds']) * 1000,
            limit: pageSize(a['limit'], 50),
            settleMs: settleSecondsOf(a['settleSeconds']) * 1000,
            pieces,
          },
          guard
        );
        const grid = this.tables.viewTable?.gridSize || 50;
        return {
          ...waited,
          moves: waited.moves.map((move) => ({
            identifier: move.piece.identifier,
            name: this.describe(move.piece).name,
            fromX: move.fromX / grid,
            fromY: move.fromY / grid,
            x: move.x / grid,
            y: move.y / grid,
            unit: 'grid',
            // Set down on a wall or a building: piece_move to the same place stands it beside.
            ...(this.session.standsInside(move.piece) ? { inside: true } : {}),
          })),
        };
      }
      case 'character_sheet_get': {
        onlyKeys(a, ['identifier', 'paths']);
        const piece = this.readable(textArgument(a['identifier']));
        const paths = a['paths'] === undefined ? undefined : textsOf(a['paths'], 'paths', MAX_SHEET_PATHS);
        return {
          identifier: piece.identifier,
          name: this.visibleName(piece),
          ...this.partRelations(piece),
          ...characterSheetView(piece, paths),
        };
      }
      case 'palette_get': {
        onlyKeys(a, ['identifier']);
        const piece = this.readable(textArgument(a['identifier']));
        const palette = piece.chatPalette;
        const rows = palette ? paletteRowsOf(palette.getPalette()) : [];
        return {
          identifier: piece.identifier,
          dicebot: palette?.dicebot ?? '',
          lines: rows
            .filter((row) => row.kind !== 'empty')
            .slice(0, MAX_PALETTE_LINES)
            .map((row) => paletteLineView(row)),
          truncated: rows.filter((row) => row.kind !== 'empty').length > MAX_PALETTE_LINES,
          untrustedContent: true,
        };
      }
      case 'palette_send': {
        onlyKeys(a, ['characterId', 'tabId', 'lineIndex', 'expectedText', 'targetIds', 'dryRun']);
        if (a['dryRun'] !== undefined && typeof a['dryRun'] !== 'boolean')
          fail('INVALID_ARGUMENT', 'dryRun must be boolean.');
        const tab = this.tab(textArgument(a['tabId']), true);
        const piece = this.piece(textArgument(a['characterId']));
        const lineIndex = numberArgument(a['lineIndex']);
        const row = piece.chatPalette ? paletteRowsOf(piece.chatPalette.getPalette())[lineIndex] : undefined;
        if (!Number.isInteger(lineIndex) || !row || row.kind !== 'command')
          fail('NOT_FOUND', 'No palette line to say at that index.');
        if (a['expectedText'] !== undefined && textArgument(a['expectedText'], 2000) !== row.text)
          fail('CONFLICT', 'The palette line changed since it was read.');
        const targets = this.targets(a['targetIds']);
        if (a['dryRun'] === true) return { tabId: tab.identifier, text: row.text, dryRun: true };
        // As clicking the line does: each written \n parts it into lines, each a command of its own.
        return this.session.speakAs(tab, piece, paletteLineAsChat(row.text), targets, guard);
      }
      case 'buff_list': {
        onlyKeys(a, ['identifier']);
        if (a['identifier'] !== undefined) return this.buffsOf(this.readable(textArgument(a['identifier'])));
        const pieces = this.store
          .getObjects<GameCharacter>(GameCharacter)
          .filter((piece) => this.policy.canSee(piece))
          .map((piece) => this.buffsOf(piece))
          .filter((entry) => entry.buffs.length > 0);
        return { pieces: pieces.slice(0, MAX_BUFF_PIECES), truncated: pieces.length > MAX_BUFF_PIECES };
      }
      case 'buff_send': {
        onlyKeys(a, ['characterId', 'tabId', 'commands', 'targetIds', 'dryRun']);
        if (a['dryRun'] !== undefined && typeof a['dryRun'] !== 'boolean')
          fail('INVALID_ARGUMENT', 'dryRun must be boolean.');
        const tab = this.tab(textArgument(a['tabId']), true);
        const piece = this.piece(textArgument(a['characterId']));
        const line = buffCommandsOf(a['commands']).join(' ');
        const targets = this.targets(a['targetIds']);
        if (a['dryRun'] === true) return { tabId: tab.identifier, text: line, dryRun: true };
        return this.session.speakAs(tab, piece, line, targets, guard);
      }
      case 'buff_edit': {
        onlyKeys(a, ['identifier', 'name', 'info', 'rounds', 'timing', 'trigger', 'remove', 'dryRun']);
        const { buff, owner } = this.buffCommands.find(textArgument(a['identifier']));
        const changes = buffChangesOf(a);
        if (Object.keys(changes).length < 1) fail('INVALID_ARGUMENT', 'Nothing to change.');
        this.buffCommands.validate(changes);
        if (a['dryRun'] === true) return { identifier: buff.identifier, owner: owner.identifier, dryRun: true };
        return this.buffCommands.edit(buff, owner, changes);
      }
      case 'turn_get':
        onlyKeys(a, []);
        return this.turnView();
      case 'turn_set': {
        onlyKeys(a, ['identifier', 'endRound', 'reset', 'undo', 'buffDecay']);
        const actions = ['identifier', 'endRound', 'reset', 'undo'].filter(
          (key) => a[key] !== undefined && a[key] !== false
        );
        if (actions.length > 1) fail('INVALID_ARGUMENT', 'Give one of identifier, endRound, reset or undo.');
        if (actions.length < 1 && a['buffDecay'] === undefined)
          fail('INVALID_ARGUMENT', 'Give identifier, endRound, reset, undo or buffDecay.');
        for (const key of ['endRound', 'reset', 'undo']) booleanOf(a[key], key);
        const piece = a['identifier'] === undefined ? null : this.piece(textArgument(a['identifier']));
        if (a['buffDecay'] !== undefined) this.turns.setBuffDecay(booleanOf(a['buffDecay'], 'buffDecay'));
        if (piece) this.turns.takeTurnOf(piece.identifier);
        if (a['endRound'] === true) this.turns.endRoundNow();
        if (a['reset'] === true) this.turns.reset();
        if (a['undo'] === true) {
          if (!this.turns.canUndo) fail('CONFLICT', 'There is no step of the round to undo.');
          this.turns.prev();
        }
        return this.turnView();
      }
      case 'buff_sweep': {
        onlyKeys(a, ['kind', 'rounds', 'name', 'dryRun']);
        if (a['dryRun'] !== undefined && typeof a['dryRun'] !== 'boolean')
          fail('INVALID_ARGUMENT', 'dryRun must be boolean.');
        return this.buffCommands.sweep(sweepRuleOf(a), a['dryRun'] === true);
      }
      case 'character_create': {
        onlyKeys(a, [
          'pieces',
          'x',
          'y',
          'unit',
          'disclosure',
          'concealed',
          'asParts',
          'groups',
          'dicebot',
          'images',
          'image',
          'imageHeight',
          'dryRun',
        ]);
        const image = a['image'] === undefined ? undefined : textArgument(a['image'], 64);
        if (image !== undefined && !/^[0-9a-f]{64}$/.test(image))
          fail('INVALID_ARGUMENT', 'image must be a picture’s SHA-256.');
        const pieces = a['pieces'];
        if (!Array.isArray(pieces) || pieces.length < 1 || pieces.length > MAX_CREATED_PIECES)
          fail('INVALID_ARGUMENT', `pieces must list 1 to ${MAX_CREATED_PIECES} sheets.`);
        const unit = a['unit'] ?? 'grid';
        if (unit !== 'grid' && unit !== 'px') fail('INVALID_ARGUMENT', 'Unit must be grid or px.');
        const disclosure =
          a['disclosure'] === undefined
            ? PeerCursor.isMyselfGameMaster
              ? DisclosureMode.GameMaster
              : DisclosureMode.All
            : disclosureOf(a['disclosure']);
        return this.pieceCommands.create(
          pieces,
          { x: numberArgument(a['x']), y: numberArgument(a['y']), unit },
          {
            disclosure,
            concealed: booleanOf(a['concealed'], 'concealed'),
            asParts: booleanOf(a['asParts'], 'asParts'),
            groups: a['groups'],
            dicebot: a['dicebot'] === undefined ? undefined : textArgument(a['dicebot'], 64).trim(),
            images: a['images'] === undefined ? undefined : automationImagesOf(a['images']),
            image,
            imageHeight: a['imageHeight'] === undefined ? undefined : imageHeightOf(a['imageHeight']),
          },
          booleanOf(a['dryRun'], 'dryRun'),
          guard
        );
      }
      case 'character_update': {
        onlyKeys(a, ['identifier', 'status', 'commands', 'imageHeight', 'dryRun']);
        const piece = this.readable(textArgument(a['identifier']));
        const commands = a['commands'];
        if (commands !== undefined && (typeof commands !== 'string' || commands.length > MAX_PALETTE_TEXT))
          fail('INVALID_ARGUMENT', `commands must be the palette text, at most ${MAX_PALETTE_TEXT} characters.`);
        const change: PieceUpdate = {
          status: a['status'] === undefined ? undefined : resourceChangesOf(a['status']),
          commands: commands as string | undefined,
          imageHeight: a['imageHeight'] === undefined ? undefined : imageHeightOf(a['imageHeight']),
        };
        if (change.status === undefined && change.commands === undefined && change.imageHeight === undefined)
          fail('INVALID_ARGUMENT', 'Give status, commands or imageHeight.');
        if (booleanOf(a['dryRun'], 'dryRun')) return { identifier: piece.identifier, dryRun: true };
        return this.pieceCommands.update(piece, change);
      }
      case 'piece_disclose': {
        onlyKeys(a, ['identifier', 'disclosure', 'dryRun']);
        const piece = this.pieceCommands.own(textArgument(a['identifier']));
        const disclosure = disclosureOf(a['disclosure']);
        if (booleanOf(a['dryRun'], 'dryRun')) return { identifier: piece.identifier, disclosure, dryRun: true };
        return this.pieceCommands.disclose(piece, disclosure);
      }
      case 'piece_rename': {
        onlyKeys(a, ['identifier', 'name', 'dryRun']);
        const piece = this.pieceCommands.own(textArgument(a['identifier']));
        if (!(piece instanceof GameCharacter)) fail('INVALID_ARGUMENT', 'Only a character can be renamed.');
        const name = textArgument(a['name'], 64).trim();
        if (name.length < 1) fail('INVALID_ARGUMENT', 'name must not be empty.');
        if (booleanOf(a['dryRun'], 'dryRun'))
          return { identifier: piece.identifier, name, before: piece.name, dryRun: true };
        return this.pieceCommands.rename(piece, name);
      }
      case 'piece_lock': {
        onlyKeys(a, ['identifiers', 'locked', 'dryRun']);
        const pieces = textsOf(a['identifiers'], 'identifiers', MAX_CREATED_PIECES).map((identifier) =>
          this.pieceCommands.own(identifier)
        );
        const locked = a['locked'] === undefined ? true : booleanOf(a['locked'], 'locked');
        if (booleanOf(a['dryRun'], 'dryRun'))
          return { locked, identifiers: pieces.map((piece) => piece.identifier), dryRun: true };
        return this.pieceCommands.lock(pieces, locked);
      }
      case 'piece_part_set': {
        onlyKeys(a, ['identifier', 'bodyIdentifier', 'dryRun']);
        return this.pieceCommands.setPart(
          textArgument(a['identifier']),
          a['bodyIdentifier'] == null ? null : textArgument(a['bodyIdentifier']),
          booleanOf(a['dryRun'], 'dryRun')
        );
      }
      case 'piece_remove': {
        onlyKeys(a, ['identifiers', 'dryRun']);
        const pieces = this.pieceCommands.relocationGroup(textsOf(a['identifiers'], 'identifiers', MAX_CREATED_PIECES));
        if (booleanOf(a['dryRun'], 'dryRun')) return { removed: pieces.map((piece) => piece.identifier), dryRun: true };
        return this.pieceCommands.remove(pieces);
      }
      case 'piece_reveal':
      case 'piece_conceal': {
        onlyKeys(a, ['identifiers', 'dryRun']);
        const revealing = request.command === 'piece_reveal';
        const pieces = this.pieceCommands.relocationGroup(
          textsOf(a['identifiers'], 'identifiers', MAX_CREATED_PIECES),
          [revealing ? CONCEALED_LOCATION : 'table']
        );
        if (booleanOf(a['dryRun'], 'dryRun'))
          return { [revealing ? 'revealed' : 'concealed']: pieces.map((piece) => piece.identifier), dryRun: true };
        return revealing ? this.pieceCommands.reveal(pieces) : this.pieceCommands.conceal(pieces);
      }
      case 'chat_check': {
        onlyKeys(a, ['text', 'characterId', 'palette']);
        const text = textArgument(a['text'], MAX_CHECKED_TEXT);
        const speaker = a['characterId'] === undefined ? null : this.readable(textArgument(a['characterId']));
        const asPalette = booleanOf(a['palette'], 'palette');
        const gameType = speaker?.chatPalette?.dicebot || Config.instance.defaultDiceBot;
        await DiceBot.loadGameSystemAsync(gameType);
        const session = this.chatLint.watch({
          text: signal(text),
          sendFrom: signal(speaker?.identifier ?? ''),
          gameType: signal(gameType),
          path: asPalette ? 'palette' : 'chatWindow',
          mode: asPalette ? 'palette' : 'chat',
        });
        const problems = session
          .diagnostics()
          .filter((found) => found.severity !== 'info')
          .slice(0, MAX_CHECK_PROBLEMS)
          .map((found) => ({
            severity: found.severity,
            code: found.code,
            line: text.slice(0, found.from).split('\n').length,
            text: text.slice(found.from, found.to).slice(0, 80),
            ...(found.params ? { params: found.params } : {}),
          }));
        return { ok: problems.every((found) => found.severity !== 'error'), problems };
      }
      case 'piece_stealth': {
        onlyKeys(a, ['identifiers', 'stealth', 'dryRun']);
        const on = booleanOf(a['stealth'], 'stealth');
        const pieces = this.pieceCommands.relocationGroup(
          textsOf(a['identifiers'], 'identifiers', MAX_CREATED_PIECES),
          ['table']
        );
        const characters = pieces.filter((piece): piece is GameCharacter => piece instanceof GameCharacter);
        if (characters.length < pieces.length) fail('INVALID_ARGUMENT', 'Only a character can go into stealth.');
        const identifiers = characters.map((piece) => piece.identifier);
        if (booleanOf(a['dryRun'], 'dryRun')) return { stealth: on, identifiers, dryRun: true };
        for (const character of characters) if (!character.bodyAlong()) this.stealth.set(character, on);
        return { stealth: on, identifiers };
      }
      case 'game_clock_set': {
        onlyKeys(a, ['steps', 'day', 'period', 'minutes']);
        const steps = wholeOf(a['steps'], 'steps', -24, 24, 0);
        if (a['day'] !== undefined) this.gameClock.setDay(wholeOf(a['day'], 'day', 1, 99999, 1));
        if (a['period'] !== undefined) {
          const named = this.gameClock.periods().indexOf(textArgument(a['period'], 64).trim());
          if (named < 0) fail('INVALID_ARGUMENT', `period must be one of ${this.gameClock.periods().join(', ')}.`);
          this.gameClock.setPeriod(named);
        }
        if (a['minutes'] !== undefined) this.gameClock.setMinutes(wholeOf(a['minutes'], 'minutes', 0, 1439, 0));
        for (let step = 0; step < Math.abs(steps); step++) this.gameClock.step(steps > 0 ? 1 : -1);
        return {
          day: this.gameClock.dayText(),
          time: this.gameClock.timeText(),
          mode: this.gameClock.clock().mode,
          periods: this.gameClock.periods(),
        };
      }
      case 'table_list':
        onlyKeys(a, []);
        return this.roomPrep.list();
      case 'table_create':
        if (a['kind'] === 'board') {
          onlyKeys(a, ['kind', 'name', 'width', 'height', 'background', 'grid', 'flat', 'defaultFlat', 'images']);
          return this.roomPrep.createBoard(
            {
              name: textArgument(a['name']).trim(),
              width: wholeOf(a['width'], 'width', 1, 200, 30),
              height: wholeOf(a['height'], 'height', 1, 200, 20),
              background: a['background'] === undefined ? '' : textArgument(a['background'], 64),
              images: a['images'] === undefined ? [] : automationImagesOf(a['images']),
              grid: booleanOf(a['grid'], 'grid'),
              flat: a['flat'] === undefined ? undefined : booleanOf(a['flat'], 'flat'),
              defaultFlat: booleanOf(a['defaultFlat'], 'defaultFlat'),
            },
            guard
          );
        }
        onlyKeys(a, [
          'kind',
          'atmosphere',
          'seed',
          'name',
          'roomCount',
          'trapCount',
          'size',
          'density',
          'fog',
          'flat',
          'floor',
          'wall',
          'wallHeight',
          'images',
        ]);
        return this.roomPrep.create(
          mapRequestOf(a),
          a['images'] === undefined ? [] : automationImagesOf(a['images']),
          guard
        );
      case 'fog_reveal':
        onlyKeys(a, ['x', 'y', 'w', 'h']);
        return this.exploration.revealFog(cellRectOf(a));
      case 'terrain_list':
        onlyKeys(a, ['x', 'y', 'w', 'h', 'walls']);
        return this.exploration.listTerrain(
          a['x'] === undefined ? null : cellRectOf(a),
          booleanOf(a['walls'], 'walls')
        );
      case 'door_set': {
        onlyKeys(a, ['identifier', 'open', 'locked', 'dryRun']);
        const door = this.exploration.door(textArgument(a['identifier']));
        const open = a['open'] === undefined ? undefined : booleanOf(a['open'], 'open');
        const locked = a['locked'] === undefined ? undefined : booleanOf(a['locked'], 'locked');
        if (booleanOf(a['dryRun'], 'dryRun')) return { identifier: door.identifier, dryRun: true };
        return this.exploration.setDoor(door, open, locked);
      }
      case 'light_place': {
        onlyKeys(a, ['x', 'y', 'kind', 'name']);
        const kind = a['kind'] ?? 'torch';
        if (!(LIGHT_KINDS as readonly unknown[]).includes(kind))
          fail('INVALID_ARGUMENT', `kind must be one of ${LIGHT_KINDS.join(', ')}.`);
        return this.exploration.placeLight(
          numberArgument(a['x']),
          numberArgument(a['y']),
          kind as LightKind,
          a['name'] === undefined ? String(kind) : textArgument(a['name']).trim()
        );
      }
      case 'switch_list':
        onlyKeys(a, []);
        return this.switches.list();
      case 'switch_set': {
        onlyKeys(a, [
          'identifier',
          'x',
          'y',
          'w',
          'h',
          'name',
          'shownTo',
          'color',
          'remove',
          'reset',
          'label',
          'speaker',
          'range',
          'needsSight',
          'guests',
          'repeat',
          'actions',
        ]);
        const request: SwitchRequest = {
          label: a['label'] === undefined ? undefined : textArgument(a['label']),
          speaker: a['speaker'] === undefined ? undefined : textArgument(a['speaker'], 32),
          range: a['range'] === undefined ? undefined : numberArgument(a['range']),
          needsSight: a['needsSight'] === undefined ? undefined : booleanOf(a['needsSight'], 'needsSight'),
          guests: a['guests'] === undefined ? undefined : booleanOf(a['guests'], 'guests'),
          repeat: a['repeat'] === undefined ? undefined : textArgument(a['repeat'], 32),
          actions:
            a['actions'] === undefined
              ? undefined
              : (Array.isArray(a['actions'])
                  ? (a['actions'] as unknown[])
                  : fail('INVALID_ARGUMENT', 'actions must be a list.')
                ).map((one) => record(one)),
        };
        if (a['identifier'] === undefined) {
          if (a['x'] === undefined || a['y'] === undefined)
            fail('INVALID_ARGUMENT', 'Give an identifier, or x and y to lay pressed ground.');
          return this.switches.lay(
            {
              x: numberArgument(a['x']),
              y: numberArgument(a['y']),
              w: a['w'] === undefined ? 1 : numberArgument(a['w']),
              h: a['h'] === undefined ? 1 : numberArgument(a['h']),
              name: textArgument(a['name']).trim(),
              shownTo: a['shownTo'] === undefined ? 'room' : textArgument(a['shownTo'], 16),
              color: a['color'] === undefined ? undefined : textArgument(a['color'], 7),
            },
            request
          );
        }
        const target = this.switches.find(textArgument(a['identifier']));
        if (booleanOf(a['remove'], 'remove')) return this.switches.remove(target);
        if (booleanOf(a['reset'], 'reset')) return this.switches.reset(target);
        return this.switches.set(target, request);
      }
      case 'ambience_list':
        onlyKeys(a, []);
        return this.ambience.list();
      case 'ambience_set': {
        onlyKeys(a, [
          'table',
          'weather',
          'weatherDensity',
          'weatherColor',
          'identifier',
          'remove',
          'kind',
          'name',
          'x',
          'y',
          'w',
          'h',
          'density',
          'color',
          'shownTo',
          'blocksSight',
          'brightness',
          'surfaceHeight',
          'turbidity',
          'dirtiness',
          'floatingLeaves',
          'flowSpeed',
          'flowDirection',
        ]);
        const text = (key: string, max = 64) => (a[key] === undefined ? undefined : textArgument(a[key], max));
        const number = (key: string) => (a[key] === undefined ? undefined : numberArgument(a[key]));
        if (a['weather'] !== undefined) {
          const table =
            a['table'] === undefined ? this.tables.viewTable : this.roomPrep.table(textArgument(a['table']));
          if (!table) fail('NOT_READY', 'No usable table.');
          return this.ambience.weather(
            table,
            textArgument(a['weather'], 32),
            text('weatherDensity', 16),
            a['weatherColor'] === undefined ? undefined : String(a['weatherColor']).slice(0, 7)
          );
        }
        const request: AmbienceAreaRequest = {
          kind: text('kind', 32),
          name: text('name', 256),
          x: number('x'),
          y: number('y'),
          w: number('w'),
          h: number('h'),
          density: text('density', 16),
          color: a['color'] === undefined ? undefined : String(a['color']).slice(0, 7),
          shownTo: text('shownTo', 16),
          blocksSight: a['blocksSight'] === undefined ? undefined : booleanOf(a['blocksSight'], 'blocksSight'),
          brightness: text('brightness', 16),
          surfaceHeight: number('surfaceHeight'),
          turbidity: number('turbidity'),
          dirtiness: number('dirtiness'),
          floatingLeaves: number('floatingLeaves'),
          flowSpeed: number('flowSpeed'),
          flowDirection: number('flowDirection'),
        };
        if (a['identifier'] === undefined) return this.ambience.place(request);
        const area = this.ambience.area(textArgument(a['identifier']));
        if (booleanOf(a['remove'], 'remove')) return this.ambience.remove(area);
        return this.ambience.change(area, request);
      }
      case 'image_list':
        onlyKeys(a, []);
        return { items: this.tableImages.list() };
      case 'image_place':
        return this.tableImages.place(a, guard);
      case 'image_set':
        return this.tableImages.set(a);
      case 'image_remove':
        return this.tableImages.remove(a);
      case 'range_list':
        onlyKeys(a, []);
        return this.ranges.list();
      case 'range_set': {
        onlyKeys(a, ['identifier', 'x', 'y', 'unit', 'follow', 'place', 'dryRun']);
        const range = this.ranges.range(textArgument(a['identifier']));
        const unit = a['unit'] ?? 'grid';
        if (unit !== 'grid' && unit !== 'px') fail('INVALID_ARGUMENT', 'Unit must be grid or px.');
        if ((a['x'] === undefined) !== (a['y'] === undefined)) fail('INVALID_ARGUMENT', 'Give both x and y.');
        const place = a['place'];
        if (place !== undefined && place !== 'table' && place !== 'common')
          fail('INVALID_ARGUMENT', 'place must be table or common.');
        const follow = a['follow'];
        if (follow !== undefined && (typeof follow !== 'string' || follow.length > 256))
          fail('INVALID_ARGUMENT', 'follow must be a piece identifier, or empty to stop following.');
        const change = {
          point:
            a['x'] === undefined
              ? undefined
              : { x: numberArgument(a['x']), y: numberArgument(a['y']), unit: unit as 'grid' | 'px' },
          follow: follow as string | undefined,
          place: place as RangePlace | undefined,
        } as const;
        if (booleanOf(a['dryRun'], 'dryRun')) return { identifier: range.identifier, dryRun: true };
        return this.ranges.set(range, change);
      }
      case 'vn_stage': {
        onlyKeys(a, ['open', 'background', 'transition', 'resetCast', 'tabId', 'images', 'bgm', 'audios', 'fade']);
        const transition = a['transition'];
        if (transition !== undefined && !VN_STAGE_TRANSITIONS.includes(transition as VnStageTransition))
          fail('INVALID_ARGUMENT', `transition must be one of ${VN_STAGE_TRANSITIONS.join(', ')}.`);
        const background = a['background'];
        if (background !== undefined && (typeof background !== 'string' || !/^([0-9a-f]{64})?$/.test(background)))
          fail('INVALID_ARGUMENT', 'background must be a picture’s SHA-256, or empty to clear it.');
        const open = a['open'] === undefined ? undefined : booleanOf(a['open'], 'open');
        // Opening or closing the stage starts the next scene of talk with nobody standing.
        const resets = a['resetCast'] === undefined ? open !== undefined : booleanOf(a['resetCast'], 'resetCast');
        const bgm = a['bgm'];
        if (bgm !== undefined && (typeof bgm !== 'string' || !/^(stop|[0-9a-f]{64})$/.test(bgm)))
          fail('INVALID_ARGUMENT', 'bgm must be a sound’s SHA-256, or stop.');
        if (booleanOf(a['fade'], 'fade')) await this.darken(guard);
        const stage = await this.vnStage.set(
          {
            open,
            resetCast: resets ? this.castTab(a['tabId']) : undefined,
            background: background as string | undefined,
            transition: transition as VnStageTransition | undefined,
            images: a['images'] === undefined ? [] : automationImagesOf(a['images']),
          },
          guard
        );
        if (bgm === undefined) return stage;
        const jukebox = this.store.get<Jukebox>('Jukebox');
        // The music of the scene before carries on where it is the same, rather than start again.
        if (jukebox?.isPlaying && jukebox.audioIdentifier === bgm)
          return { ...stage, music: { playing: bgm, kept: true } };
        const audios = a['audios'] === undefined ? [] : automationAudiosOf(a['audios']);
        return { ...stage, music: await this.roomTemplates.play(bgm === 'stop' ? null : bgm, true, audios, guard) };
      }
      case 'view_focus': {
        onlyKeys(a, ['identifier', 'x', 'y', 'unit']);
        if (a['identifier'] !== undefined) {
          if (a['x'] !== undefined || a['y'] !== undefined)
            fail('INVALID_ARGUMENT', 'Give a piece or a point, not both.');
          const target = this.store.get(textArgument(a['identifier']));
          if (!(target instanceof TabletopObject) || target.location.name !== 'table')
            fail('NOT_FOUND', 'No piece on the table has that identifier.');
          return { focus: this.sharedFocus.showPiece(target) ?? fail('NOT_READY', 'No table is in view.') };
        }
        const table = this.tables.viewTable;
        if (!table) fail('NOT_READY', 'No table is in view.');
        const unit = a['unit'] ?? 'grid';
        if (unit !== 'grid' && unit !== 'px') fail('INVALID_ARGUMENT', 'Unit must be grid or px.');
        const x = numberArgument(a['x']);
        const y = numberArgument(a['y']);
        if (x < 0 || y < 0 || (unit === 'grid' && (x > table.width || y > table.height)))
          fail('INVALID_ARGUMENT', 'The point is not on the table in view.');
        // A cell is pointed at by its middle.
        const px = unit === 'grid' ? (x + 0.5) * table.gridSize : x;
        const py = unit === 'grid' ? (y + 0.5) * table.gridSize : y;
        return { focus: this.sharedFocus.showPoint(px, py) };
      }
      case 'self_set': {
        onlyKeys(a, ['name', 'image', 'images']);
        const image = a['image'];
        if (image !== undefined && (typeof image !== 'string' || !/^[0-9a-f]{64}$/.test(image)))
          fail('INVALID_ARGUMENT', 'image must be a picture’s SHA-256.');
        return this.session.setSelf(
          {
            name: a['name'] === undefined ? undefined : textArgument(a['name'], 64).trim(),
            image: image as string | undefined,
            images: a['images'] === undefined ? [] : automationImagesOf(a['images']),
          },
          guard
        );
      }
      case 'table_set': {
        onlyKeys(a, ['identifier', 'surface', 'background', 'filter', 'bgm', 'images', 'audios']);
        const table = this.roomPrep.table(textArgument(a['identifier']));
        const picture = (key: string) => {
          const value = a[key];
          if (value === undefined) return undefined;
          if (typeof value !== 'string' || !/^([0-9a-f]{64})?$/.test(value))
            fail('INVALID_ARGUMENT', `${key} must be a picture’s SHA-256, or empty to clear it.`);
          return value;
        };
        const filter = a['filter'];
        if (filter !== undefined && filter !== 'none' && filter !== 'white' && filter !== 'black')
          fail('INVALID_ARGUMENT', 'filter must be none, white or black.');
        const bgm = a['bgm'];
        if (bgm !== undefined && (typeof bgm !== 'string' || !/^([0-9a-f]{64}|stop)?$/.test(bgm)))
          fail('INVALID_ARGUMENT', 'bgm must be a sound’s SHA-256, stop, or empty.');
        return this.roomPrep.look(
          table,
          {
            surface: picture('surface'),
            background: picture('background'),
            filter: filter === undefined ? undefined : filter === 'none' ? FilterType.NONE : (filter as FilterType),
            bgm: bgm as string | undefined,
            images: a['images'] === undefined ? [] : automationImagesOf(a['images']),
            audios: a['audios'] === undefined ? [] : automationAudiosOf(a['audios']),
          },
          guard
        );
      }
      case 'room_mode_set': {
        onlyKeys(a, ['ccfoliaMode']);
        if (typeof a['ccfoliaMode'] !== 'boolean') fail('INVALID_ARGUMENT', 'ccfoliaMode must be boolean.');
        const config = Config.instance;
        config.ccfoliaMode = a['ccfoliaMode'];
        // Read back the new shared setting before the batched object-change event arrives.
        this.objectChange.notifyChanged(config.identifier);
        return { enabled: this.tabletop.ccfoliaModeEnabled(), active: this.tabletop.ccfoliaModeActive() };
      }
      case 'table_view': {
        onlyKeys(a, ['identifier', 'flat']);
        const table = this.roomPrep.table(textArgument(a['identifier']));
        if (typeof a['flat'] !== 'boolean') fail('INVALID_ARGUMENT', 'flat must be boolean.');
        return this.roomPrep.view(table, a['flat']);
      }
      case 'table_select': {
        onlyKeys(a, ['identifier', 'flat', 'fade', 'dryRun']);
        const table = this.roomPrep.table(textArgument(a['identifier']));
        const flat = a['flat'] === undefined ? undefined : booleanOf(a['flat'], 'flat');
        if (booleanOf(a['dryRun'], 'dryRun')) return { identifier: table.identifier, dryRun: true };
        if (booleanOf(a['fade'], 'fade')) await this.darken(guard);
        // The view it recommends is set first, so the table comes into view already laid flat or stood up.
        if (flat !== undefined) this.roomPrep.view(table, flat);
        return { ...this.roomPrep.select(table), flat: table.mode2d };
      }
      case 'chat_tab_create': {
        onlyKeys(a, ['name', 'playersRead', 'playersSpeak', 'guestsRead', 'guestsSpeak', 'dryRun']);
        const name = textArgument(a['name'], 64).trim();
        const permission = tabPermissionOf(a);
        if (booleanOf(a['dryRun'], 'dryRun')) return { name, ...permission, dryRun: true };
        return this.roomPrep.createTab(name, permission);
      }
      case 'note_create': {
        onlyKeys(a, ['title', 'text', 'x', 'y', 'unit', 'width', 'height', 'disclosure', 'concealed', 'dryRun']);
        const unit = a['unit'] ?? 'grid';
        if (unit !== 'grid' && unit !== 'px') fail('INVALID_ARGUMENT', 'Unit must be grid or px.');
        if (typeof a['text'] !== 'string' || a['text'].length > MAX_NOTE_TEXT)
          fail('INVALID_ARGUMENT', `text must be a string of at most ${MAX_NOTE_TEXT} characters.`);
        const request = {
          title: textArgument(a['title']),
          text: a['text'],
          x: numberArgument(a['x']),
          y: numberArgument(a['y']),
          unit,
          width: wholeOf(a['width'], 'width', 1, 40, 5),
          height: wholeOf(a['height'], 'height', 1, 40, 4),
          disclosure: a['disclosure'] === undefined ? DisclosureMode.All : disclosureOf(a['disclosure']),
          concealed: booleanOf(a['concealed'], 'concealed'),
        } as const;
        if (booleanOf(a['dryRun'], 'dryRun')) return { title: request.title, dryRun: true };
        return this.roomPrep.createNote(request);
      }
      case 'room_save':
        onlyKeys(a, []);
        return this.roomArchive.start(request.sessionId, guard);
      case 'room_save_chunk':
        onlyKeys(a, ['id', 'offset']);
        return this.roomArchive.chunk(request.sessionId, textArgument(a['id'], 36), numberArgument(a['offset']), guard);
      case 'room_template_load': {
        onlyKeys(a, ['room', 'tables', 'presets', 'config', 'audioTags', 'images', 'audios', 'adopt']);
        return this.roomTemplates.load(
          {
            room: textArgument(a['room'], MAX_TEMPLATE_XML),
            tables: a['tables'] === undefined ? null : textsOf(a['tables'], 'tables', MAX_TEMPLATE_TABLES),
            presets: booleanOf(a['presets'], 'presets'),
            config: a['config'] === undefined ? null : textArgument(a['config'], MAX_TEMPLATE_PART_XML),
            audioTags: a['audioTags'] === undefined ? null : textArgument(a['audioTags'], MAX_TEMPLATE_PART_XML),
            images: a['images'] === undefined ? [] : automationImagesOf(a['images']),
            audios: a['audios'] === undefined ? [] : automationAudiosOf(a['audios']),
            adopt: booleanOf(a['adopt'], 'adopt'),
          },
          guard
        );
      }
      case 'audio_restore':
        onlyKeys(a, ['audios']);
        return this.roomTemplates.restoreAudio(a['audios'] === undefined ? [] : automationAudiosOf(a['audios']), guard);
      case 'bgm_play': {
        onlyKeys(a, ['identifier', 'loop', 'then', 'audios', 'stop']);
        const stop = booleanOf(a['stop'], 'stop');
        if (stop === (a['identifier'] !== undefined))
          fail('INVALID_ARGUMENT', 'Give either the identifier of a sound to play or stop: true.');
        const loop = a['loop'] === undefined ? true : booleanOf(a['loop'], 'loop');
        if (a['then'] !== undefined && loop) fail('INVALID_ARGUMENT', 'then is for a sound played once (loop: false).');
        return this.roomTemplates.play(
          stop ? null : textArgument(a['identifier'], 64),
          loop,
          a['audios'] === undefined ? [] : automationAudiosOf(a['audios']),
          guard,
          a['then'] === undefined || a['then'] === '' ? a['then'] : textArgument(a['then'], 64)
        );
      }
    }
  }

  /** The cell this seat's screen looks at the middle of, or null before a table is drawn. */
  private cameraCentre(gridSize: number) {
    if (gridSize <= 0 || typeof window === 'undefined') return null;
    const point = this.coordinates.floorAtViewCenter();
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
    return { x: Math.round((point.x / gridSize) * 10) / 10, y: Math.round((point.y / gridSize) * 10) / 10 };
  }

  /** How many cells of a rectangle of the table in view lie under the fog for this seat. */
  private fogIn(rect: { x: number; y: number; w: number; h: number }) {
    const grid = this.tables.viewTable?.gridSize ?? 0;
    if (grid <= 0) fail('NOT_READY', 'No table in view.');
    let hidden = 0;
    for (let col = rect.x; col < rect.x + rect.w; col++)
      for (let row = rect.y; row < rect.y + rect.h; row++)
        if (this.vision.isHiddenByFog((col + 0.5) * grid, (row + 0.5) * grid)) hidden++;
    return { ...rect, cells: rect.w * rect.h, hidden };
  }

  /** Darkens every screen and waits for the dark, so what changes next changes unseen, as a scene that fades does. */
  private async darken(guard: () => void): Promise<void> {
    callSceneFade();
    await new Promise((resolve) => setTimeout(resolve, SCENE_FADE.inMs));
    guard();
  }

  /** Where the round stands: its number, its phase, whose turn it is and who has had theirs, in order. */
  private turnView() {
    const turns = this.turns;
    const name = (identifier: string) => {
      const piece = this.store.get(identifier);
      return piece instanceof GameCharacter ? this.describe(piece).name : '';
    };
    return {
      round: turns.round,
      phase: turns.phase,
      mode: turns.turnOrderMode,
      current: turns.currentIdentifier
        ? { identifier: turns.currentIdentifier, name: name(turns.currentIdentifier) }
        : null,
      ...(turns.turnOrderMode === 'faction' && turns.currentSide ? { side: turns.sideName(turns.currentSide) } : {}),
      buffDecay: turns.buffDecay,
      order: turns.orderedCharacters().map((piece) => ({
        identifier: piece.identifier,
        name: this.describe(piece).name,
        acted: turns.isActed(piece.identifier),
      })),
    };
  }

  /** The buffs on one visible piece, as plain data, each with the identifier buff_edit takes. */
  private buffsOf(piece: GameCharacter) {
    return { identifier: piece.identifier, name: this.describe(piece).name, buffs: this.buffCommands.buffsOf(piece) };
  }

  /** The pieces a palette line is aimed at, each one that can be seen; none given leaves the marked pieces. */
  private targets(value: unknown): GameCharacter[] | undefined {
    if (value === undefined) return undefined;
    if (!Array.isArray(value) || value.length > MAX_TARGETS)
      fail('INVALID_ARGUMENT', `targetIds must be a list of at most ${MAX_TARGETS} identifiers.`);
    // Aimed at as the board shows it: a monster not yet identified can be aimed at, though not read.
    return value.map((identifier) => {
      const piece = this.store.get(textArgument(identifier));
      if (!(piece instanceof GameCharacter) || !this.policy.canSeeOnBoard(piece))
        fail('NOT_FOUND', 'Visible piece not found.');
      return piece;
    });
  }

  private piece(identifier: string): GameCharacter {
    const piece = this.store.get(identifier);
    if (!(piece instanceof GameCharacter) || !this.policy.canSee(piece)) fail('NOT_FOUND', 'Visible piece not found.');
    return piece;
  }
  /** A piece to read: one in view on the table, or one out of sight this reader may look at. */
  private readable(identifier: string): GameCharacter {
    const piece = this.store.get(identifier);
    if (piece instanceof GameCharacter && this.policy.canSeeConcealed(piece)) return piece;
    return this.piece(identifier);
  }
  /** The tab whose novel stage is cleared: the one named, or the room's first, where the story is told. */
  private castTab(identifier: unknown): ChatTab {
    if (identifier !== undefined) return this.tab(textArgument(identifier));
    const first = this.store.get<ChatTabList>('ChatTabList')?.chatTabs[0];
    if (!first) fail('NOT_FOUND', 'The room has no chat tab.');
    return first;
  }

  private tab(identifier: string, speak = false): ChatTab {
    const tab = this.store.get(identifier);
    if (!(tab instanceof ChatTab) || !canRoleViewTab(tab, PeerCursor.myRole))
      fail('NOT_FOUND', 'Visible tab not found.');
    if (speak && !canRoleSpeakTab(tab, PeerCursor.myRole)) fail('FORBIDDEN', 'You cannot speak in this tab.');
    return tab;
  }
  /** A note as scene_list gives it: its title, and the cells it covers from the top-left. */
  private describeNote(note: TextNote) {
    const grid = this.tables.viewTable?.gridSize || 50;
    return {
      identifier: note.identifier,
      title: note.title.slice(0, 256),
      x: note.location.x / grid,
      y: note.location.y / grid,
      w: note.width,
      h: note.height,
      unit: 'grid',
    };
  }
  private visibleName(piece: GameCharacter): string {
    return piece.hideName && !PeerCursor.isMyselfGameMaster ? '' : piece.name.slice(0, 256);
  }

  private partRelations(piece: GameCharacter) {
    return visiblePartRelations(
      piece,
      (related) => this.policy.canSeeOnBoard(related) || this.policy.canSeeConcealed(related),
      (related) => this.visibleName(related)
    );
  }

  private describe(piece: GameCharacter) {
    const gridSize = this.tables.viewTable!.gridSize;
    return {
      identifier: piece.identifier,
      kind: 'character',
      name: this.visibleName(piece),
      ...this.partRelations(piece),
      x: piece.location.x,
      y: piece.location.y,
      unit: 'px',
      gridX: piece.location.x / gridSize,
      gridY: piece.location.y / gridSize,
      place: piece.location.name === CONCEALED_LOCATION ? 'concealed' : 'table',
      surface: piece.location.surface ?? 'floor',
      posZ: piece.posZ,
      size: piece.size,
      locked: piece.isLock,
      version: piece.version,
    };
  }
  private errorResult(error: unknown): AutomationResult {
    return {
      ok: false,
      error:
        error instanceof AutomationError
          ? { code: error.code, message: error.message }
          : { code: 'INTERNAL_ERROR', message: 'Operation failed.' },
    };
  }
  private log(request: AutomationRequest | undefined, result: AutomationResult): void {
    this.audit.add({
      requestId: request?.requestId ?? '',
      command: request?.command ?? 'invalid',
      at: new Date().toISOString(),
      outcome: result.ok ? 'OK' : result.error.code,
    });
  }
}
