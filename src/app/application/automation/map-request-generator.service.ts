import { inject, Injectable } from '@angular/core';
import { MapBuilt, MapRequest } from '@axe/application/automation/map-generator';
import { TRANSLATE_FN } from '@axe/application/i18n/translate.token';
import { MapGenerationService } from '@axe/application/tabletop/map-generation/map-generation.service';
import {
  DEFAULT_MAP_SETTINGS,
  type DungeonPlan,
  mapPlanOf,
  type MapSettings,
} from '@axe/application/tabletop/map-generation/map-settings';
import { DUNGEON_ATMOSPHERE_IDS, DungeonAtmosphereId } from '@axe/domain/tabletop/dungeon/dungeon-atmosphere';
import {
  clampFieldDensity,
  clampFieldSize,
  FIELD_ATMOSPHERE_IDS,
  FieldAtmosphereId,
} from '@axe/domain/tabletop/field/field-atmosphere';
import { MAP_MAX_TERRAINS } from '@axe/domain/tabletop/map-blocks';

/**
 * Builds a table for a map asked for over automation, through the generator panel's own
 * `MapGenerationService`, and says where its rooms, its way in and its traps lie.
 *
 * A map asked for here is built as the panel builds one left at its defaults: the atmosphere picks
 * the materials, the passages, the doors and the way in.
 */
@Injectable({ providedIn: 'root' })
export class MapRequestGenerator {
  private readonly maps = inject(MapGenerationService);
  private readonly t = inject(TRANSLATE_FN);

  /**
   * Builds the table for the map asked for, with the master's notes on it and, for a dungeon, where
   * each room is. Fails for an atmosphere there is none of, or a map with more on it than a table
   * can hold.
   */
  async generate(request: MapRequest): Promise<MapBuilt> {
    const settings = settingsOf(request);
    const plan = mapPlanOf(settings);
    if (plan.blocks.blocks.length > MAP_MAX_TERRAINS)
      throw new RangeError(`The map would stand ${plan.blocks.blocks.length} blocks, more than a table holds.`);
    const built = await this.maps.build(settings, {
      name: this.maps.nameOf(settings, request.name),
      fogEnabled: request.fog,
      musterParty: '',
      lightMotion: '',
    });
    if (!built) throw new RangeError('The map would stand more blocks than a table holds.');
    if (request.flat !== undefined) built.table.recommendView(request.flat);
    const answer = {
      table: built.table,
      summary: built.summary,
      width: plan.layout.width,
      height: plan.layout.height,
    };
    if (settings.kind === 'field') return { ...answer, entrance: null, rooms: [], traps: [] };
    const dungeon = plan as DungeonPlan;
    const roles = dungeon.atmosphere.roleNames
      ? `feature.tabletop.dungeonGenerator.roleIn.${dungeon.atmosphere.roleNames}`
      : 'feature.tabletop.dungeonGenerator.role';
    return {
      ...answer,
      entrance: { ...dungeon.layout.entrance },
      rooms: dungeon.layout.rooms.map((room) => ({
        number: room.index + 1,
        role: this.t(`${roles}.${room.role}`),
        x: room.x,
        y: room.y,
        w: room.w,
        h: room.h,
      })),
      traps: (dungeon.layout.traps ?? []).map((trap) => ({
        x: trap.x,
        y: trap.y,
        kind: this.t(`feature.tabletop.dungeonGenerator.trap.${trap.kind}`),
      })),
    };
  }
}

/** The panel's settings for a map asked for: its defaults, with what the request names. */
function settingsOf(request: MapRequest): MapSettings {
  const base = {
    ...DEFAULT_MAP_SETTINGS,
    seed: request.seed,
    wall: request.wall ?? null,
    floor: request.floor ?? null,
    wallHeight: request.wallHeight ?? null,
  };
  if (request.kind === 'field') {
    if (!(FIELD_ATMOSPHERE_IDS as readonly string[]).includes(request.atmosphere))
      throw new RangeError(`No field atmosphere ${request.atmosphere}; use one of ${FIELD_ATMOSPHERE_IDS.join(', ')}.`);
    return {
      ...base,
      kind: 'field',
      fieldAtmosphere: request.atmosphere as FieldAtmosphereId,
      fieldSize: clampFieldSize(request.size ?? DEFAULT_MAP_SETTINGS.fieldSize),
      fieldDensity: clampFieldDensity(request.density ?? DEFAULT_MAP_SETTINGS.fieldDensity),
    };
  }
  if (!(DUNGEON_ATMOSPHERE_IDS as readonly string[]).includes(request.atmosphere))
    throw new RangeError(
      `No dungeon atmosphere ${request.atmosphere}; use one of ${DUNGEON_ATMOSPHERE_IDS.join(', ')}.`
    );
  return {
    ...base,
    kind: 'dungeon',
    atmosphere: request.atmosphere as DungeonAtmosphereId,
    roomCount: request.roomCount ?? DEFAULT_MAP_SETTINGS.roomCount,
    trapCount: request.trapCount ?? 0,
  };
}
