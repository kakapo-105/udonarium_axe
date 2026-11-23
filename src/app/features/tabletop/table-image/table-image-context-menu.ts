import type { TranslateFn } from '@axe/application/i18n/translate.token';
import type { ContextMenuAction } from '@axe/application/ui/context-menu.service';

interface TableImageMenuHands {
  readonly isGameMaster: boolean;
  readonly isLock: boolean;
  readonly playersCanMove: boolean;
  readonly t: TranslateFn;
  readonly edit: () => void;
  readonly change: () => void;
  readonly toggleLock: () => void;
  readonly togglePlayers: () => void;
  readonly reorder: (front: boolean) => void;
  readonly copy: () => void;
  readonly remove: () => void;
}

export function buildTableImageContextMenu(hands: TableImageMenuHands): ContextMenuAction[] {
  if (!hands.isGameMaster) return [];
  const { t } = hands;
  return [
    { name: t('feature.tableImage.edit'), action: hands.edit },
    { name: t('feature.tableImage.change'), action: hands.change },
    { name: t(hands.isLock ? 'feature.tableImage.unlock' : 'feature.tableImage.lock'), action: hands.toggleLock },
    {
      name: t(hands.playersCanMove ? 'feature.tableImage.disallowPlayers' : 'feature.tableImage.allowPlayers'),
      action: hands.togglePlayers,
    },
    { name: t('feature.tableImage.front'), action: () => hands.reorder(true) },
    { name: t('feature.tableImage.back'), action: () => hands.reorder(false) },
    { name: t('feature.tableImage.copy'), action: hands.copy },
    { name: t('feature.tableImage.remove'), action: hands.remove },
  ];
}
