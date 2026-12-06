import { TestBed } from '@angular/core/testing';
import { TRANSLATE_FN } from '@axe/application/i18n/translate.token';
import { ConfirmService } from '@axe/application/ui/confirm.service';
import { ModalService } from '@axe/application/ui/modal.service';
import { Network } from '@axe/core/network/network';
import { ServerRoomApiError } from '@axe/core/network/server/server-room-api';
import { RoomBackupsComponent } from '@axe/features/lobby/room-backups/room-backups.component';
import { TEST_PROVIDERS } from '@axe/testing/test-providers';
import type { MockInstance } from 'vitest';

describe('RoomBackupsComponent', () => {
  const room = { roomKey: 'a'.repeat(32), name: 'Room' };
  const backup = { id: 'b'.repeat(32), kind: 'manual' as const, takenAt: +new Date(2026, 11, 6, 21, 0), bytes: 89 };
  const response = { backups: [backup], bytes: 100, retiredBytes: 11 };
  const resolve = vi.fn();
  const ask = vi.fn();
  let component: RoomBackupsComponent;
  let list: MockInstance<Network['listBackups']>;

  beforeEach(async () => {
    list = vi.spyOn(Network.instance, 'listBackups').mockResolvedValue(response);
    TestBed.configureTestingModule({
      imports: [RoomBackupsComponent],
      providers: [
        ...TEST_PROVIDERS,
        { provide: ModalService, useValue: { option: room, resolve } },
        { provide: ConfirmService, useValue: { ask } },
      ],
    });
    const fixture = TestBed.createComponent(RoomBackupsComponent);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('refreshes totals after taking or deleting a backup and confirms removal', async () => {
    expect(component.entries()).toEqual(response);
    const take = vi.spyOn(Network.instance, 'takeBackup').mockResolvedValue(backup);
    const remove = vi.spyOn(Network.instance, 'deleteBackup').mockResolvedValue();
    await component.takeBackup();
    expect(take).toHaveBeenCalledWith(room.roomKey);
    ask.mockResolvedValueOnce(false);
    await component.remove(backup);
    expect(remove).not.toHaveBeenCalled();
    ask.mockResolvedValueOnce(true);
    await component.remove(backup);
    expect(remove).toHaveBeenCalledWith(room.roomKey, backup.id);
    expect(list).toHaveBeenCalledTimes(3);
  });

  it('warns when the last automatic backup failed', async () => {
    list.mockResolvedValue({ ...response, autoFailure: { at: backup.takenAt, reason: 'too-large' } });
    const fixture = TestBed.createComponent(RoomBackupsComponent);
    await fixture.whenStable();
    fixture.detectChanges();
    const warning = (fixture.nativeElement as HTMLElement).querySelector('[data-testid="room-backups-auto-failure"]');
    expect(warning?.textContent).toContain('2026/12/06 21:00');
  });

  it('proposes a dated name, sends the edited name, and returns the new room to the lobby', async () => {
    expect(list).toHaveBeenCalledWith(room.roomKey);
    const restore = vi.spyOn(Network.instance, 'restoreBackup').mockResolvedValue({ roomKey: 'new', roomId: 'abc' });
    component.select(backup);
    expect(component.name()).toContain('12/06 21:00');
    component.name.set('Edited name');
    await component.restore();
    expect(restore).toHaveBeenCalledWith(room.roomKey, backup.id, 'Edited name');
    expect(resolve).toHaveBeenCalledWith({ roomId: 'abc', name: 'Edited name' });
  });

  it('shows an actionable error when the manual backup limit is reached', async () => {
    vi.spyOn(Network.instance, 'takeBackup').mockRejectedValue(new ServerRoomApiError(409, 'backup-manual-limit'));
    await component.takeBackup();
    expect(component.message()).toBe(TestBed.inject(TRANSLATE_FN)('feature.lobby.backups.manualLimit'));
    expect(component.busy()).toBe(false);
  });
});
