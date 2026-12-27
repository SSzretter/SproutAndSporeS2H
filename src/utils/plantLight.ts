import { Item, Room, Tent } from '../types/sim';
import { hasSeedTrays } from './growRacks';
import { getLampWatts, isOutdoorLightProp, isPropInsideRoom, PROP_CATALOG } from './outdoorProps';
import { isLightScheduledOn } from './roomThermal';
import { getTentCorner } from './spatial';

/**
 * Light reaching the plants that stand in a room or garden (outside any tent): the sun where there is one, plus
 * every lamp with a clear line to the plant. Tents, interior walls (doorways count as shut) and a house's outside
 * walls block it. Plants inside a tent get only that tent's own lights, which physics.ts works out from its area.
 */

/** Below this a plant treats it as night: ordinary lamps at ceiling height stay under it, lowered ones don't. */
export const PLANT_DAY_PPFD = 15;

const GROW_LIGHT_UMOL_PER_J = 2.1; // same as the tent model in physics.ts
const LAMP_UMOL_PER_J = 1.6; // household and yard LEDs
const FT_TO_M = 0.3048;

type Vec3 = [number, number, number]; // x, y (floor), z (up), feet

interface LightSource {
  id: string;
  name: string;
  pos: Vec3;
  /** Direction a flat or aimed fixture faces; null shines all round. */
  dir: Vec3 | null;
  areaM2: number;
  ppfAt: (hour: number) => number; // µmol/s
}

export interface PlantLight {
  /** µmol/m²/s at the canopy right now. */
  ppfd: number;
  /** Hours a day it is bright enough to count as daytime. */
  photoperiodHours: number;
  /** Lamps reaching it now, strongest first. */
  lamps: Array<{ id: string; name: string; ppfd: number }>;
}

function getSource(item: Item): LightSource | null {
  if (!item.position) return null;
  const { x, y, z } = item.position;
  const { length, width, height } = item.dimensions;
  if (item.category === 'equipment' && item.type === 'grow_light') {
    return {
      id: item.id, name: item.name, pos: [x, y, z || 0], dir: [0, 0, -1], areaM2: length * width * FT_TO_M ** 2,
      ppfAt: hour => item.powerOn && isLightScheduledOn(hour, item.schedule)
        ? (item.powerWatts || 100) * ((item.setting || 100) / 100) * GROW_LIGHT_UMOL_PER_J : 0
    };
  }
  if (!isOutdoorLightProp(item)) return null;
  const s = item.scale ?? 1;
  const yaw = ((item.rotationDeg || 0) * Math.PI) / 180;
  const onCeiling = PROP_CATALOG[item.propType].mountStyle === 'ceiling';
  const base = { id: item.id, name: item.name, areaM2: 0.02, ppfAt: (hour: number) => getLampWatts(item, hour) * LAMP_UMOL_PER_J };
  // Ceiling fixtures scale about their top, so a bigger one hangs lower
  if (onCeiling) return { ...base, pos: [x, y, z + height * (1 - s)], dir: [0, 0, -1], areaM2: length * width * s * s * FT_TO_M ** 2 };
  if (item.propType === 'floodlight') {
    const tilt = Math.hypot(11, 8); // aimed as in OutdoorLightPoolRig
    return { ...base, pos: [x + Math.sin(yaw) * 0.85 * s, y + Math.cos(yaw) * 0.85 * s, z], dir: [(Math.sin(yaw) * 11) / tilt, (Math.cos(yaw) * 11) / tilt, -8 / tilt] };
  }
  if (item.propType === 'wall_sconce') return { ...base, pos: [x + Math.sin(yaw) * 0.9 * s, y + Math.cos(yaw) * 0.9 * s, z], dir: null };
  return { ...base, pos: [x, y, z + 8.6 * s], dir: null }; // lamp post lantern
}

/** Whether two floor segments cross. */
function segmentsCross(a: Vec3, b: Vec3, x1: number, y1: number, x2: number, y2: number): boolean {
  const side = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) => (qx - px) * (ry - py) - (qy - py) * (rx - px);
  return side(x1, y1, x2, y2, a[0], a[1]) * side(x1, y1, x2, y2, b[0], b[1]) <= 0
    && side(a[0], a[1], b[0], b[1], x1, y1) * side(a[0], a[1], b[0], b[1], x2, y2) <= 0;
}

/** Whether the line from a to b passes through a tent. */
function hitsTent(a: Vec3, b: Vec3, tent: Tent, room: Room): boolean {
  const c = getTentCorner(room, tent);
  const lo = [c.x, c.y, c.z];
  const hi = [c.x + tent.dimensions.length, c.y + tent.dimensions.width, c.z + tent.dimensions.height];
  let t0 = 0;
  let t1 = 1;
  for (let i = 0; i < 3; i++) {
    const d = b[i] - a[i];
    if (Math.abs(d) < 1e-9) {
      if (a[i] <= lo[i] || a[i] >= hi[i]) return false;
      continue;
    }
    const u = (lo[i] - a[i]) / d;
    const v = (hi[i] - a[i]) / d;
    t0 = Math.max(t0, Math.min(u, v));
    t1 = Math.min(t1, Math.max(u, v));
  }
  return t1 - t0 > 1e-6;
}

function isBlocked(a: Vec3, b: Vec3, room: Room): boolean {
  return (room.interiorWalls || []).some(w => segmentsCross(a, b, w.x1, w.y1, w.x2, w.y2))
    || room.tents.some(t => hitsTent(a, b, t, room));
}

/** Share of a source's output landing per m² at a point (inverse square, softened by the fixture's size). */
function spreadAt(source: LightSource, to: Vec3): number {
  const v = to.map((n, i) => (n - source.pos[i]) * FT_TO_M);
  const d2 = Math.max(1e-6, v[0] ** 2 + v[1] ** 2 + v[2] ** 2);
  const d = Math.sqrt(d2);
  // Leaves point every way, so light from the side still counts for some of its strength
  const received = 0.3 + 0.7 * Math.abs(v[2] / d);
  if (!source.dir) return received / (4 * Math.PI * (d2 + source.areaM2));
  const facing = Math.max(0, (v[0] * source.dir[0] + v[1] * source.dir[1] + v[2] * source.dir[2]) / d);
  return (facing * received) / (Math.PI * d2 + source.areaM2);
}

/** Lamps standing in the room that can light it (yard lamps can't light the inside of a house). */
function roomSources(room: Room): LightSource[] {
  const enclosed = !room.environmentType || room.environmentType === 'indoor';
  return room.items
    .filter(i => !(enclosed && i.category === 'prop') || isPropInsideRoom(i, room))
    .map(getSource)
    .filter((s): s is LightSource => s !== null);
}

/**
 * Light at anything standing in the room itself, for the given moment. Pass `sunPpfd` when the room's stored
 * climate isn't current (mid-tick). Plants in a rack share the light at its top shelf.
 */
export function createRoomPlantLight(room: Room, simTime: number, sunPpfd?: number): (item: Item) => PlantLight {
  const date = new Date(simTime);
  const now = date.getHours() + date.getMinutes() / 60;
  const outdoor = room.environmentType === 'outdoor_garden' || room.environmentType === 'greenhouse';
  const sun = outdoor ? sunPpfd ?? room.climate.lightPPFD ?? 0 : 0;
  const sources = roomSources(room);
  const cache = new Map<string, PlantLight>();

  return item => {
    const host = item.category === 'plant' && item.rackSlot
      ? room.items.find(i => i.id === item.rackSlot!.rackId && hasSeedTrays(i)) ?? item
      : item;
    const cached = cache.get(host.id);
    if (cached) return cached;
    const pos = host.position ?? { x: room.dimensions.length / 2, y: room.dimensions.width / 2, z: 0 };
    const canopy: Vec3 = [pos.x, pos.y, (pos.z || 0) + host.dimensions.height];
    const reaching = sources
      .map(source => ({ source, spread: isBlocked(source.pos, canopy, room) ? 0 : spreadAt(source, canopy) }))
      .filter(r => r.spread > 0);

    let photoperiodHours = 0;
    for (let h = 0; h < 24; h++) {
      const sunUp = outdoor && h >= 5 && h < 19; // the 14 h of natural daylight crops are given
      if (sunUp || reaching.reduce((sum, r) => sum + r.source.ppfAt(h) * r.spread, 0) >= PLANT_DAY_PPFD) photoperiodHours++;
    }
    const lamps = reaching
      .map(({ source, spread }) => ({ id: source.id, name: source.name, ppfd: source.ppfAt(now) * spread }))
      .filter(l => l.ppfd >= 0.5)
      .sort((a, b) => b.ppfd - a.ppfd);
    const light: PlantLight = {
      ppfd: Math.round(sun + lamps.reduce((sum, l) => sum + l.ppfd, 0)),
      photoperiodHours,
      lamps
    };
    cache.set(host.id, light);
    return light;
  };
}

/** Average light over a floor area from the lamps among `items` (grow lights and room lights, not those in tents). */
export function getAverageLampPpfd(items: Item[], areaSqFt: number, hour: number): number {
  const ppf = items.reduce((sum, i) => sum + (getSource(i)?.ppfAt(hour) ?? 0), 0);
  return Math.min(1800, Math.round(ppf / Math.max(0.5, areaSqFt * FT_TO_M ** 2)));
}
