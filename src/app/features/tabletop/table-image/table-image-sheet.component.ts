import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { ObjectChangeService } from '@axe/application/sync/object-change.service';
import { TableImage } from '@axe/domain/tabletop/table-image';
import { TableImageEditorService } from '@axe/features/tabletop/table-image/table-image-editor.service';
import { TranslocoModule } from '@jsverse/transloco';

@Component({
  selector: 'table-image-sheet',
  templateUrl: './table-image-sheet.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoModule],
})
export class TableImageSheetComponent {
  private readonly changes = inject(ObjectChangeService);
  protected readonly editor = inject(TableImageEditorService);
  image!: TableImage;

  protected readonly editable = computed(() => this.editor.mayEdit(this.image));
  protected readonly pictureUrl = computed(() => {
    this.changes.fileVersion();
    this.changes.versionOf(this.image.identifier)();
    return this.image.imageFile.url;
  });
  protected readonly numbers = ['width', 'height', 'rotate', 'opacityPercent', 'zIndex'] as const;
  protected readonly version = computed(() => this.changes.versionOf(this.image.identifier)());

  protected number(key: 'width' | 'height' | 'rotate' | 'opacityPercent' | 'zIndex', event: Event): void {
    const value = (event.target as HTMLInputElement).valueAsNumber;
    if (!this.editor.mayEdit(this.image) || (key === 'rotate' && this.image.isLock)) return;
    if (Number.isFinite(value)) this.image[key] = value;
    (event.target as HTMLInputElement).valueAsNumber = this.image[key];
  }

  protected name(event: Event): void {
    if (this.editor.mayEdit(this.image)) this.image.name = (event.target as HTMLInputElement).value;
  }

  protected check(key: 'isLock' | 'playersCanMove', event: Event): void {
    if (this.editor.mayEdit(this.image)) this.image[key] = (event.target as HTMLInputElement).checked;
  }
}
