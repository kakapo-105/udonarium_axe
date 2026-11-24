import { TestBed } from '@angular/core/testing';
import { FabDirectionPreferenceService } from '@axe/application/ui/fab-direction-preference.service';
import { STORAGE_KEYS } from '@axe/core/storage/storage-keys';

describe('FabDirectionPreferenceService', () => {
  afterEach(() => localStorage.removeItem(STORAGE_KEYS.fabDirection));

  it('defaults to horizontal and restores the chosen direction from local storage', () => {
    const preference = TestBed.inject(FabDirectionPreferenceService);
    expect(preference.horizontal()).toBe(true);
    preference.toggle();
    expect(preference.horizontal()).toBe(false);
    TestBed.resetTestingModule();

    const restored = TestBed.inject(FabDirectionPreferenceService);
    expect(restored.horizontal()).toBe(false);
    restored.toggle();
    expect(localStorage.getItem(STORAGE_KEYS.fabDirection)).toBe('horizontal');
  });
});
