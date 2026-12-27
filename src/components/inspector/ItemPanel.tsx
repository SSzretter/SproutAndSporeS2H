import { StandsOnSelect } from './StandsOnSelect';
import React from 'react';
import { Home, Check, Trash2, ArrowLeft, Edit3, Sliders, ChevronRight, Dog, Cat, Move, Layers, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { CropGrowth3DViewer } from '../game3d/CropGrowth3DViewer';
import { Room, Item, PlantItem, MushroomItem, EquipmentItem, PersonItem, PetItem, PetType, PropItem, OutdoorLightMode, Dimensions, PlantStage } from '../../types/sim';
import {
  PROP_CATALOG,
  OUTDOOR_LIGHT_COLOR_PRESETS,
  getDaylightFromSimTime,
  getEffectiveOutdoorLightOutput,
  getLampWatts,
} from '../../utils/outdoorProps';
import { createRoomPlantLight } from '../../utils/plantLight';
import { NpcDossier } from '../NpcDossier';
import { PlantCard } from './PlantCard';
import { MushroomCard } from './MushroomCard';
import { EquipmentCard } from './EquipmentCard';
import { describeRackSlot, isGrowRack, getRackTiers, getRackDimensions, getRackTierSpacingFt, createRackTiers, getRackTrayLayout, describeTrayLayout, getRackBottomShelfFt } from '../../utils/growRacks';
import { CommitNumberInput } from '../CommitNumberInput';
import { placeItemInFreeSpace, syncItemGeometry, describePositionRange } from '../../utils/spatial';
import type { ItemSectionProps } from './types';

export const ItemPanel: React.FC<ItemSectionProps> = (props) => {
  const { room, selectedParentTentId, simTime, onUpdateRoom, onUpdateItem, onDeleteItem, onDeleteRoom, onSelectRoom, onSelectTent, onAddHarvestsToFacility, isEditingName, setIsEditingName, editedName, setEditedName, showDeleteConfirm, setShowDeleteConfirm, showDeleteRoomConfirm, setShowDeleteRoomConfirm, show3dGrowthTimelapse, setShow3dGrowthTimelapse, currentTent, currentItem, handleItemDimensionChange, handleItemPositionChange } = props;
  const parentName = currentTent ? currentTent.name : room.name;
  const isCropItem = currentItem.category === 'plant' || currentItem.category === 'mushroom';
  const itemSizeDims = (currentItem.category === 'plant' || currentItem.category === 'mushroom') && currentItem.containerDimensions
    ? currentItem.containerDimensions
    : currentItem.dimensions;

  return (
    <div className="bg-zinc-900/90 border border-zinc-800 rounded-2xl p-5 shadow-sm space-y-6">
      {/* Breadcrumb Header */}
      <div className="flex items-center justify-between pb-3 border-b border-zinc-800">
        <div className="flex items-center gap-2 text-xs text-zinc-400">
          <button 
            onClick={onSelectRoom}
            className="flex items-center gap-1 hover:text-emerald-400 transition-colors"
          >
            <Home className="w-3.5 h-3.5" /> {room.name}
          </button>
          <ChevronRight className="w-3 h-3 text-zinc-600" />
          {currentTent && (
            <>
              <button 
                onClick={() => onSelectTent(currentTent!.id)}
                className="hover:text-emerald-400 transition-colors"
              >
                {currentTent.name}
              </button>
              <ChevronRight className="w-3 h-3 text-zinc-600" />
            </>
          )}
          <span className="text-emerald-400 font-semibold">{currentItem.name}</span>
        </div>

        <button
          onClick={() => {
            if (currentTent) onSelectTent(currentTent.id);
            else onSelectRoom();
          }}
          className="flex items-center gap-1 text-xs text-zinc-400 hover:text-zinc-200"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Back to {parentName}
        </button>
      </div>

      {/* Item Title & Dimensions Editor */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 space-y-4">
          <div className="flex items-center justify-between">
            {isEditingName ? (
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={editedName}
                  onChange={e => setEditedName(e.target.value)}
                  className="bg-zinc-950 border border-emerald-500 rounded-lg px-2.5 py-1 text-sm font-bold text-zinc-100 focus:outline-none"
                  autoFocus
                />
                <button
                  onClick={() => {
                    if (editedName.trim() && currentItem) {
                      onUpdateItem({ ...currentItem, name: editedName.trim() }, selectedParentTentId);
                    }
                    setIsEditingName(false);
                  }}
                  className="p-1 rounded bg-emerald-600 text-white hover:bg-emerald-500"
                >
                  <Check className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <h3 className="text-lg font-bold text-zinc-100">{currentItem.name}</h3>
                <button
                  onClick={() => {
                    setEditedName(currentItem!.name);
                    setIsEditingName(true);
                  }}
                  className="p-1 text-zinc-400 hover:text-zinc-200"
                  title="Rename Item"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <button
              onClick={() => setShowDeleteConfirm(true)}
              className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-950/40 transition-colors"
              title="Delete this Item"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>

          {/* Dimensions Editor: Specialized for Grow Racks vs Standard Items */}
          {currentItem.category === 'equipment' && currentItem.type === 'storage_shelf' ? null : currentItem.category === 'equipment' && currentItem.type === 'grow_rack' ? (() => {
            const eq = currentItem as EquipmentItem;
            const tiers = getRackTiers(eq);
            const dims = getRackDimensions(eq);
            const tierCount = tiers.length;
            const traysPerTier = tiers[0]?.trays || 1;
            const spacing = getRackTierSpacingFt(eq);
            const isSideBySide = getRackTrayLayout(eq) === 'side_by_side';
            const containerDims = currentTent ? currentTent.dimensions : room.dimensions;
            const fitsLength = dims.length <= containerDims.length + 0.15;
            const fitsWidth = dims.width <= containerDims.width + 0.15;
            const fitsHeight = dims.height <= containerDims.height + 0.15;
            const fitsAll = fitsLength && fitsWidth && fitsHeight;

            return (
              <div className="bg-zinc-950/70 border border-zinc-800/80 rounded-xl p-3.5 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-zinc-300 flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-emerald-400" />
                    Grow Rack Architecture &amp; Dimensions
                  </span>
                  <span className="font-mono text-emerald-400 text-xs">
                    {dims.length}′ L × {dims.width}′ W × {dims.height}′ H ({(dims.length * dims.width).toFixed(2)} sq ft)
                  </span>
                </div>

                {/* Enclosure Fit Badge & Auto-Fit 3x2x2 Preset Button */}
                <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-zinc-900 border border-zinc-800 text-xs">
                  <div className="flex items-center gap-1.5">
                    {fitsAll ? (
                      <span className="flex items-center gap-1 text-emerald-400 font-medium">
                        <CheckCircle2 className="w-4 h-4 shrink-0" /> Fits inside {parentName} ({containerDims.length}′ × {containerDims.width}′ × {containerDims.height}′)
                      </span>
                    ) : (
                      <span className="flex items-center gap-1 text-amber-400 font-medium">
                        <AlertTriangle className="w-4 h-4 shrink-0" /> Exceeds {parentName} limits ({containerDims.length}′ × {containerDims.width}′ × {containerDims.height}′)!
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const updated: EquipmentItem = {
                        ...eq,
                        name: 'AC Infinity 2-Tier Propagation Shelf (36" × 24")',
                        trayLayout: 'side_by_side',
                        rackTierSpacingFt: 1.0,
                        rackBottomShelfFt: 0,
                        rackTiers: createRackTiers({ tiers: 2, traysPerTier: 3, insert: tiers[0]?.insert || 'cells_72' })
                      };
                      onUpdateItem({ ...updated, dimensions: getRackDimensions(updated) }, selectedParentTentId);
                    }}
                    className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-mono text-[11px] font-bold shadow-sm transition-all"
                  >
                    Auto-Fit 3x2x2 Tent (2 Levels · 3 Trays Across)
                  </button>
                </div>

                {/* Architecture Inputs */}
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                  <div>
                    <label className="text-[10px] font-mono uppercase text-zinc-400 block mb-1">
                      Shelves / Levels
                    </label>
                    <CommitNumberInput
                      integer
                      min={1}
                      max={8}
                      value={tierCount}
                      onCommit={count => {
                        const updated: EquipmentItem = {
                          ...eq,
                          rackTiers: createRackTiers({ tiers: count, traysPerTier, insert: tiers[0]?.insert || 'cells_72' })
                        };
                        onUpdateItem({ ...updated, dimensions: getRackDimensions(updated) }, selectedParentTentId);
                      }}
                      className="w-full bg-zinc-900 border border-zinc-750 focus:border-emerald-500 rounded-lg px-2.5 py-1 text-xs font-mono text-zinc-100"
                    />
                  </div>

                  <div>
                    <label className="text-[10px] font-mono uppercase text-zinc-400 block mb-1">
                      1020 Trays / Level
                    </label>
                    <CommitNumberInput
                      integer
                      min={1}
                      max={4}
                      value={traysPerTier}
                      onCommit={count => {
                        const updated: EquipmentItem = {
                          ...eq,
                          rackTiers: createRackTiers({ tiers: tierCount, traysPerTier: count, insert: tiers[0]?.insert || 'cells_72' })
                        };
                        onUpdateItem({ ...updated, dimensions: getRackDimensions(updated) }, selectedParentTentId);
                      }}
                      className="w-full bg-zinc-900 border border-zinc-750 focus:border-emerald-500 rounded-lg px-2.5 py-1 text-xs font-mono text-zinc-100"
                    />
                  </div>

                  <div>
                    <label className="text-[10px] font-mono uppercase text-zinc-400 block mb-1">
                      Level Height (ft)
                    </label>
                    <CommitNumberInput
                      min={0.5}
                      max={3}
                      step={0.05}
                      value={spacing}
                      onCommit={val => {
                        const updated: EquipmentItem = {
                          ...eq,
                          rackTierSpacingFt: val
                        };
                        onUpdateItem({ ...updated, dimensions: getRackDimensions(updated) }, selectedParentTentId);
                      }}
                      className="w-full bg-zinc-900 border border-zinc-750 focus:border-emerald-500 rounded-lg px-2.5 py-1 text-xs font-mono text-zinc-100"
                    />
                  </div>

                  <div>
                    <label className="text-[10px] font-mono uppercase text-zinc-400 block mb-1" title="How high the bottom level sits. 0 = the bottom trays sit on the floor, like the built-in shelf of a propagation tent.">
                      Bottom Level (in)
                    </label>
                    <CommitNumberInput
                      min={0}
                      max={24}
                      step={0.5}
                      value={Math.round(getRackBottomShelfFt(eq) * 120) / 10}
                      onCommit={inches => {
                        const updated: EquipmentItem = { ...eq, rackBottomShelfFt: inches / 12 };
                        onUpdateItem({ ...updated, dimensions: getRackDimensions(updated) }, selectedParentTentId);
                      }}
                      className="w-full bg-zinc-900 border border-zinc-750 focus:border-emerald-500 rounded-lg px-2.5 py-1 text-xs font-mono text-zinc-100"
                    />
                  </div>

                  <div>
                    <label className="text-[10px] font-mono uppercase text-zinc-400 block mb-1">
                      1020 Tray Layout
                    </label>
                    <select
                      value={isSideBySide ? 'side_by_side' : 'end_to_end'}
                      onChange={e => {
                        const updated: EquipmentItem = {
                          ...eq,
                          trayLayout: e.target.value as 'side_by_side' | 'end_to_end'
                        };
                        onUpdateItem({ ...updated, dimensions: getRackDimensions(updated) }, selectedParentTentId);
                      }}
                      className="w-full bg-zinc-900 border border-zinc-750 focus:border-emerald-500 rounded-lg px-2 py-1 text-xs font-mono text-zinc-100"
                    >
                      <option value="side_by_side">Side-by-Side ({describeTrayLayout('side_by_side', traysPerTier)})</option>
                      <option value="end_to_end">End-to-End ({describeTrayLayout('end_to_end', traysPerTier)})</option>
                    </select>
                  </div>
                </div>

                <div className="text-[10px] text-zinc-400 font-mono">
                  Calculated frame: {dims.length}′ ({Math.round(dims.length * 12)}″) wide × {dims.width}′ ({Math.round(dims.width * 12)}″) deep × {dims.height}′ ({Math.round(dims.height * 12)}″) tall · Holds {tierCount * traysPerTier} × 1020 trays
                </div>
              </div>
            );
          })() : (
            <div className="bg-zinc-950/70 border border-zinc-800/80 rounded-xl p-3.5 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-zinc-300 flex items-center gap-1.5">
                  <Sliders className="w-3.5 h-3.5 text-emerald-400" />
                  {isCropItem ? 'Pot / Container Dimensions (L × W × H)' : 'Item Dimensions (L × W × H)'}
                </span>
                <span className="font-mono text-emerald-400 text-xs">
                  Footprint: {(currentItem.dimensions.length * currentItem.dimensions.width).toFixed(2)} sq ft
                </span>
              </div>
              {isCropItem && (
                <div className="text-[10px] font-mono text-zinc-400">
                  Overall with {currentItem.category === 'plant' ? 'canopy' : 'fruit bodies'}: {currentItem.dimensions.length}′ × {currentItem.dimensions.width}′ × {currentItem.dimensions.height}′
                  {currentItem.category === 'plant' && (
                    <> · plant {currentItem.heightInches.toFixed(0)}″ tall, {currentItem.canopyWidthInches.toFixed(0)}″ canopy</>
                  )}
                </div>
              )}

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="text-[10px] font-mono uppercase text-zinc-400 block mb-1">
                    Length ({itemSizeDims.unit})
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min="0.1"
                    max="20"
                    value={parseFloat(itemSizeDims.length.toFixed(2))}
                    onChange={e => handleItemDimensionChange('length', parseFloat(e.target.value))}
                    className="w-full bg-zinc-900 border border-zinc-750 focus:border-emerald-500 rounded-lg px-2.5 py-1 text-xs font-mono text-zinc-100"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-mono uppercase text-zinc-400 block mb-1">
                    Width ({itemSizeDims.unit})
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min="0.1"
                    max="20"
                    value={parseFloat(itemSizeDims.width.toFixed(2))}
                    onChange={e => handleItemDimensionChange('width', parseFloat(e.target.value))}
                    className="w-full bg-zinc-900 border border-zinc-750 focus:border-emerald-500 rounded-lg px-2.5 py-1 text-xs font-mono text-zinc-100"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-mono uppercase text-zinc-400 block mb-1">
                    Height ({itemSizeDims.unit})
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min="0.1"
                    max="20"
                    value={parseFloat(itemSizeDims.height.toFixed(2))}
                    onChange={e => handleItemDimensionChange('height', parseFloat(e.target.value))}
                    className="w-full bg-zinc-900 border border-zinc-750 focus:border-emerald-500 rounded-lg px-2.5 py-1 text-xs font-mono text-zinc-100"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Editable 3D Position in Enclosure: X, Y, Z */}
          {(() => {
            const containerName = currentTent ? currentTent.name : room.name;
            const containerDims = currentTent ? currentTent.dimensions : room.dimensions;
            const curPos = currentItem.position || { x: 1.0, y: 1.0, z: 0 };

            return (
              <div className="bg-zinc-950/70 border border-zinc-800/80 rounded-xl p-3.5 space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-zinc-300 flex items-center gap-1.5">
                    <Move className="w-3.5 h-3.5 text-sky-400" />
                    3D Spatial Position in {containerName} (X, Y, Z)
                  </span>
                  <span className="font-mono text-sky-400 text-xs">
                    Enclosure: {containerDims.length}′ × {containerDims.width}′ × {containerDims.height}′
                  </span>
                </div>

                <StandsOnSelect
                  thing={{ kind: 'item', item: currentItem }}
                  room={room}
                  tent={currentTent}
                  onMove={position => onUpdateItem({ ...currentItem, position }, selectedParentTentId)}
                />

                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="text-[10px] font-mono uppercase text-zinc-400 block mb-1">
                      X Center (ft)
                    </label>
                    <CommitNumberInput
                      step={0.05}
                      min={0}
                      max={containerDims.length}
                      value={curPos.x}
                      onCommit={v => handleItemPositionChange({ x: v })}
                      className="w-full bg-zinc-900 border border-zinc-750 focus:border-sky-500 rounded-lg px-2.5 py-1 text-xs font-mono text-zinc-100"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-mono uppercase text-zinc-400 block mb-1">
                      Y Center (ft)
                    </label>
                    <CommitNumberInput
                      step={0.05}
                      min={0}
                      max={containerDims.width}
                      value={curPos.y}
                      onCommit={v => handleItemPositionChange({ y: v })}
                      className="w-full bg-zinc-900 border border-zinc-750 focus:border-sky-500 rounded-lg px-2.5 py-1 text-xs font-mono text-zinc-100"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-mono uppercase text-zinc-400 block mb-1">
                      Z Elevation (ft)
                    </label>
                    <CommitNumberInput
                      step={0.05}
                      min={0}
                      max={containerDims.height}
                      value={curPos.z}
                      onCommit={v => handleItemPositionChange({ z: v })}
                      className="w-full bg-zinc-900 border border-zinc-750 focus:border-sky-500 rounded-lg px-2.5 py-1 text-xs font-mono text-zinc-100"
                    />
                  </div>
                </div>

                <div className="text-[10px] text-zinc-500 font-mono">
                  {describePositionRange(currentItem.dimensions, containerDims)}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="text-[10px] text-zinc-400">Position Presets:</span>
                  <button
                    type="button"
                    onClick={() => {
                      handleItemPositionChange({ z: 0 });
                    }}
                    className="px-2 py-0.5 rounded bg-zinc-850 hover:bg-zinc-800 text-zinc-300 text-[10px] font-mono border border-zinc-750 transition-colors"
                  >
                    Floor (Z=0)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      handleItemPositionChange({ z: Math.max(0, parseFloat((containerDims.height - 1.2).toFixed(1))) });
                    }}
                    className="px-2 py-0.5 rounded bg-zinc-850 hover:bg-zinc-800 text-zinc-300 text-[10px] font-mono border border-zinc-750 transition-colors"
                  >
                    Ceiling / Hanging (Z={Math.max(0, parseFloat((containerDims.height - 1.2).toFixed(1)))}′)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      handleItemPositionChange({ z: 2.5 });
                    }}
                    className="px-2 py-0.5 rounded bg-zinc-850 hover:bg-zinc-800 text-zinc-300 text-[10px] font-mono border border-zinc-750 transition-colors"
                  >
                    Bench / Shelf (Z=2.5′)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      handleItemPositionChange({ x: containerDims.length / 2, y: containerDims.width / 2 });
                    }}
                    className="px-2 py-0.5 rounded bg-zinc-850 hover:bg-zinc-800 text-zinc-300 text-[10px] font-mono border border-zinc-750 transition-colors"
                  >
                    Center Alignment
                  </button>
                </div>
              </div>
            );
          })()}

          {/* Notes Field */}
          <div>
            <label className="text-[11px] font-semibold text-zinc-400 block mb-1">
              Cultivator Notes
            </label>
            <textarea
              value={currentItem.notes || ''}
              onChange={e => {
                if (currentItem) {
                  onUpdateItem({
                    ...currentItem,
                    notes: e.target.value
                  }, selectedParentTentId);
                }
              }}
              placeholder="Log nutrient feedings, training techniques, or observations..."
              className="w-full h-16 bg-zinc-950 border border-zinc-800 rounded-xl p-2.5 text-xs text-zinc-300 focus:outline-none focus:border-emerald-500 resize-none"
            />
          </div>
        </div>

        {/* Location & Move Card */}
        <div className="bg-zinc-950/70 border border-zinc-800/80 rounded-xl p-3.5 flex flex-col justify-between">
          <div>
            <span className="text-[11px] font-mono uppercase text-zinc-400 block mb-2">
              Placement Location
            </span>
            <div className="text-xs text-zinc-300 space-y-2">
              <div className="flex justify-between py-1 border-b border-zinc-850">
                <span className="text-zinc-400">Current Container:</span>
                <span className="font-semibold text-emerald-400">{parentName}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-zinc-850">
                <span className="text-zinc-400">Category:</span>
                <span className="font-mono capitalize text-zinc-200">{currentItem.category}</span>
              </div>
              {currentItem.category === 'plant' && currentItem.rackSlot && (() => {
                const plant = currentItem as PlantItem;
                const containerItems = currentTent ? currentTent.items : room.items;
                const rack = containerItems.find(i => i.id === plant.rackSlot!.rackId);
                if (!rack || !isGrowRack(rack)) return null;
                return (
                  <div className="py-1 border-b border-zinc-850 space-y-1.5">
                    <div className="flex justify-between gap-2">
                      <span className="text-zinc-400 shrink-0">Grow Rack:</span>
                      <button
                        type="button"
                        onClick={() => props.onSelectItem(rack.id, selectedParentTentId)}
                        className="text-right text-emerald-400 hover:text-emerald-300"
                      >
                        {describeRackSlot(rack, plant.rackSlot!)}
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        // Pot up: lift it out of its cell into a 1-gal pot on the floor, in open space
                        const { rackSlot: _cell, containerDimensions: _cellSize, position: _pos, ...rest } = plant;
                        const potted: PlantItem = { ...rest, containerType: 'plastic_nursery_pot', containerVolumeGallons: 1 };
                        onUpdateItem(placeItemInFreeSpace(syncItemGeometry(potted), room, currentTent), selectedParentTentId);
                      }}
                      className="w-full px-2 py-1 rounded-lg bg-emerald-800/70 hover:bg-emerald-700 text-emerald-100 text-[11px] font-semibold"
                    >
                      Pot Up into a 1-gal Pot
                    </button>
                  </div>
                );
              })()}
            </div>
          </div>

          <div className="pt-3 border-t border-zinc-800 text-[11px] text-zinc-400">
            <span>All changes automatically saved to browser storage.</span>
          </div>
        </div>
      </div>

      {/* SPECIFIC ACTIONS & GAUGES BASED ON ITEM TYPE */}
      <PlantCard {...props} />

      <MushroomCard {...props} />

      <EquipmentCard {...props} />

      {/* SPECIFIC ACTIONS & GAUGES FOR PERSON */}
      {currentItem.category === 'person' && (() => {
        const person = currentItem as PersonItem;
        return (
          <div className="space-y-4">
            <NpcDossier
              person={person}
              room={room}
              selectedParentTentId={selectedParentTentId}
              onUpdatePerson={(updated) => onUpdateItem(updated, selectedParentTentId)}
              onUpdateRoom={onUpdateRoom}
              onAddHarvestsToFacility={onAddHarvestsToFacility}
              simTime={simTime || Date.now()}
            />

            {/* Removal Button Banner */}
            <div className="flex items-center justify-between p-3.5 bg-rose-950/20 border border-rose-900/40 rounded-xl">
              <div>
                <span className="text-xs font-semibold text-rose-300 block">Remove Person from Facility</span>
                <span className="text-[11px] text-zinc-400">Biological respiration, worker routines, and body heat emission will immediately stop.</span>
              </div>
              <button
                type="button"
                onClick={() => setShowDeleteConfirm(true)}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold transition-colors flex items-center gap-1.5 shadow-md shadow-rose-950/40"
              >
                <Trash2 className="w-4 h-4" />
                <span>Remove Person</span>
              </button>
            </div>
          </div>
        );
      })()}

      {/* SPECIFIC ACTIONS & GAUGES FOR PET */}
      {currentItem.category === 'pet' && (() => {
        const pet = currentItem as PetItem;
        return (
          <div className="bg-zinc-950/80 border border-rose-950 rounded-xl p-4 space-y-4">
            <div className="flex items-center justify-between border-b border-zinc-800 pb-2">
              <div className="flex items-center gap-2">
                {pet.petType === 'cat' ? <Cat className="w-5 h-5 text-rose-400" /> : <Dog className="w-5 h-5 text-rose-400" />}
                <h4 className="text-sm font-bold text-zinc-100">Biological Pet Companion &amp; Respiration</h4>
              </div>
              <span className="text-xs font-mono uppercase px-2.5 py-0.5 rounded-full bg-rose-950 text-rose-300 border border-rose-800 font-semibold">
                {pet.petType.replace('_', ' ')}
              </span>
            </div>

            {/* Pet Telemetry Grid */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-3">
                <div className="flex justify-between text-xs text-zinc-400 mb-1">
                  <span>CO₂ Exhalation Rate</span>
                  <span className="font-mono font-bold text-rose-400">{pet.co2RateLitersPerHour} L/hr</span>
                </div>
                <div className="text-[11px] text-zinc-400">
                  Naturally exhales carbon dioxide into {parentName} during breath cycles.
                </div>
              </div>

              <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-3">
                <div className="flex justify-between text-xs text-zinc-400 mb-1">
                  <span>Body Warmth</span>
                  <span className="font-mono font-bold text-amber-400">{pet.heatOutputWatts} Watts</span>
                </div>
                <div className="text-[11px] text-zinc-400">
                  Radiates warm body temperature into the ambient air.
                </div>
              </div>

              <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-3">
                <div className="flex justify-between text-xs text-zinc-400 mb-1">
                  <span>Respiration Vapor</span>
                  <span className="font-mono font-bold text-cyan-400">{pet.moistureLitersPerDay} L/day</span>
                </div>
                <div className="text-[11px] text-zinc-400">
                  Exhaled breath vapor slightly modulates indoor humidity.
                </div>
              </div>
            </div>

            {/* Pet Type Selector */}
            <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-3.5 space-y-2">
              <label className="text-xs font-semibold text-zinc-200 block">
                Adjust Pet Classification:
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {[
                  { type: 'dog_large', label: 'Large Dog (50-85 lbs)', co2: 10, watts: 45, moisture: 0.6 },
                  { type: 'dog_medium', label: 'Medium Dog (25-50 lbs)', co2: 6, watts: 28, moisture: 0.4 },
                  { type: 'dog_small', label: 'Small Dog (<25 lbs)', co2: 3.5, watts: 18, moisture: 0.25 },
                  { type: 'cat', label: 'Domestic Cat (8-15 lbs)', co2: 2.2, watts: 12, moisture: 0.18 },
                ].map(spec => (
                  <button
                    key={spec.type}
                    type="button"
                    onClick={() => {
                      onUpdateItem({
                        ...pet,
                        petType: spec.type as PetType,
                        co2RateLitersPerHour: spec.co2,
                        heatOutputWatts: spec.watts,
                        moistureLitersPerDay: spec.moisture,
                        notes: `Pet occupant (${spec.label}) exhaling ~${spec.co2} L/hr CO₂ with ${spec.watts}W heat.`
                      }, selectedParentTentId);
                    }}
                    className={`p-2 rounded-xl text-xs text-left border transition-all ${
                        pet.petType === spec.type
                          ? 'bg-rose-950 border-rose-500 text-rose-200 ring-1 ring-rose-500'
                          : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900'
                      }`}
                  >
                    <span className="font-semibold block">{spec.label.split(' ')[0]} {spec.label.split(' ')[1]}</span>
                    <span className="font-mono text-[10px] text-zinc-400 block mt-0.5">{spec.co2} L/h · {spec.watts}W</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Removal Button Banner */}
            <div className="flex items-center justify-between p-3.5 bg-rose-950/20 border border-rose-900/40 rounded-xl">
              <div>
                <span className="text-xs font-semibold text-rose-300 block">Remove Pet from Facility</span>
                <span className="text-[11px] text-zinc-400">Biological respiration and body heat emission will immediately stop.</span>
              </div>
              <button
                type="button"
                onClick={() => setShowDeleteConfirm(true)}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold transition-colors flex items-center gap-1.5 shadow-md shadow-rose-950/40"
              >
                <Trash2 className="w-4 h-4" />
                <span>Remove Pet</span>
              </button>
            </div>
          </div>
        );
      })()}

      {/* Landscape / Outdoor Prop Editor */}
      {currentItem.category === 'prop' && (() => {
        const prop = currentItem as PropItem;
        const spec = PROP_CATALOG[prop.propType];
        return (
          <div className="bg-zinc-950/60 border border-zinc-800 rounded-xl p-4 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h4 className="text-sm font-bold text-zinc-100 flex items-center gap-2">
                  <span>{spec.icon}</span>
                  <span>{spec.label} Properties</span>
                </h4>
                <p className="text-[11px] text-zinc-400 mt-0.5">{spec.description}</p>
              </div>
              <button
                type="button"
                onClick={() => setShowDeleteConfirm(true)}
                className="px-3 py-1.5 rounded-lg bg-rose-600/90 hover:bg-rose-500 text-white text-xs font-bold flex items-center gap-1.5 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete {spec.label}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <label className="space-y-1 text-xs">
                <span className="text-zinc-400 font-medium flex justify-between">
                  <span>Rotation</span>
                  <span className="font-mono text-zinc-200">{Math.round(prop.rotationDeg ?? 0)}°</span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={360}
                  step={5}
                  value={prop.rotationDeg ?? 0}
                  onChange={e => onUpdateItem({ ...prop, rotationDeg: Number(e.target.value) }, selectedParentTentId)}
                  className="w-full accent-emerald-500"
                />
              </label>

              <label className="space-y-1 text-xs">
                <span className="text-zinc-400 font-medium flex justify-between">
                  <span>Scale</span>
                  <span className="font-mono text-zinc-200">{(prop.scale ?? 1).toFixed(2)}×</span>
                </span>
                <input
                  type="range"
                  min={0.3}
                  max={3}
                  step={0.05}
                  value={prop.scale ?? 1}
                  onChange={e => onUpdateItem({ ...prop, scale: Number(e.target.value) }, selectedParentTentId)}
                  className="w-full accent-emerald-500"
                />
              </label>

              {spec.supportsColor && (
                <label className="space-y-1 text-xs">
                  <span className="text-zinc-400 font-medium">{spec.isLight ? 'Housing Finish' : 'Wood / Paint Color'}</span>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={prop.color || spec.defaultColor || '#7a6048'}
                      onChange={e => onUpdateItem({ ...prop, color: e.target.value }, selectedParentTentId)}
                      className="h-8 w-12 rounded bg-zinc-900 border border-zinc-700 cursor-pointer"
                    />
                    <span className="text-[11px] font-mono text-zinc-400">{prop.color || spec.defaultColor}</span>
                  </div>
                </label>
              )}
            </div>

            {spec.mountStyle === 'wall' && !spec.isLight && (
              <label className="block space-y-1 text-xs">
                <span className="text-zinc-400 font-medium flex justify-between">
                  <span>Mounting Height (centre)</span>
                  <span className="font-mono text-zinc-200">{(prop.position?.z ?? 0).toFixed(1)} ft</span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={room.dimensions.height}
                  step={0.1}
                  value={prop.position?.z ?? 0}
                  onChange={e => onUpdateItem({ ...prop, position: { ...(prop.position || { x: 0, y: 0 }), z: Number(e.target.value) } }, selectedParentTentId)}
                  className="w-full accent-emerald-500"
                />
              </label>
            )}

            {spec.isLight && (() => {
              const lightMode: OutdoorLightMode = spec.isRoomLight ? (prop.lightMode === 'off' ? 'off' : 'on') : prop.lightMode ?? 'auto';
              const lightColor = prop.lightColor ?? spec.defaultLightColor ?? '#ffd28a';
              const lightIntensity = prop.lightIntensity ?? spec.defaultLightIntensity ?? 1.0;
              const daylight = getDaylightFromSimTime(simTime ?? Date.now());
              const effOutput = getEffectiveOutdoorLightOutput(prop, daylight);
              const isCurrentlyLit = effOutput > 0.02;
              const mountZ = prop.position?.z ?? spec.defaultMountHeightFt ?? 0;
              const nowMs = simTime ?? Date.now();
              const watts = getLampWatts(prop, new Date(nowMs).getHours() + new Date(nowMs).getMinutes() / 60);
              const plantLightAt = createRoomPlantLight(room, nowMs);
              const plantPpfds = room.items
                .filter(i => i.category === 'plant')
                .map(p => plantLightAt(p).lamps.find(l => l.id === prop.id)?.ppfd ?? 0)
                .filter(ppfd => ppfd > 0);

              return (
                <div className="rounded-xl bg-zinc-900/70 border border-zinc-800 p-3.5 space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-amber-200">{spec.isRoomLight ? 'Room Light Controls' : 'Outdoor Lighting Controls'}</span>
                    <span className={`text-[11px] font-mono px-2 py-0.5 rounded border ${
                      isCurrentlyLit
                        ? 'bg-amber-950/60 border-amber-700/60 text-amber-300'
                        : 'bg-zinc-900 border-zinc-700 text-zinc-400'
                    }`}>
                      {isCurrentlyLit ? `ON · ${Math.round(effOutput * 100)}%` : 'OFF'}
                    </span>
                  </div>

                  <p className="text-[11px] text-zinc-400">
                    Using <span className="font-mono text-zinc-200">{watts.toFixed(0)} W</span>.{' '}
                    {plantPpfds.length > 0
                      ? `Reaches ${plantPpfds.length} plant${plantPpfds.length === 1 ? '' : 's'}, up to ${Math.round(Math.max(...plantPpfds))} μmol. Lower it for more.`
                      : 'Reaches no plants.'}{' '}
                    Walls and tents block it.
                  </p>

                  {/* Mode Toggle: Auto (Dusk-to-Dawn, yard lights only) / On / Off */}
                  <div className={`grid ${spec.isRoomLight ? 'grid-cols-2' : 'grid-cols-3'} gap-1.5`}>
                    {([
                      { id: 'auto', label: 'Auto (Dusk–Dawn)' },
                      { id: 'on', label: 'On' },
                      { id: 'off', label: 'Off' },
                    ] as const).filter(opt => !spec.isRoomLight || opt.id !== 'auto').map(opt => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onUpdateItem({ ...prop, lightMode: opt.id }, selectedParentTentId)}
                        className={`px-2 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                          lightMode === opt.id
                            ? 'bg-amber-500/20 border-amber-500/70 text-amber-200'
                            : 'bg-zinc-950/60 border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:border-zinc-700'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  {/* Light Color + Presets & Brightness */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-2 text-xs">
                      <span className="text-zinc-400 font-medium block">Light Color</span>
                      <div className="flex items-center gap-2 flex-wrap">
                        <input
                          type="color"
                          value={lightColor}
                          onChange={e => onUpdateItem({ ...prop, lightColor: e.target.value }, selectedParentTentId)}
                          className="h-8 w-11 rounded bg-zinc-950 border border-zinc-700 cursor-pointer"
                        />
                        {OUTDOOR_LIGHT_COLOR_PRESETS.map(preset => (
                          <button
                            key={preset.color}
                            type="button"
                            onClick={() => onUpdateItem({ ...prop, lightColor: preset.color }, selectedParentTentId)}
                            className={`px-2 py-1 rounded-md border text-[10px] font-medium flex items-center gap-1.5 transition-colors ${
                              lightColor.toLowerCase() === preset.color.toLowerCase()
                                ? 'border-amber-400 bg-zinc-800 text-zinc-100'
                                : 'border-zinc-800 bg-zinc-950/70 text-zinc-400 hover:text-zinc-200'
                            }`}
                          >
                            <span
                              className="w-2.5 h-2.5 rounded-full border border-zinc-600"
                              style={{ backgroundColor: preset.color }}
                            />
                            <span>{preset.label}</span>
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-3 text-xs">
                      <label className="block space-y-1">
                        <span className="text-zinc-400 font-medium flex justify-between">
                          <span>Brightness</span>
                          <span className="font-mono text-zinc-200">{Math.round(lightIntensity * 100)}%</span>
                        </span>
                        <input
                          type="range"
                          min={0.1}
                          max={2.0}
                          step={0.05}
                          value={lightIntensity}
                          onChange={e => onUpdateItem({ ...prop, lightIntensity: Number(e.target.value) }, selectedParentTentId)}
                          className="w-full accent-amber-400"
                        />
                      </label>

                      <label className="block space-y-1">
                        <span className="text-zinc-400 font-medium flex justify-between">
                          <span>Mounting Height</span>
                          <span className="font-mono text-zinc-200">{mountZ.toFixed(1)} ft</span>
                        </span>
                        <input
                          type="range"
                          min={0}
                          max={spec.mountStyle === 'ceiling' ? Math.max(0, room.dimensions.height - prop.dimensions.height) : Math.max(12, Math.round(room.dimensions.height + 6))}
                          step={spec.mountStyle === 'ceiling' ? 0.05 : 0.2}
                          value={mountZ}
                          onChange={e => {
                            const nextZ = Number(e.target.value);
                            const pos = prop.position || { x: 0, y: 0, z: 0 };
                            onUpdateItem({ ...prop, position: { ...pos, z: nextZ } }, selectedParentTentId);
                          }}
                          className="w-full accent-emerald-500"
                        />
                      </label>
                    </div>
                  </div>
                </div>
              );
            })()}

            <label className="block space-y-1 text-xs">
              <span className="text-zinc-400 font-medium">Notes</span>
              <input
                type="text"
                value={prop.notes || ''}
                placeholder="Optional note..."
                onChange={e => onUpdateItem({ ...prop, notes: e.target.value }, selectedParentTentId)}
                className="w-full bg-zinc-900 border border-zinc-700 rounded-lg px-2.5 py-1.5 text-zinc-100 text-xs outline-none focus:border-emerald-500"
              />
            </label>
          </div>
        );
      })()}

      {/* Delete Confirmation Modal */}
      {showDeleteConfirm && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-zinc-900 border border-zinc-800 rounded-2xl max-w-md w-full p-6 shadow-2xl text-zinc-100">
            <h3 className="text-lg font-bold text-zinc-100 flex items-center gap-2">
              <Trash2 className="w-5 h-5 text-rose-400" />
              Delete {currentItem.name}?
            </h3>
            <p className="text-sm text-zinc-400 mt-2">
              Are you sure you want to remove this {currentItem.category} from {parentName}?
              {isGrowRack(currentItem) && (() => {
                const sown = (currentTent ? currentTent.items : room.items).filter(i => i.category === 'plant' && i.rackSlot?.rackId === currentItem.id).length;
                return sown > 0 ? ` The ${sown} plant${sown === 1 ? '' : 's'} in its trays will be removed with it.` : null;
              })()}
            </p>
            <div className="mt-6 flex justify-end gap-3">
              <button
                onClick={() => setShowDeleteConfirm(false)}
                className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-sm font-medium transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  onDeleteItem(currentItem!.id, selectedParentTentId);
                  setShowDeleteConfirm(false);
                }}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-medium transition-colors shadow-lg shadow-rose-900/30"
              >
                Confirm Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Room Confirmation Modal */}
      {showDeleteRoomConfirm && onDeleteRoom && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-zinc-900 border border-zinc-800 rounded-2xl max-w-md w-full p-6 shadow-2xl text-zinc-100">
            <h3 className="text-lg font-bold text-zinc-100 flex items-center gap-2">
              <Trash2 className="w-5 h-5 text-rose-400" />
              Delete Room: {room.name}?
            </h3>
            <p className="text-sm text-zinc-400 mt-2">
              Are you sure you want to delete this room? All {room.tents.length} tents, crops, mushrooms, and equipment located in this room will be permanently removed.
            </p>
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowDeleteRoomConfirm(false)}
                className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-sm font-medium transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  onDeleteRoom(room.id);
                  setShowDeleteRoomConfirm(false);
                }}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-medium transition-colors shadow-lg shadow-rose-900/30"
              >
                Confirm Delete Room
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 3D Crop Growth Timelapse Modal */}
      {show3dGrowthTimelapse && currentItem && (currentItem.category === 'plant' || currentItem.category === 'mushroom') && (
        <CropGrowth3DViewer
          crop={currentItem as PlantItem | MushroomItem}
          isOpen={show3dGrowthTimelapse}
          onClose={() => setShow3dGrowthTimelapse(false)}
          onApplyStage={(stage, progress) => {
            if (currentItem!.category === 'plant') {
              onUpdateItem({
                ...currentItem!,
                stage: stage as PlantStage,
                stageProgress: Math.round(progress)
              }, selectedParentTentId);
            } else {
              onUpdateItem({
                ...currentItem!,
                stage: stage as MushroomItem['stage'],
                stageProgress: Math.round(progress)
              }, selectedParentTentId);
            }
          }}
        />
      )}
    </div>
  );
};
