import { buildTableImageContextMenu } from '@axe/features/tabletop/table-image/table-image-context-menu';
import { describe, expect, it, vi } from 'vitest';

describe('buildTableImageContextMenu', () => {
  const hands = {
    isGameMaster: true,
    isLock: true,
    playersCanMove: true,
    t: (key: string) => key,
    edit: vi.fn(),
    change: vi.fn(),
    toggleLock: vi.fn(),
    togglePlayers: vi.fn(),
    reorder: vi.fn(),
    copy: vi.fn(),
    remove: vi.fn(),
  };

  it('offers the GM the edit actions and names both existing toggles', () => {
    const actions = buildTableImageContextMenu(hands);
    expect(actions.map((item) => item.name)).toEqual(
      ['edit', 'change', 'unlock', 'disallowPlayers', 'front', 'back', 'copy', 'remove'].map(
        (key) => `feature.tableImage.${key}`
      )
    );
    actions[4].action?.();
    actions[5].action?.();
    expect(hands.reorder.mock.calls).toEqual([[true], [false]]);
  });

  it('offers no edit actions to other roles even when players may drag', () => {
    expect(buildTableImageContextMenu({ ...hands, isGameMaster: false })).toEqual([]);
  });
});
