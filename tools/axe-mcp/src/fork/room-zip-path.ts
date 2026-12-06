import { lstat, realpath } from 'node:fs/promises';
import path from 'node:path';

import type { TemplateFolders } from './template-source';

export type RoomZipSource = { template: string } | { scenarioPath: string };

export class RoomZipPathError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
  }
}

export function roomZipSource(template: unknown, scenarioPath: unknown): RoomZipSource {
  if (typeof template === 'string' && scenarioPath === undefined) return { template };
  if (typeof scenarioPath === 'string' && template === undefined) return { scenarioPath };
  throw new RoomZipPathError('INVALID_ARGUMENT', 'Give exactly one of template or scenarioPath.');
}

function fileInfo(file: string) {
  return lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });
}

// Reject Windows aliases, devices and alternate data streams on every platform.
export function isRoomZipFileName(name: string): boolean {
  return (
    name.trim().length > 0 &&
    !/[<>:"|?*/\\\p{Cc}]/u.test(name) &&
    !/[. ]$/u.test(name) &&
    !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])\s*(?:\.|$)/iu.test(name)
  );
}

export async function resolveScenarioZip(folders: TemplateFolders, scenarioPath: string) {
  const root = folders.scenarios;
  if (!root) throw new RoomZipPathError('NOT_READY', 'Set UDONARIUM_SCENARIO_DIR on the MCP bridge.');
  const names = scenarioPath.split(/[/\\]/u);
  const filename = names.at(-1)!;
  if (names.some((segment) => !isRoomZipFileName(segment)) || path.extname(filename).toLowerCase() !== '.zip') {
    throw new RoomZipPathError(
      'INVALID_ARGUMENT',
      'scenarioPath must be a relative .zip path inside the scenario folder.'
    );
  }
  const base = await realpath(root).catch(() => undefined);
  if (!base || !(await fileInfo(base))?.isDirectory())
    throw new RoomZipPathError('NOT_FOUND', `The folder configured in UDONARIUM_SCENARIO_DIR must exist.`);
  let parent = base;
  for (const part of names.slice(0, -1)) {
    parent = path.join(parent, part);
    if (!(await fileInfo(parent))?.isDirectory())
      throw new RoomZipPathError(
        'INVALID_ARGUMENT',
        'The ZIP parent must be an existing folder without symbolic links.'
      );
  }
  const full = path.join(parent, filename);
  const info = await fileInfo(full);
  if (info && !info.isFile())
    throw new RoomZipPathError('INVALID_ARGUMENT', 'The ZIP path must name a regular file, without symbolic links.');
  return { full, parent, relative: names.join('/'), exists: info !== undefined };
}
