import { SyncObject, SyncVar } from '@axe/core/sync/decorator';
import { clamp } from '@axe/core/util/clamp';
import { PeerRole } from '@axe/domain/peer/peer-role';
import { appendPieceDataElements } from '@axe/domain/tabletop/piece-data-elements';
import { TabletopObject } from '@axe/domain/tabletop/tabletop-object';

export const TABLE_IMAGE_ALIAS = 'table-image';
export const TABLE_IMAGE_LIFT_PX = 0.1;

function dimension(value: number): number {
  return Number.isFinite(value) ? Math.max(0.1, value) : 1;
}

/** A picture laid directly on the floor of one table. */
@SyncObject(TABLE_IMAGE_ALIAS)
export class TableImage extends TabletopObject {
  @SyncVar() rotate = 0;
  @SyncVar() zIndex = 0;
  @SyncVar() isLock = false;
  @SyncVar() playersCanMove = false;

  get width(): number {
    return dimension(this.getCommonValue('width', 1));
  }
  set width(value: number) {
    if (Number.isFinite(value)) this.setCommonValue('width', dimension(value));
  }

  get height(): number {
    return dimension(this.getCommonValue('height', 1));
  }
  set height(value: number) {
    if (Number.isFinite(value)) this.setCommonValue('height', dimension(value));
  }

  get opacityPercent(): number {
    return clamp(this.getCommonValue('opacityPercent', 100), 0, 100);
  }
  set opacityPercent(value: number) {
    if (Number.isFinite(value)) this.setCommonValue('opacityPercent', clamp(value, 0, 100));
  }

  get imageIdentifier(): string {
    return String(this.imageDataElement?.getFirstElementByName('imageIdentifier')?.value ?? '');
  }
  set imageIdentifier(value: string) {
    const element = this.imageDataElement?.getFirstElementByName('imageIdentifier');
    if (element) element.value = value;
  }

  canMove(role: PeerRole): boolean {
    return !this.isLock && (role === PeerRole.GameMaster || (role === PeerRole.Player && this.playersCanMove));
  }

  static create(name: string, imageIdentifier: string, width: number, height: number): TableImage {
    const image = new TableImage();
    image.createDataElements();
    appendPieceDataElements(image, name, { width: dimension(width), height: dimension(height), opacityPercent: 100 });
    image.imageIdentifier = imageIdentifier;
    return image;
  }
}

/** The next order outside the existing stack, including one whose orders are all negative. */
export function nextTableImageOrder(images: readonly TableImage[], front = true): number {
  if (images.length === 0) return 0;
  const direction = front ? 1 : -1;
  return direction * (images.reduce((edge, image) => Math.max(edge, direction * image.zIndex), -Infinity) + 1);
}

/** The default size has a four-cell long side. */
export function defaultTableImageSize(width: number, height: number): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (!(width > 0 && height > 0 && Number.isFinite(longest))) return { width: 4, height: 4 };
  return { width: dimension((4 * width) / longest), height: dimension((4 * height) / longest) };
}
