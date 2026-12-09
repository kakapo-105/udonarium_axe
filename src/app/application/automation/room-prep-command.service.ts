import { inject, Injectable } from '@angular/core';
import { AutomationAudio, AutomationAudioService } from '@axe/application/automation/automation-audio.service';
import { fail } from '@axe/application/automation/automation-contract';
import { AutomationImage, AutomationImageService } from '@axe/application/automation/automation-image.service';
import { MAP_GENERATOR, MapRequest } from '@axe/application/automation/map-generator';
import { CutInService } from '@axe/application/media/cut-in.service';
import { TableBgmService } from '@axe/application/media/table-bgm.service';
import { emitSelectGameTable } from '@axe/core/event/domain-events';
import { ImageFile } from '@axe/core/storage/image-file';
import { ObjectStore } from '@axe/core/sync/object-store';
import { GameCharacter } from '@axe/domain/character/game-character';
import { ChatTab } from '@axe/domain/chat/chat-tab';
import { ChatTabList } from '@axe/domain/chat/chat-tab-list';
import { ChatTabPermission } from '@axe/domain/chat/chat-tab-permission';
import { DisclosureMode } from '@axe/domain/disclosure/disclosure';
import { PeerCursor } from '@axe/domain/peer/peer-cursor';
import { CONCEALED_LOCATION } from '@axe/domain/tabletop/board-switch/concealed-place';
import { FilterType, GameTable } from '@axe/domain/tabletop/game-table';
import { setTableBgmSetting, tableBgmSettingOf } from '@axe/domain/tabletop/table-bgm';
import { TableSelecter } from '@axe/domain/tabletop/table-selecter';
import { TextNote } from '@axe/domain/tabletop/text-note';

/** At most this many notes and pieces are listed as standing on a table just chosen. */
const MAX_STANDING = 60;

const BOARD_GRID_SIZE = 50;

/** A plain table from a board template, with the picture it wears. */
export interface BoardRequest {
  name: string;
  /** Size in cells. */
  width: number;
  height: number;
  /** The picture's identifier, which `images` brings unless the room has it already; empty for none. */
  background: string;
  images: readonly AutomationImage[];
  grid: boolean;
  flat?: boolean;
  /** The board's usual view, carried by the bridge when the caller omitted flat. */
  defaultFlat: boolean;
}

/** What a table looks and sounds like; each part left out is left as it is. */
export interface TableLook {
  /** The picture the table's surface wears, by its SHA-256; empty clears it. */
  surface?: string;
  /** The picture behind the table, by its SHA-256; empty clears it. */
  background?: string;
  /** How the picture behind is dimmed or lightened so the table stands out. */
  filter?: FilterType;
  /** The music played when the table is chosen: a sound's SHA-256, `stop` for silence, or empty to leave the music alone. */
  bgm?: string;
  images: readonly AutomationImage[];
  audios: readonly AutomationAudio[];
}

export interface NoteRequest {
  title: string;
  text: string;
  /** Top-left corner, in cells or pixels of the table in view. */
  x: number;
  y: number;
  unit: 'grid' | 'px';
  /** Size in cells. */
  width: number;
  height: number;
  disclosure: DisclosureMode;
  concealed: boolean;
}

/**
 * Sets a room up before a session, as the master would by hand: tables built from generated maps,
 * the table in view, chat tabs and shared notes.
 *
 * What is made is owned by you. Every table is the room's, so choosing one changes it for everyone,
 * with its music and its cut-ins, as choosing it from the table settings does.
 */
@Injectable({ providedIn: 'root' })
export class RoomPrepCommandService {
  private readonly store = inject(ObjectStore);
  /** The room's table selecter, read through `instance` as it is replaced with the room. */
  private get tables(): TableSelecter {
    return TableSelecter.instance;
  }
  /** The room's chat tabs, read through `instance` as it is replaced with the room. */
  private get chatTabs(): ChatTabList {
    return ChatTabList.instance;
  }
  private readonly generator = inject(MAP_GENERATOR);
  private readonly tableBgm = inject(TableBgmService);
  private readonly cutIns = inject(CutInService);
  private readonly images = inject(AutomationImageService);
  private readonly audios = inject(AutomationAudioService);

  /** Every table in the room, with which one is in view. */
  list() {
    const viewing = this.tables.viewTable?.identifier;
    return {
      tables: this.store.getObjects<GameTable>(GameTable).map((table) => ({
        identifier: table.identifier,
        name: table.name.slice(0, 256),
        width: table.width,
        height: table.height,
        gridSize: table.gridSize,
        viewing: table.identifier === viewing,
      })),
    };
  }

  /**
   * Builds a plain table from a board template: its size in cells and the picture its surface wears,
   * such as the areas of a battlefield drawn with their names. The picture is checked against its
   * identifier and added before the table is made, so the room has it when the table arrives.
   */
  async createBoard(request: BoardRequest, guard: () => void) {
    const pictures = await this.images.check(request.images);
    guard();
    await this.images.add(pictures);
    guard();
    const table = new GameTable();
    table.name = request.name;
    table.width = request.width;
    table.height = request.height;
    table.gridSize = BOARD_GRID_SIZE;
    table.imageIdentifier = request.background || ImageFile.Empty.identifier;
    table.gridShow = request.grid;
    if (request.flat !== undefined) table.recommendView(request.flat);
    else table.mode2d = request.defaultFlat;
    table.initialize();
    return {
      identifier: table.identifier,
      name: table.name.slice(0, 256),
      width: table.width,
      height: table.height,
      unit: 'grid',
    };
  }

  /**
   * Builds a table from a generated map and answers what the master needs to run it: the notes the
   * generator panel shows, where the way in is and where each room lies, in cells.
   */
  async create(request: MapRequest, images: readonly AutomationImage[], guard: () => void) {
    if (!this.generator) fail('NOT_READY', 'Map generation is not available in this build.');
    // A floor or wall dressed in a picture of the room's own needs the picture before the ground is painted.
    const pictures = await this.images.check(images);
    guard();
    await this.images.add(pictures);
    guard();
    let built;
    try {
      built = await this.generator(request);
    } catch (error) {
      if (error instanceof RangeError) fail('INVALID_ARGUMENT', error.message);
      throw error;
    }
    guard();
    return {
      identifier: built.table.identifier,
      name: built.table.name.slice(0, 256),
      width: built.width,
      height: built.height,
      unit: 'grid',
      entrance: built.entrance,
      rooms: built.rooms,
      traps: built.traps,
      summary: built.summary.slice(0, 4000),
      seed: request.seed,
      flat: built.table.mode2d,
    };
  }

  /**
   * Changes whether a table recommends being viewed laid flat. Only those whose own view is left on
   * automatic follow it; whoever chose flat or perspective for themselves keeps it.
   */
  view(table: GameTable, flat: boolean) {
    table.recommendView(flat);
    return { identifier: table.identifier, name: table.name.slice(0, 256), flat };
  }

  table(identifier: string): GameTable {
    const table = this.store.get(identifier);
    if (!(table instanceof GameTable)) fail('NOT_FOUND', 'No table has that identifier.');
    return table;
  }

  /**
   * Dresses a table: the picture on its surface, the picture behind it and how that is filtered, and
   * the music chosen with it, as the table settings do. Pictures and sounds brought along are taken in
   * first. Music set on the table in view starts at once.
   */
  async look(table: GameTable, look: TableLook, guard: () => void) {
    const pictures = await this.images.check(look.images);
    const sounds = await this.audios.check(look.audios);
    guard();
    await this.images.add(pictures);
    await this.audios.add(sounds);
    guard();
    if (look.bgm && look.bgm !== 'stop' && !this.audios.has(look.bgm))
      fail('NOT_FOUND', 'The room holds no such sound for the music.');
    if (look.surface !== undefined) table.imageIdentifier = look.surface || ImageFile.Empty.identifier;
    if (look.background !== undefined) table.backgroundImageIdentifier = look.background || ImageFile.Empty.identifier;
    if (look.filter !== undefined) table.backgroundFilterType = look.filter;
    if (look.bgm !== undefined) {
      setTableBgmSetting(table, look.bgm);
      if (this.tables.viewTableIdentifier === table.identifier) this.tableBgm.playFor(table);
    }
    return {
      identifier: table.identifier,
      name: table.name.slice(0, 256),
      surface: table.imageIdentifier,
      background: table.backgroundImageIdentifier,
      filter: table.backgroundFilterType || 'none',
      bgm: tableBgmSettingOf(table) || null,
    };
  }

  /** Puts a table in view for the whole room, playing its music and cut-ins as the table settings do. */
  select(table: GameTable) {
    const was = this.tables.viewTableIdentifier;
    emitSelectGameTable({ identifier: table.identifier });
    if (was !== table.identifier) {
      this.tableBgm.playFor(table);
      this.cutIns.launchForTable(table);
    }
    return { identifier: table.identifier, name: table.name.slice(0, 256), standing: this.standing() };
  }

  /**
   * The notes and pieces out on the table, which every table shows, so whatever belongs to the scene
   * left behind can be put out of sight.
   */
  private standing() {
    const notes = this.store
      .getObjects<TextNote>(TextNote)
      .filter((note) => note.location.name === 'table')
      .map((note) => ({ identifier: note.identifier, name: note.title.slice(0, 256), kind: 'note' }));
    const pieces = this.store
      .getObjects<GameCharacter>(GameCharacter)
      .filter((piece) => piece.location.name === 'table')
      .map((piece) => ({ identifier: piece.identifier, name: piece.name.slice(0, 256), kind: 'piece' }));
    return [...notes, ...pieces].slice(0, MAX_STANDING);
  }

  /** Opens a chat tab with who may read and speak in it; the game master always may. */
  createTab(name: string, permission: Omit<ChatTabPermission, 'isSystemTab'>) {
    const tab: ChatTab = this.chatTabs.addChatTab(name);
    tab.plCanView = permission.plCanView;
    tab.plCanSpeak = permission.plCanView && permission.plCanSpeak;
    tab.guestCanView = permission.guestCanView;
    tab.guestCanSpeak = permission.guestCanView && permission.guestCanSpeak;
    return {
      identifier: tab.identifier,
      name: tab.name,
      plCanView: tab.plCanView,
      plCanSpeak: tab.plCanSpeak,
      guestCanView: tab.guestCanView,
      guestCanSpeak: tab.guestCanSpeak,
    };
  }

  /**
   * Puts a shared note on the table, owned by you, or keeps it out of sight there until it is
   * revealed. Notes are shared by every table, as pieces are.
   */
  createNote(request: NoteRequest) {
    const table = this.tables.viewTable;
    if (!table || !Number.isFinite(table.gridSize) || table.gridSize <= 0) fail('NOT_READY', 'No usable table.');
    const scale = request.unit === 'grid' ? table.gridSize : 1;
    const x = request.x * scale;
    const y = request.y * scale;
    if (
      x < 0 ||
      y < 0 ||
      x + request.width * table.gridSize > table.width * table.gridSize ||
      y + request.height * table.gridSize > table.height * table.gridSize
    )
      fail('INVALID_ARGUMENT', 'The note would not fit on the table there.');
    const note = TextNote.create(request.title, request.text, 14, request.width, request.height);
    note.location = { ...note.location, name: request.concealed ? CONCEALED_LOCATION : 'table', x, y };
    note.owner = PeerCursor.myCursor?.userId ?? '';
    note.disclosureMode = request.disclosure;
    note.update();
    return {
      identifier: note.identifier,
      title: note.title,
      x,
      y,
      unit: 'px',
      concealed: request.concealed,
    };
  }
}
