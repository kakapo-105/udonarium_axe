import { ObjectSerializer } from '@axe/core/sync/object-serializer';
import { xml2element } from '@axe/core/util/xml-util';
import { PeerRole } from '@axe/domain/peer/peer-role';
import { GameTable } from '@axe/domain/tabletop/game-table';
import { defaultTableImageSize, nextTableImageOrder, TableImage } from '@axe/domain/tabletop/table-image';
import { describe, expect, it } from 'vitest';

describe('TableImage', () => {
  it('round-trips the picture and its settings as a child of the table', () => {
    const table = new GameTable();
    table.name = 'Test table';
    table.initialize();
    const image = TableImage.create('Forest', 'forest-picture', 2.5, 4);
    image.location = { name: 'table', x: -25, y: 100 };
    image.rotate = 45;
    image.zIndex = -2;
    image.opacityPercent = 40;
    image.isLock = true;
    image.playersCanMove = true;
    table.appendChild(image);

    const xml = table.toXml();
    expect(xml).toContain('location.x="-25"');
    // Happy DOM's XML parser rejects the dotted attribute names used by synchronized locations.
    const element = xml2element(xml.replaceAll(' location.', ' location-'))!;
    const saved = element.querySelector('table-image')!;
    for (const key of ['name', 'x', 'y']) {
      saved.setAttribute(`location.${key}`, saved.getAttribute(`location-${key}`)!);
      saved.removeAttribute(`location-${key}`);
    }
    const loaded = ObjectSerializer.instance.parseXml(element) as GameTable;
    expect(loaded.images[0]).toMatchObject({
      name: 'Forest',
      imageIdentifier: 'forest-picture',
      width: 2.5,
      height: 4,
      location: { x: -25, y: 100 },
      posZ: 0,
      rotate: 45,
      zIndex: -2,
      opacityPercent: 40,
      isLock: true,
      playersCanMove: true,
    });
  });

  it('lets only the GM move by default and keeps locked images and guests still', () => {
    const image = TableImage.create('Lantern', 'lantern', 4, 4);
    expect(image.canMove(PeerRole.GameMaster)).toBe(true);
    expect(image.canMove(PeerRole.Player)).toBe(false);
    image.playersCanMove = true;
    expect(image.canMove(PeerRole.Player)).toBe(true);
    expect(image.canMove(PeerRole.Guest)).toBe(false);
    image.isLock = true;
    expect(image.canMove(PeerRole.Player)).toBe(false);
    expect(image.canMove(PeerRole.GameMaster)).toBe(false);
  });

  it('keeps dimensions positive, clamps opacity and steps beyond either end of the stack', () => {
    expect(defaultTableImageSize(200, 400)).toEqual({ width: 2, height: 4 });
    expect(defaultTableImageSize(0, 0)).toEqual({ width: 4, height: 4 });
    const image = TableImage.create('Sign', 'sign', 0, 1);
    image.opacityPercent = 110;
    image.height = 0;
    image.zIndex = -3;
    expect(image).toMatchObject({ width: 0.1, height: 0.1, opacityPercent: 100 });
    expect(nextTableImageOrder([image])).toBe(-2);
    expect(nextTableImageOrder([image], false)).toBe(-4);
    expect(nextTableImageOrder([])).toBe(0);
  });
});
