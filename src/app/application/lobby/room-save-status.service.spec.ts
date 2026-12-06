import { TestBed } from '@angular/core/testing';
import { RoomSaveStatusService } from '@axe/application/lobby/room-save-status.service';
import { roomStorageUpdated$ } from '@axe/core/network/connection';
import { Network } from '@axe/core/network/network';
import { PeerContext } from '@axe/core/network/peer-context';
import { RoomStorageStatus } from '@axe/core/network/server/server-protocol';
import { Transport } from '@axe/core/network/transport';
import { AssetHttpStore } from '@axe/core/storage/asset-http-store';
import { AudioStorage } from '@axe/core/storage/audio-storage';
import { ImageStorage } from '@axe/core/storage/image-storage';
import { ModelStorage } from '@axe/core/storage/model-storage';
import { AssetUploadFailure, assetUploadsUpdated$ } from '@axe/core/storage/shared-asset-storage';

describe('RoomSaveStatusService', () => {
  let service: RoomSaveStatusService;
  let storage: RoomStorageStatus | null;
  let transport: Transport;
  let connected: boolean;
  let unsent: boolean;
  let roomKey: string | null;
  let pending: boolean;
  let failed: { identifier: string; name: string; reason: AssetUploadFailure }[];
  const retryFailedUpload = vi.fn();
  const sendStatus = (state: RoomStorageStatus['state'], savedAt: number | null): void => {
    storage = { state, savedAt };
    roomStorageUpdated$.emit();
  };

  beforeEach(() => {
    storage = null;
    transport = 'server';
    connected = true;
    unsent = false;
    roomKey = 'test-room';
    pending = false;
    failed = [];
    retryFailedUpload.mockClear();
    const network = Network.instance;
    vi.spyOn(network, 'transport', 'get').mockImplementation(() => transport);
    vi.spyOn(network, 'isOpen', 'get').mockReturnValue(true);
    vi.spyOn(network, 'peerContext', 'get').mockReturnValue({ isRoom: true } as PeerContext);
    vi.spyOn(network, 'roomKey', 'get').mockImplementation(() => roomKey);
    vi.spyOn(network, 'roomStorageConnected', 'get').mockImplementation(() => connected);
    vi.spyOn(network, 'roomStorage', 'get').mockImplementation(() => storage);
    vi.spyOn(network, 'hasUnsentRoomChanges', 'get').mockImplementation(() => unsent);
    vi.spyOn(network, 'serverRole', 'get').mockReturnValue('pl');
    TestBed.configureTestingModule({
      providers: [
        {
          provide: ImageStorage,
          useValue: {
            get failedUploads() {
              return failed;
            },
            get hasUploadsPending() {
              return pending;
            },
            retryFailedUpload,
          },
        },
        { provide: AudioStorage, useValue: { failedUploads: [], hasUploadsPending: false } },
        { provide: ModelStorage, useValue: { failedUploads: [], hasUploadsPending: false } },
        { provide: AssetHttpStore, useValue: { isEnabled: true } },
      ],
    });
    service = TestBed.inject(RoomSaveStatusService);
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.restoreAllMocks();
  });

  it('requires a confirmed flush and never treats a disconnected room as saved', () => {
    expect(service.state()).toBe('unknown');
    sendStatus('saved', null);
    expect(service.state()).toBe('unknown');
    sendStatus('pending', null);
    expect(service.state()).toBe('pending');
    sendStatus('saved', 1000);
    expect(service.state()).toBe('saved');
    expect(service.savedAt()).toBe(1000);

    connected = false;
    roomStorageUpdated$.emit();
    expect(service.state()).toBe('offline');
    unsent = true;
    roomStorageUpdated$.emit();
    expect(service.state()).toBe('pending');
    transport = 'skyway';
    roomStorageUpdated$.emit();
    expect(service.state()).toBe('hidden');
  });

  it.each([false, true])('keeps a failure until saved and acknowledged (acknowledged first: %s)', (seenFirst) => {
    sendStatus('failed', null);
    expect(service.state()).toBe('failed');
    if (seenFirst) service.acknowledgeTableFailure();
    sendStatus('pending', null);
    expect(service.state()).toBe('failed');
    sendStatus('saved', 1000);
    if (!seenFirst) {
      expect(service.state()).toBe('failed');
      service.acknowledgeTableFailure();
    }
    expect(service.state()).toBe('saved');
  });

  it('resets a failure when the room changes and captures a new failure even during the same render', () => {
    sendStatus('failed', null);
    sendStatus('saved', 2000);
    expect(service.state()).toBe('failed');
    roomKey = null;
    roomStorageUpdated$.emit();
    expect(service.state()).toBe('hidden');
    roomKey = 'test-room';
    sendStatus('saved', 2000);
    expect(service.state()).toBe('failed');
    roomKey = 'different-room';
    sendStatus('saved', null);
    expect(service.state()).toBe('unknown');
  });

  it('reports uploads in flight and failures ahead of a saved table and dispatches retry', () => {
    sendStatus('saved', 1000);
    pending = true;
    assetUploadsUpdated$.emit();
    expect(service.state()).toBe('pending');
    failed = [{ identifier: 'image-1', name: 'Forest', reason: 'full' }];
    assetUploadsUpdated$.emit();
    expect(service.state()).toBe('failed');
    expect(service.failedUploads()).toEqual([expect.objectContaining({ name: 'Forest', reason: 'full' })]);
    service.retryUpload(0, 'image-1');
    expect(retryFailedUpload).toHaveBeenCalledWith('image-1');
    connected = false;
    roomStorageUpdated$.emit();
    service.retryUpload(0, 'image-1');
    expect(retryFailedUpload).toHaveBeenCalledTimes(1);
  });
});
