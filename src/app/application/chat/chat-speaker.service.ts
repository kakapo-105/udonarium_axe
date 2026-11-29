import { inject, Injectable, signal } from '@angular/core';
import { ObjectChangeService } from '@axe/application/sync/object-change.service';
import { ObjectStore } from '@axe/core/sync/object-store';
import { GameCharacter } from '@axe/domain/character/game-character';
import { isOwnedByUser } from '@axe/domain/character/owned-characters';
import { PeerCursor } from '@axe/domain/peer/peer-cursor';

@Injectable({ providedIn: 'root' })
export class ChatSpeakerService {
  private readonly objectStore = inject(ObjectStore);
  private readonly objectChange = inject(ObjectChangeService);
  private readonly held = signal('');

  readonly identifier = this.held.asReadonly();

  /** A player speaks only as their own pieces. The game master can speak as the whole cast. */
  canSpeakAs(character: GameCharacter): boolean {
    this.objectChange.trackMyCursor();
    this.objectChange.versionOf(character.identifier)();
    return PeerCursor.isMyselfGameMaster || isOwnedByUser(character, PeerCursor.myUserId);
  }

  /** Whether a proposed sender passes the ownership check before a line is read or sent. */
  allowsSender(identifier: string): boolean {
    const speaker = this.objectStore.get(identifier);
    return !(speaker instanceof GameCharacter) || this.canSpeakAs(speaker);
  }

  /** The chat window reports every time it changes who is speaking. */
  set(identifier: string): void {
    this.held.set(identifier);
  }

  /** Who is speaking, where that is a piece rather than the reader themselves. */
  current(): GameCharacter | null {
    const speaking = this.objectStore.get(this.held());
    return speaking instanceof GameCharacter ? speaking : null;
  }
}
