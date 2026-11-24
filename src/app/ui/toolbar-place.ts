import { afterRenderEffect, computed, DestroyRef, ElementRef, inject, Signal, signal } from '@angular/core';
import { PanelDockService } from '@axe/application/ui/panel-dock.service';
import { observeSize } from '@axe/core/util/observe-size';
import { MIN_TOOLBAR_SPACE } from '@axe/ui/fab-drawer';
import { FabRowService } from '@axe/ui/fab-row.service';

export function placeToolbar(ref: Signal<ElementRef<HTMLElement> | undefined>) {
  const dock = inject(PanelDockService);
  const dragged = signal(false);
  const row = inject(FabRowService);
  let element: HTMLElement | undefined;
  let fallback: { left: string; top: string } | undefined;
  let saved: typeof fallback;
  inject(DestroyRef).onDestroy(() => {
    if (element) row.releaseToolbar(element);
  });
  const moved = (el: HTMLElement) => fallback && (el.style.left !== fallback.left || el.style.top !== fallback.top);

  afterRenderEffect((onCleanup) => {
    const next = ref()?.nativeElement;
    const insets = dock.insets();
    const menu = row.bounds();
    if (next !== element) {
      if (element) {
        row.releaseToolbar(element);
        if (dragged() || moved(element)) saved = { left: element.style.left, top: element.style.top };
      }
      element = next;
      fallback = undefined;
      if (next && saved) Object.assign(next.style, saved);
    }
    if (!next) return;

    const place = () => {
      const workspaceWidth = Math.max(0, window.innerWidth - insets.left - insets.right - 16);
      next.style.maxWidth = workspaceWidth + 'px';
      if (saved || dragged() || moved(next)) {
        row.releaseToolbar(next);
        return;
      }
      const naturalWidth = next.offsetWidth;
      const minLeft = insets.left + 8;
      const right = minLeft + workspaceWidth;
      let left = minLeft + (workspaceWidth - naturalWidth) / 2;
      let top = 12;
      if (menu && menu.top < 68) {
        const beside = menu.right + 8;
        if (right - beside >= Math.min(MIN_TOOLBAR_SPACE, naturalWidth)) {
          next.style.maxWidth = right - beside + 'px';
          left = beside;
        } else {
          left = right - naturalWidth;
          top = menu.bottom + 8;
        }
      }
      fallback = { left: left + 'px', top: top + 'px' };
      Object.assign(next.style, fallback);
      row.measureToolbar(next, naturalWidth);
    };
    place();
    const stop = observeSize(next, place);
    window.addEventListener('resize', place);
    onCleanup(() => {
      stop();
      window.removeEventListener('resize', place);
    });
  });
  return {
    dragged: dragged.asReadonly(),
    underPanels: computed(() => row.bounds() !== null && !dragged()),
    rememberDrag: () => dragged.set(true),
  };
}
