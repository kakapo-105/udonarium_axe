import { DOCUMENT } from '@angular/common';
import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';
import { TabletopDisplayService } from '@axe/application/tabletop/tabletop-display.service';
import { MobileLayoutService } from '@axe/application/ui/mobile-layout.service';
import { OverlayModeService } from '@axe/application/ui/overlay-mode.service';
import {
  DOCK_GRIP,
  DOCK_HANDLE,
  DOCK_MIN_WIDTH,
  DOCK_SIDES,
  DockFrame,
  DockSide,
  dockSlots,
  maximumDockWidth,
  PanelDockPreferences,
  parsePanelDockPreferences,
} from '@axe/application/ui/panel-dock-helpers';
import { ViewportService } from '@axe/application/ui/viewport.service';
import { readLocal, writeLocal } from '@axe/core/storage/local-preference';
import { STORAGE_KEYS } from '@axe/core/storage/storage-keys';
import { clamp } from '@axe/core/util/clamp';
import { usesTabletopModeSettings } from '@axe/domain/tabletop/tabletop-display';
import { PanelLayoutDock } from '@axe/domain/ui/panel-layout';

interface DockColumn {
  readonly width: number;
  readonly maxWidth: number;
  readonly left: number;
  readonly collapsed: boolean;
  readonly slots: ReturnType<typeof dockSlots>;
}

@Injectable({ providedIn: 'root' })
export class PanelDockService {
  private readonly window = inject(DOCUMENT).defaultView;
  private readonly screen = inject(ViewportService);
  private readonly mobile = inject(MobileLayoutService);
  private readonly overlayMode = inject(OverlayModeService);
  private readonly tabletopDisplay = inject(TabletopDisplayService);
  private readonly viewport = signal(this.measureViewport());
  private readonly preferences = signal(parsePanelDockPreferences(readLocal(STORAGE_KEYS.panelDock)));
  private readonly frames = signal<Readonly<Record<DockSide, readonly DockFrame[]>>>({ left: [], right: [] });

  readonly enabled = computed(
    () =>
      !this.screen.isCompact() &&
      !this.mobile.isActive() &&
      !this.overlayMode.active() &&
      !usesTabletopModeSettings(this.tabletopDisplay.settings())
  );

  readonly columns = computed((): Readonly<Record<DockSide, DockColumn>> => ({
    left: this.column('left', 'right'),
    right: this.column('right', 'left'),
  }));

  readonly insets = computed(() => ({ left: this.columns().left.width, right: this.columns().right.width }), {
    equal: (a, b) => a.left === b.left && a.right === b.right,
  });

  constructor() {
    const resize = () => this.viewport.set(this.measureViewport());
    this.window?.addEventListener('resize', resize);
    inject(DestroyRef).onDestroy(() => this.window?.removeEventListener('resize', resize));
  }

  preferredSide(key: string | undefined, fallback: DockSide | null = null): DockSide | null {
    const panels = this.preferences().panels;
    return key && Object.hasOwn(panels, key) ? panels[key] : fallback;
  }

  remember(keys: readonly string[], side: DockSide | null): void {
    if (keys.length === 0) return;
    const preferences = this.preferences();
    const panels = { ...preferences.panels, ...Object.fromEntries(keys.map((key) => [key, side])) };
    this.save({ ...preferences, panels });
  }

  place(key: string, side: DockSide | null): void {
    this.frames.update((frames) => {
      if (side && frames[side].some((frame) => frame.key === key)) return frames;
      const next = {
        left: frames.left.filter((frame) => frame.key !== key),
        right: frames.right.filter((frame) => frame.key !== key),
      };
      if (side) {
        const column = next[side];
        const share = column.length ? column.reduce((sum, frame) => sum + frame.share, 0) / column.length : 1;
        column.push({ key, share });
      }
      return next;
    });
  }

  sideOf(key: string): DockSide | null {
    const frames = this.frames();
    return DOCK_SIDES.find((side) => frames[side].some((frame) => frame.key === key)) ?? null;
  }

  placement(key: string): PanelLayoutDock | undefined {
    const side = this.sideOf(key);
    if (!side) return undefined;
    const column = this.frames()[side];
    const order = column.findIndex((frame) => frame.key === key);
    return { side, order, share: column[order].share };
  }

  /** Apply the saved slots together so frames changing sides or swapping places do not shift each other. */
  restorePlacements(placements: readonly { key: string; dock?: PanelLayoutDock }[]): void {
    if (!placements.some(({ key, dock }) => dock || this.sideOf(key))) return;
    const keys = new Set(placements.map(({ key }) => key));
    this.frames.update((frames) => {
      const next = {
        left: frames.left.filter(({ key }) => !keys.has(key)),
        right: frames.right.filter(({ key }) => !keys.has(key)),
      };
      for (const { key, dock } of [...placements].sort((a, b) => (a.dock?.order ?? 0) - (b.dock?.order ?? 0))) {
        if (dock) next[dock.side].splice(dock.order, 0, { key, share: dock.share });
      }
      return next;
    });
  }

  location(key: string) {
    for (const side of DOCK_SIDES) {
      const column = this.columns()[side];
      const slot = column.slots.find((slot) => slot.key === key);
      if (slot) return { ...slot, side, left: column.left, width: column.width, collapsed: column.collapsed };
    }
    return null;
  }

  toggleCollapsed(side: DockSide): void {
    this.setSide(side, { collapsed: !this.preferences().sides[side].collapsed });
  }

  resizeWidth(side: DockSide, width: number): void {
    const { maxWidth } = this.columns()[side];
    if (maxWidth < DOCK_MIN_WIDTH) return;
    this.setSide(side, { width: Math.round(clamp(width, DOCK_MIN_WIDTH, maxWidth)) });
  }

  /** Move the boundary while keeping the combined height of the two panels. */
  resizeSplit(side: DockSide, index: number, delta: number): void {
    const slots = this.columns()[side].slots;
    const first = slots[index];
    const second = slots[index + 1];
    if (!first || !second) return;
    const combinedHeight = first.height + second.height;
    if (combinedHeight <= 0) return;
    const minimum = Math.min(96, combinedHeight / 2);
    const portion = clamp(first.height + delta, minimum, combinedHeight - minimum) / combinedHeight;
    this.frames.update((frames) => {
      const column = [...frames[side]];
      const total = column[index].share + column[index + 1].share;
      column[index] = { ...column[index], share: portion * total };
      column[index + 1] = { ...column[index + 1], share: (1 - portion) * total };
      return { ...frames, [side]: column };
    });
  }

  private column(side: DockSide, opposite: DockSide): DockColumn {
    const frames = this.frames();
    const { sides } = this.preferences();
    const viewport = this.viewport();
    const shown = this.enabled() && frames[side].length > 0;
    const collapsed = sides[side].collapsed;
    const oppositeOccupied = frames[opposite].length > 0;
    const maxWidth = Math.max(
      DOCK_HANDLE,
      maximumDockWidth(
        viewport.width,
        oppositeOccupied && !sides[opposite].collapsed,
        oppositeOccupied ? DOCK_HANDLE : 0
      )
    );
    const width = !shown ? 0 : collapsed ? DOCK_HANDLE : Math.min(sides[side].width, maxWidth);
    // Keep a strip beside the frames for the width grip and a clear path to the collapse button.
    const frameWidth = Math.max(0, width - DOCK_GRIP);
    return {
      width,
      maxWidth,
      left: side === 'left' ? 0 : viewport.width - frameWidth,
      collapsed,
      slots: shown ? dockSlots(frames[side], viewport.height) : [],
    };
  }

  private setSide(side: DockSide, patch: Partial<PanelDockPreferences['sides'][DockSide]>): void {
    const preferences = this.preferences();
    this.save({ ...preferences, sides: { ...preferences.sides, [side]: { ...preferences.sides[side], ...patch } } });
  }

  private save(preferences: PanelDockPreferences): void {
    this.preferences.set(preferences);
    writeLocal(STORAGE_KEYS.panelDock, JSON.stringify(preferences));
  }

  private measureViewport() {
    return { width: this.window?.innerWidth ?? 0, height: this.window?.innerHeight ?? 0 };
  }
}
