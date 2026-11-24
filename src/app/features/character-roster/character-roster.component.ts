import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { GameObjectInventoryService } from '@axe/application/inventory/game-object-inventory.service';
import { DisclosureService } from '@axe/application/permission/disclosure.service';
import { ObjectChangeService } from '@axe/application/sync/object-change.service';
import { TableFocusService } from '@axe/application/tabletop/table-focus.service';
import { VisionService } from '@axe/application/tabletop/vision.service';
import { FabDirectionPreferenceService } from '@axe/application/ui/fab-direction-preference.service';
import { PanelDockService } from '@axe/application/ui/panel-dock.service';
import { SelectionSignalService } from '@axe/application/ui/selection-signal.service';
import { WIDGET_ROSTER } from '@axe/application/ui/widget-place';
import { WidgetVisibilityService } from '@axe/application/ui/widget-visibility.service';
import { ObjectStore } from '@axe/core/sync/object-store';
import { GameCharacter } from '@axe/domain/character/game-character';
import { rosterBarRatio, rosterElementsOf, RosterField, rosterFieldsOf } from '@axe/domain/character/roster-fields';
import { DataElement } from '@axe/domain/data/data-element';
import { ObjectPanelService } from '@axe/features/panels/object-panel.service';
import { DraggableDirective } from '@axe/ui/directives/draggable.directive';
import { WidgetPlaceDirective } from '@axe/ui/directives/widget-place.directive';
import { FAB_MARGIN_PX, FAB_ROSTER_TOP_PX } from '@axe/ui/fab-drawer';
import { SafePipe } from '@axe/ui/pipes/safe.pipe';
import { TranslocoModule } from '@jsverse/transloco';

/** One character as the roster shows it. */
export interface RosterEntry {
  character: GameCharacter;
  name: string;
  imageUrl: string;
  resources: Extract<RosterField, { kind: 'resource' }>[];
  values: Extract<RosterField, { kind: 'value' }>[];
}

/**
 * The characters on the table listed down the side of the screen with the fields they pop up with,
 * so the table's state can be read at a glance.
 *
 * Only what this reader may see is listed: a piece kept in the dark, under the fog or out of this
 * reader's disclosure is left out, and so is one set to stay out of the roster. It only shows;
 * its portrait finds the piece on the table and a double-click opens its sheet.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-character-roster',
  templateUrl: './character-roster.component.html',
  imports: [DraggableDirective, WidgetPlaceDirective, SafePipe, TranslocoModule],
})
export class CharacterRosterComponent {
  private readonly store = inject(ObjectStore);
  private readonly objectChange = inject(ObjectChangeService);
  private readonly inventory = inject(GameObjectInventoryService);
  private readonly vision = inject(VisionService);
  private readonly disclosure = inject(DisclosureService);
  private readonly selection = inject(SelectionSignalService);
  private readonly tableFocus = inject(TableFocusService);
  private readonly objectPanels = inject(ObjectPanelService);
  protected readonly widgets = inject(WidgetVisibilityService);
  protected readonly widgetName = WIDGET_ROSTER;
  private readonly dock = inject(PanelDockService);
  private readonly horizontal = inject(FabDirectionPreferenceService).horizontal;
  private readonly roster = viewChild<ElementRef<HTMLElement>>('roster');
  protected readonly fallback = computed(() => {
    const left = this.dock.insets().left + (this.horizontal() ? FAB_MARGIN_PX : 134);
    return () => ({ left, top: FAB_ROSTER_TOP_PX });
  });
  protected readonly expanded = signal<ReadonlySet<string>>(new Set());
  protected readonly barRatio = rosterBarRatio;

  /** Whether the list is folded down to its header. */
  readonly collapsed = signal(false);

  readonly entries = computed<RosterEntry[]>(() => {
    // Bumped for any change to a character, to a field on one, or to the room's display items.
    this.inventory.inventoryVersion();
    this.objectChange.collectionOf(GameCharacter.aliasName)();
    this.objectChange.trackMyCursor();
    const table = this.inventory.tableInventory;
    const newLine = this.inventory.newLineString;
    const isLineBreak = (element: DataElement) => element.name === newLine && !element.parent;
    const findById = (identifier: string) => this.store.get<DataElement>(identifier) ?? null;

    return (table.tabletopObjects as GameCharacter[])
      .filter(
        (character) =>
          character instanceof GameCharacter &&
          !character.hideFromRoster &&
          this.disclosure.canView(character) &&
          this.vision.mayBeListed(character)
      )
      .map((character) => {
        const fields = rosterFieldsOf(
          rosterElementsOf(character, table.dataElementMap.get(character.identifier) ?? [], findById),
          isLineBreak
        );
        return {
          character,
          name: character.name,
          imageUrl: character.imageFile?.url ?? '',
          resources: fields.filter((field) => field.kind === 'resource'),
          values: fields.filter((field) => field.kind === 'value'),
        };
      });
  });

  constructor() {
    afterRenderEffect((onCleanup) => {
      const element = this.roster()?.nativeElement;
      if (!element) return;
      const update = () => {
        const top = element.style.top || FAB_ROSTER_TOP_PX + 'px';
        if (element.style.getPropertyValue('--roster-top') !== top) {
          element.style.setProperty('--roster-top', top);
        }
      };
      update();
      const observer = new MutationObserver(update);
      observer.observe(element, { attributes: true, attributeFilter: ['style'] });
      onCleanup(() => observer.disconnect());
    });
  }

  protected toggleCard(identifier: string): void {
    const next = new Set(this.expanded());
    if (!next.delete(identifier)) next.add(identifier);
    this.expanded.set(next);
  }

  /** Picks the piece and brings the table round to it. */
  protected focus(character: GameCharacter): void {
    this.selection.selectObject(character.identifier, character.aliasName);
    this.tableFocus.focusOn(character);
  }

  protected openSheet(character: GameCharacter): void {
    this.objectPanels.openCharacterSheet(character);
  }

  protected close(): void {
    this.widgets.roster.set(false);
  }
}
