import { randomUUID } from 'node:crypto';
import { link, open, rename, unlink } from 'node:fs/promises';
import path from 'node:path';

import { ROOM_ARCHIVE_CHUNK_BYTES, ROOM_ARCHIVE_MAX_BYTES } from '@axe/core/agent/room-archive-transfer';

import { type FacadeResult, failure } from './facade-result';
import { fileInfo, resolveRoomZip, RoomZipPathError, roomZipSource } from './room-zip-path';
import type { TemplateFolders } from './template-source';

type ArchiveCall = (command: string, args: Record<string, unknown>) => Promise<FacadeResult>;

export async function saveRoomZip(
  folders: TemplateFolders,
  input: Readonly<Record<string, unknown>>,
  call: ArchiveCall
): Promise<FacadeResult> {
  let staged: string | undefined;
  try {
    const source = roomZipSource(input['template'], input['scenarioPath']);
    const target = await resolveRoomZip(folders, source);
    if ('template' in source) {
      const sameName = await fileInfo(path.join(target.parent, source.template));
      if (sameName?.isDirectory() || sameName?.isSymbolicLink())
        return failure('CONFLICT', 'A template folder or link with that name already exists.');
    }
    const overwrite = input['overwrite'] === true;
    if (target.exists && !overwrite) return alreadyExists(target.relative);

    const started = await call('room_save', {});
    if (!started.ok) return started;
    const { id, bytes } = (started.data ?? {}) as { id?: string; bytes?: number };
    if (
      typeof id !== 'string' ||
      !id ||
      typeof bytes !== 'number' ||
      !Number.isSafeInteger(bytes) ||
      bytes < 1 ||
      bytes > ROOM_ARCHIVE_MAX_BYTES
    )
      return failure('INTERNAL_ERROR', 'The tab returned invalid room ZIP metadata.');

    if ((await resolveRoomZip(folders, source)).full !== target.full)
      return failure('CONFLICT', 'The ZIP destination changed during the save.');
    const pending = path.join(target.parent, `.axe-room-${randomUUID()}.part`);
    const file = await open(pending, 'wx', 0o600);
    staged = pending;
    try {
      for (let offset = 0; offset < bytes; offset += ROOM_ARCHIVE_CHUNK_BYTES) {
        const chunk = await call('room_save_chunk', { id, offset });
        if (!chunk.ok) return chunk;
        const data = (chunk.data as { data?: unknown } | null)?.data;
        const expected = Math.min(ROOM_ARCHIVE_CHUNK_BYTES, bytes - offset);
        if (typeof data !== 'string' || data.length !== Math.ceil(expected / 3) * 4)
          return failure('INTERNAL_ERROR', 'The tab returned an invalid room ZIP chunk.');
        const decoded = Buffer.from(data, 'base64');
        if (decoded.length !== expected)
          return failure('INTERNAL_ERROR', 'The tab returned an incomplete room ZIP chunk.');
        await file.writeFile(decoded);
      }
    } finally {
      await file.close();
    }

    // Publish only the complete ZIP. A hard link creates the name without overwriting a concurrent save.
    const current = await resolveRoomZip(folders, source);
    if (current.full !== target.full) return failure('CONFLICT', 'The ZIP destination changed during the save.');
    let overwritten = false;
    try {
      await link(staged, target.full);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      if (!overwrite) return alreadyExists(target.relative);
      await resolveRoomZip(folders, source);
      await rename(staged, target.full);
      staged = undefined;
      overwritten = true;
    }
    return { ok: true, data: { path: target.relative, bytes, overwritten } };
  } catch (error) {
    if (error instanceof RoomZipPathError) return failure(error.code, error.message);
    const code = (error as NodeJS.ErrnoException).code;
    return failure('INTERNAL_ERROR', `The bridge could not write the room ZIP${code ? ` (${code})` : ''}.`);
  } finally {
    if (staged) await unlink(staged).catch(() => undefined);
  }
}

function alreadyExists(relative: string): FacadeResult {
  return failure('CONFLICT', `${relative} already exists. Set overwrite: true to replace it.`);
}
