import React from 'react';
import { Position3D, Room, Tent } from '../../types/sim';
import { canGoOnShelf, findFloorSpot, findShelfSpot, getFloorSpot, getShelfChoices, getShelfUnder } from '../../utils/shelfPlacement';

/** Picks the floor or a wire shelf level for an item or tent. Hidden when the room or tent has no wire shelves. */
export const StandsOnSelect: React.FC<{
  thing: Parameters<typeof canGoOnShelf>[0];
  room: Room;
  tent?: Tent;
  onMove: (position: Position3D) => void;
}> = ({ thing, room, tent, onMove }) => {
  const choices = getShelfChoices(thing, room, tent);
  if (choices.length === 0) return null;
  const under = getShelfUnder(thing, room, tent);
  const position = thing.kind === 'tent' ? thing.tent.position : thing.item.position;
  const current = under ? `${under.shelf.id}|${under.level}` : (position?.z ?? 0) > 0.05 ? 'raised' : 'floor';
  const floorFull = current !== 'floor' && thing.kind === 'item' && !findFloorSpot(thing.item, room, tent);

  return (
    <label className="flex items-center gap-2 text-xs">
      <span className="text-zinc-400 shrink-0">Stands on</span>
      <select
        value={current}
        onChange={e => {
          const choice = choices.find(c => `${c.shelf.id}|${c.level}` === e.target.value);
          const spot = choice && findShelfSpot(thing, choice.shelf, choice.level, room, tent).pos;
          if (e.target.value === 'floor') onMove(getFloorSpot(thing, room, tent));
          else if (spot) onMove(spot);
        }}
        className="flex-1 min-w-0 bg-zinc-900 border border-zinc-700 focus:border-emerald-500 rounded-lg px-2 py-1 text-zinc-200"
      >
        <option value="floor" disabled={floorFull}>{tent ? 'The bottom of the tent' : 'The floor'}{floorFull ? ' (no space)' : ''}</option>
        {current === 'raised' && <option value="raised">Hanging / raised</option>}
        {choices.map(c => {
          const key = `${c.shelf.id}|${c.level}`;
          const issue = key === current ? null : findShelfSpot(thing, c.shelf, c.level, room, tent).issue;
          return <option key={key} value={key} disabled={!!issue}>{c.label}{issue ? ` (${issue.toLowerCase()})` : ''}</option>;
        })}
      </select>
    </label>
  );
};
