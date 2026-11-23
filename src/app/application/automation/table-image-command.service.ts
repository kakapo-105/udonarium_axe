import { inject, Injectable } from '@angular/core';
import { fail, numberArgument, onlyKeys, textArgument } from '@axe/application/automation/automation-contract';
import { AutomationImageService, automationImagesOf } from '@axe/application/automation/automation-image.service';
import { readPictureSize } from '@axe/application/storage/read-picture-size';
import { ImageStorage } from '@axe/core/storage/image-storage';
import { GameObject } from '@axe/core/sync/game-object';
import { ObjectStore } from '@axe/core/sync/object-store';
import { GameTable } from '@axe/domain/tabletop/game-table';
import { defaultTableImageSize, nextTableImageOrder, TableImage } from '@axe/domain/tabletop/table-image';
import { TableSelecter } from '@axe/domain/tabletop/table-selecter';

const NUMBER_KEYS = ['width', 'height', 'rotate', 'opacityPercent', 'zIndex'] as const;
const FLAG_KEYS = ['isLock', 'playersCanMove'] as const;
const SETTINGS = ['name', 'x', 'y', ...NUMBER_KEYS, ...FLAG_KEYS];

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
    playersCanMove: flag('playersCanMove'),
  };
}

type ImageChanges = ReturnType<typeof changesOf>;

@Injectable({ providedIn: 'root' })
export class TableImageCommandService {
  private readonly assets = inject(AutomationImageService);
  private readonly storage = inject(ImageStorage);
  private readonly store = inject(ObjectStore);

  list(name = '') {
    const table = TableSelecter.instance.viewTable;
    return table
      ? table.images
          .filter((image) => image.isVisibleOnTable && (!name || image.name.includes(name)))
          .sort((a, b) => a.zIndex - b.zIndex)
          .map((image) => this.describe(image, table))
      : [];
  }

  async place(args: Record<string, unknown>, guard: () => void) {
    onlyKeys(args, [...SETTINGS, 'image', 'images']);
    const table = this.table();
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
    const defaults = size ? defaultTableImageSize(size.width, size.height) : { width: 4, height: 4 };
    guard();
    if (this.table() !== table) fail('CONFLICT', 'The table in view changed.');
    return GameObject.batch(() => {
      const image = TableImage.create(
        changes.name ?? file.name.slice(0, 256),
        file.identifier,
        changes.width ?? defaults.width,
        changes.height ?? defaults.height
      );
      image.zIndex = nextTableImageOrder(table.images);
      this.apply(image, table, changes);
      table.appendChild(image);
      return this.describe(image, table);
    });
  }

  set(args: Record<string, unknown>) {
    onlyKeys(args, ['identifier', ...SETTINGS]);
    const table = this.table();
    const image = this.find(table, args['identifier']);
    const changes = changesOf(args);
    if (image.isLock && changes.isLock !== false && (changes.x !== undefined || changes.rotate !== undefined))
      fail('LOCKED', 'Unlock the picture before moving or rotating it.');
    this.apply(image, table, changes);
    return this.describe(image, table);
  }

  remove(args: Record<string, unknown>) {
    onlyKeys(args, ['identifier']);
    const image = this.find(this.table(), args['identifier']);
    image.destroy();
    return { identifier: image.identifier };
  }

  private table(): GameTable {
    return TableSelecter.instance.viewTable ?? fail('NOT_READY', 'No table is in view.');
  }

  private find(table: GameTable, identifier: unknown): TableImage {
    const image = this.store.get(textArgument(identifier));
    if (!(image instanceof TableImage) || image.parent !== table || !image.isVisibleOnTable)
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

  private apply(image: TableImage, table: GameTable, { x, y, ...settings }: ImageChanges): void {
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
      for (const key of FLAG_KEYS) {
        const value = settings[key];
        if (value !== undefined) image[key] = value;
      }
      image.update();
    });
  }

  private describe(image: TableImage, table: GameTable) {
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
      zIndex: image.zIndex,
      isLock: image.isLock,
      playersCanMove: image.playersCanMove,
    };
  }
}
