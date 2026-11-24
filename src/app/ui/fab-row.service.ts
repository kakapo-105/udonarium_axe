import { Injectable, signal } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class FabRowService {
  private toolbar: HTMLElement | null = null;
  readonly toolbarWidth = signal(0);
  readonly toolbarBottom = signal(0);

  measureToolbar(element: HTMLElement, width: number): void {
    this.toolbar = element;
    this.toolbarWidth.set(width);
    this.toolbarBottom.set(element.offsetTop + element.offsetHeight);
  }

  releaseToolbar(element: HTMLElement): void {
    if (this.toolbar !== element) return;
    this.toolbar = null;
    this.toolbarWidth.set(0);
    this.toolbarBottom.set(0);
  }

  /** The space used by the horizontal drawer in screen coordinates. */
  readonly bounds = signal<{ left: number; right: number; top: number; bottom: number } | null>(null, {
    equal: (a, b) =>
      a === b || (!!a && !!b && a.left === b.left && a.right === b.right && a.top === b.top && a.bottom === b.bottom),
  });
}
