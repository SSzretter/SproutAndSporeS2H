import React, { useState } from 'react';
import { ContainerType, Dimensions, EquipmentItem, GrowingMedium, Item, Room, TrayInsertType } from '../../types/sim';
import { BED_HEIGHT_FT, getSeedTrayDimensions, PLOT_HEIGHT_FT, TRAY_INSERT_TYPES, TRAY_INSERTS } from '../../utils/planters';
import { getFillOptions, MEDIUM_LABELS, POT_LABELS } from '../../utils/planting';
import { getShelfChoices, placePlanters } from '../../utils/shelfPlacement';
import { fitsInside, getTrayGrid } from '../../utils/shelves';
import { getDefaultSpatialPosition, getPlantContainerDimensions } from '../../utils/spatial';

type Kind = 'tray' | 'pot' | 'bucket' | 'bed' | 'plot';

const KINDS: Array<{ id: Kind; label: string; hint: string }> = [
  { id: 'tray', label: 'Seed Tray', hint: '10 × 20″ with cells' },
  { id: 'pot', label: 'Pot', hint: 'One plant' },
  { id: 'bed', label: 'Raised Bed', hint: '1 plant per sq ft' },
  { id: 'bucket', label: 'Hydro Bucket', hint: 'One plant, no soil' },
  { id: 'plot', label: 'Garden Plot', hint: 'Dug in the ground' }
];
const POT_TYPES: ContainerType[] = ['fabric_pot', 'plastic_nursery_pot', 'terracotta_pot'];
const POT_GALLONS = [1, 2, 3, 5, 7, 10, 15, 25];
const BUCKET_GALLONS = [3.5, 5, 8];
const BED_SIZES: Array<[number, number]> = [[2, 2], [4, 2], [4, 4], [8, 2], [8, 4]];
const MAX_AT_ONCE = 24;

/** Adds empty trays, pots and beds: on the floor of a room or tent, or on a wire shelf there. */
export const PlanterForm: React.FC<{
  room: Room;
  tentId: string | null;
  shelfId?: string | null; // a wire shelf to put them on
  /** One item without a chosen shelf: the 3D view lets the player click its spot. */
  onPlace: (item: Item, tentId: string | null) => void;
  onAdd: (items: Item[], tentId: string | null) => void;
  onClose: () => void;
}> = ({ room, tentId, shelfId, onPlace, onAdd, onClose }) => {
  const [kind, setKind] = useState<Kind>('tray');
  const [insert, setInsert] = useState<TrayInsertType>('cells_72');
  const [potType, setPotType] = useState<ContainerType>('fabric_pot');
  const [wantedGallons, setGallons] = useState(5);
  const [wantedBucket, setBucketGallons] = useState(5);
  const [wantedBed, setBedSize] = useState(1);
  const [fill, setFill] = useState<GrowingMedium | null>(null);
  const [count, setCount] = useState(1);
  const [spot, setSpot] = useState<string | null>(null); // 'shelfId|level', 'floor', '' = pick with the mouse, null = not chosen yet

  const tent = tentId ? room.tents.find(t => t.id === tentId) : undefined;
  const outdoors = !tent && (room.environmentType === 'outdoor_garden' || room.environmentType === 'greenhouse');
  const fits = (d: Dimensions) => fitsInside(d, (tent ?? room).dimensions);

  // The chosen size, or the largest smaller one when it doesn't fit in this tent
  const largest = <T,>(sizes: T[], wanted: number, dims: (s: T) => Dimensions) => {
    for (let i = wanted; i >= 0; i--) if (fits(dims(sizes[i]))) return i;
    return wanted;
  };
  const gallons = POT_GALLONS[largest(POT_GALLONS, POT_GALLONS.indexOf(wantedGallons), g => getPlantContainerDimensions(potType, g))];
  const bucketGallons = BUCKET_GALLONS[largest(BUCKET_GALLONS, BUCKET_GALLONS.indexOf(wantedBucket), g => getPlantContainerDimensions('dwc_reservoir_bucket', g))];

  const bedDims = ([length, width]: [number, number], height = kind === 'plot' ? PLOT_HEIGHT_FT : BED_HEIGHT_FT): Dimensions => ({ length, width, height, unit: 'ft' });
  const bedSize = largest(BED_SIZES, wantedBed, s => bedDims(s));
  const dimsOf = (k: Kind, g?: number): Dimensions =>
    k === 'tray' ? getSeedTrayDimensions({}, !tent || !getTrayGrid(tent.dimensions).sideBySide)
      : k === 'pot' ? getPlantContainerDimensions(potType, g ?? gallons)
      : k === 'bucket' ? getPlantContainerDimensions('dwc_reservoir_bucket', g ?? bucketGallons)
      : bedDims(BED_SIZES[bedSize]);
  // Whether any size of it goes in here
  const available = (k: Kind) => k === 'plot' ? outdoors
    : k === 'bed' ? BED_SIZES.some(s => fits(bedDims(s, BED_HEIGHT_FT)))
    : k === 'pot' ? fits(dimsOf('pot', 1))
    : k === 'bucket' ? fits(dimsOf('bucket', BUCKET_GALLONS[0]))
    : fits(dimsOf('tray'));

  const containerType: ContainerType | undefined = kind === 'pot' ? potType : kind === 'bucket' ? 'dwc_reservoir_bucket' : kind === 'bed' ? 'raised_bed_cedar' : kind === 'plot' ? 'in_ground_earth' : undefined;
  const [bedL, bedW] = BED_SIZES[bedSize];
  const base = kind === 'tray' ? 'Seed Tray'
    : kind === 'pot' || kind === 'bucket' ? `${kind === 'pot' ? gallons : bucketGallons} gal ${POT_LABELS[containerType!]}`
    : `${bedL}×${bedW} ${kind === 'bed' ? 'Raised Bed' : 'Garden Plot'}`;
  const draft: EquipmentItem = {
    id: 'draft', name: base, category: 'equipment', type: kind === 'tray' ? 'seed_tray' : kind === 'bed' || kind === 'plot' ? 'raised_bed' : 'plant_pot',
    powerOn: true, powerWatts: 0, setting: 0, containerType,
    trayInsert: kind === 'tray' ? insert : undefined,
    containerVolumeGallons: kind === 'pot' ? gallons : kind === 'bucket' ? bucketGallons : undefined,
    dimensions: dimsOf(kind),
    position: getDefaultSpatialPosition('equipment', (tent ?? room).dimensions, 0)
  };
  const fills = getFillOptions(draft);
  draft.growingMedium = fill && fills.includes(fill) ? fill : fills[0];
  const tooBig = !available(kind) || !fits(draft.dimensions);

  const shelves = getShelfChoices({ kind: 'item', item: draft }, room, tent);
  // Opened from a shelf: its lowest level with space
  const wanted = spot ?? (shelfId ? shelves.map(c => `${c.shelf.id}|${c.level}`).find(k => k.startsWith(`${shelfId}|`) && placePlanters(draft, 1, room, tent, parseSpot(k)).length > 0) ?? '' : '');
  const on = shelves.some(c => `${c.shelf.id}|${c.level}` === wanted) ? parseSpot(wanted) : null;
  const byHand = !on && count === 1 && wanted !== 'floor';
  const placed = tooBig || byHand ? [] : placePlanters(draft, count, room, tent, on);

  const add = () => {
    const taken = new Set([...room.items, ...room.tents.flatMap(t => t.items)].map(i => i.name));
    let n = 0;
    const nextName = () => {
      do n++; while (taken.has(`${base} ${n}`));
      return `${base} ${n}`;
    };
    const stamp = Date.now();
    if (byHand) onPlace({ ...draft, id: `planter-${stamp}`, name: nextName() }, tentId);
    else onAdd(placed.map((p, i) => ({ ...p, id: `planter-${stamp}-${i}`, name: nextName() })), tentId);
    onClose();
  };

  const field = 'w-full bg-zinc-950 border border-zinc-800 focus:border-emerald-500 rounded-lg px-3 py-1.5 text-xs text-zinc-200';
  const heading = 'text-xs font-semibold text-zinc-300 block mb-1';

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {KINDS.filter(k => k.id !== 'plot' || outdoors).map(k => (
          <button
            key={k.id}
            type="button"
            disabled={!available(k.id)}
            title={available(k.id) ? undefined : `Doesn't fit in ${(tent ?? room).name}`}
            onClick={() => setKind(k.id)}
            className={`p-2 rounded-xl border text-left disabled:opacity-35 disabled:cursor-not-allowed ${kind === k.id ? 'bg-emerald-950 border-emerald-500 text-emerald-300' : 'bg-zinc-950 border-zinc-800 text-zinc-300 hover:border-zinc-700'}`}
          >
            <span className="block text-xs font-semibold">{k.label}</span>
            <span className="block text-[10px] text-zinc-500">{k.hint}</span>
          </button>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-3">
        {kind === 'tray' && (
          <div>
            <label htmlFor="planter-insert" className={heading}>Insert</label>
            <select id="planter-insert" value={insert} onChange={e => setInsert(e.target.value as TrayInsertType)} className={field}>
              {TRAY_INSERT_TYPES.map(t => <option key={t} value={t}>{TRAY_INSERTS[t].label}</option>)}
            </select>
          </div>
        )}
        {kind === 'pot' && (
          <div>
            <label htmlFor="planter-type" className={heading}>Type</label>
            <select id="planter-type" value={potType} onChange={e => setPotType(e.target.value as ContainerType)} className={field}>
              {POT_TYPES.map(t => <option key={t} value={t}>{POT_LABELS[t]}</option>)}
            </select>
          </div>
        )}
        {(kind === 'pot' || kind === 'bucket') && (
          <div>
            <label htmlFor="planter-size" className={heading}>Size</label>
            <select id="planter-size" value={kind === 'pot' ? gallons : bucketGallons} onChange={e => (kind === 'pot' ? setGallons : setBucketGallons)(Number(e.target.value))} className={field}>
              {(kind === 'pot' ? POT_GALLONS : BUCKET_GALLONS).map(g => <option key={g} value={g} disabled={!fits(dimsOf(kind, g))}>{g} gallon</option>)}
            </select>
          </div>
        )}
        {(kind === 'bed' || kind === 'plot') && (
          <div>
            <label htmlFor="planter-size" className={heading}>Size</label>
            <select id="planter-size" value={bedSize} onChange={e => setBedSize(Number(e.target.value))} className={field}>
              {BED_SIZES.map((s, i) => <option key={i} value={i} disabled={!fits(bedDims(s))}>{s[0]} × {s[1]} ft ({s[0] * s[1]} spots)</option>)}
            </select>
          </div>
        )}
        <div>
          <label htmlFor="planter-fill" className={heading}>Filled with</label>
          <select id="planter-fill" value={draft.growingMedium} onChange={e => setFill(e.target.value as GrowingMedium)} className={field}>
            {fills.map(m => <option key={m} value={m}>{MEDIUM_LABELS[m]}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="planter-count" className={heading}>How many</label>
          <input id="planter-count" type="number" min={1} max={MAX_AT_ONCE} value={count} onChange={e => setCount(Math.max(1, Math.min(MAX_AT_ONCE, parseInt(e.target.value) || 1)))} className={field} />
        </div>
        {shelves.length > 0 && (
          <div>
            <label htmlFor="planter-spot" className={heading}>Stands on</label>
            <select id="planter-spot" value={on ? wanted : byHand ? '' : 'floor'} onChange={e => setSpot(e.target.value)} className={field}>
              {count === 1 && <option value="">Any free spot</option>}
              <option value="floor">{tent ? 'The bottom of the tent' : 'The floor'}</option>
              {shelves.map(c => {
                const key = `${c.shelf.id}|${c.level}`;
                const full = !tooBig && placePlanters(draft, 1, room, tent, parseSpot(key)).length === 0;
                return <option key={key} value={key} disabled={full}>{c.label}{full ? ' (no space)' : ''}</option>;
              })}
            </select>
          </div>
        )}
      </div>

      <div className="pt-3 flex items-center justify-end gap-2">
        <span className="text-[11px] text-amber-300 mr-auto">
          {tooBig ? `Doesn't fit in ${(tent ?? room).name}.` : !byHand && placed.length < count ? (placed.length === 0 ? "There's no space there." : `Only ${placed.length} fit${placed.length === 1 ? 's' : ''} there.`) : ''}
        </span>
        <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-300">Cancel</button>
        <button
          type="button"
          onClick={add}
          disabled={tooBig || (!byHand && placed.length === 0)}
          className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white disabled:opacity-40 disabled:cursor-not-allowed"
        >
          Add {byHand ? 1 : placed.length || count} {KINDS.find(k => k.id === kind)!.label.toLowerCase()}{(byHand ? 1 : placed.length || count) === 1 ? '' : 's'}
        </button>
      </div>
    </div>
  );
};

function parseSpot(key: string): { shelfId: string; level: number } {
  const cut = key.lastIndexOf('|');
  return { shelfId: key.slice(0, cut), level: Number(key.slice(cut + 1)) };
}
