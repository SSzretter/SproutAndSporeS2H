import React from 'react';
import { Minus, Plus } from 'lucide-react';
import { EquipmentItem, TrayInsertType } from '../../types/sim';
import { CommitNumberInput } from '../CommitNumberInput';
import { TRAY_INSERTS, TRAY_INSERT_TYPES } from '../../utils/growRacks';
import {
  editShelf, getLowestShelfIn, getMaxShelves, getPostHeightIn, getShelfHeightsIn, getShelfLabel, getShelfTiers, getTraysPerShelf, POST_MAX_IN, POST_MIN_IN,
  setShelfTrays, SHELF_MIN_GAP_IN, ShelfEdit
} from '../../utils/shelves';

/** Size, casters and shelves of a wire shelf unit. `issueFor` says why a change isn't possible right now. */
export const ShelfConfigFields: React.FC<{
  shelf: EquipmentItem;
  onChange: (next: EquipmentItem) => void;
  issueFor?: (next: EquipmentItem) => string | null;
  trays?: 'unit' | 'shelf'; // one switch for the whole unit, or a choice per shelf
}> = ({ shelf, onChange, issueFor, trays = 'shelf' }) => {
  const heights = getShelfHeightsIn(shelf);
  const tiers = getShelfTiers(shelf);
  const postIn = getPostHeightIn(shelf);
  const count = heights.length;
  const holdsTrays = getTraysPerShelf(shelf.dimensions) > 0;
  const [refused, setRefused] = React.useState<string | null>(null);

  // A refused number is put back by remounting the fields
  const [attempt, setAttempt] = React.useState(0);
  const apply = (next: EquipmentItem) => {
    const issue = issueFor?.(next) ?? null;
    setRefused(issue);
    if (issue) setAttempt(n => n + 1);
    else onChange(next);
  };
  const edit = (e: ShelfEdit) => apply(editShelf(shelf, e));
  const button = 'p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 disabled:opacity-40';
  const input = 'w-16 bg-zinc-900 border border-zinc-700 focus:border-emerald-500 rounded-lg px-2 py-1 font-mono text-zinc-100';
  const inches = (ft: number) => Math.round(ft * 120) / 10;

  return (
    <div key={attempt} className="space-y-3 text-xs">
      <div className="flex flex-wrap items-end gap-3">
        {([
          ['Width', inches(shelf.dimensions.length), 12, 96, (v: number) => edit({ lengthIn: v })],
          ['Depth', inches(shelf.dimensions.width), 12, 96, (v: number) => edit({ widthIn: v })],
          ['Post height', postIn, POST_MIN_IN, Math.max(POST_MAX_IN, postIn), (v: number) => edit({ heightIn: v })]
        ] as const).map(([label, value, min, max, commit]) => (
          <label key={label} className="space-y-1">
            <span className="text-zinc-400 block">{label} (in)</span>
            <CommitNumberInput min={min} max={max} step={0.5} value={value} onCommit={commit} className={input} />
          </label>
        ))}
        <div className="space-y-1">
          <span className="text-zinc-400 block">Shelves</span>
          <div className="flex items-center gap-2">
            <button type="button" aria-label="Remove a shelf" className={button} disabled={count <= 1} onClick={() => edit({ count: count - 1 })}><Minus className="w-3 h-3" /></button>
            <span className="font-mono text-zinc-100 w-4 text-center">{count}</span>
            <button type="button" aria-label="Add a shelf" className={button} disabled={count >= getMaxShelves(postIn, shelf.shelfCasters)} onClick={() => edit({ count: count + 1 })}><Plus className="w-3 h-3" /></button>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap gap-x-5 gap-y-1.5 text-zinc-300">
        <label className="flex items-center gap-2">
          <input type="checkbox" className="accent-emerald-500" checked={!!shelf.shelfCasters} onChange={e => edit({ casters: e.target.checked })} />
          Casters
        </label>
        {trays === 'unit' && (
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              className="accent-emerald-500"
              disabled={!holdsTrays}
              checked={tiers.some(t => t.trays > 0)}
              onChange={e => apply(heights.reduce((s, _, i) => setShelfTrays(s, i, e.target.checked ? 'cells_72' : null), shelf))}
            />
            Seed trays on the shelves
          </label>
        )}
      </div>

      <div className="space-y-1">
        {heights.map((h, i) => ({ h, i })).reverse().map(({ h, i }) => (
          <div key={i} className="flex items-center gap-2">
            <span className="text-zinc-400 w-24 shrink-0">{getShelfLabel(i, count)}</span>
            <CommitNumberInput
              min={i === 0 ? getLowestShelfIn(shelf.shelfCasters) : heights[i - 1] + SHELF_MIN_GAP_IN}
              max={i === count - 1 ? postIn : heights[i + 1] - SHELF_MIN_GAP_IN}
              step={0.5}
              value={h}
              onCommit={v => edit({ heightsIn: heights.map((x, xi) => (xi === i ? v : x)) })}
              className={input}
            />
            <span className="text-zinc-500 shrink-0">in up</span>
            {trays === 'shelf' && (
              <select
                aria-label="Seed trays on this shelf"
                value={tiers[i].trays > 0 ? tiers[i].insert : ''}
                disabled={!holdsTrays}
                onChange={e => apply(setShelfTrays(shelf, i, (e.target.value || null) as TrayInsertType | null))}
                className="flex-1 min-w-0 bg-zinc-900 border border-zinc-700 focus:border-emerald-500 rounded-lg px-2 py-1 text-zinc-200 disabled:opacity-50"
              >
                <option value="">No seed trays</option>
                {TRAY_INSERT_TYPES.map(t => <option key={t} value={t}>Seed trays: {TRAY_INSERTS[t].label}</option>)}
              </select>
            )}
          </div>
        ))}
      </div>
      {refused && <p className="text-amber-400">{refused}</p>}
    </div>
  );
};
