import { Dimensions, EquipmentItem, Item, Position3D, Room, Tent } from '../types/sim';
import { getSeedTrayDimensions, isPlanter, isRackedPlant, isSeedTray } from './planters';
import { fitsInside, getShelfLabel, getShelfSurfacesFt, getTrayGrid, isStorageShelf, mapLevel, SHELF_THICKNESS_FT } from './shelves';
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

/** Its lowest shelf lies on the floor, so that shelf is the floor there. */
const isFloorShelf = (shelf: EquipmentItem) => getShelfSurfacesFt(shelf)[0] <= 0.13;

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
 * else the floor at `floor`. `step` is the snap in feet (0 = free). `floorOnly` ignores shelves in the way: straight
 * to the floor or tent bottom, or a shelf lying on it.
 */
export function resolveAim(t: Thing, ray: Ray | null, floor: { x: number; y: number }, room: Room, tent?: Tent, step = 0.25, floorOnly = false): { pos: Position3D; issue: string | null; level: number } {
  if (ray && !floorOnly && canGoOnShelf(t)) {
    const hit = pickLevel(ray, shelvesIn(room, tent));
    if (hit) return { ...spotOnShelf(t, hit.shelf, hit.level, hit.x, hit.y, room, tent, step), level: hit.level };
  }
  if (t.kind === 'tent') {
    const pos = snapTentPlacement(room, t.tent.dimensions, floor.x, floor.y);
    return { pos, issue: getTentPlacementIssue(room, t.tent.dimensions, pos, t.tent.id), level: -1 };
  }
  const pos = snapItemPlacement(t.item, (tent ?? room).dimensions, floor.x, floor.y);
  const low = floorOnly && pos.z < 0.05 && canGoOnShelf(t) ? shelvesIn(room, tent).find(s => isFloorShelf(s) && overShelf(s, pos.x, pos.y)) : undefined;
  if (low) {
    const spot = spotOnShelf(t, low, 0, pos.x, pos.y, room, tent, step);
    if (!spot.issue) return { ...spot, level: 0 };
  }
  return { pos, issue: getItemPlacementIssue(t.item, pos, room, tent), level: -1 };
}

export const placementThing = (p: PendingPlacement): Thing => (p.kind === 'tent' ? { kind: 'tent', tent: p.tent } : { kind: 'item', item: p.item });

/** The next level up or down that a thing fits on, the floor under a raised unit included. Null when no shelf is there. */
export function stepShelfLevel(t: Thing, dir: 1 | -1, room: Room, tent?: Tent): { pos: Position3D | null } | null {
  const c = thingCentre(t, room);
  if (!c || !canGoOnShelf(t)) return null;
  const over = t.kind === 'item' && c.z < 0.05 ? shelvesIn(room, tent).find(s => !isFloorShelf(s) && overShelf(s, c.x, c.y)) : undefined;
  const under = getShelfUnder(t, room, tent) ?? (over && { shelf: over, level: -1 });
  if (!under) return null;
  const last = getShelfSurfacesFt(under.shelf).length - 1;
  for (let level = under.level + dir; level >= 0 && level <= last; level += dir) {
    const spot = spotOnShelf(t, under.shelf, level, c.x, c.y, room, tent, 0);
    if (!spot.issue) return { pos: spot.pos };
  }
  if (dir < 0 && under.level >= 0 && t.kind === 'item' && !isFloorShelf(under.shelf)) {
    const pos = { ...c, z: 0 };
    if (!getItemPlacementIssue(t.item, pos, room, tent)) return { pos };
  }
  return { pos: null };
}

/** Centres of the places a row and column grid of same-sized things has on a surface, from its back-left corner. */
function packedSpots(d: Dimensions, surface: Dimensions, cx: number, cy: number): Array<[number, number]> {
  const cols = Math.floor((surface.length + FIT_EPS) / d.length);
  const rows = Math.floor((surface.width + FIT_EPS) / d.width);
  return Array.from({ length: cols * rows }, (_, i) => [cx + ((i % cols) + 0.5 - cols / 2) * d.length, cy + (Math.floor(i / cols) + 0.5 - rows / 2) * d.width]);
}

/** A free spot on a level: packed side by side for planters, else nearest the middle. Or why there is none. */
export function findShelfSpot(t: Thing, shelf: EquipmentItem, level: number, room: Room, tent?: Tent): { pos: Position3D | null; issue: string | null } {
  if (t.kind === 'item' && isPlanter(t.item)) {
    for (const [x, y] of packedSpots(t.item.dimensions, shelf.dimensions, shelf.position!.x, shelf.position!.y)) {
      const spot = spotOnShelf(t, shelf, level, x, y, room, tent, 0);
      if (!spot.issue) return spot;
    }
  }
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

/** A free spot on the floor or the bottom of a tent, under raised shelves too, or null when it's full. */
export function findFloorSpot(item: Item, room: Room, tent?: Tent): Position3D | null {
  const free = (pos: Position3D) => !getItemPlacementIssue(item, pos, room, tent);
  if (tent) {
    const { length: L, width: W } = tent.dimensions;
    const d = item.dimensions;
    const t: Thing = { kind: 'item', item };
    for (const shelf of canGoOnShelf(t) ? shelvesIn(room, tent).filter(isFloorShelf) : []) {
      const { pos } = findShelfSpot(t, shelf, 0, room, tent);
      if (pos) return pos;
    }
    if (isPlanter(item)) {
      const packed = packedSpots(d, tent.dimensions, L / 2, W / 2).map(([x, y]) => ({ x: round2(x), y: round2(y), z: 0 })).find(free);
      if (packed) return packed;
    }
    const axis = (size: number, max: number) => {
      if (size >= max) return [max / 2];
      const out = [max - size / 2];
      for (let v = size / 2; v < max - size / 2; v += 0.25) out.push(v);
      return out;
    };
    const from = item.position ?? { x: L / 2, y: W / 2 };
    const spots = axis(d.length, L).flatMap(x => axis(d.width, W).map(y => ({ x: round2(x), y: round2(y), z: 0 })));
    return spots.sort((a, b) => Math.hypot(a.x - from.x, a.y - from.y) - Math.hypot(b.x - from.x, b.y - from.y)).find(free) ?? null;
  }
  const spot = placeItemInFreeSpace({ ...item, position: { x: 1, y: 1, ...item.position, z: 0 } } as Item, room).position!;
  return free(spot) ? spot : null;
}

/**
 * Finds room for `count` copies of a new planter, on a shelf level or (without one) the floor, a tent's floor-level
 * shelf included. Returns the ones that fit, placed; trays are turned the way most of them fit.
 */
export function placePlanters(item: EquipmentItem, count: number, room: Room, tent?: Tent, on?: { shelfId: string; level: number } | null): EquipmentItem[] {
  const shelf = on ? shelvesIn(room, tent).find(s => s.id === on.shelfId)
    : tent ? shelvesIn(room, tent).find(isFloorShelf) : undefined;
  const level = on?.level ?? 0;
  const surface = (shelf ?? tent)?.dimensions;
  const base = isSeedTray(item) && surface ? { ...item, dimensions: getSeedTrayDimensions(item, !getTrayGrid(surface).sideBySide) } : item;
  const placed: EquipmentItem[] = [];
  const withPlaced = () => tent ? { room, tent: { ...tent, items: [...tent.items, ...placed] } } : { room: { ...room, items: [...room.items, ...placed] }, tent: undefined };
  for (let n = 0; n < count; n++) {
    const now = withPlaced();
    const next: EquipmentItem = { ...base, id: count > 1 ? `${item.id}-${n + 1}` : item.id };
    const position = on
      ? shelf ? findShelfSpot({ kind: 'item', item: next }, shelf, level, now.room, now.tent).pos : null
      : findFloorSpot(next, now.room, now.tent);
    if (!position) break;
    placed.push({ ...next, position });
  }
  return placed;
}

export function getShelfChoices(t: Thing, room: Room, tent?: Tent): Array<{ shelf: EquipmentItem; level: number; label: string }> {
  if (!canGoOnShelf(t)) return [];
  return shelvesIn(room, tent).flatMap(shelf => {
    const n = getShelfSurfacesFt(shelf).length;
    return Array.from({ length: n }, (_, level) => ({ shelf, level, label: `${shelf.name}: ${describeLevel(level, n)}` }));
  });
}

export function describeLevel(level: number, count: number): string {
  const label = getShelfLabel(level, count);
  return label[0].toLowerCase() + label.slice(1);
}

const grew = (a: Dimensions, b: Dimensions) => b.length > a.length + 0.01 || b.width > a.width + 0.01 || b.height > a.height + 0.01;

/** Why a shelf unit can't change like this with where it is and what's on it, or null when it can. */
export function getShelfChangeIssue(before: EquipmentItem, after: EquipmentItem, room: Room, tent?: Tent): string | null {
  const container = (tent ?? room).dimensions;
  if (grew(before.dimensions, after.dimensions) && !fitsInside(after.dimensions, container)) return `Too big for ${tent ? 'this tent' : 'this room'}`;
  const to = getShelfSurfacesFt(after);
  const smaller = after.dimensions.length < before.dimensions.length - 0.01 || after.dimensions.width < before.dimensions.width - 0.01;
  for (const c of getShelfContents(before, room, tent)) {
    if (smaller) return `Move ${c.name} off it first`;
    const level = mapLevel(c.level, before, after);
    if (level === null) return `Move ${c.name} off that shelf first`;
    if (c.heightFt > clearanceFt(to, level, container.height) + 0.02) return `${c.name} would no longer fit`;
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
  const free = findFloorSpot(t.item, room, tent);
  if (free) return free;
  return placeItemInFreeSpace({ ...t.item, position: { x: 1, y: 1, ...t.item.position, z: 0 } } as Item, room, tent).position!;
}

/**
 * Keeps things on their shelves after an edit: they follow a unit that moved or whose shelves changed, and go to the
 * floor when it was removed. Things already standing where a unit has a shelf on the floor end up on that shelf.
 * `prev` is the room before the edit.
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
        const level = after?.position ? mapLevel(c.level, before, after) : null;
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
  return settleOnFloorShelves(prev, out);
}

/** Lifts things standing on the floor onto the floor-level shelf of a unit that was just put there or changed. */
function settleOnFloorShelves(prev: Room, room: Room): Room {
  let out = room;
  for (const tent of [undefined, ...room.tents]) {
    const before = tent ? prev.tents.find(t => t.id === tent.id)?.items ?? [] : prev.items;
    for (const shelf of shelvesIn(room, tent)) {
      const surface = getShelfSurfacesFt(shelf)[0];
      if (surface > 0.13 || before.includes(shelf)) continue;
      const lifted = new Set(thingsIn(out, tent && out.tents.find(t => t.id === tent.id)).flatMap(t => {
        const c = thingCentre(t, out);
        const d = thingDims(t);
        const fits = d.length <= shelf.dimensions.length + FIT_EPS && d.width <= shelf.dimensions.width + FIT_EPS;
        return c && c.z < 0.05 && fits && canGoOnShelf(t) && !isLight(t) && overShelf(shelf, c.x, c.y) ? [thingId(t)] : [];
      }));
      if (lifted.size === 0) continue;
      const lift = <T extends Item | Tent>(x: T): T => (lifted.has(x.id) && x.position ? { ...x, position: { ...x.position, z: surface } } : x);
      out = tent
        ? { ...out, tents: out.tents.map(t => (t.id === tent.id ? { ...t, items: t.items.map(lift) } : t)) }
        : { ...out, items: out.items.map(lift), tents: out.tents.map(lift) };
    }
  }
  return out;
}
