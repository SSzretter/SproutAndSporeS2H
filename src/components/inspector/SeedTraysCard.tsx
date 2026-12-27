import React from 'react';
import { Sprout, Waves, Droplets, Shield, Wind, AlertTriangle, Trash2 } from 'lucide-react';
import { PlantItem, PlantStage } from '../../types/sim';
import {
  countRackPlants, getCellLabel, getRackCapacity, getRackOccupancy, getRackTiers, isEbbAndFlowRack, rackSlotKey, TRAY_INSERTS,
  isTrayDomed, isTrayDomeVented, setTrayDome, calculateTrayMicroclimate, isTrayWet, mistRackTray, describeRackTray
} from '../../utils/growRacks';
import { getShelfLabel } from '../../utils/shelves';
import { getRackTrayMatRiseF, hasRackFloorHeatMat } from '../../utils/equipmentLinks';
import { createRoomPlantLight } from '../../utils/plantLight';
import type { ItemSectionProps, EquipmentLocals } from './types';

// Cell colors in the tray map, by growth stage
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

/** The seed trays on a wire shelf: sowing, domes, misting and a map of every cell. */
export const SeedTraysCard: React.FC<ItemSectionProps & Pick<EquipmentLocals, 'eq'>> = (props) => {
  const { room, selectedParentTentId, onUpdateItem, onRemoveItems, onLogJournalEntry, onSelectItem, onOpenAddItem, eq, simTime = Date.now() } = props;
  // Tray awaiting a second click to confirm clearing it ("tier:tray")
  const [confirmClearTray, setConfirmClearTray] = React.useState<string | null>(null);

  const hostTent = selectedParentTentId ? room.tents.find(t => t.id === selectedParentTentId) : undefined;
  const containerItems = hostTent ? hostTent.items : room.items;
  const tiers = getRackTiers(eq);
  const occupancy = getRackOccupancy(eq, containerItems);
  const capacity = getRackCapacity(eq);
  const isEbb = isEbbAndFlowRack(eq);
  const ambientClimate = hostTent ? hostTent.climate : { ...room.climate, lightPPFD: createRoomPlantLight(room, simTime)(eq).ppfd };
  const hasFloorHeatMat = hasRackFloorHeatMat(containerItems);

  // Empty one tray: removes every plant sown in its cells
  const handleClearTray = (tierIndex: number, trayIndex: number) => {
    const sown = containerItems.filter(i =>
      i.category === 'plant' && i.rackSlot?.rackId === eq.id && i.rackSlot.tier === tierIndex && i.rackSlot.tray === trayIndex
    );
    setConfirmClearTray(null);
    if (sown.length === 0 || !onRemoveItems) return;
    onRemoveItems(sown.map(p => p.id), selectedParentTentId);
    onLogJournalEntry?.({
      title: `🧹 Cleared Tray: ${eq.name}`,
      message: `Emptied ${describeRackTray(eq, tierIndex, trayIndex)}: removed ${sown.length} plant${sown.length === 1 ? '' : 's'}.`,
      type: 'action',
      category: 'care'
    });
  };

  // Mist one tray: the rack records it and every sown cell's surface gets damper
  const handleMistTray = (tierIndex: number, trayIndex: number) => {
    const misted = mistRackTray(eq.id, containerItems, tierIndex, trayIndex, simTime);
    misted.forEach((item, i) => {
      if (item !== containerItems[i]) onUpdateItem(item, selectedParentTentId);
    });
  };

  const handleManualFlood = () => {
    // Water every plant currently on this rack
    const rackedPlantIds = new Set(
      containerItems
        .filter((i): i is PlantItem => i.category === 'plant' && i.rackSlot?.rackId === eq.id)
        .map(p => p.id)
    );

    rackedPlantIds.forEach(id => {
      const p = containerItems.find(i => i.id === id) as PlantItem;
      if (p) {
        onUpdateItem({
          ...p,
          soilMoisture: 92,
          ecTdsPpm: 900,
          soilPh: 5.8,
          aerationOxygenPct: 90,
          rootTempF: 68.0,
          lastWateredTime: Date.now()
        }, selectedParentTentId);
      }
    });

    onUpdateItem({
      ...eq,
      notes: `${eq.notes ? eq.notes + ' · ' : ''}Manual flood cycle executed.`
    }, selectedParentTentId);
  };

  return (
    <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-3.5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-xs font-bold text-zinc-100">Seed trays <span className="font-mono font-normal text-emerald-400 ml-1">{occupancy.size} / {capacity} sown</span></h4>
        <button
          type="button"
          onClick={() => onOpenAddItem(selectedParentTentId || undefined, eq.id)}
          disabled={occupancy.size >= capacity}
          className="px-2.5 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white text-[11px] font-semibold flex items-center gap-1 disabled:opacity-40"
        >
          <Sprout className="w-3.5 h-3.5" /> Sow Seeds
        </button>
      </div>

      {/* Units from older saves whose trays flood by themselves */}
      {isEbb && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-cyan-300">
          <span>These trays flood {eq.ebbFlowFloodsPerDay || 6} times a day.</span>
          <button type="button" onClick={handleManualFlood} className="px-2.5 py-1 rounded-lg bg-cyan-700 hover:bg-cyan-600 text-white font-medium flex items-center gap-1">
            <Waves className="w-3.5 h-3.5" /> Flood now
          </button>
        </div>
      )}

      {/* Shelves List: Top shelf first like the physical rack */}
      <div className="space-y-3">
        {tiers.map((tier, ti) => ({ tier, ti })).filter(({ tier }) => tier.trays > 0).reverse().map(({ tier, ti }) => {
          const spec = TRAY_INSERTS[tier.insert];
          return (
            <div key={ti} className="bg-zinc-950/80 border border-zinc-800 rounded-xl p-3 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-zinc-100">{getShelfLabel(ti, tiers.length)}</span>
                <span className="text-zinc-400">{spec.label}</span>
              </div>

              {/* Trays on this Shelf: Each tray rendered individually */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {Array.from({ length: tier.trays }, (_, tr) => {
                  const domed = isTrayDomed(eq, ti, tr);
                  const vented = isTrayDomeVented(eq, ti, tr);
                  const sownInTray = countRackPlants(eq, containerItems, ti, tr);
                  const trayMicro = calculateTrayMicroclimate({
                    rack: eq,
                    tierIndex: ti,
                    trayIndex: tr,
                    ambientClimate,
                    floorHeatMatActive: hasFloorHeatMat,
                    trayMatRiseF: getRackTrayMatRiseF(eq.id, ti, tr, containerItems),
                    overheadLightPpfd: ambientClimate.lightPPFD,
                    hasWetMedia: isTrayWet(eq, containerItems, ti, tr),
                    simTime
                  });
                  const mistedAt = tier.mistedAt?.[tr];
                  const mistedMinAgo = mistedAt ? Math.max(0, Math.round((simTime - mistedAt) / 60000)) : null;

                  return (
                    <div
                      key={tr}
                      className={`rounded-lg border p-2.5 space-y-2 transition-all ${
                        domed
                          ? 'bg-indigo-950/30 border-indigo-700/50 ring-1 ring-indigo-500/30'
                          : 'bg-zinc-900/90 border-zinc-800'
                      }`}
                    >
                      {/* Tray Title Bar */}
                      <div className="flex items-center justify-between text-xs">
                        <div className="flex items-center gap-1.5">
                          <span className="font-bold text-zinc-200">Tray {tr + 1}</span>
                          <span className="text-[10px] font-mono text-zinc-400">({sownInTray}/{spec.cols * spec.rows})</span>
                        </div>
                        <div className="flex items-center gap-1">
                        {onRemoveItems && sownInTray > 0 && (confirmClearTray === `${ti}:${tr}` ? (
                          <>
                            <button
                              type="button"
                              onClick={() => handleClearTray(ti, tr)}
                              className="px-2 py-0.5 rounded text-[10px] font-semibold bg-rose-700 text-white hover:bg-rose-600 transition-all"
                            >
                              Remove {sownInTray}?
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmClearTray(null)}
                              className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-zinc-800 text-zinc-400 hover:text-zinc-200"
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmClearTray(`${ti}:${tr}`)}
                            title="Empty this tray: removes every plant sown in it"
                            className="px-2 py-0.5 rounded text-[10px] font-semibold bg-zinc-800 text-rose-300 hover:bg-rose-950/60 transition-all flex items-center gap-1"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Clear</span>
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => handleMistTray(ti, tr)}
                          title={mistedMinAgo === null ? 'Mist this tray: dampens the surface and raises humidity under the dome' : `Last misted ${mistedMinAgo < 120 ? `${mistedMinAgo} min` : `${Math.round(mistedMinAgo / 60)} h`} ago`}
                          className="px-2 py-0.5 rounded text-[10px] font-semibold bg-zinc-800 text-teal-300 hover:bg-teal-900/60 transition-all flex items-center gap-1"
                        >
                          <Droplets className="w-3 h-3" />
                          <span>Mist</span>
                        </button>
                        {/* Humidity Dome Toggle */}
                        <button
                          type="button"
                          onClick={() => {
                            const nextEq = setTrayDome(eq, ti, tr, !domed, vented);
                            onUpdateItem(nextEq, selectedParentTentId);
                          }}
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold transition-all flex items-center gap-1 ${
                            domed
                              ? 'bg-indigo-700 text-white shadow-sm'
                              : 'bg-zinc-800 text-zinc-400 hover:text-zinc-200 hover:bg-zinc-700'
                          }`}
                        >
                          <Shield className="w-3 h-3" />
                          <span>{domed ? 'Dome: ON' : '+ Add Dome'}</span>
                        </button>
                        </div>
                      </div>

                      {/* Dome Controls & Microclimate Info */}
                      {domed && (
                        <div className="space-y-1.5 bg-indigo-950/50 p-2 rounded-lg border border-indigo-800/40 text-[10px]">
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-indigo-200 font-medium flex items-center gap-1">
                              <Shield className="w-3 h-3 text-indigo-400" />
                              <span>7" Humidity Dome</span>
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                const nextEq = setTrayDome(eq, ti, tr, true, !vented);
                                onUpdateItem(nextEq, selectedParentTentId);
                              }}
                              className={`px-1.5 py-0.5 rounded font-mono transition-all flex items-center gap-1 ${
                                vented
                                  ? 'bg-sky-900 text-sky-200 border border-sky-700'
                                  : 'bg-indigo-900 text-indigo-200 border border-indigo-700'
                              }`}
                            >
                              <Wind className="w-2.5 h-2.5" />
                              <span>{vented ? 'Vents: OPEN' : 'Vents: CLOSED'}</span>
                            </button>
                          </div>

                          <div className="flex items-center justify-between font-mono text-[9px] text-indigo-300">
                            <span>Microclimate: {trayMicro.tempF}°F · {trayMicro.rh}% RH{mistedMinAgo !== null && mistedMinAgo < 24 * 60 ? ` · misted ${mistedMinAgo < 120 ? `${mistedMinAgo}m` : `${Math.round(mistedMinAgo / 60)}h`} ago` : ''}</span>
                            <span>{trayMicro.vpdKpa} kPa VPD</span>
                          </div>

                          {trayMicro.warning && (
                            <div className="text-[9px] text-amber-300 bg-amber-950/60 p-1 rounded border border-amber-800/50 flex items-start gap-1">
                              <AlertTriangle className="w-3 h-3 text-amber-400 shrink-0 mt-0.5" />
                              <span>{trayMicro.warning}</span>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Cell Grid Map */}
                      <div
                        className="grid gap-px bg-zinc-800 p-px rounded max-w-full overflow-x-auto"
                        style={{ gridTemplateColumns: `repeat(${spec.rows}, minmax(0, 1fr))` }}
                      >
                        {Array.from({ length: spec.cols * spec.rows }, (_, i) => {
                          const cell = (i % spec.rows) * spec.cols + Math.floor(i / spec.rows);
                          const plant = occupancy.get(rackSlotKey({ tier: ti, tray: tr, cell })) as PlantItem | undefined;
                          const label = getCellLabel(tier.insert, cell);
                          return (
                            <button
                              key={i}
                              type="button"
                              disabled={!plant}
                              onClick={() => plant && onSelectItem(plant.id, selectedParentTentId)}
                              title={plant ? `${label}: ${plant.name} · ${plant.stage.replace('_', ' ')} · ${plant.health}% health${domed ? ' · Under Dome' : ''}` : `${label}: empty cell`}
                              className={`aspect-square min-w-[7px] ${
                                plant
                                  ? `${STAGE_CELL_COLOR[plant.stage]} hover:ring-1 hover:ring-white ${plant.health < 50 ? 'opacity-50' : ''}`
                                  : 'bg-zinc-950'
                              }`}
                            />
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      <span className="text-[10px] text-zinc-500 block">
        💡 Trays are individually domed. For seed germination, add a dome and keep vents closed for 90%+ RH. Once seedlings emerge, crack vents open or remove dome to prevent damping-off.
      </span>
    </div>
  );
};
