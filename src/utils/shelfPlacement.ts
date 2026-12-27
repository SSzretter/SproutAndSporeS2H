import { EquipmentItem, Item, Position3D, Room, Tent } from '../types/sim';
import { isRackedPlant } from './growRacks';
import { getShelfSurfacesFt, isStorageShelf, SHELF_THICKNESS_FT } from './shelves';
import {
  getItemPlacementIssue, getTentCorner, getTentPlacementIssue, PendingPlacement, placeItemInFreeSpace, snapItemPlacement, snapTentPlacement
} from './spatial';

/**
 * Putting items and tents on wire shelves (shelves.ts), and keeping them there when the unit moves or changes.
 * Positions are in the container's feet: the room, or the tent the shelf stands in. Tents only go on room shelves.
 */

const REST_EPS = 0.06;
const FIT_EPS = 0.05;
const AIM_ABOVE_TOP_FT = 1; // aiming just over the top shelf means "on top", which is above eye level
const round2 = (v: number) => Math.round(v * 100) / 100;

/** A tent or item by its footprint centre, so both can be handled alike. */
type Thing = { kind: 'tent'; tent: Tent } | { kind: 'item'; item: Item };
interface Ray { origin: [number, number, number]; dir: [number, number, number] } // x, y (floor), z (up)

const thingId = (t: Thing) => (t.kind === 'tent' ? t.tent.id : t.item.id);
const thingName = (t: Thing) => (t.kind === 'tent' ? t.tent.name : t.item.name);
const thingDims = (t: Thing) => (t.kind === 'tent' ? t.tent.dimensions : t.item.dimensions);
const isLight = (t: Thing) => t.kind === 'item' && t.item.category === 'equipment' && t.item.type === 'grow_light';

function thingCentre(t: Thing, room: Room): Position3D | null {
  if (t.kind === 'item') return t.item.position ? { ...t.item.position, z: t.item.position.z || 0 } : null;
  const c = getTentCorner(room, t.tent);
  return { x: c.x + t.tent.dimensions.length / 2, y: c.y + t.tent.dimensions.width / 2, z: c.z };
}

/** From a footprint centre to the position the thing saves (a tent's is its back-left corner). */
function toSaved(t: Thing, c: Position3D): Position3D {
  if (t.kind === 'item') return c;
  return { x: round2(c.x - t.tent.dimensions.length / 2), y: round2(c.y - t.tent.dimensions.width / 2), z: c.z };
}

/** Whether something can stand on a shelf at all. */
export function canGoOnShelf(t: Thing): boolean {
  if (t.kind === 'tent') return true;
  const { item } = t;
  if (item.category === 'plant') return !isRackedPlant(item);
  if (item.category === 'mushroom') return true;
  return item.category === 'equipment' && item.type !== 'storage_shelf' && item.type !== 'hvac_register' && !item.attachedToId;
}

const shelvesIn = (room: Room, tent?: Tent): EquipmentItem[] =>
  (tent ? tent.items : room.items).filter((i): i is EquipmentItem => isStorageShelf(i) && !!i.position);

export const hasShelves = (room: Room, tent?: Tent): boolean => shelvesIn(room, tent).length > 0;

const overShelf = (shelf: EquipmentItem, x: number, y: number) =>
  Math.abs(x - shelf.position!.x) <= shelf.dimensions.length / 2 + FIT_EPS && Math.abs(y - shelf.position!.y) <= shelf.dimensions.width / 2 + FIT_EPS;

/** Base height for something on a level. Grow lights hang under the shelf above instead of standing. */
function baseHeight(t: Thing, surfaces: number[], level: number): number {
  return round2(isLight(t) && level < surfaces.length - 1
    ? surfaces[level + 1] - SHELF_THICKNESS_FT - thingDims(t).height
    : surfaces[level]);
}

/** Which level of the shelf a thing is on, or -1. */
function levelOf(t: Thing, centre: Position3D, shelf: EquipmentItem): number {
  if (!canGoOnShelf(t) || !overShelf(shelf, centre.x, centre.y)) return -1;
  const surfaces = getShelfSurfacesFt(shelf);
  return surfaces.findIndex((s, i) => Math.abs(centre.z - s) < REST_EPS || Math.abs(centre.z - baseHeight(t, surfaces, i)) < REST_EPS);
}

export interface ShelfContent { id: string; name: string; kind: 'tent' | 'item'; level: number; heightFt: number }

function thingsIn(room: Room, tent?: Tent): Thing[] {
  const items: Thing[] = (tent ? tent.items : room.items).map(item => ({ kind: 'item', item }));
  return tent ? items : [...items, ...room.tents.map((t): Thing => ({ kind: 'tent', tent: t }))];
}

/** Everything on a shelf unit, bottom level first. */
export function getShelfContents(shelf: EquipmentItem, room: Room, tent?: Tent): ShelfContent[] {
  if (!shelf.position) return [];
  return thingsIn(room, tent)
    .flatMap(t => {
      const c = thingCentre(t, room);
      const level = c ? levelOf(t, c, shelf) : -1;
      return level < 0 ? [] : [{ id: thingId(t), name: thingName(t), kind: t.kind, level, heightFt: thingDims(t).height }];
    })
    .sort((a, b) => a.level - b.level);
}

/** The shelf and level something is on, or null. */
export function getShelfUnder(t: Thing, room: Room, tent?: Tent): { shelf: EquipmentItem; level: number } | null {
  const c = thingCentre(t, room);
  if (!c) return null;
  for (const shelf of shelvesIn(room, tent)) {
    const level = levelOf(t, c, shelf);
    if (level >= 0) return { shelf, level };
  }
  return null;
}

/** Clear height above a level: up to the next shelf, or the ceiling over the top one. */
function clearanceFt(surfaces: number[], level: number, ceilingFt: number): number {
  return level < surfaces.length - 1 ? surfaces[level + 1] - SHELF_THICKNESS_FT - surfaces[level] : ceilingFt - surfaces[level];
}

/** Where a thing goes on a level when aimed at (x, y), and what's wrong with that, if anything. */
function spotOnShelf(t: Thing, shelf: EquipmentItem, level: number, x: number, y: number, room: Room, tent: Tent | undefined, step: number): { pos: Position3D; issue: string | null } {
  const d = thingDims(t);
  const surfaces = getShelfSurfacesFt(shelf);
  const axis = (v: number, size: number, mid: number, shelfSize: number) => {
    const room = Math.max(0, (shelfSize - size) / 2);
    return round2(mid + Math.max(-room, Math.min(room, step > 0 ? Math.round((v - mid) / step) * step : v - mid)));
  };
  const pos = toSaved(t, {
    x: axis(x, d.length, shelf.position!.x, shelf.dimensions.length),
    y: axis(y, d.width, shelf.position!.y, shelf.dimensions.width),
    z: baseHeight(t, surfaces, level)
  });
  const { length: L, width: W } = shelf.dimensions;
  const clear = clearanceFt(surfaces, level, (tent ?? room).dimensions.height);
  let issue: string | null = null;
  if (d.length > L + FIT_EPS || d.width > W + FIT_EPS) {
    issue = t.kind === 'tent' && d.width <= L + FIT_EPS && d.length <= W + FIT_EPS ? 'Turn the tent to fit this shelf' : 'Too big for this shelf';
  } else if (d.height > clear + 0.02) {
    issue = `Too tall: ${Math.round(clear * 12)}″ clear above this shelf`;
  } else {
    issue = t.kind === 'tent'
      ? getTentPlacementIssue(room, d, pos, t.tent.id)
      : getItemPlacementIssue(t.item, pos, room, tent);
  }
  return { pos, issue };
}

/** Shelf level a pointer ray lands on: the first shelf surface it meets, else the bay it looks through. */
function pickLevel(ray: Ray, shelves: EquipmentItem[]): { shelf: EquipmentItem; level: number; x: number; y: number } | null {
  let best: { t: number; shelf: EquipmentItem; level: number; x: number; y: number } | null = null;
  for (const shelf of shelves) {
    const surfaces = getShelfSurfacesFt(shelf);
    const p = shelf.position!;
    const h = [shelf.dimensions.length / 2, shelf.dimensions.width / 2];
    const lo = [p.x - h[0], p.y - h[1], 0];
    const hi = [p.x + h[0], p.y + h[1], surfaces[surfaces.length - 1] + AIM_ABOVE_TOP_FT];
    let t0 = 0;
    let t1 = Infinity;
    for (let i = 0; i < 3; i++) {
      const d = Math.abs(ray.dir[i]) < 1e-9 ? 1e-9 : ray.dir[i];
      const a = (lo[i] - ray.origin[i]) / d;
      const b = (hi[i] - ray.origin[i]) / d;
      t0 = Math.max(t0, Math.min(a, b));
      t1 = Math.min(t1, Math.max(a, b));
    }
    if (t1 <= t0 || (best && best.t <= t0)) continue;
    const at = (t: number) => ray.origin.map((o, i) => o + ray.dir[i] * t);
    let t = (t0 + t1) / 2;
    let level = -1;
    if (ray.dir[2] < 0) {
      // Going down, the highest surface inside the span is met first
      for (let i = surfaces.length - 1; i >= 0 && level < 0; i--) {
        const hit = (surfaces[i] - ray.origin[2]) / ray.dir[2];
        if (hit >= t0 - 1e-6 && hit <= t1 + 1e-6) { level = i; t = hit; }
      }
    }
    if (level < 0) {
      const z = at(t)[2];
      for (let i = 0; i < surfaces.length; i++) if (surfaces[i] <= z) level = i;
    }
    if (level < 0) continue;
    const [x, y] = at(t);
    best = { t: t0, shelf, level, x, y };
  }
  return best;
}

/**
 * Where something being placed or dragged goes for a pointer ray (container feet): onto the shelf it points at,
 * else the floor at `floor`. `step` is the snap in feet (0 = free).
 */
export function resolveAim(t: Thing, ray: Ray | null, floor: { x: number; y: number }, room: Room, tent?: Tent, step = 0.25): { pos: Position3D; issue: string | null; level: number } {
  if (ray && canGoOnShelf(t)) {
    const hit = pickLevel(ray, shelvesIn(room, tent));
    if (hit) return { ...spotOnShelf(t, hit.shelf, hit.level, hit.x, hit.y, room, tent, step), level: hit.level };
  }
  if (t.kind === 'tent') {
    const pos = snapTentPlacement(room, t.tent.dimensions, floor.x, floor.y);
    return { pos, issue: getTentPlacementIssue(room, t.tent.dimensions, pos, t.tent.id), level: -1 };
  }
  const pos = snapItemPlacement(t.item, (tent ?? room).dimensions, floor.x, floor.y);
  return { pos, issue: getItemPlacementIssue(t.item, pos, room, tent), level: -1 };
}

export const placementThing = (p: PendingPlacement): Thing => (p.kind === 'tent' ? { kind: 'tent', tent: p.tent } : { kind: 'item', item: p.item });

/** The next level up or down that a thing fits on, straight above or below. Null when no shelf is there. */
export function stepShelfLevel(t: Thing, dir: 1 | -1, room: Room, tent?: Tent): { pos: Position3D | null } | null {
  const c = thingCentre(t, room);
  const under = c && canGoOnShelf(t) ? getShelfUnder(t, room, tent) : null;
  if (!c || !under) return null;
  const last = getShelfSurfacesFt(under.shelf).length - 1;
  for (let level = under.level + dir; level >= 0 && level <= last; level += dir) {
    const spot = spotOnShelf(t, under.shelf, level, c.x, c.y, room, tent, 0);
    if (!spot.issue) return { pos: spot.pos };
  }
  return { pos: null };
}

/** A free spot on a level nearest its middle, or why there is none. */
export function findShelfSpot(t: Thing, shelf: EquipmentItem, level: number, room: Room, tent?: Tent): { pos: Position3D | null; issue: string | null } {
  const { x: cx, y: cy } = shelf.position!;
  const offsets = (size: number) => {
    const out = [0];
    for (let v = 0.25; v <= size / 2; v += 0.25) out.push(v, -v);
    return out;
  };
  let issue: string | null = null;
  let best: { pos: Position3D; dist: number } | null = null;
  for (const dx of offsets(shelf.dimensions.length)) {
    for (const dy of offsets(shelf.dimensions.width)) {
      const dist = Math.hypot(dx, dy);
      if (best && best.dist <= dist) continue;
      const spot = spotOnShelf(t, shelf, level, cx + dx, cy + dy, room, tent, 0);
      if (!spot.issue) best = { pos: spot.pos, dist };
      else issue ??= spot.issue;
    }
  }
  return best ? { pos: best.pos, issue: null } : { pos: null, issue: issue ?? 'No free space' };
}

export function getShelfChoices(t: Thing, room: Room, tent?: Tent): Array<{ shelf: EquipmentItem; level: number; label: string }> {
  if (!canGoOnShelf(t)) return [];
  return shelvesIn(room, tent).flatMap(shelf => {
    const n = getShelfSurfacesFt(shelf).length;
    return Array.from({ length: n }, (_, level) => ({ shelf, level, label: `${shelf.name}: ${describeLevel(level, n)}` }));
  });
}

export function describeLevel(level: number, count: number): string {
  return level === 0 ? 'bottom shelf' : level === count - 1 ? 'top shelf' : `shelf ${level + 1}`;
}

/** Where a level ends up when the number of shelves changes: the top stays the top. Null when it's gone. */
function mapLevel(level: number, before: number, after: number): number | null {
  if (level === before - 1) return after - 1;
  return level < after - 1 ? level : null;
}

/** Why a shelf unit's shelves or posts can't change like this with what's on it, or null when they can. */
export function getShelfChangeIssue(before: EquipmentItem, after: EquipmentItem, room: Room, tent?: Tent): string | null {
  const from = getShelfSurfacesFt(before);
  const to = getShelfSurfacesFt(after);
  for (const c of getShelfContents(before, room, tent)) {
    const level = mapLevel(c.level, from.length, to.length);
    if (level === null) return `Move ${c.name} off that shelf first`;
    if (c.heightFt > clearanceFt(to, level, (tent ?? room).dimensions.height) + 0.02) return `${c.name} would no longer fit`;
  }
  return null;
}

/** First free floor spot for a tent, nearest where it was. */
function setTentDown(tent: Tent, room: Room): Position3D {
  const d = tent.dimensions;
  const from = getTentCorner(room, tent);
  const onItem = (x: number, y: number) => room.items.some(i =>
    i.position && i.category !== 'person' && i.category !== 'pet' && i.category !== 'prop' && (i.position.z || 0) < d.height &&
    Math.abs(i.position.x - x - d.length / 2) < (d.length + i.dimensions.length) / 2 &&
    Math.abs(i.position.y - y - d.width / 2) < (d.width + i.dimensions.width) / 2);
  let best: { pos: Position3D; dist: number } = { pos: { ...from, z: 0 }, dist: Infinity };
  for (let x = 0; x <= room.dimensions.length - d.length + 1e-6; x += 0.5) {
    for (let y = 0; y <= room.dimensions.width - d.width + 1e-6; y += 0.5) {
      const dist = Math.hypot(x - from.x, y - from.y);
      if (dist < best.dist && !onItem(x, y) && !getTentPlacementIssue(room, d, { x, y, z: 0 }, tent.id)) best = { pos: { x, y, z: 0 }, dist };
    }
  }
  return best.pos;
}

/** A free floor spot for something coming off a shelf, nearest where it was. */
export function getFloorSpot(t: Thing, room: Room, tent?: Tent): Position3D {
  if (t.kind === 'tent') return setTentDown(t.tent, room);
  return placeItemInFreeSpace({ ...t.item, position: { x: 1, y: 1, ...t.item.position, z: 0 } } as Item, room, tent).position!;
}

/**
 * Keeps things on their shelves after an edit: they follow a unit that moved or whose shelves changed height, and
 * go to the floor when it was removed. `prev` is the room before the edit.
 */
export function carryShelfContents(prev: Room, next: Room): Room {
  let out = next;
  for (const prevTent of [undefined, ...prev.tents]) {
    for (const before of shelvesIn(prev, prevTent)) {
      const host = prevTent ? next.tents.find(t => t.id === prevTent.id) : undefined;
      if (prevTent && !host) continue;
      const after = (host ? host.items : next.items).find(i => i.id === before.id) as EquipmentItem | undefined;
      if (after === before) continue;
      const contents = getShelfContents(before, prev, prevTent);
      if (contents.length === 0) continue;
      const surfaces = after?.position ? getShelfSurfacesFt(after) : null;
      const count = getShelfSurfacesFt(before).length;
      const setPosition = (id: string, kind: 'tent' | 'item', position: Position3D) => {
        out = kind === 'tent' ? { ...out, tents: out.tents.map(t => (t.id === id ? { ...t, position } : t)) }
          : prevTent ? { ...out, tents: out.tents.map(t => (t.id === prevTent.id ? { ...t, items: t.items.map(i => (i.id === id ? { ...i, position } as Item : i)) } : t)) }
          : { ...out, items: out.items.map(i => (i.id === id ? { ...i, position } as Item : i)) };
      };
      for (const c of contents) {
        const outTent = prevTent ? out.tents.find(t => t.id === prevTent.id) : undefined;
        const t = thingsIn(out, outTent).find(x => x.kind === c.kind && thingId(x) === c.id);
        if (!t) continue;
        const saved = t.kind === 'tent' ? getTentCorner(prev, t.tent) : t.item.position!;
        const level = surfaces ? mapLevel(c.level, count, surfaces.length) : null;
        if (surfaces && level !== null) {
          setPosition(c.id, c.kind, {
            x: round2(saved.x + after!.position!.x - before.position!.x),
            y: round2(saved.y + after!.position!.y - before.position!.y),
            z: baseHeight(t, surfaces, level)
          });
        } else {
          setPosition(c.id, c.kind, getFloorSpot(t, out, outTent));
        }
      }
    }
  }
  return out;
}
