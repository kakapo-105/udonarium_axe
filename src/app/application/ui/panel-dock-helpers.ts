import { clamp } from '@axe/core/util/clamp';

export const DOCK_SIDES = ['left', 'right'] as const;
export type DockSide = (typeof DOCK_SIDES)[number];

export interface DockPreference {
  readonly width: number;
  readonly collapsed: boolean;
}

export interface PanelDockPreferences {
  readonly sides: Readonly<Record<DockSide, DockPreference>>;
  readonly panels: Readonly<Record<string, DockSide | null>>;
}

export const DOCK_GRIP = 8;
export const DOCK_HANDLE = 26;
export const DOCK_MIN_WIDTH = 300;
export const DOCK_MAX_WIDTH = 680;
const DOCK_DEFAULT_WIDTH = 420;
const MIN_WORKSPACE_WIDTH = 320;

export function parsePanelDockPreferences(raw: string | null): PanelDockPreferences {
  let saved: Partial<PanelDockPreferences> | null = null;
  try {
    saved = raw ? JSON.parse(raw) : null;
  } catch {
    // A damaged preference is treated as a fresh layout.
  }
  const side = (key: DockSide): DockPreference => {
    const value = saved?.sides?.[key];
    const width = value?.width;
    return {
      width:
        typeof width === 'number' && Number.isFinite(width)
          ? clamp(width, DOCK_MIN_WIDTH, DOCK_MAX_WIDTH)
          : DOCK_DEFAULT_WIDTH,
      collapsed: value?.collapsed === true,
    };
  };
  const panels = Object.fromEntries(
    Object.entries(saved?.panels ?? {}).filter(([, value]) => value === null || value === 'left' || value === 'right')
  );
  return { sides: { left: side('left'), right: side('right') }, panels };
}

/** Leave room for the board even with both edges occupied. */
export function maximumDockWidth(viewport: number, oppositeOpen: boolean, oppositeInset: number): number {
  const available = viewport - MIN_WORKSPACE_WIDTH - (oppositeOpen ? 0 : oppositeInset);
  return Math.min(DOCK_MAX_WIDTH, Math.floor(available / (oppositeOpen ? 2 : 1)));
}

export interface DockFrame {
  readonly key: string;
  readonly share: number;
}

export function dockSlots(frames: readonly DockFrame[], height: number) {
  const available = Math.max(0, height - DOCK_GRIP * Math.max(0, frames.length - 1));
  const total = frames.reduce((sum, frame) => sum + frame.share, 0);
  let top = 0;
  return frames.map((frame) => {
    const height = (available * frame.share) / total;
    const slot = { key: frame.key, top, height };
    top += height + DOCK_GRIP;
    return slot;
  });
}
