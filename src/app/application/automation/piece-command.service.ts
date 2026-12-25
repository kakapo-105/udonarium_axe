import { inject, Injectable } from '@angular/core';
import { fail } from '@axe/application/automation/automation-contract';
import { AutomationImage, AutomationImageService } from '@axe/application/automation/automation-image.service';
import { AutomationPolicyService } from '@axe/application/automation/automation-policy.service';
import { SheetReader } from '@axe/application/automation/sheet-reader';
import { ConcealmentService } from '@axe/application/tabletop/concealment.service';
import { PartJoinService } from '@axe/application/tabletop/part-join.service';
import {
  piecePartReference,
  PiecePartsService,
  visiblePartRelations,
} from '@axe/application/tabletop/piece-parts.service';
import { GameObject } from '@axe/core/sync/game-object';
import { ObjectSerializer } from '@axe/core/sync/object-serializer';
import { ObjectStore } from '@axe/core/sync/object-store';
import { xml2element } from '@axe/core/util/xml-util';
import { GameCharacter } from '@axe/domain/character/game-character';
import { ImportedCharacter } from '@axe/domain/character/import/imported-character';
import { ImportedCharacterFactory } from '@axe/domain/character/import/imported-character-factory';
import { ChatPalette } from '@axe/domain/chat/chat-palette';
import { DataElement } from '@axe/domain/data/data-element';
import { DisclosureMode } from '@axe/domain/disclosure/disclosure';
import { PeerCursor } from '@axe/domain/peer/peer-cursor';
import { CONCEALED_LOCATION } from '@axe/domain/tabletop/board-switch/concealed-place';
import { claimBroughtInPiece } from '@axe/domain/tabletop/ownership';
import { TableSelecter } from '@axe/domain/tabletop/table-selecter';
import { TextNote } from '@axe/domain/tabletop/text-note';

export const MAX_CREATED_PIECES = 20;
const MAX_SHEET_XML = 200_000;
type Sheet =
  | { kind: 'xml'; element: Element; name: string; size: number }
  | { kind: 'imported'; imported: ImportedCharacter; name: string; size: number };

/** What automation puts out and clears away: pieces, and the shared notes handed to the players. */
export type OwnedThing = GameCharacter | TextNote;

/** One resource as character_update sets it: its maximum, what is left, or both. */
export interface ResourceChange {
  label: string;
  value?: number;
  max?: number;
}

/** What character_update changes on a piece; whatever is left out stays as it is. */
export interface PieceUpdate {
  status?: readonly ResourceChange[];
  commands?: string;
  /** The height its picture stands, in pixels; 0 lets it stand as wide as its base again. */
  imageHeight?: number;
}

export interface PieceAnchor {
  x: number;
  y: number;
  unit: 'grid' | 'px';
}

/** Maps each part's sheet index to its body, validating the source's groups before any piece is built. */
function partBodies(count: number, groups: unknown): Map<number, number> {
  if (groups === undefined) return new Map(Array.from({ length: count - 1 }, (_, index) => [index + 1, 0]));
  if (!Array.isArray(groups) || groups.length > count)
    fail('INVALID_ARGUMENT', 'groups must be a list of body and parts indexes into pieces.');
  const used = new Set<number>();
  const take = (index: unknown): number => {
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= count || used.has(index))
      fail('INVALID_ARGUMENT', 'Each group index must name a different sheet in pieces.');
    used.add(index);
    return index;
  };
  const bodies = new Map<number, number>();
  for (const group of groups) {
    if (!group || typeof group !== 'object' || !Array.isArray(group.parts) || group.parts.length >= count)
      fail('INVALID_ARGUMENT', 'Each group must give a body index and a list of parts indexes.');
    const body = take(group.body);
    for (const part of group.parts) bodies.set(take(part), body);
  }
  return bodies;
}

/**
 * Puts pieces on the table from sheet JSON, puts them out of sight and back, changes who may read
 * them and takes them off again, for automation acting as the one running the table.
 *
 * Ownership-gated edits follow the room setting and the seat's role. A piece out of sight keeps
 * where it stood, and comes back there.
 */
@Injectable({ providedIn: 'root' })
export class PieceCommandService {
  private readonly importer = inject(SheetReader);
  private readonly store = inject(ObjectStore);
  /** The room's table selecter, read through `instance` as it is replaced with the room. */
  private get tables(): TableSelecter {
    return TableSelecter.instance;
  }
  private readonly concealment = inject(ConcealmentService);
  private readonly serializer = inject(ObjectSerializer);
  private readonly images = inject(AutomationImageService);
  private readonly policy = inject(AutomationPolicyService);
  private readonly join = inject(PartJoinService);
  private readonly parts = inject(PiecePartsService);

  /** Places bodies and standalone pieces in a row, then centres each part on its body. */
  private placesFor(sizes: readonly number[], anchor: PieceAnchor, bodies: ReadonlyMap<number, number>) {
    const table = this.tables.viewTable;
    if (!table || !Number.isFinite(table.gridSize) || table.gridSize <= 0) fail('NOT_READY', 'No usable table.');
    const scale = anchor.unit === 'grid' ? table.gridSize : 1;
    let x = anchor.x * scale;
    const y = anchor.y * scale;
    const places = new Array<{ x: number; y: number }>(sizes.length);
    for (const [index, size] of sizes.entries()) {
      if (bodies.has(index)) continue;
      const width = Math.max(1, size) * table.gridSize;
      if (x < 0 || y < 0 || x + width > table.width * table.gridSize || y + width > table.height * table.gridSize)
        fail('INVALID_ARGUMENT', 'The pieces would not fit on the table from there.');
      places[index] = { x, y };
      x += width;
    }
    for (const [part, body] of bodies) {
      const offset = ((Math.max(0, sizes[body]) - Math.max(0, sizes[part])) * table.gridSize) / 2;
      places[part] = { x: places[body].x + offset, y: places[body].y + offset };
    }
    return places;
  }

  /**
   * Builds a piece from each of `sheets` and stands them in a row from the anchor, owned by you and
   * disclosed as asked, or keeps them out of sight there until they are revealed. If requested,
   * parts are attached at their body's centre according to the source groups, or all to the first sheet.
   *
   * A sheet is either a piece of this tool's own, as the `<character>` XML its save data holds, or
   * JSON from another tool. The pictures the pieces wear come in `images`, each checked against its
   * identifier before it joins the room's pictures. Every sheet and picture is read and the row is
   * checked before anything is built, so a sheet that cannot be read, a picture that is not what it
   * claims or a row that will not fit leaves the table as it was.
   */
  async create(
    sheets: readonly unknown[],
    anchor: PieceAnchor,
    options: {
      disclosure: DisclosureMode;
      concealed: boolean;
      asParts?: boolean;
      groups?: unknown;
      dicebot?: string;
      images?: readonly AutomationImage[];
      /** A picture every piece wears instead of its sheet's own, by its SHA-256, as an NPC drawn for the scene. */
      image?: string;
      /** The height every piece's picture stands, in pixels, as a portrait taller than it is wide wants. */
      imageHeight?: number;
    },
    dryRun: boolean,
    guard: () => void
  ) {
    const bodies = options.asParts ? partBodies(sheets.length, options.groups) : new Map<number, number>();
    const read: Sheet[] = [];
    for (const sheet of sheets) read.push(await this.readSheet(sheet, read.length + 1, options.dicebot));
    const asParts = bodies.size > 0;
    const places = this.placesFor(
      read.map((sheet) => sheet.size),
      anchor,
      bodies
    );
    const pictures = await this.images.check(options.images ?? []);
    // Reading label maps and pictures yields to the UI; permissions may have been withdrawn in the meantime.
    guard();
    if (dryRun) {
      return {
        pieces: read.map((sheet, index) => ({
          name: sheet.name,
          ...places[index],
          ...(bodies.has(index) ? { bodyIndex: bodies.get(index) } : {}),
        })),
        unit: 'px',
        concealed: options.concealed,
        dryRun: true,
      };
    }
    await this.images.add(pictures);
    guard();
    // Built and placed in one batch, so the room first hears of each piece where it stands, or that
    // it is out of sight.
    const place = options.concealed ? CONCEALED_LOCATION : 'table';
    const built = GameObject.batch(() => {
      const pieces = read.map((sheet, index) => {
        const character = this.build(sheet, options.dicebot);
        if (options.image) {
          const picture = character.imageDataElement?.getFirstElementByName('imageIdentifier');
          if (picture) picture.value = options.image;
        }
        if (options.imageHeight !== undefined) this.standPicture(character, options.imageHeight);
        if (asParts) {
          // A sheet brought in for this body cannot carry its former room's links.
          character.ridingOn = '';
          character.rideSeat = '';
          character.grabbedBy = '';
          character.heldFast = '';
        }
        character.disclosureMode = options.disclosure;
        character.location = { ...character.location, name: place, ...places[index], surface: 'floor' };
        character.update();
        return character;
      });
      for (const [part, body] of bodies) {
        if (this.parts.canAttach(pieces[part], pieces[body]) && this.join.attach(pieces[part], pieces[body])) continue;
        for (const piece of pieces) if (this.store.get(piece.identifier)) piece.destroy();
        fail('INVALID_ARGUMENT', `Piece ${part + 1} could not be attached to body ${body + 1}.`);
      }
      return pieces;
    });
    return {
      pieces: built.map((character) => ({
        identifier: character.identifier,
        name: character.name,
        x: character.location.x,
        y: character.location.y,
        size: character.size,
        ...(asParts
          ? visiblePartRelations(
              character,
              () => true,
              (piece) => piece.name
            )
          : {}),
      })),
      unit: 'px',
      concealed: options.concealed,
    };
  }

  /**
   * Changes a piece where it stands, keeping its identifier, as after the character grows: each resource's
   * maximum and what is left of it (one it does not have is added where an imported sheet keeps its
   * resources, full unless told otherwise), the whole palette, and how tall its picture stands. Everything is
   * checked before anything is changed.
   */
  update(piece: GameCharacter, change: PieceUpdate) {
    const root = piece.rootDataElement;
    if (!root) return fail('INVALID_ARGUMENT', 'The piece has no sheet.');
    const found = (change.status ?? []).map((status) => {
      const element = DataElement.findElementByReference(root, status.label);
      if (element && !element.isNumberResource)
        fail('INVALID_ARGUMENT', `${status.label} is on the sheet but is not a resource.`);
      if (!element && status.max === undefined)
        fail('INVALID_ARGUMENT', `${status.label} is not on the sheet; give its max to add it.`);
      return { status, element };
    });
    GameObject.batch(() => {
      for (const { status, element } of found) {
        if (!element) {
          const max = status.max ?? 0;
          ImportedCharacterFactory.appendResource(piece, status.label, max, status.value ?? max);
          continue;
        }
        if (status.max !== undefined) element.value = status.max;
        if (status.value !== undefined) element.currentValue = status.value;
        // A maximum lowered below what is left (a sickness eating into HP) takes what is left down with it.
        else if (status.max !== undefined && Number(element.currentValue) > status.max)
          element.currentValue = status.max;
      }
      if (change.commands !== undefined) {
        if (piece.chatPalette) piece.chatPalette.setPalette(change.commands);
        else {
          const palette = new ChatPalette(`ChatPalette_${piece.identifier}`);
          palette.setPalette(change.commands);
          palette.initialize();
          piece.appendChild(palette);
        }
      }
      if (change.imageHeight !== undefined) this.standPicture(piece, change.imageHeight);
      piece.update();
    });
    return {
      identifier: piece.identifier,
      name: piece.name,
      status: found.map(({ status }) => {
        const element = DataElement.findElementByReference(root, status.label);
        return { label: status.label, value: Number(element?.currentValue), max: Number(element?.value) };
      }),
      ...(change.commands !== undefined ? { paletteLines: piece.chatPalette?.getPalette().length ?? 0 } : {}),
      ...(change.imageHeight !== undefined
        ? { imageHeight: piece.specifyKomaImageFlag ? piece.komaImageHeight : 0 }
        : {}),
    };
  }

  /** Gives the piece's picture a height of its own, or none (0) so it stands as wide as its base. */
  private standPicture(piece: GameCharacter, height: number): void {
    piece.specifyKomaImageFlag = height > 0;
    if (height > 0) piece.komaImageHeight = height;
  }

  /** Reads one sheet without building anything: this tool's own XML, or JSON from another tool. */
  private async readSheet(sheet: unknown, number: number, dicebot: string | undefined): Promise<Sheet> {
    if (typeof sheet === 'string') {
      if (sheet.length > MAX_SHEET_XML) fail('INVALID_ARGUMENT', `Piece ${number} is too long.`);
      const element = xml2element(sheet);
      // Only a piece is taken: room data or a chat tab would reach well past the table.
      if (!element || element.tagName !== 'character')
        fail('INVALID_ARGUMENT', `Piece ${number} is not a <character> element.`);
      const common = (name: string) =>
        element.querySelector(`data[name="character"] > data[name="common"] > data[name="${name}"]`)?.textContent ?? '';
      const size = Number(common('size') || '1');
      return { kind: 'xml', element, name: common('name').trim(), size: Number.isFinite(size) ? size : 1 };
    }
    const imported = await this.importer.readSheet(sheet);
    if (!imported) fail('INVALID_ARGUMENT', `Piece ${number} is not a sheet that can be read.`);
    // A sheet from another tool names no dice bot, and a palette line on the power table needs the system's own.
    if (dicebot) imported.dicebot = dicebot;
    return { kind: 'imported', imported, name: imported.name, size: imported.size >= 1 ? imported.size : 1 };
  }

  /** Builds a piece from a sheet already read, owned by you, as a dropped file or an import would be. */
  private build(sheet: Sheet, dicebot: string | undefined): GameCharacter {
    if (sheet.kind === 'imported')
      return this.importer.ownedCharacterOf(sheet.imported, sheet.imported.iconImageIdentifier);
    const character = this.serializer.parseXml(sheet.element);
    if (!(character instanceof GameCharacter)) return fail('INVALID_ARGUMENT', 'The piece could not be built.');
    claimBroughtInPiece(character, PeerCursor.myCursor?.userId ?? '');
    character.partyIdentifier = '';
    character.addExtendData();
    if (dicebot && character.chatPalette) character.chatPalette.dicebot = dicebot;
    return character;
  }

  /**
   * A piece or shared note in an allowed location that this seat may edit by ownership.
   */
  own(identifier: string, places: readonly string[] = ['table', CONCEALED_LOCATION]): OwnedThing {
    const piece = this.store.get(identifier);
    const owned = piece instanceof GameCharacter || piece instanceof TextNote;
    if (!owned || !places.includes(piece.location.name) || !this.policy.canEditOwnedThing(piece.owner))
      fail('NOT_FOUND', 'No editable piece or note there has that identifier.');
    return piece;
  }

  /** Checks every object whose location the operation will change. */
  relocationGroup(identifiers: readonly string[], places?: readonly string[]): OwnedThing[] {
    const picked = identifiers.map((identifier) => this.own(identifier, places));
    const group = new Set(picked);
    for (const piece of picked) {
      if (!(piece instanceof GameCharacter)) continue;
      const body = piece.bodyAlong();
      if (body && !group.has(body)) fail('INVALID_ARGUMENT', 'Select the body, or detach this part first.');
      for (const part of piece.partsAlong()) group.add(this.own(part.identifier, places));
    }
    return [...group];
  }

  /** Makes or removes one part link, with the same rules as the tabletop menu. */
  setPart(identifier: string, bodyIdentifier: string | null, dryRun: boolean) {
    const part = this.ownCharacter(identifier);
    const body = bodyIdentifier === null ? null : this.ownCharacter(bodyIdentifier);
    if (body === null) {
      const previousBody = part.bodyAlong();
      if (previousBody) this.own(previousBody.identifier);
      if (!this.parts.canDetach(part)) fail('INVALID_ARGUMENT', 'This character is not attached as a part.');
      if (!dryRun) this.join.detach(part);
    } else {
      const linked = this.parts.canAttach(part, body) && (dryRun || this.join.attach(part, body));
      if (!linked) {
        fail(
          'INVALID_ARGUMENT',
          'This character cannot become a part of that body. The part must stand on the body and be free of other links.'
        );
      }
    }
    return {
      ...piecePartReference(part),
      body: body ? piecePartReference(body) : null,
      ...(dryRun ? { dryRun: true } : {}),
    };
  }

  private ownCharacter(identifier: string): GameCharacter {
    const piece = this.own(identifier);
    if (!(piece instanceof GameCharacter)) fail('INVALID_ARGUMENT', 'Only characters can be bodies or parts.');
    return piece;
  }

  /** Puts the pieces out of sight where they stand, as the master's context menu does. */
  conceal(pieces: readonly OwnedThing[]) {
    GameObject.batch(() => pieces.forEach((piece) => this.concealment.conceal(piece)));
    return { concealed: pieces.map((piece) => piece.identifier) };
  }

  /** Brings the pieces back to where they were put out of sight, for everyone to see. */
  reveal(pieces: readonly OwnedThing[]) {
    GameObject.batch(() => pieces.forEach((piece) => this.concealment.reveal(piece)));
    return {
      revealed: pieces.map((piece) => ({ identifier: piece.identifier, x: piece.location.x, y: piece.location.y })),
      unit: 'px',
    };
  }

  disclose(piece: OwnedThing, mode: DisclosureMode) {
    piece.disclosureMode = mode;
    piece.update();
    return { identifier: piece.identifier, disclosure: mode };
  }

  /**
   * Gives a character a new name, as the name box of its sheet does. Everything that speaks for the piece, the
   * palette's lines and the target a hit names, reads it from here, so one call renames all of it. Chat already
   * said keeps the name it was said under.
   */
  rename(piece: GameCharacter, name: string) {
    const before = piece.name;
    piece.name = name;
    piece.update();
    return { identifier: piece.identifier, name, before };
  }

  /**
   * Locks or unlocks pieces and notes, as the context menu does. A lock keeps the players from dragging what the
   * game master has set out (a monster, an NPC, a handout); the one who owns it can still move it through automation.
   */
  lock(pieces: readonly OwnedThing[], locked: boolean) {
    GameObject.batch(() =>
      pieces.forEach((piece) => {
        piece.isLock = locked;
        piece.update();
      })
    );
    return { locked, identifiers: pieces.map((piece) => piece.identifier) };
  }

  /** Sends the pieces to the graveyard, as the context menu does, so they can still be brought back. */
  remove(pieces: readonly OwnedThing[]) {
    GameObject.batch(() => pieces.forEach((piece) => piece.setLocation('graveyard')));
    return { removed: pieces.map((piece) => piece.identifier) };
  }
}
