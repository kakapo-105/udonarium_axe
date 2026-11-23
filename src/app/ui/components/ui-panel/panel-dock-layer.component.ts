import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TRANSLATE_FN } from '@axe/application/i18n/translate.token';
import { PanelDockService } from '@axe/application/ui/panel-dock.service';
import { DOCK_GRIP, DOCK_SIDES, DockSide } from '@axe/application/ui/panel-dock-helpers';

interface GripDrag {
  readonly grip: HTMLElement;
  readonly pointer: number;
  readonly side: DockSide;
  readonly index: number | null;
  at: number;
  readonly width: number;
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'panel-dock-layer',
  templateUrl: './panel-dock-layer.component.html',
})
export class PanelDockLayerComponent {
  protected readonly dock = inject(PanelDockService);
  protected readonly t = inject(TRANSLATE_FN);
  protected readonly sides = DOCK_SIDES;
  protected readonly gripSize = DOCK_GRIP;
  private drag: GripDrag | null = null;

  protected grab(event: PointerEvent, side: DockSide, index: number | null): void {
    if (event.button !== 0 || this.drag?.grip.hasPointerCapture(this.drag.pointer)) return;
    const grip = event.currentTarget as HTMLElement;
    grip.setPointerCapture(event.pointerId);
    this.drag = {
      grip,
      pointer: event.pointerId,
      side,
      index,
      at: index === null ? event.clientX : event.clientY,
      width: this.dock.columns()[side].width,
    };
  }

  protected dragGrip(event: PointerEvent): void {
    const drag = this.drag;
    if (drag?.pointer !== event.pointerId || drag.grip !== event.currentTarget) return;
    if (drag.index === null) {
      const delta = (event.clientX - drag.at) * (drag.side === 'left' ? 1 : -1);
      this.dock.resizeWidth(drag.side, drag.width + delta);
    } else {
      this.dock.resizeSplit(drag.side, drag.index, event.clientY - drag.at);
      drag.at = event.clientY;
    }
  }

  protected release(event: PointerEvent): void {
    if (this.drag?.pointer === event.pointerId) this.drag = null;
  }

  protected resizeByKey(event: KeyboardEvent, side: DockSide, index: number | null): void {
    const keys = index === null ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    const delta = event.key === keys[0] ? -16 : 16;
    if (index !== null) this.dock.resizeSplit(side, index, delta);
    else this.dock.resizeWidth(side, this.dock.columns()[side].width + delta * (side === 'left' ? 1 : -1));
  }
}
