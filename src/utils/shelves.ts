import { Dimensions, EquipmentItem, Item, RackTier, TrayInsertType } from '../types/sim';

/**
 * Wire shelf units, freestanding or inside a tent: a footprint, posts of any height (`dimensions.height`) and one or
 * more shelves at `shelfHeightsIn`. On casters the lowest shelf clears the wheels; without them it can sit right on
 * the floor. Any shelf can hold seed trays (`rackTiers`, one entry per shelf; see growRacks.ts).
 *
 * Other things on a shelf carry no link to it: they're on it when their base is at a shelf's height within its
 * footprint (shelfPlacement.ts).
 */

const IN = 1 / 12;
const round2 = (v: number) => Math.round(v * 100) / 100;

const CASTER_BOTTOM_IN = 6;
const FLOOR_BOTTOM_IN = 1;
export const SHELF_THICKNESS_FT = 0.1;
export const SHELF_MIN_GAP_IN = 4;
export const POST_MIN_IN = 12;
export const POST_MAX_IN = 96;

// Seed tray outer size (the common 10" × 20" format), here because it decides how many fit on a shelf
export const TRAY_LONG_FT = 21.5 * IN;
export const TRAY_SHORT_FT = 10.75 * IN;

export interface ShelfPreset {
  lengthIn: number;
  widthIn: number;
  heightIn: number;
  shelves: number;
}

export const SHELF_PRESETS: ShelfPreset[] = [
  { lengthIn: 36, widthIn: 24, heightIn: 72, shelves: 4 },
  { lengthIn: 48, widthIn: 24, heightIn: 72, shelves: 4 },
  { lengthIn: 36, widthIn: 24, heightIn: 38.5, shelves: 2 }
];

type ShelfShape = Pick<EquipmentItem, 'dimensions' | 'shelfHeightsIn' | 'shelfCasters'>;

export function isStorageShelf(item: Item): item is EquipmentItem {
  return item.category === 'equipment' && item.type === 'storage_shelf';
}

export const getPostHeightIn = (shelf: Pick<ShelfShape, 'dimensions'>): number => Math.round(shelf.dimensions.height * 120) / 10;

/** Lowest a shelf can sit (in). */
export const getLowestShelfIn = (casters?: boolean): number => (casters ? CASTER_BOTTOM_IN : FLOOR_BOTTOM_IN);

export function getMaxShelves(postIn: number, casters?: boolean): number {
  return Math.max(1, Math.min(8, Math.floor((postIn - getLowestShelfIn(casters)) / 6) + 1));
}

/** Evenly spaced shelves. With `toTop` the last one is the top of the posts, else it leaves the same gap above it. */
export function spaceShelves(count: number, postIn: number, casters: boolean | undefined, toTop: boolean): number[] {
  const low = getLowestShelfIn(casters);
  if (count === 1) return [toTop ? postIn : Math.max(low, Math.round(postIn / 2))];
  return Array.from({ length: count }, (_, i) => {
    if (i === 0) return low;
    if (toTop) return i === count - 1 ? postIn : Math.round(low + ((postIn - low) * i) / (count - 1));
    return Math.max(low + SHELF_MIN_GAP_IN * i, Math.round((postIn * i) / count));
  });
}

/** Height of each shelf's surface off the floor in inches, bottom to top. */
export function getShelfHeightsIn(shelf: ShelfShape): number[] {
  return shelf.shelfHeightsIn?.length ? shelf.shelfHeightsIn : spaceShelves(4, getPostHeightIn(shelf), shelf.shelfCasters, true);
}

export const getShelfCount = (shelf: ShelfShape): number => getShelfHeightsIn(shelf).length;

export function getShelfSurfacesFt(shelf: ShelfShape): number[] {
  return getShelfHeightsIn(shelf).map(h => round2(h * IN));
}

/** "4 shelves", "1 shelf" */
export function describeShelfCount(shelf: ShelfShape): string {
  const n = getShelfCount(shelf);
  return `${n} ${n === 1 ? 'shelf' : 'shelves'}`;
}

export function getShelfLabel(level: number, count: number): string {
  return count === 1 ? 'Shelf' : level === 0 ? 'Bottom shelf' : level === count - 1 ? 'Top shelf' : `Shelf ${level + 1}`;
}

/** Whether the last shelf is the top of the posts, rather than leaving open height above it. */
function reachesTop(shelf: ShelfShape): boolean {
  const heights = getShelfHeightsIn(shelf);
  return heights[heights.length - 1] >= getPostHeightIn(shelf) - 1;
}

/** Where a level ends up after an edit: when the top shelf is the top of the posts it stays that. Null when it's gone. */
export function mapLevel(level: number, before: ShelfShape, after: ShelfShape): number | null {
  const from = getShelfCount(before);
  const to = getShelfCount(after);
  if (from === to) return level;
  if (reachesTop(before) && reachesTop(after)) {
    if (level === from - 1) return to - 1;
    return level < to - 1 ? level : null;
  }
  return level < to ? level : null;
}

/** Seed trays on a shelf: the turn that fits the most of them. */
export function getTrayGrid(d: Pick<Dimensions, 'length' | 'width'>): { cols: number; rows: number; sideBySide: boolean } {
  const fit = (size: number, tray: number) => Math.floor((size + 0.02) / tray);
  const side = { cols: fit(d.length, TRAY_SHORT_FT), rows: fit(d.width, TRAY_LONG_FT), sideBySide: true };
  const end = { cols: fit(d.length, TRAY_LONG_FT), rows: fit(d.width, TRAY_SHORT_FT), sideBySide: false };
  return end.cols * end.rows > side.cols * side.rows ? end : side;
}

export function getTraysPerShelf(d: Pick<Dimensions, 'length' | 'width'>): number {
  const { cols, rows } = getTrayGrid(d);
  return cols * rows;
}

const NO_TRAYS: RackTier = { trays: 0, insert: 'cells_72' };

/** The trays on each shelf, bottom to top; `trays` is 0 on a plain shelf. */
export function getShelfTiers(shelf: EquipmentItem): RackTier[] {
  return getShelfHeightsIn(shelf).map((_, i) => shelf.rackTiers?.[i] ?? NO_TRAYS);
}

/** Fills a shelf with seed trays, or clears it when `insert` is null. */
export function setShelfTrays(shelf: EquipmentItem, level: number, insert: TrayInsertType | null): EquipmentItem {
  const trays = getTraysPerShelf(shelf.dimensions);
  return { ...shelf, rackTiers: getShelfTiers(shelf).map((t, i) => (i !== level ? t : insert ? { ...t, trays, insert } : NO_TRAYS)) };
}

export interface ShelfEdit {
  lengthIn?: number;
  widthIn?: number;
  heightIn?: number;
  count?: number;
  casters?: boolean;
  heightsIn?: number[];
}

/** Applies an edit to a shelf unit, respacing its shelves and keeping its seed trays where they still fit. */
export function editShelf(shelf: EquipmentItem, edit: ShelfEdit): EquipmentItem {
  const casters = edit.casters ?? shelf.shelfCasters ?? false;
  const postIn = edit.heightIn ?? getPostHeightIn(shelf);
  const heights = getShelfHeightsIn(shelf);
  let next = edit.heightsIn ?? heights;
  if (edit.count !== undefined || edit.heightIn !== undefined) {
    next = spaceShelves(Math.min(edit.count ?? heights.length, getMaxShelves(postIn, casters)), postIn, casters, reachesTop(shelf));
  } else if (edit.casters !== undefined && heights[0] <= CASTER_BOTTOM_IN) {
    // Only the bottom shelf moves, unless the next one is in its way
    const low = getLowestShelfIn(casters);
    next = heights.length > 1 && heights[1] - low < SHELF_MIN_GAP_IN
      ? spaceShelves(Math.min(heights.length, getMaxShelves(postIn, casters)), postIn, casters, reachesTop(shelf))
      : [low, ...heights.slice(1)];
  }
  const dimensions: Dimensions = {
    ...shelf.dimensions,
    length: edit.lengthIn !== undefined ? edit.lengthIn * IN : shelf.dimensions.length,
    width: edit.widthIn !== undefined ? edit.widthIn * IN : shelf.dimensions.width,
    height: edit.heightIn !== undefined ? postIn * IN : shelf.dimensions.height
  };
  const out: EquipmentItem = { ...shelf, dimensions, shelfCasters: casters, shelfHeightsIn: next };
  const resized = edit.lengthIn !== undefined || edit.widthIn !== undefined;
  const perShelf = getTraysPerShelf(dimensions);
  const tiers: RackTier[] = next.map(() => NO_TRAYS);
  getShelfTiers(shelf).forEach((t, i) => {
    const level = mapLevel(i, shelf, out);
    if (level !== null && t.trays > 0) tiers[level] = resized ? { ...t, trays: perShelf } : t;
  });
  return { ...out, rackTiers: tiers };
}

/** Shape of a new unit from a preset. */
export function shelfFromPreset(shelf: EquipmentItem, p: ShelfPreset): EquipmentItem {
  return {
    ...shelf,
    dimensions: { length: p.lengthIn * IN, width: p.widthIn * IN, height: p.heightIn * IN, unit: 'ft' },
    shelfHeightsIn: spaceShelves(p.shelves, p.heightIn, shelf.shelfCasters, true)
  };
}

/** A unit fitted to a tent: up to 24" deep along its long side, posts to the roof, one shelf on the floor and one midway. */
export function shelfForTent(shelf: EquipmentItem, tent: Dimensions): EquipmentItem {
  const alongLength = tent.length >= tent.width;
  const heightIn = Math.min(72, Math.floor(tent.height * 12));
  return {
    ...shelf,
    dimensions: {
      length: Math.min(tent.length, alongLength ? 6 : 2),
      width: Math.min(tent.width, alongLength ? 2 : 6),
      height: heightIn * IN,
      unit: 'ft'
    },
    shelfHeightsIn: spaceShelves(Math.min(2, getMaxShelves(heightIn, shelf.shelfCasters)), heightIn, shelf.shelfCasters, false)
  };
}

/** Whether something goes inside a container at all, whatever is already in there. */
export function fitsInside(d: Dimensions, container: Dimensions): boolean {
  return d.length <= container.length + 0.05 && d.width <= container.width + 0.05 && d.height <= container.height + 0.05;
}

/** Height spans an item fills: a shelf unit is open between its shelves (one on the floor blocks nothing), anything else is solid. */
export function getSolidSpans(item: Item, z: number): Array<[number, number]> {
  return isStorageShelf(item)
    ? getShelfSurfacesFt(item).filter(s => s > 0.13).map(s => [z + s - SHELF_THICKNESS_FT, z + s])
    : [[z, z + item.dimensions.height]];
}

/** Fields of the two kinds of shelving this replaced, as older saves hold them. */
interface LegacyShelf {
  type: string;
  shelfCount?: number;
  shelfPostSections?: 1 | 2;
  shelfMiddleIn?: number[];
  rackTierSpacingFt?: number;
  rackBottomShelfFt?: number;
  trayLayout?: string;
}

/** Turns an older save's grow rack or wheeled rack into a wire shelf that stands and holds what it did. */
export function migrateShelf<T extends Item>(item: T): T {
  if (item.category !== 'equipment') return item;
  const { shelfCount, shelfPostSections, shelfMiddleIn, rackTierSpacingFt, rackBottomShelfFt, trayLayout: _layout, ...rest } = item as unknown as EquipmentItem & LegacyShelf;
  const eq = rest as EquipmentItem;
  const wasRack = (eq.type as string) === 'grow_rack';
  if (!wasRack && (eq.type !== 'storage_shelf' || eq.shelfHeightsIn)) return item;
  const name = /SafeRacks|AC Infinity|Rootrimmer|1020/i.test(eq.name) ? 'Wire Shelf' : eq.name;

  if (wasRack) {
    const rackTiers = eq.rackTiers?.length ? eq.rackTiers : [{ trays: 1, insert: 'cells_72' as const }];
    const spacing = Math.max(0.5, rackTierSpacingFt || 1);
    const bottom = Math.max(0, rackBottomShelfFt ?? 4 * IN);
    const heightsIn = rackTiers.map((_, i) => Math.max(FLOOR_BOTTOM_IN, Math.round((bottom + i * spacing) * 120) / 10));
    return {
      ...eq,
      name,
      type: 'storage_shelf',
      rackTiers,
      shelfHeightsIn: heightsIn,
      shelfCasters: false,
      position: eq.position ? { ...eq.position, z: 0 } : eq.position,
      dimensions: { ...eq.dimensions, height: bottom + rackTiers.length * spacing }
    } as unknown as T;
  }
  const count = Math.max(2, shelfCount ?? 4);
  const top = 5 + 33.5 * (shelfPostSections ?? (count <= 2 ? 1 : 2));
  const even = spaceShelves(count, top, true, true);
  return {
    ...eq,
    name,
    shelfCasters: true,
    shelfHeightsIn: shelfMiddleIn?.length === count - 2 ? [even[0], ...shelfMiddleIn, top] : even,
    dimensions: { ...eq.dimensions, height: top * IN }
  } as unknown as T;
}

/** Keeps a unit's tray list in step with its shelves and footprint. */
export function normalizeShelf(shelf: EquipmentItem): EquipmentItem {
  const perShelf = getTraysPerShelf(shelf.dimensions);
  return {
    ...shelf,
    shelfHeightsIn: getShelfHeightsIn(shelf),
    rackTiers: getShelfTiers(shelf).map(t => (t.trays > perShelf ? { ...t, trays: perShelf } : t))
  };
}
