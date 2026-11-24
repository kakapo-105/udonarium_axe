import { NgClass } from '@angular/common';
import {
  afterNextRender,
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import { RoomFilesService } from '@axe/application/file/room-files.service';
import { HotbarFillService } from '@axe/application/hotbar/hotbar-fill.service';
import { TRANSLATE_FN } from '@axe/application/i18n/translate.token';
import { PointerDeviceService } from '@axe/application/input/pointer-device.service';
import { ButtonGuideService } from '@axe/application/ui/button-guide.service';
import { ConfirmService } from '@axe/application/ui/confirm.service';
import { ContextMenuService } from '@axe/application/ui/context-menu.service';
import { FabDirectionPreferenceService } from '@axe/application/ui/fab-direction-preference.service';
import { MenuLayoutService } from '@axe/application/ui/menu-layout.service';
import { PanelDockService } from '@axe/application/ui/panel-dock.service';
import { WIDGET_FAB } from '@axe/application/ui/widget-place';
import { emptyHotbarSlotDraft } from '@axe/domain/hotbar/hotbar-draft';
import { MENU_SURFACES, MenuCommand } from '@axe/domain/ui/menu-command';
import {
  isMenuGroupView,
  MenuCommandService,
  MenuEntryView,
  MenuGroupView,
  MenuNodeView,
} from '@axe/features/menu/menu-command.service';
import { RoomPanelService } from '@axe/features/panels/room-panel.service';
import { UiFabSubmenuComponent } from '@axe/ui/components/fab-submenu/fab-submenu.component';
import { UiFabSubmenuButtonComponent } from '@axe/ui/components/fab-submenu/fab-submenu-button.component';
import { DraggableDirective } from '@axe/ui/directives/draggable.directive';
import { WidgetPlaceDirective } from '@axe/ui/directives/widget-place.directive';
import {
  FAB_COLUMN_CLASSES,
  FAB_GAP_PX,
  FAB_GUIDE_DRAWER_CLASSES,
  FAB_GUIDE_ROW_CLASSES,
  FAB_MARGIN_PX,
  FAB_SUBMENU_WIDTH_PX,
  FabButtonBox,
  fabDrawerPlaceClasses,
  FabDrawerSide,
  fabDrawerSide,
  fabHorizontalSubmenuAnchor,
  fabLabelSideClasses,
  fabPopoverSideClasses,
  fabRowWidth,
  FabSubmenuAnchor,
  fabSubmenuAnchor,
} from '@axe/ui/fab-drawer';
import { FabRowService } from '@axe/ui/fab-row.service';
import { TranslocoModule } from '@jsverse/transloco';

/**
 * The menu button that floats over the table, and the drawer of menus it opens.
 *
 * While it is drawn it hands the menus its file picker, which is how a room is loaded from any of
 * them; a screen without the drawer has a picker of its own.
 */
@Component({
  selector: 'fab-drawer',
  templateUrl: './fab-drawer.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    NgClass,
    DraggableDirective,
    WidgetPlaceDirective,
    UiFabSubmenuComponent,
    UiFabSubmenuButtonComponent,
    TranslocoModule,
  ],
  // The drawer opens toward whichever side of the screen has room for it, and a window that
  // changes shape can leave the button on the other side without anybody touching it.
  host: { '(window:resize)': 'measureFabSides()' },
})
export class FabDrawerComponent {
  private readonly t = inject(TRANSLATE_FN);
  private readonly roomPanels = inject(RoomPanelService);
  private readonly menuCommands = inject(MenuCommandService);
  private readonly menuLayouts = inject(MenuLayoutService);
  private readonly fabLayout = this.menuLayouts.layoutOf('fab');
  private readonly contextMenuService = inject(ContextMenuService);
  private readonly pointers = inject(PointerDeviceService);
  private readonly confirm = inject(ConfirmService);
  private readonly hotbarFill = inject(HotbarFillService);
  protected readonly roomFiles = inject(RoomFilesService);

  readonly fabOpen = signal(true);

  protected readonly fabWidget = WIDGET_FAB;
  private readonly dock = inject(PanelDockService);
  private readonly row = inject(FabRowService);
  protected readonly horizontal = inject(FabDirectionPreferenceService).horizontal;
  protected readonly fabFallback = () => ({ left: this.dock.insets().left + FAB_MARGIN_PX, top: FAB_MARGIN_PX });
  private readonly fabMenuRef = viewChild<ElementRef<HTMLElement>>('fabMenu');
  private readonly drawerRef = viewChild<ElementRef<HTMLElement>>('drawer');
  private readonly box = signal<FabButtonBox>({ left: FAB_MARGIN_PX, top: FAB_MARGIN_PX, width: 56, height: 48 });
  private readonly viewport = signal({ width: window.innerWidth, height: window.innerHeight });
  protected readonly fabSide = computed<FabDrawerSide>(() => {
    const box = this.box();
    const viewport = this.viewport();
    if (!this.horizontal()) return fabDrawerSide(box, viewport);
    const { left, right } = this.dock.insets();
    return fabDrawerSide({ ...box, left: box.left - left }, { ...viewport, width: viewport.width - left - right });
  });
  protected readonly rowWidth = computed(() => {
    const insets = this.dock.insets();
    return fabRowWidth(
      this.box(),
      this.fabSide(),
      { left: insets.left, right: this.viewport().width - insets.right },
      this.fabNodes().length,
      this.row.toolbarWidth()
    );
  });
  protected readonly submenuMaxHeight = computed(() => {
    const box = this.box();
    const space = this.fabSide().up ? box.top : this.viewport().height - box.top - box.height;
    return Math.max(40, space - FAB_GAP_PX - 18);
  });
  private readonly opener = signal<HTMLElement | null>(null);
  protected readonly horizontalSubmenuLeft = signal(0);
  private readonly horizontalLabelsLeft = signal(false);
  protected readonly submenuLabelsLeft = computed(() => this.horizontal() && this.horizontalLabelsLeft());

  /**
   * Where the drawer hangs from the button, which is wherever there is room for it.
   *
   * The items keep their reading order wherever the drawer opens.
   */
  protected readonly fabDrawerPlace = computed(() => {
    const side = this.fabSide();
    if (!this.horizontal()) return fabDrawerPlaceClasses(side);
    const inline = side.left ? 'right-[calc(100%+10px)] origin-right' : 'left-[calc(100%+10px)] origin-left';
    return inline + (side.up ? ' bottom-0' : ' top-0');
  });

  /** Which side of an item its name is written on, so it is never written off the screen. */
  protected readonly verticalLabelSide = computed(() => fabLabelSideClasses(this.fabSide()));
  protected readonly horizontalLabelSide = computed(() => {
    if (!this.horizontal()) return '';
    return this.fabSide().up ? 'after:bottom-[calc(100%+8px)]' : 'after:top-[calc(100%+8px)]';
  });

  protected readonly fabColumns = FAB_COLUMN_CLASSES;

  /** Whether every button in the drawer and on the toolbars is saying what it is. */
  protected readonly guide = inject(ButtonGuideService);
  protected readonly fabGuideDrawer = FAB_GUIDE_DRAWER_CLASSES;
  protected readonly fabGuideRow = FAB_GUIDE_ROW_CLASSES;

  /** The drawer as this seat is offered it, in the order this screen has it arranged. */
  protected readonly fabNodes = computed<MenuNodeView[]>(() => this.menuCommands.viewOf(this.fabLayout()));

  /**
   * Which of the drawer's menus is open beside it, if any; opening one closes the one before.
   *
   * The button guide coming out closes it, as what a small menu holds is written out beside it with
   * the rest and one left open would only say it twice, over the names beside it. So does a save,
   * which gets the menu out of the way as it runs.
   */
  protected readonly fabSubmenu = linkedSignal<{ closes: boolean }, string | null>({
    source: () => ({ closes: this.guide.shown() || this.roomFiles.isSaving() }),
    computation: (source, previous) => (source.closes ? null : (previous?.value ?? null)),
  });

  /** The small menu open beside the drawer, once the drawer still holds one by that name. */
  protected readonly openGroup = computed<MenuGroupView | null>(() => {
    const open = this.fabSubmenu();
    if (!open) return null;
    const node = this.fabNodes().find((held) => isMenuGroupView(held) && held.id === open);
    return node && isMenuGroupView(node) ? node : null;
  });

  /** Which side of the drawer they open on, which is the side with room. */
  protected readonly fabSubmenuSide = computed(() => fabPopoverSideClasses(this.fabSide()));

  /** Where the open menu is pinned, level with the item it was opened from. */
  protected readonly fabSubmenuPlace = signal<FabSubmenuAnchor>({ top: null, bottom: 0 });

  private readonly zipInput = viewChild<ElementRef<HTMLInputElement>>('zipInput');

  protected readonly isGroup = isMenuGroupView;

  constructor() {
    // Asking for files to load is this drawer's to do, the picker being an element of it; it closes
    // its small menu as the picker opens.
    this.menuCommands.registerFilePicker(() => {
      this.closeFabSubmenu();
      this.zipInput()?.nativeElement.click();
    });
    const destroy = inject(DestroyRef);
    const observer = new MutationObserver(() => this.measureFabSides());
    destroy.onDestroy(() => {
      observer.disconnect();
      this.menuCommands.registerFilePicker(null);
      this.row.bounds.set(null);
    });

    afterNextRender(() => {
      this.measureFabSides();
      const element = this.fabMenuRef()?.nativeElement;
      if (element) observer.observe(element, { attributes: true, attributeFilter: ['style'] });
    });
    afterRenderEffect(() => {
      const drawer = this.drawerRef()?.nativeElement;
      const opener = this.openGroup() && this.opener();
      this.rowWidth();
      this.box();
      this.viewport();
      if (!drawer || !this.horizontal()) {
        this.row.bounds.set(null);
        if (drawer && opener) this.measureVerticalSubmenu(opener, drawer);
        return;
      }
      const rect = drawer.getBoundingClientRect();
      this.row.bounds.set(rect);
      if (opener) {
        const drawerLeft = rect.left + drawer.clientLeft;
        const width = this.viewport().width;
        const left = fabHorizontalSubmenuAnchor(opener.getBoundingClientRect(), drawerLeft, width);
        this.horizontalSubmenuLeft.set(left);
        this.horizontalLabelsLeft.set(width - (drawerLeft + left + FAB_SUBMENU_WIDTH_PX) < 160);
      }
    });
  }

  /**
   * The way back into the menus, from the drawer's own button.
   *
   * Everything else about the drawer can be arranged away, the entry that opens the editor
   * included, and somebody who takes that one off has nothing left to put it back with. The
   * button is not part of any arrangement, so what it offers cannot be arranged away either.
   */
  protected onFabContextMenu(event: MouseEvent): void {
    if (!this.pointers.isAllowedToOpenContextMenu) return;
    event.preventDefault();
    event.stopPropagation();
    this.contextMenuService.open(
      this.pointers.pointers[0],
      [
        { name: this.t('feature.menuEditor.title'), action: () => this.roomPanels.open('menuEditor') },
        { name: this.t('feature.menuEditor.resetAll'), action: () => void this.resetEveryMenu() },
        { name: this.t('app.fab.buttonGuide'), action: () => this.guide.show() },
      ],
      this.t('app.fab.menuOpen')
    );
  }

  /** Puts every menu on this screen back the way it came, once whoever asked has said they mean it. */
  private async resetEveryMenu(): Promise<void> {
    if (!(await this.confirm.ask(this.t('feature.menuEditor.resetAllConfirm')))) return;
    for (const surface of MENU_SURFACES) this.menuLayouts.reset(surface);
  }

  protected toggleFab(): void {
    this.measureFabSides();
    this.fabOpen.set(!this.fabOpen());
    if (!this.fabOpen()) this.fabSubmenu.set(null);
  }

  protected toggleFabSubmenu(kind: string, event: Event): void {
    this.measureFabSides();
    const opener = event.currentTarget;
    this.opener.set(opener instanceof HTMLElement ? opener : null);
    this.fabSubmenu.update((open) => (open === kind ? null : kind));
  }

  private measureVerticalSubmenu(opener: HTMLElement, drawer: HTMLElement): void {
    const box = opener.getBoundingClientRect();
    this.fabSubmenuPlace.set(
      fabSubmenuAnchor({
        offsetTop: opener.offsetTop,
        height: opener.offsetHeight,
        drawerHeight: drawer.clientHeight,
        centerInWindow: box.top + box.height / 2,
        windowHeight: this.viewport().height,
      })
    );
  }

  protected closeFabSubmenu(): void {
    this.fabSubmenu.set(null);
  }

  /** Reads where the button has been put, which is what settles the way the drawer opens. */
  protected measureFabSides(): void {
    const element = this.fabMenuRef()?.nativeElement;
    if (!element) return;
    const box = element.getBoundingClientRect();
    if (box.width < 1 && box.height < 1) return;
    const old = this.box();
    if (box.left !== old.left || box.top !== old.top || box.width !== old.width || box.height !== old.height) {
      this.box.set({ left: box.left, top: box.top, width: box.width, height: box.height });
    }
    const { width, height } = this.viewport();
    if (width !== window.innerWidth || height !== window.innerHeight) {
      this.viewport.set({ width: window.innerWidth, height: window.innerHeight });
    }
  }

  /**
   * Opens a small menu of the drawer, or does what one of its own entries is for.
   *
   * With every name written out, a small menu is opened the usual way once the guide is put away,
   * so whoever went looking for it sees where it lives.
   */
  protected chooseFab(node: MenuNodeView, event: Event): void {
    if (isMenuGroupView(node)) {
      this.guide.hide();
      this.toggleFabSubmenu(node.id, event);
    } else this.chooseFromFabSubmenu(node);
  }

  /**
   * Presses an entry of the drawer from a click.
   *
   * A click with the pointer hands the focus back to the page, as it did before an entry could take
   * it, so the table's own keys still answer once the menu has done its work.
   */
  protected clickFab(node: MenuNodeView, event: MouseEvent): void {
    if (event.detail > 0 && event.currentTarget instanceof HTMLElement) event.currentTarget.blur();
    this.chooseFab(node, event);
  }

  /**
   * Presses an entry of the drawer from Enter or Space, as a click would.
   *
   * A key pressed on one of the buttons written beside it while every name is shown is left to
   * that button.
   */
  protected pressFabFromKey(node: MenuNodeView, event: Event): void {
    if (event.target !== event.currentTarget) return;
    event.preventDefault();
    this.chooseFab(node, event);
  }

  /** What a small menu holds, written beside it while every name is written out. */
  protected entriesOf(node: MenuNodeView): readonly MenuEntryView[] {
    return isMenuGroupView(node) ? node.entries : [];
  }

  /**
   * Does what an entry is for, and closes the menu it was in behind it, unless the entry is a
   * switch of this seat's own that is pressed in turn to see each choice.
   */
  protected chooseFromFabSubmenu(entry: MenuEntryView): void {
    if (entry.disabled) return;
    if (!entry.command.stays) this.closeFabSubmenu();
    this.menuCommands.run(entry.command);
  }

  /**
   * Offers to put an entry of the drawer on the hotbar, where a key presses it.
   *
   * An entry that draws a menu of its own has nothing a slot could press, so it offers nothing and
   * the browser's own menu is left alone.
   */
  protected onFabEntryContextMenu(event: MouseEvent, entry: MenuEntryView): void {
    if (entry.command.action.kind === 'custom' || !this.pointers.isAllowedToOpenContextMenu) return;
    event.preventDefault();
    event.stopPropagation();
    this.contextMenuService.open(
      this.pointers.pointers[0],
      [{ name: this.t('feature.hotbar.menu.fillFromHere'), action: () => this.putOnHotbar(entry.command) }],
      this.fabNodeLabel(entry)
    );
  }

  private putOnHotbar(command: MenuCommand): void {
    const draft = emptyHotbarSlotDraft('menu');
    draft.payload = { kind: 'menu', command: command.key };
    this.hotbarFill.fill(draft);
  }

  /**
   * What is written in the bubble beside an entry.
   *
   * A name somebody gave it wins; otherwise the command names itself, with a word in front where
   * the name alone would not say what it is. While a save runs, the one that started it counts
   * out instead.
   */
  protected fabNodeLabel(node: MenuNodeView): string {
    if (isMenuGroupView(node)) {
      if (node.id === 'saveLoad' && this.roomFiles.isSaving()) return `${this.roomFiles.progressPercent()}%`;
      return node.label ?? this.t(node.labelKey);
    }
    if (node.label) return node.label;
    const name = this.t(node.labelKey);
    return node.prefixKey ? `${this.t(node.prefixKey)}: ${name}` : name;
  }
}
