import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, linkedSignal } from '@angular/core';
import { RoomSaveStatusService } from '@axe/application/lobby/room-save-status.service';
import { TranslocoModule } from '@jsverse/transloco';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'room-save-indicator',
  templateUrl: './room-save-indicator.component.html',
  imports: [DatePipe, TranslocoModule],
})
export class RoomSaveIndicatorComponent {
  protected readonly save = inject(RoomSaveStatusService);
  protected readonly detailsOpen = linkedSignal({ source: this.save.state, computation: () => false });

  protected toggleDetails(): void {
    this.detailsOpen.update((open) => !open);
  }

  protected acknowledge(): void {
    this.save.acknowledgeTableFailure();
  }

  protected retry(store: number, identifier: string): void {
    this.save.retryUpload(store, identifier);
  }
}
