import type { PictureSize } from '@axe/application/storage/picture-size.service';

/** Reads a picture's intrinsic dimensions when a new object needs a size before being placed. */
export async function readPictureSize(url: string): Promise<PictureSize> {
  const picture = new Image();
  picture.src = url;
  await picture.decode().catch(() => undefined);
  return { width: picture.naturalWidth, height: picture.naturalHeight };
}
