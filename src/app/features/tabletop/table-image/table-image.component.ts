import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { TRANSLATE_FN } from '@axe/application/i18n/translate.token';
import { PointerDeviceService } from '@axe/application/input/pointer-device.service';
import { RolePermissionService } from '@axe/application/permission/role-permission.service';
import { ObjectChangeService } from '@axe/application/sync/object-change.service';
import { TablePickService } from '@axe/application/tabletop/table-pick.service';
import { TableSurfaceService } from '@axe/application/tabletop/table-surface.service';
import { TabletopService } from '@axe/application/tabletop/tabletop.service';
import { VisionService } from '@axe/application/tabletop/vision.service';
import { ContextMenuService } from '@axe/application/ui/context-menu.service';
import { TABLE_IMAGE_LIFT_PX, TableImage } from '@axe/domain/tabletop/table-image';
import { buildTableImageContextMenu } from '@axe/features/tabletop/table-image/table-image-context-menu';
import { TableImageEditorService } from '@axe/features/tabletop/table-image/table-image-editor.service';
import { MovableDirective, MovableOption } from '@axe/ui/directives/movable.directive';
import { RotableDirective, RotableOption } from '@axe/ui/directives/rotable.directive';
import { HudPlaceDirective } from '@axe/ui/tabletop/hud-place.directive';
import { setupMovableRotableForPiece } from '@axe/ui/tabletop/setup-tabletop-piece';
import { TurnFrameComponent, TurnStand } from '@axe/ui/tabletop/turn-frame/turn-frame.component';

@Component({
  selector: 'table-image',
  templateUrl: './table-image.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MovableDirective, RotableDirective, HudPlaceDirective, TurnFrameComponent],
  host: {
    '[attr.data-object-id]': 'image().identifier',
    '(contextmenu)': 'openMenu($event)',
    '(dblclick)': 'editor.edit(image())',
  },
})
export class TableImageComponent {
  private readonly role = inject(RolePermissionService);
  private readonly changes = inject(ObjectChangeService);
  private readonly tabletop = inject(TabletopService);
  private readonly surfaces = inject(TableSurfaceService);
  private readonly pick = inject(TablePickService);
  private readonly vision = inject(VisionService);
  private readonly menus = inject(ContextMenuService);
  private readonly pointer = inject(PointerDeviceService);
  private readonly t = inject(TRANSLATE_FN);
  protected readonly editor = inject(TableImageEditorService);

  readonly image = input.required<TableImage>();
  readonly movableOption = signal<MovableOption>({});
  readonly rotableOption = signal<RotableOption>({});
  private readonly version = computed(() => this.changes.versionOf(this.image().identifier)());
  protected readonly canMove = computed(() => {
    this.version();
    return this.image().canMove(this.role.role());
  });
  private readonly size = computed(() => {
    this.version();
    const size = this.tabletop.currentTableVersion().gridSize;
    return { width: this.image().width * size, height: this.image().height * size };
  });
  private readonly pivot = computed(() => {
    const { width, height } = this.size();
    const { x, y } = this.image().location;
    return { x: x + width / 2, y: y + height / 2 };
  });
  protected readonly lockMark = computed(() => {
    const { x, y } = this.pivot();
    if (!this.image().isLock || this.vision.isHiddenByFog(x, y)) return false;
    const point = this.surfaces.pageOf('floor', x, y, TABLE_IMAGE_LIFT_PX);
    return !!point && this.pick.pressedAt(point.x, point.y)?.target.id === this.image().identifier;
  });
  protected readonly turnStand = computed<TurnStand>(() => {
    const { width, height } = this.size();
    const image = this.image();
    return {
      surface: 'floor',
      height: TABLE_IMAGE_LIFT_PX,
      foot: {
        left: image.location.x,
        top: image.location.y,
        width,
        depth: height,
        pivot: this.pivot(),
        rotateDeg: image.rotate,
      },
    };
  });

  constructor() {
    setupMovableRotableForPiece(this, {
      target: this.image,
      floorOnly: true,
      freeOfGrid: () => true,
      footprint: () => this.size(),
      turnsAbout: () => ({ surface: 'floor', height: TABLE_IMAGE_LIFT_PX, ...this.pivot() }),
    });
  }

  protected openMenu(event: Event): void {
    const image = this.image();
    if (!this.editor.mayEdit(image) || !this.pointer.isAllowedToOpenContextMenu) return;
    event.stopPropagation();
    event.preventDefault();
    const actions = buildTableImageContextMenu({
      isGameMaster: this.role.isGameMaster(),
      isLock: image.isLock,
      playersCanMove: image.playersCanMove,
      t: this.t,
      edit: () => this.editor.edit(image),
      change: () => void this.editor.change(image),
      toggleLock: () => {
        if (this.editor.mayEdit(image)) image.isLock = !image.isLock;
      },
      togglePlayers: () => {
        if (this.editor.mayEdit(image)) image.playersCanMove = !image.playersCanMove;
      },
      reorder: (front) => this.editor.reorder(image, front),
      copy: () => this.editor.copy(image),
      remove: () => {
        if (this.editor.mayEdit(image)) image.destroy();
      },
    });
    this.menus.open(this.pointer.pointers[0], actions, image.name);
  }
}
