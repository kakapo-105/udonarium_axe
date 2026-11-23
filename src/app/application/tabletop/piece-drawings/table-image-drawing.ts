import type { SurfaceFrame } from '@axe/domain/tabletop/surface-space';
import { TABLE_IMAGE_ALIAS, TableImage } from '@axe/domain/tabletop/table-image';
import { lyingPicture, TableWorldSprite, turnedOnFace } from '@axe/domain/tabletop/world/table-sprites';

/** Draws the image in the floor plane, with only a small lift to clear the table texture. */
export function drawTableImage(
  image: TableImage,
  frame: SurfaceFrame,
  gridSize: number,
  at: { x: number; y: number },
  lift: number
): TableWorldSprite[] {
  const url = image.imageFile.url;
  if (!url) return [];
  const sprite = lyingPicture({ id: image.identifier, kind: TABLE_IMAGE_ALIAS, frame, x: at.x, y: at.y }, lift, {
    url,
    widthPx: image.width * gridSize,
    heightPx: image.height * gridSize,
  });
  return [{ ...sprite, facing: turnedOnFace(frame, image.rotate), opacity: image.opacityPercent / 100 }];
}
