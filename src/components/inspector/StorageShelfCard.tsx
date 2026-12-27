import React from 'react';
import { Layers, RotateCw } from 'lucide-react';
import { describeLevel, getShelfChangeIssue, getShelfContents } from '../../utils/shelfPlacement';
import { getShelfCount, getStorageShelfDimensions, ShelfConfig } from '../../utils/shelves';
import { ShelfConfigFields } from './ShelfConfigFields';
import type { ItemSectionProps, EquipmentLocals } from './types';

export const StorageShelfCard: React.FC<ItemSectionProps & Pick<EquipmentLocals, 'eq'>> = ({ room, currentTent, selectedParentTentId, onUpdateItem, onSelectItem, onSelectTent, eq }) => {
  const contents = getShelfContents(eq, room, currentTent);
  const count = getShelfCount(eq);
  const withConfig = (config: ShelfConfig) => {
    const next = { ...eq, ...config };
    return { ...next, dimensions: getStorageShelfDimensions(next) };
  };
  const inches = (ft: number) => Math.round(ft * 24) / 2;

  return (
    <div className="bg-zinc-950/80 border border-zinc-800 rounded-xl p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h4 className="text-sm font-bold text-zinc-100 flex items-center gap-2">
          <Layers className="w-4 h-4 text-emerald-400" /> Wire Shelf
          <span className="font-mono font-normal text-xs text-zinc-400">
            {inches(eq.dimensions.length)}″ × {inches(eq.dimensions.width)}″ × {inches(eq.dimensions.height)}″
          </span>
        </h4>
        <button
          type="button"
          disabled={contents.length > 0}
          title={contents.length > 0 ? 'Empty it before turning it' : undefined}
          onClick={() => onUpdateItem({ ...eq, dimensions: { ...eq.dimensions, length: eq.dimensions.width, width: eq.dimensions.length } }, selectedParentTentId)}
          className="px-2 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs flex items-center gap-1.5 disabled:opacity-40"
        >
          <RotateCw className="w-3 h-3" /> Turn 90°
        </button>
      </div>

      <ShelfConfigFields
        config={eq}
        onChange={config => onUpdateItem(withConfig({ shelfCount: config.shelfCount, shelfPostSections: config.shelfPostSections, shelfMiddleIn: config.shelfMiddleIn }), selectedParentTentId)}
        issueFor={config => getShelfChangeIssue(eq, withConfig(config), room, currentTent)}
      />

      <div className="space-y-1.5 text-xs border-t border-zinc-800 pt-3">
        <span className="text-zinc-400">On this shelf</span>
        {contents.length === 0 ? (
          <p className="text-zinc-500">Nothing yet. When placing something in the 3D view, point at a shelf.</p>
        ) : contents.map(c => (
          <button
            key={c.id}
            type="button"
            onClick={() => (c.kind === 'tent' ? onSelectTent?.(c.id) : onSelectItem?.(c.id, selectedParentTentId))}
            className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800 hover:border-zinc-700 text-left"
          >
            <span className="text-zinc-200">{c.name}</span>
            <span className="text-zinc-500">{describeLevel(c.level, count)}</span>
          </button>
        ))}
      </div>
    </div>
  );
};
