import { inject, Injectable } from '@angular/core';
import { fail } from '@axe/application/automation/automation-contract';
import { SaveDataService } from '@axe/application/file/save-data.service';
import { ROOM_ARCHIVE_CHUNK_BYTES, ROOM_ARCHIVE_MAX_BYTES } from '@axe/core/agent/room-archive-transfer';
import { isNetworkIsolated } from '@axe/core/network/network-isolation';
import { readAsDataURLAsync } from '@axe/core/storage/file-reader-util';

const KEEP_MS = 120_000;

interface RoomArchive {
  id: string;
  sessionId: string;
  blob: Blob;
  expiry: ReturnType<typeof setTimeout>;
}

/** Holds one room ZIP while the bridge pulls its slices. */
@Injectable({ providedIn: 'root' })
export class RoomArchiveCommandService {
  private readonly saves = inject(SaveDataService);
  private held?: RoomArchive;

  clear(): void {
    clearTimeout(this.held?.expiry);
    this.held = undefined;
  }

  async start(sessionId: string, guard: () => void) {
    this.requireFullRoom();
    const blob = await this.saves.createRoomSaveArchiveAsync();
    guard();
    this.requireFullRoom();
    if (blob.size < 1 || blob.size > ROOM_ARCHIVE_MAX_BYTES)
      fail('INVALID_ARGUMENT', 'A room ZIP must be between 1 byte and 128 MiB.');
    this.clear();
    const id = crypto.randomUUID();
    this.held = { id, sessionId, blob, expiry: setTimeout(() => this.clear(), KEEP_MS) };
    return { id, bytes: blob.size };
  }

  async chunk(sessionId: string, id: string, offset: number, guard: () => void) {
    this.requireFullRoom();
    const held = this.held;
    if (!held || held.id !== id || held.sessionId !== sessionId)
      fail('NOT_FOUND', 'Room ZIP transfer expired or was replaced.');
    if (offset < 0 || offset >= held.blob.size || offset % ROOM_ARCHIVE_CHUNK_BYTES !== 0)
      fail('INVALID_ARGUMENT', 'Invalid room ZIP chunk offset.');
    const end = Math.min(offset + ROOM_ARCHIVE_CHUNK_BYTES, held.blob.size);
    const url = await readAsDataURLAsync(held.blob.slice(offset, end, 'application/zip'));
    guard();
    this.requireFullRoom();
    if (held !== this.held) fail('NOT_FOUND', 'Room ZIP transfer expired or was replaced.');
    if (end === held.blob.size) this.clear();
    return { data: url.slice(url.indexOf(',') + 1) };
  }

  private requireFullRoom(): void {
    if (isNetworkIsolated() || this.saves.isRoomWithheld()) fail('FORBIDDEN', 'Only the live, full room can be saved.');
  }
}
