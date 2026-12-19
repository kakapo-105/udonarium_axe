import { inject, Injectable } from '@angular/core';
import { PieceNameService } from '@axe/application/character/piece-name.service';
import { RolePermissionService } from '@axe/application/permission/role-permission.service';
import { PieceLinksService } from '@axe/application/tabletop/piece-links.service';
import { VisionService } from '@axe/application/tabletop/vision.service';
import { GameObject } from '@axe/core/sync/game-object';
import { ObjectStore } from '@axe/core/sync/object-store';
import { GameCharacter } from '@axe/domain/character/game-character';
import { CONCEALED_LOCATION } from '@axe/domain/tabletop/board-switch/concealed-place';
import { pieceCentreOf, pieceCentreOffsetPx } from '@axe/domain/tabletop/move/piece-on-grid';
import { isPartOf, type PartTurns, writtenPartTurns, writtenSeat } from '@axe/domain/tabletop/ride/ride-rules';
import { TableSelecter } from '@axe/domain/tabletop/table-selecter';

/** The name and identifier the AI can use to address a piece in a relation. */
export interface PiecePartReference {
  readonly identifier: string;
  readonly name: string;
}

export function piecePartReference(piece: GameCharacter, name = piece.name): PiecePartReference {
  return { identifier: piece.identifier, name: name.slice(0, 256) };
}

/** Relationships as a reader may see them, including while both pieces are concealed. */
export function visiblePartRelations(
  piece: GameCharacter,
  canSee: (piece: GameCharacter) => boolean,
  nameOf: (piece: GameCharacter) => string
): { body?: PiecePartReference; parts?: readonly PiecePartReference[] } {
  const body = piece.bodyAlong();
  if (body && canSee(body)) return { body: piecePartReference(body, nameOf(body)) };
  const parts = piece
    .partsAlong()
    .filter(canSee)
    .map((part) => piecePartReference(part, nameOf(part)));
  return parts.length > 0 ? { parts } : {};
}

/** How a part is drawn on its body, as its look is written down; all empty for none. */
export interface PartLookWritten {
  readonly layer: string;
  readonly mask: string;
  readonly faces: string;
}

/** Whether a part is drawn on its body in any way. */
export function hasPartLook(look: PartLookWritten): boolean {
  return look.layer !== '' || look.mask !== '' || look.faces !== '';
}

/**
 * The parts of a piece, as the head and the arms of a creature of many parts are each a piece of
 * their own: a part rides its body as a part, goes where the body goes, is drawn as the body alone
 * with its own name, bars and buffs listed under the body's, and acts in the body's turn. A piece is
 * made a part of one standing where it stands, and nothing is a part of a part.
 */
@Injectable({ providedIn: 'root' })
export class PiecePartsService {
  private readonly objectStore = inject(ObjectStore);
  private readonly links = inject(PieceLinksService);
  private get tableSelecter(): TableSelecter {
    return TableSelecter.instance;
  }
  private readonly rolePermission = inject(RolePermissionService);
  private readonly vision = inject(VisionService);
  private readonly names = inject(PieceNameService);

  /** The piece this one is a part of, where the body is on the table; null otherwise. */
  bodyOf(piece: GameCharacter): GameCharacter | null {
    return this.links.bodyOf(piece);
  }

  /** The pieces on the table that are parts of this one. */
  partsOf(body: GameCharacter): GameCharacter[] {
    return this.links.partsOf(body);
  }

  /** The parts of a body on the table, as {@link partsOf} finds them, followed as any piece changes. */
  partsOfFollowed(body: GameCharacter): readonly GameCharacter[] {
    return this.links.followedPartsOf(body);
  }

  /**
   * The pieces a piece could be made a part of: those on the table whose base its middle stands on,
   * none of them written down as a part of one on the table (`PieceLinksService.standsAsBody`), and
   * none where the piece rides, is ridden, has parts of its own, or holds on to another or is held.
   * A piece kept from the reader's sight, or whose name is kept from them, is not offered, as the menu
   * would name it.
   * None for one who may not handle the piece (`RolePermissionService.canHandle`), and no body they may
   * not handle, as the part comes to answer as its body.
   */
  bodiesFor(piece: GameCharacter): GameCharacter[] {
    if (!piece.isVisibleOnTable || !this.canBecomePart(piece)) return [];
    return this.objectStore.getObjects(GameCharacter).filter((body) => this.canBeBody(piece, body));
  }

  /** Whether the link can be made without changing either piece first. */
  canAttach(part: GameCharacter, body: GameCharacter): boolean {
    return this.canBecomePart(part) && this.canBeBody(part, body);
  }

  private canBecomePart(piece: GameCharacter): boolean {
    if (!this.rolePermission.canHandle(piece) || piece.isWrittenAsPart) return false;
    if (piece.partsAlong().length > 0 || this.isRidden(piece)) return false;
    // Concealment suspends the bonds on the table without clearing their written links.
    if (piece.location.name === CONCEALED_LOCATION) {
      return (
        piece.ridingOn === '' &&
        piece.grabbedBy === '' &&
        !this.objectStore
          .getObjects(GameCharacter)
          .some(
            (each) => each !== piece && each.location.name === CONCEALED_LOCATION && each.grabbedBy === piece.identifier
          )
      );
    }
    // A held piece goes with its holder. A holder cannot become a part either.
    return !this.links.mountOf(piece) && !this.links.holderOf(piece) && this.links.captivesOf(piece).length === 0;
  }

  private canBeBody(part: GameCharacter, body: GameCharacter): boolean {
    if (!this.rolePermission.canHandle(body)) return false;
    if (body === part || body.ridingOn === part.identifier) return false;
    if (part.location.name !== body.location.name || !this.standsOn(part, body)) return false;
    // Out of sight a link waits for the table, so a part there stays one; on the table, one written
    // down as a part of a piece put away may be a body, and attach() lets that link go.
    if (body.location.name === CONCEALED_LOCATION) return !body.isWrittenAsPart && this.rolePermission.canSeeHidden();
    if (!this.links.standsAsBody(body)) return false;
    return body.isVisibleOnTable && this.vision.isTokenVisible(body) && !this.names.isKept(body);
  }

  /**
   * Makes a piece a part of one it may be made a part of, its middle put on the body's. Answers whether
   * it was. How it was drawn on a body before, laid over its picture, painted on it or on its model's
   * faces, is let go of: it was worked out on that body's picture and model, not this one's. A body
   * written down as a part of one off the table, or gone, is that no longer, as nothing is a part of a
   * part: it would leave its parts when that one came back to the table.
   */
  attach(part: GameCharacter, body: GameCharacter): boolean {
    if (!this.canAttach(part, body)) return false;
    GameObject.batch(() => {
      if (isPartOf({ id: body.identifier, ridingOn: body.ridingOn, rideSeat: body.rideSeat })) {
        body.ridingOn = '';
        body.rideSeat = '';
        body.update();
      }
      part.ridingOn = body.identifier;
      part.rideSeat = writtenSeat('part');
      part.partLayer = '';
      part.partMask = '';
      part.partFaces = '';
      this.links.standAt(part, body);
      part.update();
    });
    return true;
  }

  /** How a piece is drawn on its body: laid over its picture, painted on it, and painted on its model's faces. */
  lookOf(part: GameCharacter): PartLookWritten {
    return { layer: part.partLayer, mask: part.partMask, faces: part.partFaces };
  }

  /**
   * Puts back how a part was drawn, as {@link lookOf} read it before {@link attach} let go of it,
   * while it is still in the room and a part of the body it was made a part of. Answers whether it was.
   */
  putBackLook(part: GameCharacter, body: GameCharacter, look: PartLookWritten): boolean {
    if (!this.rolePermission.canHandle(part)) return false;
    if (this.objectStore.get(part.identifier) !== part || this.bodyOf(part) !== body) return false;
    GameObject.batch(() => {
      part.partLayer = look.layer;
      part.partMask = look.mask;
      part.partFaces = look.faces;
    });
    return true;
  }

  /** Whether a part can be detached where it is, even if its old body has gone away. */
  canDetach(part: GameCharacter): boolean {
    return (
      this.rolePermission.canHandle(part) &&
      part.isWrittenAsPart &&
      (part.isVisibleOnTable || (part.location.name === CONCEALED_LOCATION && this.rolePermission.canSeeHidden()))
    );
  }

  /**
   * Takes a part off its body, leaving it standing where the body stands. Answers whether it was a part
   * this reader may handle (`RolePermissionService.canHandle`), which a part answers for as its body.
   */
  detach(part: GameCharacter): boolean {
    if (!this.canDetach(part)) return false;
    GameObject.batch(() => {
      part.ridingOn = '';
      part.rideSeat = '';
    });
    return true;
  }

  /**
   * Has the parts of a body act in its turn, or each take a turn of their own. Answers whether it was a
   * body this reader may handle (`RolePermissionService.canHandle`).
   */
  setPartTurns(body: GameCharacter, turns: PartTurns): boolean {
    if (!this.rolePermission.canHandle(body) || this.bodyOf(body)) return false;
    const written = writtenPartTurns(turns);
    if (body.partTurns !== written) body.partTurns = written;
    return true;
  }

  /** Whether anybody rides a piece, or holds on to it, so that it goes with others already. */
  private isRidden(piece: GameCharacter): boolean {
    return this.objectStore
      .getObjects<GameCharacter>(GameCharacter)
      .some((one) => one !== piece && one.location.name === piece.location.name && one.ridingOn === piece.identifier);
  }

  /** Whether a piece's middle stands on another's base. */
  private standsOn(piece: GameCharacter, body: GameCharacter): boolean {
    const gridSize = this.tableSelecter.viewTable?.gridSize ?? 50;
    const middle = pieceCentreOf(piece, gridSize);
    const base = pieceCentreOf(body, gridSize);
    const half = pieceCentreOffsetPx(body, gridSize);
    return Math.abs(middle.x - base.x) <= half + 1e-6 && Math.abs(middle.y - base.y) <= half + 1e-6;
  }
}
