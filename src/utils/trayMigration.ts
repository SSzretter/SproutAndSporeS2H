import { Dimensions, EquipmentItem, Item, Room, TrayInsertType } from '../types/sim';
import { getSeedTrayDimensions } from './planters';
import { getShelfHeightsIn, getShelfSurfacesFt, getTrayGrid, isStorageShelf } from './shelves';

/** Seed trays used to be part of a wire shelf: this many on each of its shelves, all with one insert. */
interface LegacyTier {
  trays: number;
  insert: TrayInsertType;
  domes?: boolean[];
  domeVentsOpen?: boolean[];
  domeHeightsIn?: number[];
  mistedAt?: number[];
}
type LegacyShelf = EquipmentItem & { rackTiers?: LegacyTier[] };
type LegacySlot = { rackId: string; tier?: number; tray?: number; cell: number };

const trayId = (shelfId: string, tier: number, tray: number) => `${shelfId}-tray-${tier}-${tray}`;

/** Where tray `tray` of `trays` lay on a shelf, from the shelf's centre. */
function oldTrayOffset(d: Dimensions, trays: number, tray: number): { x: number; y: number; alongX: boolean } {
  const { cols, sideBySide } = getTrayGrid(d);
  const size = getSeedTrayDimensions({}, !sideBySide);
  const across = Math.max(1, Math.min(trays, cols));
  const deep = Math.ceil(trays / across);
  return { x: ((tray % across) + 0.5 - across / 2) * size.length, y: (Math.floor(tray / across) + 0.5 - deep / 2) * size.width, alongX: !sideBySide };
}

/**
 * Turns the seed trays built into an older save's shelves into items standing on them, with their plants, heat mats
 * and feed lines following. Runs before migrateEquipmentLinks, which would drop those links. Rooms without any are
 * returned as they are.
 */
export function splitShelfTrays(room: Room): Room {
  const everything = [...room.items, ...room.tents.flatMap(t => t.items)];
  if (!everything.some(i => isStorageShelf(i) && !!(i as LegacyShelf).rackTiers)) return room;
  let n = 0;
  const traysOf = new Map<string, { id: string; tier: number }[]>();

  const split = (items: Item[]): Item[] => {
    const trays: EquipmentItem[] = [];
    const shelves = items.map(item => {
      if (!isStorageShelf(item)) return item;
      const { rackTiers = [], rackType, ebbFlowFloodsPerDay, ebbFlowFloodDurationMin, ...shelf } = item as LegacyShelf;
      const base = shelf.position ?? { x: shelf.dimensions.length / 2, y: shelf.dimensions.width / 2, z: 0 };
      const surfaces = getShelfSurfacesFt(shelf);
      const floods = rackType === 'ebb_and_flow' ? { rackType, ebbFlowFloodsPerDay, ebbFlowFloodDurationMin } : {};
      rackTiers.slice(0, getShelfHeightsIn(shelf).length).forEach((t, tier) => {
        for (let tr = 0; tr < t.trays; tr++) {
          const at = oldTrayOffset(shelf.dimensions, t.trays, tr);
          const dome = t.domes?.[tr] ? { heightIn: t.domeHeightsIn?.[tr] || 7, ventsOpen: !!t.domeVentsOpen?.[tr] } : undefined;
          const id = trayId(shelf.id, tier, tr);
          traysOf.set(shelf.id, [...(traysOf.get(shelf.id) ?? []), { id, tier }]);
          trays.push({
            id, name: `Seed Tray ${++n}`, category: 'equipment', type: 'seed_tray', powerOn: true, powerWatts: 0, setting: 0,
            trayInsert: t.insert, dome, mistedAt: t.mistedAt?.[tr] || undefined, ...floods,
            dimensions: getSeedTrayDimensions({ dome }, at.alongX),
            position: { x: base.x + at.x, y: base.y + at.y, z: (base.z || 0) + surfaces[tier] }
          });
        }
      });
      return shelf as EquipmentItem;
    });
    const relinked = shelves.map((item): Item => {
      if (item.category === 'plant' && item.rackSlot) {
        const { rackId, tier, tray, cell } = item.rackSlot as LegacySlot;
        return tier === undefined ? item : { ...item, rackSlot: { rackId: trayId(rackId, tier, tray ?? 0), cell } };
      }
      const { attachedRackTray: under, ...mat } = item as EquipmentItem & { attachedRackTray?: { tier: number; tray: number } };
      return under && mat.attachedToId ? { ...mat, attachedToId: trayId(mat.attachedToId, under.tier, under.tray) } : item;
    });
    return [...relinked, ...trays];
  };

  const next = { ...room, items: split(room.items), tents: room.tents.map(t => ({ ...t, items: split(t.items) })) };
  // A line used to run to a shelf unit, or one of its shelves; now one goes to each tray
  const refeed = (item: Item): Item => {
    if (item.category !== 'equipment' || !item.feedTargets?.some(t => traysOf.has(t.id))) return item;
    const targets = item.feedTargets as Array<{ id: string; tier?: number }>;
    return {
      ...item,
      feedTargets: targets.flatMap(t => traysOf.get(t.id)?.filter(x => t.tier === undefined || t.tier === x.tier).map(x => ({ id: x.id })) ?? [{ id: t.id }])
    };
  };
  return { ...next, items: next.items.map(refeed), tents: next.tents.map(t => ({ ...t, items: t.items.map(refeed) })) };
}
