import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { RoomSaveStatusService } from '@axe/application/lobby/room-save-status.service';
import { RoomSaveIndicatorComponent } from '@axe/features/lobby/room-save-indicator/room-save-indicator.component';
import { provideTranslocoTesting } from '@axe/testing/transloco-testing';

describe('RoomSaveIndicatorComponent', () => {
  let fixture: ComponentFixture<RoomSaveIndicatorComponent>;
  const state = signal('hidden');
  const canRetryUploads = signal(true);
  const acknowledgeTableFailure = vi.fn();
  const retryUpload = vi.fn();
  const element = (id: string) =>
    (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(`[data-testid="room-save-${id}"]`);

  beforeEach(async () => {
    state.set('hidden');
    canRetryUploads.set(true);
    acknowledgeTableFailure.mockClear();
    retryUpload.mockClear();
    await TestBed.configureTestingModule({
      imports: [RoomSaveIndicatorComponent],
      providers: [
        ...provideTranslocoTesting(),
        {
          provide: RoomSaveStatusService,
          useValue: {
            state,
            canRetryUploads,
            tableFailed: signal(true),
            canAcknowledge: signal(true),
            savedAt: signal(new Date(2026, 0, 1, 9, 7).getTime()),
            failedUploads: signal([{ key: '0:abc', store: 0, identifier: 'abc', name: 'Forest.png', reason: 'full' }]),
            acknowledgeTableFailure,
            retryUpload,
          },
        },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(RoomSaveIndicatorComponent);
  });

  afterEach(() => TestBed.resetTestingModule());

  it('is hidden out of the room and shows pending, saved time and disconnection', () => {
    fixture.detectChanges();
    expect(element('indicator')).toBeNull();
    state.set('pending');
    fixture.detectChanges();
    expect(element('indicator')?.textContent).toContain('保存中…');
    state.set('saved');
    fixture.detectChanges();
    expect(element('indicator')?.textContent).toContain('保存済み 09:07');
    state.set('offline');
    fixture.detectChanges();
    expect(element('indicator')?.textContent).toContain('未接続');
  });

  it('shows the table warning and failed filename and handles acknowledgement and retry', () => {
    state.set('failed');
    fixture.detectChanges();
    expect(element('details')).toBeNull();
    element('failed')?.click();
    fixture.detectChanges();
    expect(element('table-failure')?.textContent).toContain('卓の変更');
    expect(element('upload-failure')?.textContent).toContain('Forest.png');
    expect(acknowledgeTableFailure).not.toHaveBeenCalled();

    element('acknowledge')?.click();
    expect(acknowledgeTableFailure).toHaveBeenCalledOnce();
    canRetryUploads.set(false);
    fixture.detectChanges();
    expect((element('retry') as HTMLButtonElement).disabled).toBe(true);
    canRetryUploads.set(true);
    fixture.detectChanges();
    element('retry')?.click();
    expect(retryUpload).toHaveBeenCalledWith(0, 'abc');
  });
});
