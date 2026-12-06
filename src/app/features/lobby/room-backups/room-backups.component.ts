import { DatePipe, DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { TRANSLATE_FN } from '@axe/application/i18n/translate.token';
import { ConfirmService } from '@axe/application/ui/confirm.service';
import { ModalService } from '@axe/application/ui/modal.service';
import { Network } from '@axe/core/network/network';
import { MAX_ROOM_NAME_LENGTH, RoomBackup, RoomBackupsResponse } from '@axe/core/network/server/server-protocol';
import { ServerRoomApiError } from '@axe/core/network/server/server-room-api';
import { TranslocoModule } from '@jsverse/transloco';

export interface RoomBackupsOptions {
  roomKey: string;
  name: string;
}

const PREFIX = 'feature.lobby.backups';
const errors: Readonly<Record<string, string>> = {
  'backup-manual-limit': 'manualLimit',
  'backup-not-found': 'backupGone',
  'backup-too-large': 'tooLarge',
  'backup-in-use': 'inUse',
  'owned-room-limit': 'roomLimit',
  'room-not-found': 'roomGone',
  'room-restoring': 'restoring',
  'persistent-unavailable': 'unavailable',
  'login-required': 'loginRequired',
  forbidden: 'forbidden',
  'rate-limited': 'rateLimited',
  paused: 'paused',
  banned: 'forbidden',
};

@Component({
  selector: 'room-backups',
  templateUrl: './room-backups.component.html',
  host: { class: 'block' },
  imports: [DatePipe, DecimalPipe, TranslocoModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RoomBackupsComponent {
  private readonly modal = inject(ModalService);
  private readonly confirm = inject(ConfirmService);
  private readonly t = inject(TRANSLATE_FN);
  private readonly room = this.modal.option as RoomBackupsOptions;

  readonly modalTitle = this.t(`${PREFIX}.title`, { name: this.room.name });
  readonly entries = signal<RoomBackupsResponse | null>(null);
  readonly busy = signal(false);
  readonly message = signal('');
  readonly selection = signal<RoomBackup | null>(null);
  readonly name = signal('');
  readonly maxNameLength = MAX_ROOM_NAME_LENGTH;

  constructor() {
    void this.reload();
  }

  private async run(action: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.message.set('');
    try {
      await action();
    } catch (reason) {
      const key =
        reason instanceof ServerRoomApiError ? Object.hasOwn(errors, reason.code) && errors[reason.code] : null;
      this.message.set(this.t(`${PREFIX}.${key || 'failed'}`));
    } finally {
      this.busy.set(false);
    }
  }

  private async refresh(): Promise<void> {
    this.entries.set(await Network.instance.listBackups(this.room.roomKey));
  }

  reload(): Promise<void> {
    return this.run(() => this.refresh());
  }

  takeBackup(): Promise<void> {
    return this.run(async () => {
      await Network.instance.takeBackup(this.room.roomKey);
      await this.refresh();
    });
  }

  remove(backup: RoomBackup): Promise<void> {
    return this.run(async () => {
      if (!(await this.confirm.ask({ message: this.t(`${PREFIX}.deleteConfirm`), danger: true }))) return;
      await Network.instance.deleteBackup(this.room.roomKey, backup.id);
      if (this.selection()?.id === backup.id) this.selection.set(null);
      await this.refresh();
    });
  }

  select(backup: RoomBackup): void {
    const date = new Date(backup.takenAt);
    const pad = (value: number) => String(value).padStart(2, '0');
    const time = `${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
    const suffix = this.t(`${PREFIX}.nameSuffix`, { time });
    this.name.set(this.room.name.slice(0, this.maxNameLength - suffix.length) + suffix);
    this.selection.set(backup);
  }

  restore(): Promise<void> {
    return this.run(async () => {
      const backup = this.selection();
      const name = this.name().trim();
      if (!backup || !name || name.length > this.maxNameLength) return;
      const { roomId } = await Network.instance.restoreBackup(this.room.roomKey, backup.id, name);
      this.modal.resolve({ roomId, name });
    });
  }
}
