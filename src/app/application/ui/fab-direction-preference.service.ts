import { Injectable, signal } from '@angular/core';
import { readLocal, writeLocal } from '@axe/core/storage/local-preference';
import { STORAGE_KEYS } from '@axe/core/storage/storage-keys';

@Injectable({ providedIn: 'root' })
export class FabDirectionPreferenceService {
  private readonly value = signal(readLocal(STORAGE_KEYS.fabDirection) !== 'vertical');
  readonly horizontal = this.value.asReadonly();

  toggle(): void {
    this.value.update((horizontal) => !horizontal);
    writeLocal(STORAGE_KEYS.fabDirection, this.horizontal() ? 'horizontal' : 'vertical');
  }
}
