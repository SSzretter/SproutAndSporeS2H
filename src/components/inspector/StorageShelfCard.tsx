import React from 'react';
import { Layers, RotateCw, Sprout } from 'lucide-react';
import { describeLevel, getShelfChangeIssue, getShelfContents } from '../../utils/shelfPlacement';
import { fitsInside, getShelfCount, shelfForTent } from '../../utils/shelves';
import { ShelfConfigFields } from './ShelfConfigFields';
import type { ItemSectionProps, EquipmentLocals } from './types';

export const StorageShelfCard: React.FC<ItemSectionProps & Pick<EquipmentLocals, 'eq'>> = props => {
  const { room, currentTent, selectedParentTentId, onUpdateItem, onSelectItem, onSelectTent, onOpenAddItem, eq } = props;
  const contents = getShelfContents(eq, room, currentTent);
  const count = getShelfCount(eq);
  const turned = { ...eq.dimensions, length: eq.dimensions.width, width: eq.dimensions.length };
  const turnIssue = contents.length > 0 ? 'Empty it before turning it' : fitsInside(turned, (currentTent ?? room).dimensions) ? undefined : "It doesn't fit turned";
  const button = 'px-2 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs flex items-center gap-1.5 disabled:opacity-40';

  return (
    <>
      <div className="bg-zinc-950/80 border border-zinc-800 rounded-xl p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h4 className="text-sm font-bold text-zinc-100 flex items-center gap-2">
            <Layers className="w-4 h-4 text-emerald-400" /> Wire Shelf
          </h4>
          <div className="flex items-center gap-2">
            {currentTent && (
              <button
                type="button"
                disabled={contents.length > 0}
                title={contents.length > 0 ? 'Empty it first' : 'Posts to the roof, one shelf on the floor and one midway'}
                onClick={() => onUpdateItem(shelfForTent(eq, currentTent.dimensions), selectedParentTentId)}
                className={button}
              >
                Fit to tent
              </button>
            )}
            <button
              type="button"
              disabled={!!turnIssue}
              title={turnIssue}
              onClick={() => onUpdateItem({ ...eq, dimensions: turned }, selectedParentTentId)}
              className={button}
            >
              <RotateCw className="w-3 h-3" /> Turn 90°
            </button>
          </div>
        </div>

        <ShelfConfigFields
          shelf={eq}
          onChange={next => onUpdateItem(next, selectedParentTentId)}
          issueFor={next => getShelfChangeIssue(eq, next, room, currentTent)}
        />

        {(
          <div className="space-y-1.5 text-xs border-t border-zinc-800 pt-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-zinc-400">On this shelf</span>
              <button type="button" onClick={() => onOpenAddItem(selectedParentTentId || undefined, eq.id)} className={button}>
                <Sprout className="w-3 h-3 text-emerald-400" /> Add trays or pots
              </button>
            </div>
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
        )}
      </div>
    </>
  );
};
