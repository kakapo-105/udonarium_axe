import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';
import { roomStorageUpdated$ } from '@axe/core/network/connection';
import { Network } from '@axe/core/network/network';
import { RoomStorageStatus } from '@axe/core/network/server/server-protocol';
import { AssetHttpStore } from '@axe/core/storage/asset-http-store';
import { AudioStorage } from '@axe/core/storage/audio-storage';
import { ImageStorage } from '@axe/core/storage/image-storage';
import { ModelStorage } from '@axe/core/storage/model-storage';
import { assetUploadsUpdated$ } from '@axe/core/storage/shared-asset-storage';

type SaveState = 'hidden' | 'failed' | 'pending' | 'saved' | 'offline' | 'unknown';

@Injectable({ providedIn: 'root' })
export class RoomSaveStatusService {
  private readonly network = Network.instance;
  private readonly assetStore = inject(AssetHttpStore);
  private readonly stores = [inject(ImageStorage), inject(AudioStorage), inject(ModelStorage)];
  private readonly networkState = signal(this.readNetwork());
  private readonly uploadsVersion = signal(0);
  private readonly failure = signal<{ seen: boolean; recovered: boolean } | null>(null);
  private failureRoomKey: string | null = null;

  readonly tableFailed = computed(() => this.failure() !== null);
  readonly canAcknowledge = computed(() => this.failure()?.seen === false);
  readonly savedAt = computed(() => this.networkState().storage?.savedAt ?? null);
  readonly canRetryUploads = computed(() => {
    const { connected, role } = this.networkState();
    return connected && (role === 'gm' || role === 'pl');
  });
  readonly failedUploads = computed(() => {
    this.uploadsVersion();
    return this.stores.flatMap((store, index) =>
      store.failedUploads.map((file) => ({ ...file, store: index, key: `${index}:${file.identifier}` }))
    );
  });

  readonly state = computed<SaveState>(() => {
    const { roomKey, storage, connected, unsent } = this.networkState();
    if (!roomKey) return 'hidden';
    if (this.tableFailed() || this.failedUploads().length) return 'failed';
    if (unsent || this.stores.some((store) => store.hasUploadsPending)) return 'pending';
    if (!connected) return 'offline';
    if (storage?.state === 'pending') return 'pending';
    return storage?.state === 'saved' && storage.savedAt !== null ? 'saved' : 'unknown';
  });

  constructor() {
    const destroyRef = inject(DestroyRef);
    roomStorageUpdated$.subscribe(() => this.refreshNetwork(), destroyRef);
    assetUploadsUpdated$.subscribe(() => this.uploadsVersion.update((version) => version + 1), destroyRef);
    const initial = this.networkState();
    this.failureRoomKey = initial.roomKey;
    if (initial.roomKey && initial.connected) this.takeStorage(initial.storage);
  }

  acknowledgeTableFailure(): void {
    this.failure.update((failure) => (!failure || failure.recovered ? null : { ...failure, seen: true }));
  }

  retryUpload(index: number, identifier: string): void {
    if (this.canRetryUploads() && this.assetStore.isEnabled) this.stores[index]?.retryFailedUpload(identifier);
  }

  private readNetwork() {
    const network = this.network;
    return {
      roomKey: network.transport === 'server' && network.isOpen && network.peerContext.isRoom ? network.roomKey : null,
      connected: network.roomStorageConnected,
      role: network.serverRole,
      unsent: network.hasUnsentRoomChanges,
      storage: network.roomStorage,
    };
  }

  private refreshNetwork(): void {
    const before = this.networkState();
    const current = this.readNetwork();
    this.networkState.set(current);
    if (current.roomKey && current.roomKey !== this.failureRoomKey) {
      this.failureRoomKey = current.roomKey;
      this.failure.set(null);
    }
    if (before.roomKey !== current.roomKey) this.uploadsVersion.update((version) => version + 1);
    if (
      current.roomKey &&
      current.connected &&
      (before.storage !== current.storage || !before.connected || before.roomKey !== current.roomKey)
    ) {
      this.takeStorage(current.storage);
    }
  }

  private takeStorage(storage: RoomStorageStatus | null): void {
    if (storage?.state === 'failed') this.failure.set({ seen: false, recovered: false });
    if (storage?.state === 'saved' && storage.savedAt !== null) {
      this.failure.update((failure) => (!failure || failure.seen ? null : { ...failure, recovered: true }));
    }
  }
}
