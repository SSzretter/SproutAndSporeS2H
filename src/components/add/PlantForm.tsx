import React, { useState } from 'react';
import { EquipmentItem, Item, PlantItem, PlantSpecies, PlantStage, PropagationType, Room } from '../../types/sim';
import { DEFAULT_STAGE_DURATIONS, DEFAULT_STAGE_REQUIREMENTS, HOP_CULTIVARS, PEPPER_CULTIVARS } from '../../utils/plantLifecycle';
import { generateSeedTraits } from '../../utils/genetics';
import { getCellLabel, getFreeCells, hasCells, isPlantPot, pickCells } from '../../utils/planters';
import { describeSpace, hasSpace, startInContainer } from '../../utils/planting';
import { getDefaultItemDimensions } from '../../utils/spatial';

type Start = 'seed' | 'cutting' | 'young';

interface Cultivar {
  name: string;
  strain: string;
  yieldGrams: number;
  days?: Partial<Record<PlantStage, number>>;
  extra?: Partial<PlantItem>;
}

const pepperName = (name: string) => (/pepper|bell/i.test(name) ? name : `${name} Pepper`);

const CULTIVARS: Record<PlantSpecies, Cultivar[]> = {
  Cannabis: [{ name: 'Gorilla Glue #4', strain: 'Sour Dubb x Chem Sister', yieldGrams: 130, days: { germination: 4, vegetative: 28, flowering: 60 } }],
  Tomato: [{ name: 'Cherokee Purple', strain: 'Heirloom Beefsteak', yieldGrams: 220, days: { germination: 6, vegetative: 28, flowering: 45 } }],
  Basil: [{ name: 'Sweet Genovese Basil', strain: 'Ocimum basilicum', yieldGrams: 85, days: { germination: 5, vegetative: 21, flowering: 30 } }],
  Hops: HOP_CULTIVARS.map(h => ({
    name: h.name,
    strain: `${h.variety} (${h.aromaProfile})`,
    yieldGrams: h.expectedYieldGrams,
    days: { vegetative: 45, flowering: h.floweringDays },
    extra: { alphaAcidsPct: parseFloat(h.alphaAcids) || 7.5 }
  })),
  'Chili Pepper': PEPPER_CULTIVARS.map(p => ({
    name: pepperName(p.name),
    strain: `${p.variety} (${p.scovilleRating})`,
    yieldGrams: p.expectedYieldGrams,
    days: {
      germination: p.germinationDaysExpected, seedling: p.seedlingDaysExpected, mature_seedling: p.matureSeedlingDaysExpected,
      vegetative: p.vegetativeDaysExpected, flowering: p.floweringDaysExpected, ripening: p.ripeningDaysExpected
    },
    extra: { scovilleHeatUnits: p.scovilleHeatUnits }
  }))
};
const SPECIES = Object.keys(CULTIVARS) as PlantSpecies[];

const START_LABELS: Record<Start, string> = { seed: 'Seed', cutting: 'Cutting', young: 'Young plant' };
const DAY_MS = 86400000;

function makePlant(species: PlantSpecies, c: Cultivar, name: string, start: Start, id: string, now: number): PlantItem {
  const days = { ...DEFAULT_STAGE_DURATIONS, ...c.days };
  const propagationType: PropagationType = start === 'cutting' ? 'cutting' : 'seed';
  const stage: PlantStage = start === 'seed' ? 'germination' : start === 'cutting' ? 'rooting' : 'mature_seedling';
  const young = start === 'young';
  const ageDays = young ? days.germination + days.seedling : 0;
  const sprouted = now - days.seedling * DAY_MS;
  return {
    id,
    name,
    category: 'plant',
    species,
    strainName: c.strain,
    propagationType,
    stage,
    stageProgress: young ? 15 : 0,
    ageDays,
    currentStageDays: 0,
    keyDates: { plantedDate: now - ageDays * DAY_MS, ...(young ? { sproutedDate: sprouted, seedlingDate: sprouted, matureSeedlingDate: now } : {}) },
    germinationDaysExpected: days.germination,
    rootingDaysExpected: days.rooting,
    seedlingDaysExpected: days.seedling,
    matureSeedlingDaysExpected: days.mature_seedling,
    vegetativeDaysExpected: days.vegetative,
    floweringDaysExpected: days.flowering,
    ripeningDaysExpected: days.ripening,
    stageRequirements: DEFAULT_STAGE_REQUIREMENTS,
    health: 98,
    soilMoisture: young ? 72 : 82,
    rootTempF: young ? 68 : species === 'Chili Pepper' ? 82 : 74,
    nutrientLevel: 'balanced',
    heightInches: 0,
    canopyWidthInches: 0,
    yieldPotentialGrams: c.yieldGrams,
    isHarvested: false,
    dimensions: getDefaultItemDimensions({ category: 'plant', species, stage }),
    traits: { ...generateSeedTraits(species, c.strain, propagationType), germinationOutcome: young ? 'germinated' : 'in_progress' },
    ...c.extra
  };
}

/** Puts seeds, cuttings or young plants into a tray, bed or pot that's already in the room or its tents. */
export const PlantForm: React.FC<{
  room: Room;
  tentId?: string | null; // offer this tent's containers first
  planterId?: string | null; // chosen already
  simTime?: number;
  onAdd: (plants: Item[], tentId: string | null) => void;
  onAddContainer: () => void;
  onClose: () => void;
}> = ({ room, tentId, planterId, simTime, onAdd, onAddContainer, onClose }) => {
  const [chosen, setChosen] = useState(planterId ?? '');
  const [species, setSpecies] = useState<PlantSpecies>('Cannabis');
  const [cultivarIdx, setCultivarIdx] = useState(0);
  const [customName, setCustomName] = useState<string | null>(null);
  const [start, setStart] = useState<Start>('seed');
  const [count, setCount] = useState<number | null>(null); // null = fill a tray, one in a bed

  const places = [
    { id: null as string | null, name: room.name, items: room.items },
    ...room.tents.map(t => ({ id: t.id as string | null, name: t.name, items: t.items }))
  ].sort((a, b) => Number(b.id === (tentId ?? null)) - Number(a.id === (tentId ?? null)));
  // Several empty pots in one place can be planted in one go
  const options = places.flatMap(place => {
    const open = place.items.filter((i): i is EquipmentItem => hasSpace(i, place.items));
    const pots = open.filter(isPlantPot);
    return [
      ...open.map(p => ({ key: p.id, place, planters: [p] as EquipmentItem[], label: `${p.name} (${describeSpace(p, place.items)})` })),
      ...(pots.length > 1 ? [{ key: `pots:${place.id ?? 'room'}`, place, planters: pots as EquipmentItem[], label: `All ${pots.length} empty pots` }] : [])
    ];
  });
  const target = options.find(o => o.key === chosen) ?? options[0];

  const cultivars = CULTIVARS[species];
  const cultivar = cultivars[cultivarIdx] ?? cultivars[0];
  const name = customName ?? cultivar.name;
  const planter = target?.planters[0];
  const celled = !!planter && hasCells(planter);
  const free = celled ? getFreeCells(planter, target.place.items).length : target?.planters.length ?? 0;
  const amount = !celled ? free : Math.max(1, Math.min(free, count ?? (planter.type === 'seed_tray' ? free : 1)));

  const add = () => {
    if (!target || !planter) return;
    const now = simTime ?? Date.now();
    const stamp = Date.now();
    const label = name.trim() || cultivar.name;
    const plants = celled
      ? pickCells(planter, target.place.items, amount).map((cell, i) =>
          startInContainer(makePlant(species, cultivar, `${label} (${getCellLabel(planter, cell)})`, start, `plant-${stamp}-${i}`, now), planter, cell))
      : target.planters.map((pot, i) =>
          startInContainer(makePlant(species, cultivar, target.planters.length > 1 ? `${label} ${i + 1}` : label, start, pot.id, now), pot));
    onAdd(plants, target.place.id);
    onClose();
  };

  const field = 'w-full bg-zinc-950 border border-zinc-800 focus:border-emerald-500 rounded-lg px-3 py-1.5 text-xs text-zinc-200';
  const choice = (on: boolean) => `py-2 px-2 rounded-lg text-xs font-medium border ${on ? 'bg-emerald-950 border-emerald-500 text-emerald-300' : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:border-zinc-700'}`;
  const heading = 'text-xs font-semibold text-zinc-300 block mb-1';

  if (!target) {
    return (
      <div className="py-8 text-center space-y-3">
        <p className="text-sm text-zinc-300">There's nothing to plant in yet.</p>
        <p className="text-xs text-zinc-500">Plants go into a seed tray, pot or raised bed. Add one first, then plant in it.</p>
        <button type="button" onClick={onAddContainer} className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white">Add a tray or pot</button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <div className="flex items-center justify-between mb-1">
          <label htmlFor="plant-into" className="text-xs font-semibold text-zinc-300">Plant in</label>
          <button type="button" onClick={onAddContainer} className="text-[11px] text-emerald-400 hover:text-emerald-300">Add another tray or pot</button>
        </div>
        <select id="plant-into" value={target.key} onChange={e => { setChosen(e.target.value); setCount(null); }} className={field}>
          {places.map(place => {
            const here = options.filter(o => o.place === place);
            return here.length > 0 && (
              <optgroup key={place.id ?? 'room'} label={place.name}>
                {here.map(o => <option key={o.key} value={o.key}>{o.label}</option>)}
              </optgroup>
            );
          })}
        </select>
      </div>

      <div>
        <span className={heading}>Plant</span>
        <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
          {SPECIES.map(s => (
            <button key={s} type="button" onClick={() => { setSpecies(s); setCultivarIdx(0); setCustomName(null); }} className={choice(species === s)}>{s}</button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        {cultivars.length > 1 && (
          <div>
            <label htmlFor="plant-variety" className={heading}>Variety</label>
            <select id="plant-variety" value={cultivarIdx} onChange={e => { setCultivarIdx(Number(e.target.value)); setCustomName(null); }} className={field}>
              {cultivars.map((c, i) => <option key={c.name} value={i}>{c.name}{species === 'Chili Pepper' ? ` (${PEPPER_CULTIVARS[i].heatLevel})` : ''}</option>)}
            </select>
          </div>
        )}
        <div>
          <label htmlFor="plant-name" className={heading}>Name</label>
          <input id="plant-name" type="text" value={name} onChange={e => setCustomName(e.target.value)} className={field} />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className={celled ? '' : 'col-span-2'}>
          <span className={heading}>Start from</span>
          <div className="grid grid-cols-3 gap-2">
            {(Object.keys(START_LABELS) as Start[]).map(s => (
              <button key={s} type="button" onClick={() => setStart(s)} className={choice(start === s)}>{START_LABELS[s]}</button>
            ))}
          </div>
        </div>
        {celled && (
          <div>
            <label htmlFor="plant-count" className={heading}>How many (up to {free})</label>
            <input id="plant-count" type="number" min={1} max={free} value={amount} onChange={e => setCount(parseInt(e.target.value) || 1)} className={field} />
          </div>
        )}
      </div>

      <div className="pt-3 flex justify-end gap-2">
        <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-300">Cancel</button>
        <button type="button" onClick={add} className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white">
          Plant {amount} {START_LABELS[start].toLowerCase()}{amount === 1 ? '' : 's'}
        </button>
      </div>
    </div>
  );
};
