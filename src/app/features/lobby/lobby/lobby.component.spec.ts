import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TRANSLATE_FN } from '@axe/application/i18n/translate.token';
import { ServerAuthService } from '@axe/application/lobby/server-auth.service';
import { ObjectChangeService } from '@axe/application/sync/object-change.service';
import { ConfirmService } from '@axe/application/ui/confirm.service';
import { ModalService } from '@axe/application/ui/modal.service';
import { Network } from '@axe/core/network/network';
import { localDispatch } from '@axe/core/network/network-messaging';
import { PeerContext } from '@axe/core/network/peer-context';
import { IRoomInfo } from '@axe/core/network/room-info';
import { ServerRoomApiError } from '@axe/core/network/server/server-room-api';
import { PeerCursor } from '@axe/domain/peer/peer-cursor';
import { markLoadedWithheld, markSeatWithheld } from '@axe/domain/peer/withheld-table';
import { LobbyComponent } from '@axe/features/lobby/lobby/lobby.component';
import { NetworkReachService } from '@axe/features/lobby/network-reach.service';
import { RoomBackupsComponent } from '@axe/features/lobby/room-backups/room-backups.component';
import { RoomDeletionService } from '@axe/features/lobby/room-deletion.service';
import { RoomJoinService } from '@axe/features/lobby/room-join.service';
import { RoomSettingComponent } from '@axe/features/lobby/room-setting/room-setting.component';
import { TEST_PROVIDERS } from '@axe/testing/test-providers';

describe('LobbyComponent', () => {
  let component: LobbyComponent;
  let fixture: ComponentFixture<LobbyComponent>;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      imports: [LobbyComponent],
      providers: [...TEST_PROVIDERS],
    }).compileComponents();
  });

  beforeEach(() => {
    fixture = TestBed.createComponent(LobbyComponent);
    component = fixture.componentInstance;
  });

  it('should be created', () => {
    expect(component).toBeTruthy();
  });

  it('filters the list by ownership without treating another GM as the owner', () => {
    vi.spyOn(Network.instance, 'transport', 'get').mockReturnValue('server');
    vi.spyOn(TestBed.inject(ServerAuthService), 'isLoggedIn').mockReturnValue(true);
    component = TestBed.createComponent(LobbyComponent).componentInstance;
    const row = (id: string, owned: boolean) => ({
      alias: id,
      roomName: id,
      peerContexts: [],
      info: {
        id,
        name: id,
        hasPassword: false,
        peers: [],
        memberCount: 0,
        owned,
        deletable: true,
        filterByPassword: () => [],
      },
    });
    component.rooms.set([row('mine', true), row('shared', false)]);
    component.onlyOwned.set(true);
    expect(component.visibleRooms().map((room) => room.alias)).toEqual(['mine']);
    component.onlyOwned.set(false);
    expect(component.visibleRooms()).toHaveLength(2);
  });

  it('keeps every room in view when the owned ones cannot be told apart', () => {
    component.rooms.set([
      {
        alias: 'shared',
        roomName: 'shared',
        peerContexts: [],
        info: {
          id: 'shared',
          name: 'shared',
          hasPassword: false,
          peers: [],
          memberCount: 0,
          filterByPassword: () => [],
        },
      },
    ]);
    component.onlyOwned.set(true);
    expect(component.visibleRooms()).toHaveLength(1);
  });

  it('asks for no change detector', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((component as any).cdr).toBeUndefined();
  });

  describe('connect()', () => {
    let openSpy: ReturnType<typeof vi.spyOn>;
    let originalMyCursor: PeerCursor;

    beforeEach(() => {
      originalMyCursor = PeerCursor.myCursor;
      PeerCursor.myCursor = { peerId: '', reConnectPass: '' } as unknown as PeerCursor;
      openSpy = vi.spyOn(Network.instance, 'open').mockImplementation(() => {});
      vi.spyOn(Network.instance, 'peerContext', 'get').mockReturnValue({ userId: 'test-user' } as PeerContext);
    });

    afterEach(() => {
      PeerCursor.myCursor = originalMyCursor;
      vi.restoreAllMocks();
    });

    it('does not open the connection on a wrong password', async () => {
      const ctx = PeerContext.parse('test-peer');
      vi.spyOn(ctx, 'verifyPassword').mockResolvedValue(false);

      await component.connect([ctx]);

      expect(openSpy).not.toHaveBeenCalled();
    });

    it('opens it on the right one', async () => {
      const ctx = PeerContext.parse('test-peer');
      vi.spyOn(ctx, 'verifyPassword').mockResolvedValue(true);

      await component.connect([ctx]);

      expect(openSpy).toHaveBeenCalledOnce();
    });

    it('holds a second press back while a join is under way, and lets one through once it ends', async () => {
      const ctx = PeerContext.parse('test-peer');
      vi.spyOn(ctx, 'verifyPassword').mockResolvedValue(true);
      let finish: (joined: boolean) => void = () => {};
      vi.spyOn(TestBed.inject(RoomJoinService), 'join').mockImplementation(
        () => new Promise<boolean>((resolve) => (finish = resolve))
      );

      await component.connect([ctx]);
      await component.connect([ctx]);
      expect(TestBed.inject(RoomJoinService).join).toHaveBeenCalledOnce();
      expect(component.isJoining()).toBe(true);

      finish(false);
      await vi.waitFor(() => expect(component.isJoining()).toBe(false));
      await component.connect([ctx]);
      expect(TestBed.inject(RoomJoinService).join).toHaveBeenCalledTimes(2);
    });

    it('says when the join is waiting for this seat’s previous connection to drop', () => {
      const waiting = () => fixture.nativeElement.querySelector('[data-testid="lobby-waiting-previous"]');
      fixture.detectChanges();
      expect(waiting()).toBeNull();

      TestBed.inject(RoomJoinService).waitingForPreviousConnection.set(true);
      fixture.detectChanges();
      expect(waiting()).not.toBeNull();
      TestBed.inject(RoomJoinService).waitingForPreviousConnection.set(false);
    });

    it('goes nowhere when somebody joined this seat while the password was asked for', async () => {
      const ctx = PeerContext.parse('test-peer');
      Object.defineProperty(ctx, 'hasPassword', { get: () => true });
      vi.spyOn(ctx, 'verifyPassword').mockResolvedValue(true);
      PeerCursor.myCursor.reConnectPass = 'kept';
      const peers = vi.spyOn(Network.instance, 'peerIds', 'get').mockReturnValue([]);
      vi.spyOn(TestBed.inject(ModalService), 'open').mockImplementation(async () => {
        peers.mockReturnValue(['joined-meanwhile']);
        return 'typed';
      });

      await component.connect([ctx]);

      expect(openSpy).not.toHaveBeenCalled();
      expect(PeerCursor.myCursor.reConnectPass).toBe('kept');
    });

    it('does not open it when the password dialogue is dismissed', async () => {
      const ctx = PeerContext.parse('test-peer');
      Object.defineProperty(ctx, 'hasPassword', { get: () => true });
      vi.spyOn(ctx, 'verifyPassword').mockResolvedValue(false);
      vi.spyOn(TestBed.inject(ModalService), 'open').mockResolvedValue(null as unknown as string);

      await component.connect([ctx]);

      expect(openSpy).not.toHaveBeenCalled();
    });
  });

  describe('the room list', () => {
    afterEach(() => vi.restoreAllMocks());

    it('shows a room a server reports by its count, with no peers to count', async () => {
      vi.spyOn(Network.instance, 'transport', 'get').mockReturnValue('server');
      const serverRoom: IRoomInfo = {
        id: 'Ab3',
        name: '月夜の卓',
        hasPassword: true,
        peers: [],
        memberCount: 3,
        roomKey: '0123456789abcdef0123456789abcdef',
        filterByPassword: () => [],
      };
      vi.spyOn(Network.instance, 'listAllRooms').mockResolvedValue([serverRoom]);

      await component.reload();
      fixture.detectChanges();
      const text = (fixture.nativeElement as HTMLElement).textContent ?? '';

      expect(text).toContain('Ab3');
      expect(text).toContain('月夜の卓');
      expect(text).toContain('3人');
    });
  });

  it('says the server cannot be reached, and to reload the page, once reaching it is given up', async () => {
    const list = vi.spyOn(Network.instance, 'listAllRooms').mockResolvedValue([]);
    TestBed.inject(NetworkReachService).giveUp();

    await component.reload();

    expect(component.help()).toContain('再読み込み');
    expect(list).not.toHaveBeenCalled();
  });

  it('says the server cannot be reached as soon as reaching it is given up while the lobby is open', () => {
    fixture.detectChanges();

    TestBed.inject(NetworkReachService).giveUp();
    fixture.detectChanges();

    expect(component.help()).toContain('再読み込み');
    expect(component.rooms()).toEqual([]);
  });

  it('says the server cannot be reached when it opens after reaching it was given up', () => {
    TestBed.inject(NetworkReachService).giveUp();

    const opened = TestBed.createComponent(LobbyComponent);
    opened.detectChanges();

    expect(opened.componentInstance.help()).toContain('再読み込み');
  });

  it('says the server is not reached yet, rather than that there are no rooms, while the connection is still coming', async () => {
    vi.spyOn(Network.instance, 'isOpen', 'get').mockReturnValue(false);
    const list = vi.spyOn(Network.instance, 'listAllRooms').mockResolvedValue([]);

    await component.reload();

    expect(component.help()).toBe(
      'まだサーバーにつながっていません。しばらく待ってから「一覧を更新」を押してください。'
    );
    expect(list).not.toHaveBeenCalled();
  });

  it('says the server is not reached yet as it opens before the connection is', () => {
    vi.spyOn(Network.instance, 'isOpen', 'get').mockReturnValue(false);

    const opened = TestBed.createComponent(LobbyComponent);
    opened.detectChanges();

    expect(opened.componentInstance.help()).toBe(
      'まだサーバーにつながっていません。しばらく待ってから「一覧を更新」を押してください。'
    );
  });

  it('opens the form for a new room from its button, even before the server is reached', async () => {
    vi.spyOn(Network.instance, 'isOpen', 'get').mockReturnValue(false);
    const open = vi.spyOn(TestBed.inject(ModalService), 'open').mockResolvedValue(true);
    fixture.detectChanges();

    (fixture.nativeElement as HTMLElement)
      .querySelector<HTMLButtonElement>('[data-testid="lobby-create-room"]')!
      .click();
    await fixture.whenStable();

    expect(open).toHaveBeenCalledWith(RoomSettingComponent, expect.anything());
  });

  describe('signal-driven CD', () => {
    it('holds the rooms in a signal', () => {
      expect(typeof component.rooms).toBe('function');
    });

    it('holds the reloading flag in one', () => {
      expect(typeof component.isReloading).toBe('function');
    });

    it('holds the help text in one', () => {
      expect(typeof component.help).toBe('function');
    });

    it('reads the connection through the network version', () => {
      const objectChangeService = TestBed.inject(ObjectChangeService);
      const spy = vi.spyOn(objectChangeService, 'networkVersion');
      void component.isConnected();
      expect(spy).toHaveBeenCalled();
    });
  });

  it('offers a way out of the room among peers too, where reloading an invitation goes back in', () => {
    vi.spyOn(Network.instance, 'peerIds', 'get').mockReturnValue(['a']);
    TestBed.inject(ObjectChangeService).networkVersion.update((v) => v + 1);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[data-testid="lobby-leave-room"]')).not.toBeNull();
    vi.restoreAllMocks();
  });

  describe('on a room server', () => {
    const room: IRoomInfo = {
      id: 'Ab3',
      name: '月夜の卓',
      hasPassword: true,
      peers: [],
      memberCount: 2,
      roomKey: '0123456789abcdef0123456789abcdef',
      filterByPassword: () => [],
    };
    let originalMyCursor: PeerCursor;

    beforeEach(() => {
      originalMyCursor = PeerCursor.myCursor;
      PeerCursor.myCursor = { peerId: '', reConnectPass: '' } as unknown as PeerCursor;
      vi.spyOn(Network.instance, 'transport', 'get').mockReturnValue('server');
    });

    afterEach(() => {
      PeerCursor.myCursor = originalMyCursor;
      vi.restoreAllMocks();
    });

    it('lets a seat in a room go to no other, which would carry this table there, however few are in', () => {
      const where = vi
        .spyOn(Network.instance, 'peerContext', 'get')
        .mockReturnValue({ isRoom: true, roomName: '' } as PeerContext);
      vi.spyOn(Network.instance, 'peerIds', 'get').mockReturnValue([]);
      const bump = () => TestBed.inject(ObjectChangeService).networkVersion.update((v) => v + 1);
      fixture = TestBed.createComponent(LobbyComponent);
      component = fixture.componentInstance;
      fixture.detectChanges();

      expect(component.isConnected()).toBe(true);
      expect(fixture.nativeElement.querySelector('[data-testid="lobby-already-in-room"]')?.textContent).toContain(
        '「部屋を出る」でいったん部屋を出てから'
      );
      expect(fixture.nativeElement.querySelector('[data-testid="lobby-leave-room"]')).not.toBeNull();

      where.mockReturnValue({ isRoom: false, roomName: '' } as PeerContext);
      bump();
      expect(component.isConnected()).toBe(false);
    });

    describe('backups from inside a room', () => {
      const backupButton = () =>
        (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
          '[data-testid="lobby-current-room-backups"]'
        );

      async function openLobby(rooms: IRoomInfo[], loggedIn: boolean) {
        vi.spyOn(TestBed.inject(ServerAuthService), 'isLoggedIn').mockReturnValue(loggedIn);
        vi.spyOn(Network.instance, 'isOpen', 'get').mockReturnValue(true);
        vi.spyOn(Network.instance, 'peerContext', 'get').mockReturnValue({
          isRoom: true,
          roomId: room.id,
          roomName: room.name,
        } as PeerContext);
        vi.spyOn(Network.instance, 'roomKey', 'get').mockReturnValue(room.roomKey!);
        const list = vi.spyOn(Network.instance, 'listAllRooms').mockResolvedValue(rooms);
        fixture.destroy();
        fixture = TestBed.createComponent(LobbyComponent);
        component = fixture.componentInstance;
        await vi.waitFor(() => expect(component.isReloading()).toBe(false));
        fixture.detectChanges();
        return list;
      }

      it('opens backups for the owned current room and reports a restore without leaving the room', async () => {
        const list = await openLobby([{ ...room, owned: true }], true);
        const restored = { roomId: 'Xy9', name: 'Restored room' };
        const open = vi.spyOn(TestBed.inject(ModalService), 'open').mockResolvedValue(restored);
        const element = fixture.nativeElement as HTMLElement;

        expect(element.querySelector('table')).toBeNull();
        expect(element.querySelector('[data-testid="lobby-leave-room"]')).not.toBeNull();
        backupButton()!.click();

        expect(open).toHaveBeenCalledWith(RoomBackupsComponent, { roomKey: room.roomKey, name: room.name });
        const t = TestBed.inject(TRANSLATE_FN);
        await vi.waitFor(() => {
          fixture.detectChanges();
          expect(element.querySelector('[role="status"]')?.textContent?.trim()).toBe(
            t('feature.lobby.backups.created', { name: restored.name, id: restored.roomId })
          );
        });
        expect(list).toHaveBeenCalledTimes(2);
        expect(component.isConnected()).toBe(true);
      });

      it('hides backups when only a different room is owned, even if its display id matches', async () => {
        await openLobby(
          [
            { ...room, owned: true, roomKey: 'a'.repeat(32) },
            { ...room, deletable: true },
          ],
          true
        );

        expect(backupButton()).toBeNull();
      });

      it('hides backups when nobody is logged in', async () => {
        await openLobby([{ ...room, owned: true }], false);

        expect(backupButton()).toBeNull();
      });
    });

    it('stays open as the seat goes into the same room again, as on a logout here, and closes for another', async () => {
      const where = vi
        .spyOn(Network.instance, 'peerContext', 'get')
        .mockReturnValue({ isRoom: true, roomId: 'Ab3', roomName: '' } as PeerContext);
      vi.spyOn(Network.instance, 'isOpen', 'get').mockReturnValue(true);
      vi.spyOn(Network.instance, 'listAllRooms').mockResolvedValue([]);
      TestBed.inject(ObjectChangeService);
      const resolve = vi.spyOn(TestBed.inject(ModalService), 'resolve').mockImplementation(() => {});
      fixture.destroy();
      fixture = TestBed.createComponent(LobbyComponent);

      localDispatch('OPEN_NETWORK', { peerId: 'p' });
      await Promise.resolve();
      expect(resolve).not.toHaveBeenCalled();

      where.mockReturnValue({ isRoom: true, roomId: 'Xy9', roomName: '' } as PeerContext);
      localDispatch('OPEN_NETWORK', { peerId: 'p' });
      await Promise.resolve();
      expect(resolve).toHaveBeenCalled();
    });

    it('closes once the join it was opened during goes through', async () => {
      vi.spyOn(Network.instance, 'peerContext', 'get').mockReturnValue({
        isRoom: true,
        roomId: 'Ab3',
        roomName: '',
      } as PeerContext);
      const open = vi.spyOn(Network.instance, 'isOpen', 'get').mockReturnValue(false);
      TestBed.inject(ObjectChangeService);
      const resolve = vi.spyOn(TestBed.inject(ModalService), 'resolve').mockImplementation(() => {});
      fixture.destroy();
      fixture = TestBed.createComponent(LobbyComponent);

      open.mockReturnValue(true);
      localDispatch('OPEN_NETWORK', { peerId: 'p' });
      await Promise.resolve();

      expect(resolve).toHaveBeenCalled();
    });

    it('joins nothing when the seat came into a room while the password was asked for', async () => {
      const where = vi
        .spyOn(Network.instance, 'peerContext', 'get')
        .mockReturnValue({ isRoom: false, roomName: '' } as PeerContext);
      vi.spyOn(TestBed.inject(ModalService), 'open').mockImplementation(async () => {
        where.mockReturnValue({ isRoom: true, roomName: '' } as PeerContext);
        return 'pw';
      });
      const joinServerRoom = vi.spyOn(TestBed.inject(RoomJoinService), 'joinServerRoom').mockResolvedValue(false);

      await component.connectRoom({ alias: '', roomName: room.name, info: room, peerContexts: [] });

      expect(joinServerRoom).not.toHaveBeenCalled();
    });

    it('asks before taking a table with withheld parts into another room, and joins nothing on a no', async () => {
      markSeatWithheld(true, 'f'.repeat(32));
      const ask = vi.spyOn(TestBed.inject(ConfirmService), 'ask').mockResolvedValue(false);
      const joinServerRoom = vi.spyOn(TestBed.inject(RoomJoinService), 'joinServerRoom').mockResolvedValue(false);
      try {
        await component.connectRoom({ alias: '', roomName: room.name, info: room, peerContexts: [] });

        expect(ask).toHaveBeenCalledTimes(1);
        expect(joinServerRoom).not.toHaveBeenCalled();
      } finally {
        markLoadedWithheld(false, false);
      }
    });

    it('asks nothing on going back into the room the table was withheld in', async () => {
      markSeatWithheld(true, room.roomKey!);
      const ask = vi.spyOn(TestBed.inject(ConfirmService), 'ask').mockResolvedValue(false);
      vi.spyOn(TestBed.inject(ModalService), 'open').mockResolvedValue('pw');
      const joinServerRoom = vi.spyOn(TestBed.inject(RoomJoinService), 'joinServerRoom').mockResolvedValue(false);
      try {
        await component.connectRoom({ alias: '', roomName: room.name, info: room, peerContexts: [] });

        await vi.waitFor(() => expect(joinServerRoom).toHaveBeenCalledWith(room, 'pw'));
        expect(ask).not.toHaveBeenCalled();
      } finally {
        markLoadedWithheld(false, false);
      }
    });

    it('asks for the password for the server to check, and joins through the server', async () => {
      const openModal = vi.spyOn(TestBed.inject(ModalService), 'open').mockResolvedValue('pw');
      const joinServerRoom = vi.spyOn(TestBed.inject(RoomJoinService), 'joinServerRoom').mockResolvedValue(false);

      await component.connectRoom({ alias: '', roomName: room.name, info: room, peerContexts: [] });

      await vi.waitFor(() => expect(joinServerRoom).toHaveBeenCalledWith(room, 'pw'));
      expect(openModal.mock.calls[0][1]).toMatchObject({ checkedByServer: true });
    });

    it('keeps no password for reconnecting to a room without a key, one kept from another dropped', async () => {
      PeerCursor.myCursor.reConnectPass = 'other-room';
      vi.spyOn(TestBed.inject(RoomJoinService), 'joinServerRoom').mockResolvedValue(false);
      const open = { ...room, hasPassword: false } as IRoomInfo;

      await component.connectRoom({ alias: '', roomName: open.name, info: open, peerContexts: [] });

      expect(PeerCursor.myCursor.reConnectPass).toBe('');
    });

    it('joins nothing when the password dialogue is dismissed', async () => {
      vi.spyOn(TestBed.inject(ModalService), 'open').mockResolvedValue(null);
      const joinServerRoom = vi.spyOn(TestBed.inject(RoomJoinService), 'joinServerRoom');

      await component.connectRoom({ alias: '', roomName: room.name, info: room, peerContexts: [] });

      expect(joinServerRoom).not.toHaveBeenCalled();
    });

    it('says so when no room server is configured', async () => {
      vi.spyOn(Network.instance, 'listAllRooms').mockRejectedValue(new ServerRoomApiError(0, 'no-backend'));

      await component.reload();

      expect(component.help()).toContain('backend.url');
    });

    it('says the room server’s operator blocked this connection, rather than that the list failed', async () => {
      vi.spyOn(Network.instance, 'listAllRooms').mockRejectedValue(new ServerRoomApiError(403, 'banned'));

      await component.reload();

      expect(component.help()).toBe('部屋のサーバーの運営者が、この回線を止めています');
      expect(component.helpContact()).toBeNull();
    });

    it('keeps the operator’s contact the ban came with, and lets it go on the next look', async () => {
      const listed = vi.spyOn(Network.instance, 'listAllRooms');
      listed.mockRejectedValueOnce(new ServerRoomApiError(403, 'banned', 'https://example.com/contact'));
      await component.reload();
      expect(component.helpContact()).toBe('https://example.com/contact');

      listed.mockResolvedValueOnce([]);
      await component.reload();

      expect(component.helpContact()).toBeNull();
    });
  });

  describe('restore status polling', () => {
    const restoring: IRoomInfo = {
      id: 'new',
      name: 'Restored room',
      hasPassword: false,
      memberCount: 0,
      peers: [],
      owned: true,
      restoreStatus: 'restoring',
      filterByPassword: () => [],
    };

    function watchRooms(transport: Network['transport'] = 'server') {
      vi.spyOn(Network.instance, 'transport', 'get').mockReturnValue(transport);
      const isOpen = vi.spyOn(Network.instance, 'isOpen', 'get').mockReturnValue(false);
      fixture.destroy();
      fixture = TestBed.createComponent(LobbyComponent);
      component = fixture.componentInstance;
      isOpen.mockReturnValue(true);
      return vi.spyOn(Network.instance, 'listAllRooms').mockResolvedValue([restoring]);
    }

    beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
    afterEach(() => {
      if (!fixture.componentRef.hostView.destroyed) fixture.destroy();
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    it.each([undefined, 'failed'] as const)(
      'refreshes every three seconds until the restore status becomes %s',
      async (restoreStatus) => {
        const list = watchRooms();
        await component.reload();

        await vi.advanceTimersByTimeAsync(2999);
        expect(list).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(1);
        expect(list).toHaveBeenCalledTimes(2);

        list.mockResolvedValue([{ ...restoring, restoreStatus }]);
        await vi.advanceTimersByTimeAsync(3000);
        expect(list).toHaveBeenCalledTimes(3);
        expect(component.rooms()[0].info.restoreStatus).toBe(restoreStatus);

        await vi.advanceTimersByTimeAsync(9000);
        expect(list).toHaveBeenCalledTimes(3);
      }
    );

    it('does not stack polls when overlapping reloads finish out of order', async () => {
      const list = watchRooms();
      await component.reload();
      await vi.advanceTimersByTimeAsync(1000);

      let finish!: (rooms: IRoomInfo[]) => void;
      list.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
      const older = component.reload();
      await component.reload();
      await vi.advanceTimersByTimeAsync(1000);
      finish([]);
      await older;
      expect(component.rooms()[0].info.restoreStatus).toBe('restoring');

      await vi.advanceTimersByTimeAsync(1999);
      expect(list).toHaveBeenCalledTimes(3);
      await vi.advanceTimersByTimeAsync(1);
      expect(list).toHaveBeenCalledTimes(4);
      await vi.advanceTimersByTimeAsync(1000);
      expect(list).toHaveBeenCalledTimes(4);
    });

    it('cancels the next poll when the lobby is destroyed', async () => {
      const list = watchRooms();
      await component.reload();

      fixture.destroy();
      await vi.advanceTimersByTimeAsync(9000);
      expect(list).toHaveBeenCalledOnce();
    });

    it('does not resume polling when a request finishes after destroy', async () => {
      const list = watchRooms();
      await component.reload();
      let finish!: (rooms: IRoomInfo[]) => void;
      list.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
      await vi.advanceTimersByTimeAsync(3000);
      expect(list).toHaveBeenCalledTimes(2);

      fixture.destroy();
      finish([restoring]);
      await vi.advanceTimersByTimeAsync(9000);
      expect(list).toHaveBeenCalledTimes(2);
    });

    it('does not poll on the peer-to-peer transport', async () => {
      const list = watchRooms('skyway');
      await component.reload();

      await vi.advanceTimersByTimeAsync(9000);
      expect(list).toHaveBeenCalledOnce();
    });
  });

  describe('deleting a room from the list', () => {
    const roomOf = (id: string, deletable: boolean): IRoomInfo => ({
      id,
      name: `卓${id}`,
      hasPassword: false,
      peers: [],
      memberCount: 0,
      roomKey: id.padEnd(32, '0'),
      deletable,
      filterByPassword: () => [],
    });
    const deleteButtons = () =>
      Array.from(
        (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('[data-testid="lobby-delete-room"]')
      );
    const notice = () =>
      (fixture.nativeElement as HTMLElement)
        .querySelector('[data-testid="lobby-deletion-notice"]')
        ?.textContent?.trim();
    let listAllRooms: ReturnType<typeof vi.spyOn>;

    beforeEach(async () => {
      vi.spyOn(Network.instance, 'transport', 'get').mockReturnValue('server');
      listAllRooms = vi
        .spyOn(Network.instance, 'listAllRooms')
        .mockResolvedValue([roomOf('aaa', true), roomOf('bbb', false)]);
      await component.reload();
      fixture.detectChanges();
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('offers to delete only the rooms the reader is a GM of', () => {
      expect(deleteButtons()).toHaveLength(1);
    });

    it('deletes the room, lists the rooms again and says so', async () => {
      const t = TestBed.inject(TRANSLATE_FN);
      const remove = vi.spyOn(TestBed.inject(RoomDeletionService), 'delete').mockResolvedValue('deleted');

      deleteButtons()[0].click();
      await vi.waitFor(() => expect(component.isDeleting()).toBe(false));
      fixture.detectChanges();

      expect(remove).toHaveBeenCalledWith({ roomKey: 'aaa'.padEnd(32, '0'), name: '卓aaa', id: 'aaa' });
      expect(listAllRooms).toHaveBeenCalledTimes(2);
      expect(notice()).toBe(t('feature.lobby.deleteRoom.deleted'));
    });

    it('says why a room could not be deleted, and leaves the list as it was', async () => {
      const t = TestBed.inject(TRANSLATE_FN);
      vi.spyOn(TestBed.inject(RoomDeletionService), 'delete').mockResolvedValue('not-game-master');

      await component.deleteRoom(component.rooms()[0]);
      fixture.detectChanges();

      expect(listAllRooms).toHaveBeenCalledTimes(1);
      expect(notice()).toBe(t('feature.lobby.deleteRoom.notGameMaster'));
    });

    it('says nothing when the reader thinks better of it', async () => {
      vi.spyOn(TestBed.inject(RoomDeletionService), 'delete').mockResolvedValue('cancelled');

      await component.deleteRoom(component.rooms()[0]);
      fixture.detectChanges();

      expect(notice()).toBeUndefined();
      expect(listAllRooms).toHaveBeenCalledTimes(1);
    });
  });

  describe('creating a room on a room server', () => {
    const createButton = () =>
      (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[data-testid="lobby-create-room"]');

    beforeEach(() => {
      vi.spyOn(Network.instance, 'transport', 'get').mockReturnValue('server');
      vi.spyOn(Network.instance, 'listAllRooms').mockResolvedValue([]);
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('sends somebody not logged in to log in rather than to the dialog', async () => {
      const auth = TestBed.inject(ServerAuthService);
      const startLogin = vi.spyOn(auth, 'startLogin').mockResolvedValue();
      const openModal = vi.spyOn(TestBed.inject(ModalService), 'open');
      fixture = TestBed.createComponent(LobbyComponent);
      fixture.detectChanges();

      createButton()!.click();

      expect(startLogin).toHaveBeenCalled();
      expect(openModal).not.toHaveBeenCalled();
    });

    it('offers no room to create on a server without a login', () => {
      const auth = TestBed.inject(ServerAuthService);
      vi.spyOn(auth, 'offersLogin').mockReturnValue(false);
      fixture = TestBed.createComponent(LobbyComponent);
      fixture.detectChanges();

      expect(createButton()).toBeNull();
    });
  });
});
