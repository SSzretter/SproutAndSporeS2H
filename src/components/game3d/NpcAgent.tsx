import { isCeilingMountedProp, isWallMountedProp } from '../../utils/outdoorProps';
import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { Item, PersonItem, PlantItem, MushroomItem, Room, Tent } from '../../types/sim';
import { itemWorldPosition, isCeilingMounted, tentWorldOrigin, Vec3 } from './coords';
import { NpcCharacterModel } from './CharacterModels';
import type { CharacterClip } from './QuaterniusCharacter';
import { getNpcJobs } from '../../utils/npcWorker';

/**
 * A worker NPC moving about in the 3D scene. Purely visual: the person's saved position (and so the room or tent
 * whose air they breathe into) never changes. It follows the sim:
 *  - a new task (currentActionTargetId) → walk to a spot beside the target, then play the job's clip for a while;
 *  - no task → inspection rounds: walk to the next crop (or, for equipment-only jobs, the next unit), look it over,
 *    pause, move on;
 *  - paused / no jobs (residents) → stay at their own spot.
 * Paths go round tents and floor-standing items on a half-foot grid. Coordinates are world feet (x, z).
 */

const CELL = 0.5;
const WALK_FT_PER_S = 3.2;
const TURN_RATE = 8;
const TASK_WORK_S = 4;   // a task's clip plays at least this long (tasks last ~2.5 sim-minutes, seconds at speed)
const INSPECT_S = 2.6;   // reaching in / pointing at a crop
const PAUSE_S = [2.5, 5]; // standing between inspections
// Stepping round the cultivator: start sidestepping inside this distance (ft)
const AVOID_RADIUS_FT = 1.6;
// No closer to the next waypoint for this long (s) → stop avoiding and walk straight through for the rest of the walk
const STUCK_S = 1.2;

interface Rect { minX: number; maxX: number; minZ: number; maxZ: number }
interface Goal { key: string; x: number; z: number; faceX: number; faceZ: number; clip: CharacterClip; workS: number; label: string }

type Phase = 'walk' | 'work' | 'pause';

const ACTION_EMOJI: [string, string][] = [
  ['water', '💧'], ['mist', '🌫️'], ['feed', '🧪'], ['nutrient', '🧪'], ['harvest', '✂️'], ['refill', '🚰'],
  ['empty', '🪣'], ['mix', '🧪'], ['top', '🧪'], ['dos', '🧪'], ['serviced', '🔧']
];

function clipForTask(action: string): CharacterClip {
  if (action.includes('water') || action.includes('mist')) return 'Farm_Watering';
  if (action.includes('harvest')) return 'Farm_Harvest';
  if (action.includes('feed') || action.includes('nutrient')) return 'Farm_PlantSeed';
  if (action.includes('refill') || action.includes('empty') || action.includes('mix') || action.includes('top') || action.includes('dos')) return 'Fixing_Kneeling';
  return 'Interact';
}

const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Everything placed in the room, with the tent it's in. */
function placedItems(room: Room) {
  return [
    ...room.items.map(item => ({ item, tent: undefined as Tent | undefined })),
    ...room.tents.flatMap(t => t.items.map(item => ({ item, tent: t as Tent | undefined })))
  ];
}

const tentRect = (t: Tent, room: Room): Rect => {
  const [x, , z] = tentWorldOrigin(t, room);
  return { minX: x, maxX: x + t.dimensions.length, minZ: z, maxZ: z + t.dimensions.width };
};

/** Walkable grid over the NPC's own space (room floor, or the inside of its tent). */
function buildGrid(area: Rect, blockers: Rect[]) {
  const cols = Math.max(1, Math.floor((area.maxX - area.minX) / CELL));
  const rows = Math.max(1, Math.floor((area.maxZ - area.minZ) / CELL));
  const blocked = new Uint8Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = area.minX + (c + 0.5) * CELL;
      const z = area.minZ + (r + 0.5) * CELL;
      if (blockers.some(b => x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ)) blocked[r * cols + c] = 1;
    }
  }
  const cellOf = (x: number, z: number): [number, number] => [
    Math.min(cols - 1, Math.max(0, Math.floor((x - area.minX) / CELL))),
    Math.min(rows - 1, Math.max(0, Math.floor((z - area.minZ) / CELL)))
  ];
  const centre = (c: number, r: number): [number, number] => [area.minX + (c + 0.5) * CELL, area.minZ + (r + 0.5) * CELL];
  const free = (c: number, r: number) => c >= 0 && r >= 0 && c < cols && r < rows && !blocked[r * cols + c];
  /** The nearest walkable cell to a point (breadth-first). */
  const nearestFree = (x: number, z: number): [number, number] | null => {
    const [c0, r0] = cellOf(x, z);
    if (free(c0, r0)) return [c0, r0];
    for (let ring = 1; ring < Math.max(cols, rows); ring++) {
      let best: [number, number] | null = null;
      let bestD = Infinity;
      for (let dr = -ring; dr <= ring; dr++) {
        for (let dc = -ring; dc <= ring; dc++) {
          if (Math.max(Math.abs(dr), Math.abs(dc)) !== ring || !free(c0 + dc, r0 + dr)) continue;
          const [cx, cz] = centre(c0 + dc, r0 + dr);
          const d = Math.hypot(cx - x, cz - z);
          if (d < bestD) { bestD = d; best = [c0 + dc, r0 + dr]; }
        }
      }
      if (best) return best;
    }
    return null;
  };
  /** Clear straight line between two points (for smoothing the path). */
  const lineFree = (ax: number, az: number, bx: number, bz: number) => {
    const steps = Math.ceil(Math.hypot(bx - ax, bz - az) / (CELL * 0.5));
    for (let i = 1; i < steps; i++) {
      const [c, r] = cellOf(ax + ((bx - ax) * i) / steps, az + ((bz - az) * i) / steps);
      if (!free(c, r)) return false;
    }
    return true;
  };
  /** A* from a point to a point, 8-connected, smoothed. Falls back to a straight line. */
  const path = (fromX: number, fromZ: number, toX: number, toZ: number): [number, number][] => {
    const s = nearestFree(fromX, fromZ);
    const g = nearestFree(toX, toZ);
    if (!s || !g) return [[toX, toZ]];
    const idx = (c: number, r: number) => r * cols + c;
    const start = idx(s[0], s[1]);
    const goal = idx(g[0], g[1]);
    const cost = new Float32Array(cols * rows).fill(Infinity);
    const from = new Int32Array(cols * rows).fill(-1);
    const open: number[] = [start];
    cost[start] = 0;
    const h = (i: number) => Math.hypot((i % cols) - g[0], Math.floor(i / cols) - g[1]);
    while (open.length) {
      let bi = 0;
      for (let i = 1; i < open.length; i++) if (cost[open[i]] + h(open[i]) < cost[open[bi]] + h(open[bi])) bi = i;
      const cur = open.splice(bi, 1)[0];
      if (cur === goal) break;
      const cc = cur % cols;
      const cr = Math.floor(cur / cols);
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if ((!dr && !dc) || !free(cc + dc, cr + dr)) continue;
          if (dr && dc && (!free(cc + dc, cr) || !free(cc, cr + dr))) continue; // no corner cutting
          const n = idx(cc + dc, cr + dr);
          const nc = cost[cur] + (dr && dc ? Math.SQRT2 : 1);
          if (nc < cost[n]) { cost[n] = nc; from[n] = cur; if (!open.includes(n)) open.push(n); }
        }
      }
    }
    if (from[goal] === -1 && goal !== start) return [[toX, toZ]];
    const cells: [number, number][] = [];
    for (let i = goal; i !== -1 && i !== start; i = from[i]) cells.unshift(centre(i % cols, Math.floor(i / cols)));
    cells.push([toX, toZ]);
    // String-pull: skip waypoints that can be seen past
    const out: [number, number][] = [];
    let ax = fromX;
    let az = fromZ;
    let k = 0;
    while (k < cells.length) {
      let far = k;
      for (let j = cells.length - 1; j > k; j--) if (lineFree(ax, az, cells[j][0], cells[j][1])) { far = j; break; }
      out.push(cells[far]);
      [ax, az] = cells[far];
      k = far + 1;
    }
    return out;
  };
  return { path, nearestFree, centre };
}

/** Canvas sprite saying what the NPC is doing, floating over its head. */
function useBubble(text: string | null) {
  const { texture, aspect } = useMemo(() => {
    if (!text) return { texture: null, aspect: 1 };
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d')!;
    const font = '600 30px system-ui, sans-serif';
    ctx.font = font;
    const w = Math.ceil(ctx.measureText(text).width) + 36;
    canvas.width = w;
    canvas.height = 52;
    ctx.font = font;
    ctx.fillStyle = 'rgba(24,24,27,0.88)';
    ctx.strokeStyle = 'rgba(52,211,153,0.8)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(2, 2, w - 4, 48, 22);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#f4f4f5';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 18, 27);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return { texture: tex, aspect: w / 52 };
  }, [text]);
  useEffect(() => () => texture?.dispose(), [texture]);
  return { texture, aspect };
}

export function NpcAgent({ person, room, tent, home, initialYaw, ring, playerRef }: {
  person: PersonItem;
  room: Room;
  /** The tent the person is placed in (they stay inside it), if any. */
  tent?: Tent;
  /** The person's saved position (world feet); the agent group is drawn relative to it. */
  home: Vec3;
  initialYaw: number;
  /** Hover / selection ring, drawn under their feet wherever they've walked to. */
  ring?: React.ReactNode;
  /** The cultivator (room feet: x → world X, y → world Z); NPCs step round them, or walk through if that stalls. */
  playerRef?: React.MutableRefObject<{ x: number; y: number }>;
}) {
  const groupRef = useRef<THREE.Group>(null);
  const turnRef = useRef<THREE.Group>(null);
  const personRef = useRef(person);
  personRef.current = person;
  const roomRef = useRef(room);
  roomRef.current = room;

  const st = useRef({
    x: home[0], z: home[2], yaw: initialYaw, phase: 'pause' as Phase, timer: 0.5, route: [] as [number, number][],
    goal: null as Goal | null, lastTaskKey: '', patrol: 0, clip: 'Idle_Loop' as CharacterClip, walking: false,
    // Getting-stuck guards for the current walk: closest yet to the next waypoint, time without getting closer,
    // whether they've given up avoiding (walking through), and time left before simply arriving
    bestD: Infinity, stuckT: 0, through: false, walkLeft: 0
  });
  // Moved in the editor (a new saved position): start again from there
  useEffect(() => {
    const s = st.current;
    s.x = home[0];
    s.z = home[2];
    s.route = [];
    s.goal = null;
    s.phase = 'pause';
    s.timer = 0.5;
  }, [home[0], home[2]]);

  const [label, setLabel] = React.useState<string | null>(null);
  const labelRef = useRef<string | null>(null);
  const showLabel = (text: string | null) => { if (labelRef.current !== text) { labelRef.current = text; setLabel(text); } };

  // Walkable area and blockers, rebuilt only when the layout changes (not every sim tick)
  const layoutKey = useMemo(() => JSON.stringify([
    room.dimensions, tent?.id,
    room.tents.map(t => [t.position, t.dimensions]),
    (tent ? tent.items : room.items).filter(i => i.category !== 'person').map(i => [i.id, i.position, i.dimensions])
  ]), [room, tent]);
  const grid = useMemo(() => {
    const r = roomRef.current;
    const area: Rect = tent ? tentRect(tent, r) : { minX: 0, maxX: r.dimensions.length, minZ: 0, maxZ: r.dimensions.width };
    const inset = { minX: area.minX + 0.5, maxX: area.maxX - 0.5, minZ: area.minZ + 0.5, maxZ: area.maxZ - 0.5 };
    const blockers: Rect[] = [];
    if (!tent) for (const t of r.tents) { const b = tentRect(t, r); blockers.push({ minX: b.minX - 0.6, maxX: b.maxX + 0.6, minZ: b.minZ - 0.6, maxZ: b.maxZ + 0.6 }); }
    const container = tent ? tent.items : r.items;
    for (const i of container) {
      if (i.category === 'person' || i.category === 'pet') continue;
      if (i.category === 'prop' && (isWallMountedProp(i.propType) || isCeilingMountedProp(i.propType))) continue; // off the floor
      if (i.category === 'equipment' && (isCeilingMounted(i, tent ? tent.dimensions.height : r.dimensions.height) || i.type === 'heat_mat')) continue;
      const [x, , z] = itemWorldPosition(i, r, tent);
      const hl = i.dimensions.length / 2 + 0.35;
      const hw = i.dimensions.width / 2 + 0.35;
      blockers.push({ minX: x - hl, maxX: x + hl, minZ: z - hw, maxZ: z + hw });
    }
    return buildGrid(inset, blockers);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layoutKey]);

  /** Where to stand to work on an item, and where to look. */
  const standFor = (target: Item, targetTent: Tent | undefined): { x: number; z: number; fx: number; fz: number } => {
    const r = roomRef.current;
    const s = st.current;
    const [tx, , tz] = itemWorldPosition(target, r, targetTent);
    let sx: number;
    let sz: number;
    if (targetTent && targetTent.id !== tent?.id) {
      // In another tent: stand just outside the wall nearest the target
      const b = tentRect(targetTent, r);
      const d = [tx - b.minX, b.maxX - tx, tz - b.minZ, b.maxZ - tz];
      const side = d.indexOf(Math.min(...d));
      sx = side === 0 ? b.minX - 1.0 : side === 1 ? b.maxX + 1.0 : tx;
      sz = side === 2 ? b.minZ - 1.0 : side === 3 ? b.maxZ + 1.0 : tz;
    } else {
      const reach = Math.max(target.dimensions.length, target.dimensions.width) / 2 + 1.0;
      const dx = s.x - tx;
      const dz = s.z - tz;
      const len = Math.hypot(dx, dz) || 1;
      sx = tx + (dx / len) * reach;
      sz = tz + (dz / len) * reach;
    }
    const cell = grid.nearestFree(sx, sz);
    if (cell) [sx, sz] = grid.centre(cell[0], cell[1]);
    return { x: sx, z: sz, fx: tx, fz: tz };
  };

  const setGoal = (goal: Goal) => {
    const s = st.current;
    s.goal = goal;
    s.route = grid.path(s.x, s.z, goal.x, goal.z);
    s.phase = 'walk';
    s.bestD = Infinity;
    s.stuckT = 0;
    s.through = false;
    // However the walk goes, it never takes more than twice its length plus a few seconds
    let len = 0;
    let [px, pz] = [s.x, s.z];
    for (const [wx, wz] of s.route) { len += Math.hypot(wx - px, wz - pz); [px, pz] = [wx, wz]; }
    s.walkLeft = (len / WALK_FT_PER_S) * 2 + 4;
  };

  const verbLabel = (action: string, targetName: string) => {
    const lower = action.toLowerCase();
    const emoji = ACTION_EMOJI.find(([k]) => lower.includes(k))?.[1] || '🔧';
    const verb = action.split(' ')[0];
    return `${emoji} ${verb} ${targetName}`;
  };

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.1);
    const s = st.current;
    const p = personRef.current;
    const r = roomRef.current;
    const placed = placedItems(r);
    const action = p.currentAction || '';
    const jobs = getNpcJobs(p);
    const works = (p.workerSettings?.autoWork ?? false) && Object.values(jobs).some(Boolean);

    // 1. A new task from the sim takes over whatever they were doing
    const taskTarget = p.currentActionTargetId ? placed.find(x => x.item.id === p.currentActionTargetId) : undefined;
    const taskKey = taskTarget ? `${taskTarget.item.id}|${action}` : '';
    if (!taskTarget) s.lastTaskKey = ''; // so the same job on the same item later is walked to again
    if (taskTarget && taskKey !== s.lastTaskKey) {
      s.lastTaskKey = taskKey;
      const spot = standFor(taskTarget.item, taskTarget.tent);
      setGoal({ key: taskKey, x: spot.x, z: spot.z, faceX: spot.fx, faceZ: spot.fz, clip: clipForTask(action.toLowerCase()), workS: TASK_WORK_S, label: verbLabel(action, taskTarget.item.name) });
    }

    // 2. Nothing to do: inspection rounds (or stay home if not working)
    if (s.phase === 'pause') {
      s.timer -= dt;
      if (s.timer <= 0) {
        if (!works) {
          const away = Math.hypot(s.x - home[0], s.z - home[2]) > 0.4;
          if (away) setGoal({ key: 'home', x: home[0], z: home[2], faceX: home[0] + Math.sin(initialYaw), faceZ: home[2] + Math.cos(initialYaw), clip: 'Idle_Loop', workS: 0.1, label: '' });
          else s.timer = 3;
        } else {
          const cropJobs = jobs.water || jobs.feed || jobs.mist || jobs.harvest;
          const candidates = placed.filter(({ item, tent: t }) => {
            if (tent && t?.id !== tent.id) return false; // tent workers stay in their tent
            if (cropJobs) return (item.category === 'plant' || item.category === 'mushroom') && !(item as PlantItem | MushroomItem).isHarvested;
            return item.category === 'equipment' && ['humidifier', 'dehumidifier', 'nutrient_reservoir'].includes(item.type);
          }).sort((a, b) => a.item.id.localeCompare(b.item.id));
          if (candidates.length) {
            const pick = candidates[s.patrol++ % candidates.length];
            const spot = standFor(pick.item, pick.tent);
            setGoal({ key: `inspect-${pick.item.id}`, x: spot.x, z: spot.z, faceX: spot.fx, faceZ: spot.fz, clip: 'Interact', workS: INSPECT_S, label: `🔍 Checking ${pick.item.name}` });
          } else {
            s.timer = 4;
          }
        }
      }
    }

    // 3. Walk the route, then work, then pause
    if (s.phase === 'walk' && s.goal) {
      let step = WALK_FT_PER_S * dt;
      while (step > 0 && s.route.length) {
        const [wx, wz] = s.route[0];
        let dx = wx - s.x;
        let dz = wz - s.z;
        const d = Math.hypot(dx, dz);
        if (d <= step) { s.x = wx; s.z = wz; s.route.shift(); step -= d; s.bestD = Infinity; s.stuckT = 0; continue; }
        dx /= d;
        dz /= d;
        // Step round the cultivator when they're close and ahead: veer sideways, away from them
        const pl = playerRef?.current;
        if (pl && !s.through) {
          const ox = pl.x - s.x;
          const oz = pl.y - s.z;
          const od = Math.hypot(ox, oz);
          const ahead = ox * dx + oz * dz;
          if (od < AVOID_RADIUS_FT && ahead > 0 && od < d + 0.5) {
            // Sideways (perpendicular to the heading), pointing away from the cultivator
            const side = -dz * ox + dx * oz > 0 ? -1 : 1;
            const perpX = -dz * side;
            const perpZ = dx * side;
            const push = (1 - od / AVOID_RADIUS_FT) * 1.6;
            const ax = dx + perpX * push - (ox / od) * push * 0.5;
            const az = dz + perpZ * push - (oz / od) * push * 0.5;
            const n = Math.hypot(ax, az) || 1;
            dx = ax / n;
            dz = az / n;
          }
        }
        s.x += dx * step;
        s.z += dz * step;
        s.yaw += wrapAngle(Math.atan2(dx, dz) - s.yaw) * Math.min(1, TURN_RATE * dt);
        step = 0;
        // Stuck? (no closer to the waypoint for a while, e.g. the cultivator standing in a doorway-like gap)
        const nd = Math.hypot(wx - s.x, wz - s.z);
        if (nd < s.bestD - 0.05) { s.bestD = nd; s.stuckT = 0; }
        else if ((s.stuckT += dt) > STUCK_S) s.through = true; // then just walk through them
      }
      s.walkLeft -= dt;
      if (s.walkLeft <= 0 && s.route.length) {
        // Last resort: whatever happened, arrive rather than wander
        [s.x, s.z] = s.route[s.route.length - 1];
        s.route = [];
      }
      if (!s.route.length) { s.phase = 'work'; s.timer = s.goal.workS; }
    }
    if (s.phase !== 'walk' && s.goal) {
      s.yaw += wrapAngle(Math.atan2(s.goal.faceX - s.x, s.goal.faceZ - s.z) - s.yaw) * Math.min(1, TURN_RATE * 0.6 * dt);
    }
    if (s.phase === 'work') {
      s.timer -= dt;
      if (s.timer <= 0) {
        s.phase = 'pause';
        s.timer = s.goal?.key.startsWith('inspect') ? PAUSE_S[0] + (s.patrol * 0.618 % 1) * (PAUSE_S[1] - PAUSE_S[0]) : 1.2;
      }
    }

    s.walking = s.phase === 'walk';
    s.clip = s.phase === 'walk' ? 'Walk_Loop' : s.phase === 'work' && s.goal ? s.goal.clip : 'Idle_Loop';
    const g = s.goal;
    showLabel(!g || !g.label || s.phase === 'pause' ? null : s.phase === 'walk' ? `→ ${g.label}` : g.label);

    if (groupRef.current) groupRef.current.position.set(s.x - home[0], 0, s.z - home[2]);
    if (turnRef.current) turnRef.current.rotation.y = s.yaw;
  });

  const getClip = useMemo(() => () => {
    const s = st.current;
    return s.walking ? { clip: 'Walk_Loop' as CharacterClip, timeScale: 0.8 } : { clip: s.clip };
  }, []);

  const { texture, aspect } = useBubble(label);
  const heightFt = Math.max(3.2, person.dimensions?.height || 5.8);

  return (
    <group ref={groupRef}>
      {ring}
      <group ref={turnRef} rotation={[0, initialYaw, 0]}>
        <NpcCharacterModel person={person} getClip={getClip} />
      </group>
      {texture && (
        <sprite position={[0, heightFt + 0.9, 0]} scale={[0.42 * aspect, 0.42, 1]} renderOrder={10} raycast={() => null}>
          <spriteMaterial map={texture} transparent depthWrite={false} />
        </sprite>
      )}
    </group>
  );
}
