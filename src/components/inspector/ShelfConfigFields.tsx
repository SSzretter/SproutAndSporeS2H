import React from 'react';
import { Minus, Plus } from 'lucide-react';
import { CommitNumberInput } from '../CommitNumberInput';
import { defaultPostSections, getMaxShelves, getPostSections, getShelfCount, getShelfHeightsIn, SHELF_MIN_GAP_IN, ShelfConfig } from '../../utils/shelves';

/** Shelf count, post height and middle shelf heights. `issueFor` says why a change isn't possible right now. */
export const ShelfConfigFields: React.FC<{
  config: ShelfConfig;
  onChange: (next: ShelfConfig) => void;
  issueFor?: (next: ShelfConfig) => string | null;
}> = ({ config, onChange, issueFor }) => {
  const count = getShelfCount(config);
  const sections = getPostSections(config);
  const heights = getShelfHeightsIn(config);
  const [refused, setRefused] = React.useState<string | null>(null);

  const withCount = (n: number): ShelfConfig => ({ shelfCount: n, shelfPostSections: defaultPostSections(n), shelfMiddleIn: undefined });
  const apply = (next: ShelfConfig) => {
    const issue = issueFor?.(next) ?? null;
    setRefused(issue);
    if (!issue) onChange(next);
  };
  const button = 'p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 disabled:opacity-40';

  return (
    <div className="space-y-3 text-xs">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <div className="flex items-center gap-2">
          <span className="text-zinc-400">Shelves</span>
          <button type="button" aria-label="Remove a shelf" className={button} disabled={count <= 2} onClick={() => apply(withCount(count - 1))}><Minus className="w-3 h-3" /></button>
          <span className="font-mono text-zinc-100 w-4 text-center">{count}</span>
          <button type="button" aria-label="Add a shelf" className={button} disabled={count >= getMaxShelves(2)} onClick={() => apply(withCount(count + 1))}><Plus className="w-3 h-3" /></button>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-zinc-400">Posts</span>
          {([2, 1] as const).map(s => (
            <button
              key={s}
              type="button"
              disabled={count > getMaxShelves(s)}
              onClick={() => apply({ ...config, shelfPostSections: s, shelfMiddleIn: undefined })}
              className={`px-2 py-1 rounded-lg border disabled:opacity-40 ${sections === s ? 'bg-emerald-950 border-emerald-600 text-emerald-300' : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:border-zinc-700'}`}
            >
              {s === 2 ? 'Full height (72″)' : 'Half height (38.5″)'}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-1">
        {heights.map((h, i) => ({ h, i })).reverse().map(({ h, i }) => {
          const middle = i > 0 && i < count - 1;
          return (
            <div key={i} className="flex items-center gap-2">
              <span className="text-zinc-400 w-24">{i === 0 ? 'Bottom shelf' : i === count - 1 ? 'Top shelf' : `Shelf ${i + 1}`}</span>
              {middle ? (
                <CommitNumberInput
                  integer
                  min={Math.ceil(heights[i - 1] + SHELF_MIN_GAP_IN)}
                  max={Math.floor(heights[i + 1] - SHELF_MIN_GAP_IN)}
                  value={h}
                  onCommit={v => apply({ ...config, shelfMiddleIn: heights.slice(1, -1).map((m, mi) => (mi === i - 1 ? v : m)) })}
                  className="w-16 bg-zinc-900 border border-zinc-700 focus:border-emerald-500 rounded-lg px-2 py-0.5 font-mono text-zinc-100"
                />
              ) : (
                <span className="font-mono text-zinc-200 w-16 px-2">{h}</span>
              )}
              <span className="text-zinc-500">in{!middle && (i === 0 ? ' (set by the wheels)' : ' (set by the posts)')}</span>
            </div>
          );
        })}
      </div>
      {refused && <p className="text-amber-400">{refused}</p>}
    </div>
  );
};
