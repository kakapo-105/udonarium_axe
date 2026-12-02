import { PaletteRow } from '@axe/domain/chat/palette-rows';

/** How many folded headings are remembered, over every piece's palette; the oldest go first past this. */
export const MAX_FOLDED_HEADINGS = 500;

/**
 * A heading of a palette that a reader keeps folded shut: the piece the palette is of, by its name,
 * and the heading, by the key {@link paletteHeadingKeys} gives it.
 */
export interface FoldedHeading {
  readonly piece: string;
  readonly heading: string;
}

/**
 * The key each heading of a palette is known by for its fold, by the line it stands on: its name and
 * how many headings of the same name come before it, over every tab of the palette.
 *
 * A heading keeps its key through lines added or taken away elsewhere, and through the room being
 * loaded again, so a heading folded stays folded until it is renamed, or another of its name is put
 * before it.
 */
export function paletteHeadingKeys(rows: readonly PaletteRow[]): Map<number, string> {
  const keys = new Map<number, string>();
  const seen = new Map<string, number>();
  for (const row of rows) {
    if (row.kind !== 'heading') continue;
    const name = (row.headingName ?? '').trim();
    const before = seen.get(name) ?? 0;
    seen.set(name, before + 1);
    keys.set(row.lineIndex, `${name}#${before}`);
  }
  return keys;
}

/**
 * The rows drawn with some headings folded shut: a folded heading stands, and the rows under it are
 * left out, down to the next heading, the next tab or the end of the rows given. A folded top-level
 * heading also leaves out the `■` headings beneath it, down to the next top-level heading.
 */
export function rowsUnfolded(
  rows: readonly PaletteRow[],
  keys: ReadonlyMap<number, string>,
  folded: ReadonlySet<string>
): PaletteRow[] {
  if (folded.size === 0) return [...rows];
  const drawn: PaletteRow[] = [];
  // The level of the heading folded over the rows now read, or null where none is.
  let shutBy: 1 | 2 | null = null;
  for (const row of rows) {
    if (row.kind === 'tab') {
      shutBy = null;
      drawn.push(row);
      continue;
    }
    if (row.kind === 'heading') {
      const level = row.headingLevel ?? 1;
      if (shutBy === 1 && level === 2) continue;
      shutBy = folded.has(keys.get(row.lineIndex) ?? '') ? level : null;
      drawn.push(row);
      continue;
    }
    if (shutBy === null) drawn.push(row);
  }
  return drawn;
}

/** The heading a line stands under: the nearest heading above it with no tab between, or null. */
export function headingOverLine(rows: readonly PaletteRow[], lineIndex: number): PaletteRow | null {
  let over: PaletteRow | null = null;
  for (const row of rows) {
    if (row.lineIndex > lineIndex) break;
    if (row.kind === 'tab') over = null;
    else if (row.kind === 'heading' && row.lineIndex < lineIndex) over = row;
  }
  return over;
}

/**
 * The headings that would hide a line when folded: the top-level heading over it and, for a line
 * that is not a heading itself, the `■` heading over it beneath that one. No tab lies between.
 */
export function headingsOverLine(rows: readonly PaletteRow[], lineIndex: number): PaletteRow[] {
  let top: PaletteRow | null = null;
  let sub: PaletteRow | null = null;
  let line: PaletteRow | null = null;
  for (const row of rows) {
    if (row.lineIndex > lineIndex) break;
    if (row.lineIndex === lineIndex) {
      line = row;
      break;
    }
    if (row.kind === 'tab') [top, sub] = [null, null];
    else if (row.kind === 'heading' && row.headingLevel === 2) sub = row;
    else if (row.kind === 'heading') [top, sub] = [row, null];
  }
  if (line?.kind === 'heading') return line.headingLevel === 2 && top ? [top] : [];
  return [top, sub].filter((row): row is PaletteRow => row !== null);
}

/**
 * The headings a reader has folded, read from what was written down.
 *
 * Anything that is not a list of pieces' names and headings' keys reads as nothing folded, so a store
 * written by something else, or cut short, never folds a heading by surprise.
 */
export function parseFoldedHeadings(stored: string | null): FoldedHeading[] {
  if (!stored) return [];
  try {
    const parsed: unknown = JSON.parse(stored);
    if (!Array.isArray(parsed)) return [];
    const held = parsed.flatMap((entry): FoldedHeading[] =>
      Array.isArray(entry) && typeof entry[0] === 'string' && typeof entry[1] === 'string' && entry[1].length > 0
        ? [{ piece: entry[0], heading: entry[1] }]
        : []
    );
    return withoutRepeats(held).slice(-MAX_FOLDED_HEADINGS);
  } catch {
    return [];
  }
}

/** The folded headings as they are written down, the newest last. */
export function formatFoldedHeadings(held: readonly FoldedHeading[]): string {
  return JSON.stringify(
    withoutRepeats(held)
      .slice(-MAX_FOLDED_HEADINGS)
      .map((entry) => [entry.piece, entry.heading])
  );
}

/** The folded headings with each kept once, at the last place it stands. */
function withoutRepeats(held: readonly FoldedHeading[]): FoldedHeading[] {
  const last = new Map<string, FoldedHeading>();
  for (const entry of held) {
    const id = JSON.stringify([entry.piece, entry.heading]);
    last.delete(id);
    last.set(id, entry);
  }
  return [...last.values()];
}
