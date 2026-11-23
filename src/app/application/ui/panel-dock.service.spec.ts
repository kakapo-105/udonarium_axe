import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TabletopDisplayService } from '@axe/application/tabletop/tabletop-display.service';
import { MobileLayoutService } from '@axe/application/ui/mobile-layout.service';
import { OverlayModeService } from '@axe/application/ui/overlay-mode.service';
import { PanelDockService } from '@axe/application/ui/panel-dock.service';
import { maximumDockWidth, parsePanelDockPreferences } from '@axe/application/ui/panel-dock-helpers';
import { STORAGE_KEYS } from '@axe/core/storage/storage-keys';
import { DEFAULT_TABLETOP_DISPLAY_SETTINGS, TABLETOP_MODE_SETTINGS } from '@axe/domain/tabletop/tabletop-display';

describe('panel dock width', () => {
  it('leaves 320 pixels for the workspace with a single dock, two docks, or a collapsed dock', () => {
    expect(maximumDockWidth(960, false, 0)).toBe(640);
    expect(maximumDockWidth(960, true, 26)).toBe(320);
    expect(maximumDockWidth(960, false, 26)).toBe(614);
    expect(maximumDockWidth(1920, false, 0)).toBe(680);
  });

  it('repairs invalid settings and keeps explicit floating preferences', () => {
    const saved = parsePanelDockPreferences(
      '{"sides":{"left":{"width":999,"collapsed":true},"right":{"width":"450"}},"panels":{"chatWindow":null,"boardScene":"left","bad":9}}'
    );
    expect(saved).toEqual({
      sides: { left: { width: 680, collapsed: true }, right: { width: 420, collapsed: false } },
      panels: { chatWindow: null, boardScene: 'left' },
    });
    expect(parsePanelDockPreferences('{')).toEqual(parsePanelDockPreferences(null));
  });
});

describe('PanelDockService', () => {
  const mobile = signal(false);
  const overlay = signal(false);
  const settings = signal(DEFAULT_TABLETOP_DISPLAY_SETTINGS);

  beforeEach(() => {
    localStorage.removeItem(STORAGE_KEYS.panelDock);
    mobile.set(false);
    overlay.set(false);
    settings.set(DEFAULT_TABLETOP_DISPLAY_SETTINGS);
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1280);
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(800);
    configure();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.removeItem(STORAGE_KEYS.panelDock);
  });

  function configure(): void {
    TestBed.configureTestingModule({
      providers: [
        { provide: MobileLayoutService, useValue: { isActive: mobile } },
        { provide: OverlayModeService, useValue: { active: overlay } },
        { provide: TabletopDisplayService, useValue: { settings } },
      ],
    });
  }

  it('remembers side, width, collapse and an explicit undock across service creation', () => {
    let dock = TestBed.inject(PanelDockService);
    expect(dock.preferredSide('chatWindow', 'right')).toBe('right');
    dock.remember(['chatWindow'], null);
    dock.remember(['boardScene'], 'left');
    dock.place('scene', 'left');
    dock.resizeWidth('left', 520);
    dock.toggleCollapsed('left');

    TestBed.resetTestingModule();
    configure();
    dock = TestBed.inject(PanelDockService);
    expect(dock.preferredSide('chatWindow', 'right')).toBeNull();
    expect(dock.preferredSide('boardScene')).toBe('left');
    expect(dock.insets()).toEqual({ left: 0, right: 0 });
    dock.place('scene', 'left');
    expect(dock.insets().left).toBe(26);
    dock.toggleCollapsed('left');
    expect(dock.insets().left).toBe(520);
  });

  it('stacks whole frames, resizes shared boundaries and releases an empty edge', () => {
    const dock = TestBed.inject(PanelDockService);
    dock.place('group', 'right');
    dock.place('scene', 'right');
    expect(dock.location('group')).toMatchObject({ height: 396, top: 0 });
    expect(dock.location('scene')).toMatchObject({ height: 396, top: 404 });
    dock.resizeSplit('right', 0, 74);
    expect(dock.location('group')).toMatchObject({ height: 470 });
    expect(dock.location('scene')).toMatchObject({ height: 322, top: 478 });
    dock.place('scene', 'left');
    expect(dock.location('group')).toMatchObject({ height: 800 });
    expect(dock.location('scene')).toMatchObject({ side: 'left', height: 800 });
    dock.place('group', null);
    expect(dock.insets().right).toBe(0);
  });

  it('suspends docks in mobile, streaming and tabletop display layouts', () => {
    const dock = TestBed.inject(PanelDockService);
    dock.place('chat', 'right');
    mobile.set(true);
    expect(dock.location('chat')).toBeNull();
    mobile.set(false);
    overlay.set(true);
    expect(dock.insets().right).toBe(0);
    overlay.set(false);
    settings.set({ ...DEFAULT_TABLETOP_DISPLAY_SETTINGS, ...TABLETOP_MODE_SETTINGS });
    expect(dock.location('chat')).toBeNull();
    settings.set(DEFAULT_TABLETOP_DISPLAY_SETTINGS);
    expect(dock.location('chat')?.side).toBe('right');
  });
});
