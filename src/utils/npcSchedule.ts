import type { NpcSchedule, PersonItem, PersonRole } from '../types/sim';

/**
 * NPC work shifts and breaks. Pure functions of the person and the sim clock (local time, like the rest of the sim).
 * A person counts as present in the grow space only while working: off shift and on breaks they are elsewhere
 * (home, the break room), so they neither work nor breathe, warm or humidify the room or tent they're placed in.
 */

export const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MINUTE_MS = 60_000;

/** A typical 8-hour day shift every day (crops need daily care), with two short breaks and a lunch break. */
export const DEFAULT_WORK_SCHEDULE: NpcSchedule = {
  mode: 'shift',
  startHour: 8,
  endHour: 16,
  days: [0, 1, 2, 3, 4, 5, 6],
  breaks: [
    { atHour: 10, minutes: 15 },
    { atHour: 12, minutes: 30 },
    { atHour: 14.5, minutes: 15 }
  ]
};

/** Residents live on site. */
export const RESIDENT_SCHEDULE: NpcSchedule = { mode: 'always', startHour: 8, endHour: 16, days: [0, 1, 2, 3, 4, 5, 6], breaks: [] };

export const defaultScheduleForRole = (role: PersonRole): NpcSchedule =>
  role === 'resident' ? RESIDENT_SCHEDULE : DEFAULT_WORK_SCHEDULE;

/** The person's schedule: their own, else their role's default. */
export function getNpcSchedule(person: Pick<PersonItem, 'role' | 'workerSettings'>): NpcSchedule {
  return person.workerSettings?.schedule || defaultScheduleForRole(person.role || 'resident');
}

export type NpcDutyStatus = 'working' | 'break' | 'off_shift';

/** Is a minute of the day (0-1439) on `day` (0 = Sunday) inside the shift? Shifts may run past midnight. */
function inShift(s: NpcSchedule, day: number, minute: number): boolean {
  const start = Math.round(s.startHour * 60);
  const end = Math.round(s.endHour * 60);
  if (start === end) return s.days.includes(day); // a 24-hour shift
  if (start < end) return s.days.includes(day) && minute >= start && minute < end;
  // Overnight: the evening part belongs to today's shift, the early-morning part to yesterday's
  return (minute >= start && s.days.includes(day)) || (minute < end && s.days.includes((day + 6) % 7));
}

/** The break (set as a clock time and length) covering this minute of the day, if any. */
function onBreakAt(s: NpcSchedule, minute: number): NpcSchedule['breaks'][number] | undefined {
  return s.breaks.find(b => {
    const from = Math.round(b.atHour * 60);
    const to = from + b.minutes;
    // A break may also cross midnight (on an overnight shift)
    return to <= 1440 ? minute >= from && minute < to : minute >= from || minute < to - 1440;
  });
}

const fmtTime = (hour: number) => {
  const h = Math.floor(((hour % 24) + 24) % 24);
  const m = Math.round((hour - Math.floor(hour)) * 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
};
export const formatScheduleTime = fmtTime;

/** Where the person is at this sim time, and a short line for the UI. */
export function getNpcPresence(person: Pick<PersonItem, 'role' | 'workerSettings' | 'breakUntil'>, simTime: number): {
  status: NpcDutyStatus;
  label: string;
} {
  if (person.breakUntil && simTime < person.breakUntil) {
    return { status: 'break', label: `On a break until ${fmtTime(new Date(person.breakUntil).getHours() + new Date(person.breakUntil).getMinutes() / 60)}` };
  }
  const s = getNpcSchedule(person);
  if (s.mode === 'always') return { status: 'working', label: 'On site' };
  const d = new Date(simTime);
  const day = d.getDay();
  const minute = d.getHours() * 60 + d.getMinutes();
  if (!inShift(s, day, minute)) {
    return { status: 'off_shift', label: `Off shift · ${nextShiftLabel(s, simTime)}` };
  }
  const brk = onBreakAt(s, minute);
  if (brk) {
    return { status: 'break', label: `${brk.minutes >= 30 ? 'Lunch break' : 'Break'} until ${fmtTime(brk.atHour + brk.minutes / 60)}` };
  }
  return { status: 'working', label: `On shift until ${fmtTime(s.endHour)}` };
}

/** "back 08:00 Mon"-style text for the next shift start. */
function nextShiftLabel(s: NpcSchedule, simTime: number): string {
  if (s.days.length === 0) return 'no work days set';
  const d = new Date(simTime);
  const nowMinute = d.getHours() * 60 + d.getMinutes();
  const start = Math.round(s.startHour * 60);
  for (let ahead = 0; ahead <= 7; ahead++) {
    const day = (d.getDay() + ahead) % 7;
    if (!s.days.includes(day)) continue;
    if (ahead === 0 && nowMinute >= start) continue;
    return `back ${fmtTime(s.startHour)}${ahead === 0 ? '' : ahead === 1 ? ' tomorrow' : ` ${DAY_NAMES[day]}`}`;
  }
  return `back ${fmtTime(s.startHour)}`;
}

/** Is the person in the grow space (working) at this sim time? */
export const isNpcPresent = (person: Pick<PersonItem, 'role' | 'workerSettings' | 'breakUntil'>, simTime: number) =>
  getNpcPresence(person, simTime).status === 'working';

/**
 * Share of the step ending at `simTime` (lasting `elapsedMinutes`) the person spent in the grow space, sampled every
 * 5 minutes, so a 1-minute tick and a 6-hour skip both count the right amount of breathing, heat and moisture.
 */
export function getNpcPresenceFraction(
  person: Pick<PersonItem, 'role' | 'workerSettings' | 'breakUntil'>,
  simTime: number,
  elapsedMinutes: number
): number {
  const steps = Math.max(1, Math.ceil(elapsedMinutes / 5));
  let present = 0;
  for (let i = 0; i < steps; i++) {
    const t = simTime - elapsedMinutes * MINUTE_MS + ((i + 0.5) / steps) * elapsedMinutes * MINUTE_MS;
    if (isNpcPresent(person, t)) present++;
  }
  return present / steps;
}

/** Presence share for any occupant: people follow their schedule, pets are always there. */
export function getOccupantPresenceFraction(item: { category: string }, simTime?: number, elapsedMinutes?: number): number {
  if (item.category !== 'person' || simTime === undefined) return 1;
  return getNpcPresenceFraction(item as PersonItem, simTime, elapsedMinutes ?? 1);
}
