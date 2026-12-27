import React from 'react';
import { AlertTriangle, Droplets, RotateCw, Shield, Sprout, Trash2, Waves, Wind } from 'lucide-react';
import { EquipmentItem, GrowingMedium, PlantStage, TrayInsertType } from '../../types/sim';
import {
  DOME_HEIGHT_IN, getCellCount, getCellGrid, getCellLabel, getOccupancy, getSownPlants, getTrayInsert, getTrayMicroclimate, hasCells, isSeedTray,
  mistSeedTray, syncSeedTray, TRAY_INSERT_TYPES, TRAY_INSERTS
} from '../../utils/planters';
import { getFill, getFillOptions, hasSpace, MEDIUM_LABELS } from '../../utils/planting';
import { createRoomPlantLight } from '../../utils/plantLight';
import { getItemPlacementIssue } from '../../utils/spatial';
import type { ItemSectionProps, EquipmentLocals } from './types';

// Cell colors in the map, by growth stage
const STAGE_CELL_COLOR: Record<PlantStage, string> = {
  germination: 'bg-amber-700',
  rooting: 'bg-amber-700',
  seedling: 'bg-lime-600',
  mature_seedling: 'bg-green-500',
  vegetative: 'bg-emerald-500',
  flowering: 'bg-fuchsia-500',
  ripening: 'bg-orange-500',
  ready: 'bg-yellow-400'
};

const ago = (min: number) => (min < 120 ? `${min} min ago` : `${Math.round(min / 60)} h ago`);

/** A seed tray, raised bed or empty pot: planting in it, its dome and misting, and a map of its cells. */
export const PlanterCard: React.FC<ItemSectionProps & Pick<EquipmentLocals, 'eq'>> = ({
  room, currentTent, selectedParentTentId, onUpdateItem, onRemoveItems, onLogJournalEntry, onSelectItem, onOpenAddItem, eq, simTime = Date.now()
}) => {
  const [confirmClear, setConfirmClear] = React.useState(false);
  const items = currentTent ? currentTent.items : room.items;
  const plants = getSownPlants(eq, items);
  const tray = isSeedTray(eq) ? eq : undefined;
  const celled = hasCells(eq);
  const update = (patch: Partial<EquipmentItem>) => onUpdateItem({ ...eq, ...patch }, selectedParentTentId);
  const plantIn = () => onOpenAddItem(selectedParentTentId || undefined, eq.id);

  const micro = tray && getTrayMicroclimate(tray, items, currentTent ? currentTent.climate : { ...room.climate, lightPPFD: createRoomPlantLight(room, simTime)(tray).ppfd }, { simTime });
  const mistedMin = tray?.mistedAt ? Math.max(0, Math.round((simTime - tray.mistedAt) / 60000)) : null;

  const turned = { ...eq, dimensions: { ...eq.dimensions, length: eq.dimensions.width, width: eq.dimensions.length } };
  const turnIssue = celled && eq.position ? getItemPlacementIssue(turned, eq.position, room, currentTent) : null;

  const clear = () => {
    setConfirmClear(false);
    onRemoveItems?.(plants.map(p => p.id), selectedParentTentId);
    onLogJournalEntry?.({ title: `🧹 Emptied ${eq.name}`, message: `Removed ${plants.length} plant${plants.length === 1 ? '' : 's'}.`, type: 'action', category: 'care' });
  };
  const mist = () => mistSeedTray(eq.id, items, simTime).forEach((item, i) => {
    if (item !== items[i]) onUpdateItem(item, selectedParentTentId);
  });
  const flood = () => plants.forEach(p => onUpdateItem({ ...p, soilMoisture: 92, ecTdsPpm: 900, soilPh: 5.8, aerationOxygenPct: 90, rootTempF: 68, lastWateredTime: simTime }, selectedParentTentId));

  const button = 'px-2 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[11px] flex items-center gap-1 disabled:opacity-40';
  const select = 'w-full bg-zinc-900 border border-zinc-700 focus:border-emerald-500 rounded-lg px-2 py-1 text-zinc-200 disabled:opacity-50';
  const locked = plants.length > 0 ? 'Empty it to change this' : undefined;

  return (
    <div className="bg-zinc-950/80 border border-zinc-800 rounded-xl p-4 space-y-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="text-zinc-300">
          {celled ? <><span className="font-mono text-emerald-400">{plants.length} / {getCellCount(eq)}</span> planted</> : 'Empty: room for one plant'}
        </span>
        <button type="button" onClick={plantIn} disabled={!hasSpace(eq, items)} className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold flex items-center gap-1.5 disabled:opacity-40">
          <Sprout className="w-3.5 h-3.5" /> Add seeds or plants
        </button>
      </div>

      <div className="grid grid-cols-2 gap-3">
        {tray && (
          <label className="space-y-1" title={locked}>
            <span className="text-zinc-400 block">Insert</span>
            <select value={getTrayInsert(tray)} disabled={!!locked} onChange={e => update({ trayInsert: e.target.value as TrayInsertType })} className={select}>
              {TRAY_INSERT_TYPES.map(t => <option key={t} value={t}>{TRAY_INSERTS[t].label}</option>)}
            </select>
          </label>
        )}
        <label className="space-y-1" title={locked}>
          <span className="text-zinc-400 block">Filled with</span>
          <select value={getFill(eq)} disabled={!!locked} onChange={e => update({ growingMedium: e.target.value as GrowingMedium })} className={select}>
            {getFillOptions(eq).map(m => <option key={m} value={m}>{MEDIUM_LABELS[m]}</option>)}
          </select>
        </label>
      </div>

      {celled && (
        <div className="flex flex-wrap gap-1.5">
          {tray && (
            <>
              <button type="button" onClick={mist} title={mistedMin === null ? 'Dampens the surface and raises humidity under a dome' : `Last misted ${ago(mistedMin)}`} className={button}>
                <Droplets className="w-3 h-3 text-teal-300" /> Mist
              </button>
              <button type="button" onClick={() => onUpdateItem(syncSeedTray({ ...tray, dome: tray.dome ? undefined : { heightIn: DOME_HEIGHT_IN, ventsOpen: false } }), selectedParentTentId)} className={button}>
                <Shield className="w-3 h-3 text-indigo-300" /> {tray.dome ? 'Take dome off' : 'Add humidity dome'}
              </button>
              {tray.dome && (
                <button type="button" onClick={() => update({ dome: { ...tray.dome!, ventsOpen: !tray.dome!.ventsOpen } })} className={button}>
                  <Wind className="w-3 h-3 text-sky-300" /> {tray.dome.ventsOpen ? 'Close vents' : 'Open vents'}
                </button>
              )}
              {tray.rackType === 'ebb_and_flow' && (
                <button type="button" onClick={flood} disabled={plants.length === 0} title={`Floods by itself ${tray.ebbFlowFloodsPerDay || 6} times a day`} className={button}>
                  <Waves className="w-3 h-3 text-cyan-300" /> Flood now
                </button>
              )}
            </>
          )}
          {eq.dimensions.length !== eq.dimensions.width && (
            <button type="button" disabled={!!turnIssue} title={turnIssue ?? undefined} onClick={() => onUpdateItem(turned, selectedParentTentId)} className={button}>
              <RotateCw className="w-3 h-3" /> Turn 90°
            </button>
          )}
          {onRemoveItems && plants.length > 0 && (
            <button type="button" onClick={() => (confirmClear ? clear() : setConfirmClear(true))} onBlur={() => setConfirmClear(false)} className={`${button} ${confirmClear ? '!bg-rose-700 !text-white' : 'text-rose-300'}`}>
              <Trash2 className="w-3 h-3" /> {confirmClear ? `Remove all ${plants.length}?` : 'Empty it'}
            </button>
          )}
        </div>
      )}

      {micro?.hasDome && (
        <div className="font-mono text-[11px] text-indigo-300">Under the dome: {micro.tempF}°F · {micro.rh}% RH · {micro.vpdKpa} kPa</div>
      )}
      {micro?.warning && (
        <div className="text-[11px] text-amber-300 flex items-start gap-1">
          <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" /> <span>{micro.warning}</span>
        </div>
      )}

      {celled && <CellMap eq={eq} items={items} onPick={id => onSelectItem(id, selectedParentTentId)} onPlant={plantIn} />}
    </div>
  );
};

/** Every cell, long side across; click a plant to select it or an empty cell to plant. */
const CellMap: React.FC<{ eq: EquipmentItem; items: Parameters<typeof getOccupancy>[1]; onPick: (id: string) => void; onPlant: () => void }> = ({ eq, items, onPick, onPlant }) => {
  const { cols, rows } = getCellGrid(eq);
  const occupancy = getOccupancy(eq, items);
  return (
    <div className="grid gap-px bg-zinc-800 p-px rounded" style={{ gridTemplateColumns: `repeat(${rows}, minmax(0, 1fr))`, maxWidth: `${rows * 48}px` }}>
      {Array.from({ length: cols * rows }, (_, i) => {
        const cell = (i % rows) * cols + Math.floor(i / rows);
        const plant = occupancy.get(cell);
        const label = getCellLabel(eq, cell);
        return (
          <button
            key={i}
            type="button"
            onClick={() => (plant ? onPick(plant.id) : onPlant())}
            title={plant ? `${plant.name}: ${plant.stage.replace('_', ' ')}, ${plant.health}% health` : `${label}: empty`}
            className={`aspect-square ${plant ? `${STAGE_CELL_COLOR[plant.stage]} ${plant.health < 50 ? 'opacity-50' : ''}` : 'bg-zinc-950'} hover:ring-1 hover:ring-white`}
          />
        );
      })}
    </div>
  );
};
