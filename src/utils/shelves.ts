import { Dimensions, EquipmentItem, Item } from '../types/sim';

/**
 * Wire storage shelves on wheels (SafeRacks style). The wheels fix the bottom shelf's height and the posts fix the
 * top one's; shelves in between can go anywhere. Each post is two equal sections, so a unit stands at full height,
 * or at half height with one section per post (one bought unit makes two of those).
 *
 * Things on a shelf carry no link to it: they're on it when their base is at a shelf's height within its footprint
 * (shelfPlacement.ts).
 */

const IN = 1 / 12;
const round2 = (v: number) => Math.round(v * 100) / 100;

export const SHELF_BOTTOM_IN = 6; // on 4" wheels
const POST_SECTION_IN = 33.5;
const POST_FOOT_IN = 5; // wheel and stem under the post
export const SHELF_THICKNESS_FT = 0.1;
export const SHELF_MIN_GAP_IN = 4;

export interface ShelfPreset {
  name: string;
  lengthFt: number;
  widthFt: number;
  shelves: number;
}

export const SHELF_PRESETS: ShelfPreset[] = [
  { name: 'SafeRacks 4-Tier Wire Rack (36" × 24" × 72")', lengthFt: 3, widthFt: 2, shelves: 4 },
  { name: 'SafeRacks 4-Tier Wire Rack (48" × 24" × 72")', lengthFt: 4, widthFt: 2, shelves: 4 },
  { name: 'SafeRacks Half-Height Wire Rack (36" × 24")', lengthFt: 3, widthFt: 2, shelves: 2 }
];

export type ShelfConfig = Pick<EquipmentItem, 'shelfCount' | 'shelfPostSections' | 'shelfMiddleIn'>;

export function isStorageShelf(item: Item): item is EquipmentItem {
  return item.category === 'equipment' && item.type === 'storage_shelf';
}

export function getShelfCount(shelf: ShelfConfig): number {
  return Math.max(2, shelf.shelfCount ?? 4);
}

/** Post sections a unit with this many shelves normally has: two shelves make a half-height unit. */
export function defaultPostSections(count: number): 1 | 2 {
  return count <= 2 ? 1 : 2;
}

export function getPostSections(shelf: ShelfConfig): 1 | 2 {
  return shelf.shelfPostSections ?? defaultPostSections(getShelfCount(shelf));
}

export function getMaxShelves(sections: 1 | 2): number {
  return sections === 1 ? 4 : 7;
}

/** Height of each shelf's surface off the floor in inches, bottom to top. */
export function getShelfHeightsIn(shelf: ShelfConfig): number[] {
  const count = getShelfCount(shelf);
  const top = POST_FOOT_IN + POST_SECTION_IN * getPostSections(shelf);
  const middles = shelf.shelfMiddleIn?.length === count - 2
    ? shelf.shelfMiddleIn
    : Array.from({ length: count - 2 }, (_, i) => Math.round(SHELF_BOTTOM_IN + ((top - SHELF_BOTTOM_IN) * (i + 1)) / (count - 1)));
  return [SHELF_BOTTOM_IN, ...middles, top];
}

export function getShelfSurfacesFt(shelf: ShelfConfig): number[] {
  return getShelfHeightsIn(shelf).map(h => round2(h * IN));
}

/** The unit's size: its footprint is kept, its height follows the posts. */
export function getStorageShelfDimensions(shelf: EquipmentItem): Dimensions {
  const surfaces = getShelfSurfacesFt(shelf);
  return { ...shelf.dimensions, height: surfaces[surfaces.length - 1] };
}

/** Height spans an item fills: a shelf unit is open between its shelves, anything else is solid. */
export function getSolidSpans(item: Item, z: number): Array<[number, number]> {
  return isStorageShelf(item)
    ? getShelfSurfacesFt(item).map(s => [z + s - SHELF_THICKNESS_FT, z + s])
    : [[z, z + item.dimensions.height]];
}
