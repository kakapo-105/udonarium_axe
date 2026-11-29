import { inject, Injectable } from '@angular/core';
import { RolePermissionService } from '@axe/application/permission/role-permission.service';
import { GameObject } from '@axe/core/sync/game-object';
import { GameCharacter } from '@axe/domain/character/game-character';
import { PeerCursor } from '@axe/domain/peer/peer-cursor';

/**
 * Puts a piece into stealth and takes it out again.
 *
 * Only the game master and the piece's owner may: stealth hides the piece from the rest of the
 * table, which is not for anybody else to decide about somebody's piece.
 */
@Injectable({ providedIn: 'root' })
export class StealthService {
  private readonly rolePermission = inject(RolePermissionService);

  /** Whether this seat may put the piece into stealth or take it out of it. */
  mayToggle(character: GameCharacter): boolean {
    if (this.rolePermission.isGameMaster()) return true;
    if (!this.rolePermission.canEditTabletop()) return false;
    const owner = PeerCursor.myUserId;
    return !!owner && character.owner === owner && character.partsAlong().every((part) => part.owner === owner);
  }

  /** Puts the piece into stealth or takes it out, for a seat that may. */
  set(character: GameCharacter, stealth: boolean): void {
    if (!this.mayToggle(character)) return;
    GameObject.batch(() => {
      for (const piece of [character, ...character.partsAlong()]) piece.stealth = stealth ? '1' : '';
    });
  }
}
