import React from 'react';
import { Clock, Plus, X } from 'lucide-react';
import type { NpcSchedule, PersonItem } from '../types/sim';
import { DAY_NAMES, defaultScheduleForRole, DEFAULT_WORK_SCHEDULE, getNpcPresence, getNpcSchedule, formatScheduleTime } from '../utils/npcSchedule';

interface Props {
  person: PersonItem;
  simTime: number;
  onChange: (schedule: NpcSchedule) => void;
}

const toHour = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) + (m || 0) / 60;
};

/** Work shift, work days and breaks for one NPC. Away (off shift or on a break) means not in the grow space at all. */
export const NpcScheduleEditor: React.FC<Props> = ({ person, simTime, onChange }) => {
  const schedule = getNpcSchedule(person);
  const presence = getNpcPresence(person, simTime);
  const set = (patch: Partial<NpcSchedule>) => onChange({ ...schedule, ...patch });
  const isShift = schedule.mode === 'shift';
  const shiftHours = ((schedule.endHour - schedule.startHour + 24) % 24) || 24;
  const breakMinutes = schedule.breaks.reduce((sum, b) => sum + b.minutes, 0);
  const isDefault = JSON.stringify(schedule) === JSON.stringify(defaultScheduleForRole(person.role));

  const statusColor = presence.status === 'working' ? 'bg-emerald-400' : presence.status === 'break' ? 'bg-amber-400' : 'bg-zinc-500';

  return (
    <div className="bg-zinc-950/70 border border-zinc-800 rounded-xl p-4 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h4 className="text-xs font-bold text-zinc-200 uppercase tracking-wider flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-sky-400" /> Work Shift &amp; Breaks
          </h4>
          <p className="text-[11px] text-zinc-400">
            Off shift and on breaks {person.name} is out of the grow space: no work, and no breath CO₂, body heat or moisture in here.
          </p>
        </div>
        <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-zinc-900 border border-zinc-700/80 text-[11px] text-zinc-200">
          <span className={`w-2 h-2 rounded-full ${statusColor}`} />
          {presence.label}
        </div>
      </div>

      {/* On site all the time, or shift work */}
      <div className="flex flex-wrap items-center gap-2">
        {([['shift', 'Works shifts'], ['always', 'Always on site (lives here)']] as const).map(([mode, label]) => (
          <button
            key={mode}
            type="button"
            onClick={() => set(mode === 'shift' && schedule.mode !== 'shift' && schedule.breaks.length === 0
              ? { ...DEFAULT_WORK_SCHEDULE }
              : { mode })}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
              schedule.mode === mode ? 'bg-sky-950 border-sky-600 text-sky-200' : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            {label}
          </button>
        ))}
        {!isDefault && (
          <button
            type="button"
            onClick={() => onChange({ ...defaultScheduleForRole(person.role) })}
            className="ml-auto px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-zinc-900 border border-zinc-700 text-zinc-300 hover:bg-zinc-800"
          >
            Reset to role default
          </button>
        )}
      </div>

      {isShift && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-3 space-y-2">
              <div className="flex items-center justify-between text-xs text-zinc-300 font-medium">
                <span>Shift hours</span>
                <span className="font-mono text-[11px] text-zinc-500">
                  {shiftHours} h on site, {(shiftHours - breakMinutes / 60).toFixed(2).replace(/\.?0+$/, '')} h working
                </span>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <input
                  type="time"
                  step={900}
                  value={formatScheduleTime(schedule.startHour)}
                  onChange={e => e.target.value && set({ startHour: toHour(e.target.value) })}
                  className="bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1 font-mono text-zinc-100"
                  aria-label="Shift start"
                />
                <span className="text-zinc-500">to</span>
                <input
                  type="time"
                  step={900}
                  value={formatScheduleTime(schedule.endHour)}
                  onChange={e => e.target.value && set({ endHour: toHour(e.target.value) })}
                  className="bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1 font-mono text-zinc-100"
                  aria-label="Shift end"
                />
                {schedule.endHour < schedule.startHour && <span className="text-[10px] text-sky-400">overnight</span>}
              </div>
            </div>

            <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-3 space-y-2">
              <div className="text-xs text-zinc-300 font-medium">Work days</div>
              <div className="flex flex-wrap gap-1">
                {DAY_NAMES.map((name, day) => {
                  const on = schedule.days.includes(day);
                  return (
                    <button
                      key={name}
                      type="button"
                      aria-pressed={on}
                      onClick={() => set({ days: on ? schedule.days.filter(d => d !== day) : [...schedule.days, day].sort() })}
                      className={`w-10 py-1 rounded-md text-[11px] font-semibold border transition-colors ${
                        on ? 'bg-sky-950 border-sky-600 text-sky-200' : 'bg-zinc-950 border-zinc-800 text-zinc-500 hover:text-zinc-300'
                      }`}
                    >
                      {name}
                    </button>
                  );
                })}
              </div>
              {schedule.days.length < 7 && (
                <p className="text-[10px] text-amber-400/90">Nobody from this shift tends the crops on days off.</p>
              )}
            </div>
          </div>

          <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-3 space-y-2">
            <div className="flex items-center justify-between text-xs text-zinc-300 font-medium">
              <span>Breaks (away from the grow space)</span>
              <button
                type="button"
                onClick={() => set({ breaks: [...schedule.breaks, { atHour: (schedule.startHour + 2) % 24, minutes: 15 }] })}
                className="flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] bg-zinc-950 border border-zinc-700 text-zinc-300 hover:bg-zinc-800"
              >
                <Plus className="w-3 h-3" /> Add break
              </button>
            </div>
            {schedule.breaks.length === 0 && <p className="text-[11px] text-zinc-500">No breaks.</p>}
            <div className="flex flex-wrap gap-2">
              {schedule.breaks.map((b, i) => (
                <div key={i} className="flex items-center gap-1.5 bg-zinc-950 border border-zinc-800 rounded-lg px-2 py-1 text-xs">
                  <input
                    type="time"
                    step={300}
                    value={formatScheduleTime(b.atHour)}
                    onChange={e => e.target.value && set({ breaks: schedule.breaks.map((x, j) => (j === i ? { ...x, atHour: toHour(e.target.value) } : x)) })}
                    className="bg-transparent font-mono text-zinc-100"
                    aria-label={`Break ${i + 1} start`}
                  />
                  <select
                    value={b.minutes}
                    onChange={e => set({ breaks: schedule.breaks.map((x, j) => (j === i ? { ...x, minutes: Number(e.target.value) } : x)) })}
                    className="bg-zinc-900 border border-zinc-700 rounded px-1 py-0.5 text-zinc-200"
                    aria-label={`Break ${i + 1} length`}
                  >
                    {[10, 15, 20, 30, 45, 60].map(m => <option key={m} value={m}>{m} min</option>)}
                  </select>
                  <button
                    type="button"
                    onClick={() => set({ breaks: schedule.breaks.filter((_, j) => j !== i) })}
                    className="p-0.5 rounded text-zinc-500 hover:text-rose-400"
                    aria-label={`Remove break ${i + 1}`}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
