import { inject, Injectable } from '@angular/core';
import { fail, numberArgument, onlyKeys, textArgument } from '@axe/application/automation/automation-contract';
import { AutomationImageService, automationImagesOf } from '@axe/application/automation/automation-image.service';
import { readPictureSize } from '@axe/application/storage/read-picture-size';
import { FloorPictureService } from '@axe/application/tabletop/floor-picture.service';
import { ImageStorage } from '@axe/core/storage/image-storage';
import { GameObject } from '@axe/core/sync/game-object';
import { ObjectStore } from '@axe/core/sync/object-store';
import { FloorPicture, floorPictureCellsOf, hasRoomForFloorPicture } from '@axe/domain/tabletop/floor-picture';
import { GameTable } from '@axe/domain/tabletop/game-table';
import { TableSelecter } from '@axe/domain/tabletop/table-selecter';

const NUMBER_KEYS = ['width', 'height', 'rotate', 'opacityPercent'] as const;
const SETTINGS = ['name', 'x', 'y', ...NUMBER_KEYS, 'zIndex', 'isLock', 'playersCanMove'];

function changesOf(args: Record<string, unknown>) {
  const number = (key: string, min = -Infinity, max = Infinity) => {
    if (args[key] === undefined) return undefined;
    const value = numberArgument(args[key]);
    if (value < min || value > max) fail('INVALID_ARGUMENT', `${key} is out of range.`);
    return value;
  };
  const flag = (key: string) => {
    const value = args[key];
    if (value !== undefined && typeof value !== 'boolean') fail('INVALID_ARGUMENT', `${key} must be boolean.`);
    return value;
  };
  const x = number('x');
  const y = number('y');
  if ((x === undefined) !== (y === undefined)) fail('INVALID_ARGUMENT', 'Give both x and y.');
  if (flag('playersCanMove') === true) {
    fail(
      'INVALID_ARGUMENT',
      'Floor pictures use the room board permissions; playersCanMove cannot be set per picture.'
    );
  }
  return {
    x,
    y,
    name: args['name'] === undefined ? undefined : textArgument(args['name']),
    width: number('width', 0.1),
    height: number('height', 0.1),
    rotate: number('rotate'),
    opacityPercent: number('opacityPercent', 0, 100),
    zIndex: number('zIndex'),
    isLock: flag('isLock'),
  };
}

type ImageChanges = ReturnType<typeof changesOf>;

@Injectable({ providedIn: 'root' })
export class FloorPictureCommandService {
  private readonly assets = inject(AutomationImageService);
  private readonly storage = inject(ImageStorage);
  private readonly floorPictures = inject(FloorPictureService);
  private readonly store = inject(ObjectStore);

  list(name = '') {
    const table = TableSelecter.instance.viewTable;
    return table
      ? table.floorPictures
          .filter((image) => image.isVisibleOnTable && (!name || image.name.includes(name)))
          .sort((a, b) => a.zindex - b.zindex)
          .map((image) => this.describe(image, table))
      : [];
  }

  async place(args: Record<string, unknown>, guard: () => void) {
    onlyKeys(args, [...SETTINGS, 'image', 'images']);
    const table = this.table();
    if (!this.floorPictures.canLay()) fail('FORBIDDEN', 'This seat may not lay floor pictures.');
    if (!hasRoomForFloorPicture(table)) fail('CONFLICT', 'The table has no room for another floor picture.');
    const changes = changesOf(args);
    if (changes.x === undefined) fail('INVALID_ARGUMENT', 'Give both x and y.');
    const reference = textArgument(args['image']);
    const incoming = args['images'] === undefined ? [] : automationImagesOf(args['images']);
    if (incoming.length > 1 || incoming.some((item) => item.identifier !== reference))
      fail('INVALID_ARGUMENT', 'Supply only the picture being placed.');
    if (incoming.length) {
      const files = await this.assets.check(incoming);
      guard();
      await this.assets.add(files);
      guard();
    }
    const file = this.picture(reference);
    const size = changes.width === undefined || changes.height === undefined ? await readPictureSize(file.url) : null;
    const defaults = floorPictureCellsOf(size);
    guard();
    if (this.table() !== table) fail('CONFLICT', 'The table in view changed.');
    return GameObject.batch(() => {
      const image = this.floorPictures.lay(
        table,
        { identifier: file.identifier, name: changes.name ?? file.name.slice(0, 256), size },
        { x: changes.x! * table.gridSize, y: changes.y! * table.gridSize }
      );
      if (!image) fail('CONFLICT', 'The floor picture could not be laid.');
      this.apply(image, table, {
        ...changes,
        width: changes.width ?? defaults.width,
        height: changes.height ?? defaults.height,
      });
      return this.describe(image, table);
    });
  }

  set(args: Record<string, unknown>) {
    onlyKeys(args, ['identifier', ...SETTINGS]);
    const table = this.table();
    if (!this.floorPictures.canEdit()) fail('FORBIDDEN', 'This seat may not change floor pictures.');
    const image = this.find(table, args['identifier']);
    const changes = changesOf(args);
    if (image.isLock && changes.isLock !== false && (changes.x !== undefined || changes.rotate !== undefined))
      fail('LOCKED', 'Unlock the picture before moving or rotating it.');
    this.apply(image, table, changes);
    return this.describe(image, table);
  }

  remove(args: Record<string, unknown>) {
    onlyKeys(args, ['identifier']);
    if (!this.floorPictures.canEdit()) fail('FORBIDDEN', 'This seat may not change floor pictures.');
    const image = this.find(this.table(), args['identifier']);
    image.destroy();
    return { identifier: image.identifier };
  }

  private table(): GameTable {
    return TableSelecter.instance.viewTable ?? fail('NOT_READY', 'No table is in view.');
  }

  private find(table: GameTable, identifier: unknown): FloorPicture {
    const image = this.store.get(textArgument(identifier));
    if (!(image instanceof FloorPicture) || image.parent !== table || !image.isVisibleOnTable)
      fail('NOT_FOUND', 'No image on the table in view has that identifier.');
    return image;
  }

  private picture(reference: string) {
    const identified = this.storage.get(reference);
    if (identified?.url) return identified;
    const matches = this.storage.images.filter(
      (image) => image.url && image.name.normalize('NFC') === reference.normalize('NFC')
    );
    if (matches.length > 1) fail('CONFLICT', 'Several pictures have that name. Give its identifier.');
    return matches[0] ?? fail('NOT_FOUND', 'No picture with that identifier or file name is available.');
  }

  private apply(image: FloorPicture, table: GameTable, { x, y, ...settings }: ImageChanges): void {
    GameObject.batch(() => {
      if (x !== undefined && y !== undefined) {
        image.location.x = x * table.gridSize;
        image.location.y = y * table.gridSize;
      }
      if (settings.name !== undefined) image.name = settings.name;
      for (const key of NUMBER_KEYS) {
        const value = settings[key];
        if (value !== undefined) image[key] = value;
      }
      if (settings.zIndex !== undefined) image.zindex = settings.zIndex;
      if (settings.isLock !== undefined) image.isLock = settings.isLock;
      image.update();
    });
  }

  private describe(image: FloorPicture, table: GameTable) {
    return {
      identifier: image.identifier,
      name: image.name.slice(0, 256),
      image: image.imageIdentifier,
      x: image.location.x / table.gridSize,
      y: image.location.y / table.gridSize,
      width: image.width,
      height: image.height,
      rotate: image.rotate,
      opacityPercent: image.opacityPercent,
      zIndex: image.zindex,
      isLock: image.isLock,
      playersCanMove: false,
    };
  }
}
