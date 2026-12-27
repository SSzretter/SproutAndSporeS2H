import React from 'react';
import { PlantItem } from '../../types/sim';
import { hasCells, isPlantPot, pickCells } from '../../utils/planters';
import { describeSpace, hasSpace, putInContainer } from '../../utils/planting';
import { placeItemInFreeSpace, syncItemGeometry } from '../../utils/spatial';
import type { ItemSectionProps } from './types';

/** Moves a plant out of its cell: into an empty pot in the room or its tents, a tray or bed here, or a new pot. */
export const TransplantSelect: React.FC<ItemSectionProps & { plant: PlantItem }> = ({
  plant, room, currentTent, selectedParentTentId, onUpdateItem, onRemoveItems, onSelectItem
}) => {
  const places = [{ id: null as string | null, name: room.name, items: room.items }, ...room.tents.map(t => ({ id: t.id as string | null, name: t.name, items: t.items }))];
  const here = selectedParentTentId ?? null;
  const targets = places.flatMap(place => place.items
    .filter(i => hasSpace(i, place.items) && i.id !== plant.rackSlot?.rackId && (isPlantPot(i) ? !!onRemoveItems : place.id === here))
    .map(planter => ({ planter, place })));

  const move = (value: string) => {
    if (value === 'new') {
      const { rackSlot: _cell, containerDimensions: _size, position: _pos, ...rest } = plant;
      const potted: PlantItem = { ...rest, containerType: 'plastic_nursery_pot', containerVolumeGallons: 1, systemType: 'soil_container' };
      onUpdateItem(placeItemInFreeSpace(syncItemGeometry(potted), room, currentTent), selectedParentTentId);
      return;
    }
    const target = targets.find(t => t.planter.id === value);
    if (!target || !hasSpace(target.planter, target.place.items)) return;
    const { planter, place } = target;
    if (hasCells(planter)) {
      onUpdateItem(putInContainer(plant, planter, pickCells(planter, place.items, 1)[0]), selectedParentTentId);
    } else {
      // The plant takes over the pot, and leaves its cell
      onUpdateItem({ ...putInContainer(plant, planter), name: plant.name.replace(/ \([A-Z]\d+\)$/, '') }, place.id);
      onRemoveItems?.([plant.id], selectedParentTentId);
      onSelectItem(planter.id, place.id);
    }
  };

  return (
    <label className="flex items-center gap-2">
      <span className="text-zinc-400 shrink-0">Move to</span>
      <select value="" onChange={e => move(e.target.value)} className="flex-1 min-w-0 bg-zinc-900 border border-zinc-700 focus:border-emerald-500 rounded-lg px-2 py-1 text-zinc-200">
        <option value="">Stay here</option>
        <option value="new">A new 1 gal pot</option>
        {targets.map(({ planter, place }) => <option key={planter.id} value={planter.id}>{planter.name} · {place.name} ({describeSpace(planter as Parameters<typeof describeSpace>[0], place.items)})</option>)}
      </select>
    </label>
  );
};
