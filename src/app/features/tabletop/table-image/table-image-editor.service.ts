import { inject, Injectable } from '@angular/core';
import { TRANSLATE_FN } from '@axe/application/i18n/translate.token';
import { PointerDeviceService } from '@axe/application/input/pointer-device.service';
import { RolePermissionService } from '@axe/application/permission/role-permission.service';
import { readPictureSize } from '@axe/application/storage/read-picture-size';
import { TabletopService } from '@axe/application/tabletop/tabletop.service';
import { ModalService } from '@axe/application/ui/modal.service';
import { PanelService } from '@axe/application/ui/panel.service';
import { sheetPanelBox, sheetPanelTitle } from '@axe/application/ui/sheet-panel';
import { copyBeside } from '@axe/application/ui/tabletop-context-menu-actions';
import { ImageStorage } from '@axe/core/storage/image-storage';
import { GameObject } from '@axe/core/sync/game-object';
import { isInStore } from '@axe/core/sync/object-store';
import { GameTable } from '@axe/domain/tabletop/game-table';
import { defaultTableImageSize, nextTableImageOrder, TableImage } from '@axe/domain/tabletop/table-image';
import { FileSelecterComponent } from '@axe/ui/components/file-selecter/file-selecter.component';

@Injectable({ providedIn: 'root' })
export class TableImageEditorService {
  private readonly role = inject(RolePermissionService);
  private readonly tabletop = inject(TabletopService);
  private readonly modal = inject(ModalService);
  private readonly panel = inject(PanelService);
  private readonly pointer = inject(PointerDeviceService);
  private readonly storage = inject(ImageStorage);
  private readonly t = inject(TRANSLATE_FN);

  async place(at: { x: number; y: number }): Promise<void> {
    const table = this.tabletop.tableSelecter.viewTable;
    if (!table || !this.role.isGameMaster()) return;
    const identifier = await this.modal.open<string>(FileSelecterComponent);
    if (!identifier) return;
    const file = this.storage.get(identifier);
    if (!file?.url) return;
    const picture = await readPictureSize(file.url);
    if (!this.role.isGameMaster() || this.tabletop.tableSelecter.viewTable !== table || !isInStore(table)) return;
    const { width, height } = defaultTableImageSize(picture.width, picture.height);
    GameObject.batch(() => {
      const image = TableImage.create(file.name || this.t('feature.tableImage.title'), identifier, width, height);
      image.location.x = at.x - (width * table.gridSize) / 2;
      image.location.y = at.y - (height * table.gridSize) / 2;
      image.zIndex = nextTableImageOrder(table.images);
      table.appendChild(image);
      image.update();
    });
  }

  async change(image: TableImage): Promise<void> {
    if (!this.mayEdit(image)) return;
    const identifier = await this.modal.open<string>(FileSelecterComponent);
    if (identifier && this.mayEdit(image) && this.storage.get(identifier)) image.imageIdentifier = identifier;
  }

  mayEdit(image: TableImage): boolean {
    return this.role.isGameMaster() && isInStore(image);
  }

  edit(image: TableImage): void {
    if (!this.mayEdit(image)) return;
    this.panel.openLazy(
      () =>
        import('@axe/features/tabletop/table-image/table-image-sheet.component').then(
          (m) => m.TableImageSheetComponent
        ),
      {
        title: sheetPanelTitle(this.t('feature.tableImage.title'), image.name),
        ...sheetPanelBox(this.pointer.pointers[0], 360, 460),
        stillWanted: () => this.mayEdit(image),
      },
      (component) => (component.image = image)
    );
  }

  reorder(image: TableImage, front: boolean): void {
    if (!this.mayEdit(image) || !(image.parent instanceof GameTable)) return;
    image.zIndex = nextTableImageOrder(image.parent.images, front);
  }

  copy(image: TableImage): void {
    if (!this.mayEdit(image) || !(image.parent instanceof GameTable)) return;
    const table = image.parent;
    copyBeside(image, table.gridSize, (copy) => {
      copy.isLock = false;
      copy.zIndex = nextTableImageOrder(table.images);
    });
  }
}
