import { inject, Injector, Provider } from '@angular/core';
import { SWITCH_PRESSER, SwitchPresser } from '@axe/application/automation/automation-screen';
import { MAP_GENERATOR, MapGenerator } from '@axe/application/automation/map-generator';

/**
 * What automation is handed from the layers above it: the map generator panel's way of building a
 * map, and the board's way of pressing a switch. The map generator draws with the map editor, so it
 * is loaded the first time a map is asked for rather than with the app.
 */
export const AUTOMATION_PROVIDERS: Provider[] = [
  {
    provide: MAP_GENERATOR,
    useFactory: (): MapGenerator => {
      const injector = inject(Injector);
      return async (request) => {
        const { MapRequestGenerator } = await import('@axe/application/automation/map-request-generator.service');
        return injector.get(MapRequestGenerator).generate(request);
      };
    },
  },
  {
    provide: SWITCH_PRESSER,
    useFactory: (): SwitchPresser => {
      const injector = inject(Injector);
      return async (x, y) => {
        const { SwitchPressService } = await import('@axe/features/tabletop/board-switch/switch-press.service');
        return (await injector.get(SwitchPressService).pressGroundAt(x, y))?.outcome ?? null;
      };
    },
  },
];
