import { InteriorWall, Room } from '../types/sim';

export interface InteriorWallDoorSnap {
  wall: InteriorWall;
  offsetFt: number; // clamped distance along wall from (x1, y1)
  x: number; // world floor X of door center
  y: number; // world floor Y of door center
  distFt: number; // perpendicular/clamped distance from query point
}

/**
 * Projects a floor point (x, y) onto every constructed interior wall that is long enough
 * for a 3 ft door (>= 3.8 ft) and returns the closest snap within `snapDistFt`.
 */
export function findInteriorWallDoorSnap(
  x: number,
  y: number,
  room: Room,
  snapDistFt = 2.5
): InteriorWallDoorSnap | null {
  let best: InteriorWallDoorSnap | null = null;
  for (const wall of room.interiorWalls || []) {
    const dx = wall.x2 - wall.x1;
    const dy = wall.y2 - wall.y1;
    const len = Math.hypot(dx, dy);
    if (len < 3.8) continue;
    const rawProj = ((x - wall.x1) * dx + (y - wall.y1) * dy) / len;
    const clampedSeg = Math.max(0, Math.min(len, rawProj));
    const closestX = wall.x1 + (clampedSeg / len) * dx;
    const closestY = wall.y1 + (clampedSeg / len) * dy;
    const distFt = Math.hypot(x - closestX, y - closestY);
    if (distFt > snapDistFt) continue;

    const offsetFt = Math.max(1.8, Math.min(len - 1.8, Math.round(rawProj * 2) / 2));
    const doorX = wall.x1 + (offsetFt / len) * dx;
    const doorY = wall.y1 + (offsetFt / len) * dy;
    if (!best || distFt < best.distFt) {
      best = { wall, offsetFt, x: doorX, y: doorY, distFt };
    }
  }
  return best;
}

export interface DetectedRoomZone {
  id: string;
  name: string;
  areaSqFt: number;
  volumeCuFt: number;
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  center: { x: number; y: number };
  doorCount: number;
}

export interface RoomZonePartition {
  stepFt: number;
  cols: number;
  rows: number;
  /** Zone index per grid cell (-1 = wall cell or tiny sliver). */
  grid: Int16Array;
  zones: DetectedRoomZone[];
}

const MIN_ZONE_AREA_SQFT = 9;

/** Distance from point (px, py) to segment (x1, y1)-(x2, y2). */
function pointToSegmentDist(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function zoneLabelForIndex(idx: number, total: number): string {
  if (total <= 1) return 'Main Room';
  if (idx < 26) return `Room ${String.fromCharCode(65 + idx)}`;
  return `Room ${idx + 1}`;
}

/**
 * Partitions a room's floor plan into distinct enclosed sub-rooms formed by the room's
 * perimeter walls plus constructed `interiorWalls`. A doorway inside a wall counts as
 * closing the room boundary (with its door tracked in `doorCount`), while open gaps
 * between wall segments merge the adjacent spaces into one zone.
 */
export function partitionRoomByWalls(room: Room): RoomZonePartition {
  const { length: L, width: W, height: H } = room.dimensions;
  const walls = room.interiorWalls || [];

  // Choose grid resolution so even large rooms stay fast (< ~10,000 cells)
  const rawStep = Math.max(0.5, Math.sqrt((L * W) / 4800));
  const stepFt = Math.round(rawStep * 2) / 2 || 0.5;
  const cols = Math.max(2, Math.ceil(L / stepFt));
  const rows = Math.max(2, Math.ceil(W / stepFt));
  const totalCells = cols * rows;
  const grid = new Int16Array(totalCells);
  grid.fill(-2); // -2 = unvisited open cell, -1 = wall cell

  // Fast path: no interior walls → entire footprint is a single enclosed room
  if (walls.length === 0) {
    grid.fill(0);
    const areaSqFt = Math.round(L * W * 10) / 10;
    return {
      stepFt,
      cols,
      rows,
      grid,
      zones: [
        {
          id: `${room.id}-zone-0`,
          name: room.name || 'Main Room',
          areaSqFt,
          volumeCuFt: Math.round(areaSqFt * H),
          bounds: { minX: 0, minY: 0, maxX: L, maxY: W },
          center: { x: L / 2, y: W / 2 },
          doorCount: (room.placedDoors || []).length,
        },
      ],
    };
  }

  // Mark cells intersected by constructed interior walls as sealed boundaries.
  // Use slightly more than half a cell diagonal so diagonal walls never leak diagonally.
  const wallHitRadius = stepFt * 0.62;
  for (let r = 0; r < rows; r++) {
    const cy = (r + 0.5) * stepFt;
    for (let c = 0; c < cols; c++) {
      const cx = (c + 0.5) * stepFt;
      for (const w of walls) {
        const thick = (w.thicknessFt ?? 0.36) * 0.5;
        if (pointToSegmentDist(cx, cy, w.x1, w.y1, w.x2, w.y2) <= Math.max(wallHitRadius, thick)) {
          grid[r * cols + c] = -1;
          break;
        }
      }
    }
  }

  // 4-connected BFS flood fill so diagonal wall corners cleanly separate spaces
  const queue = new Int32Array(totalCells);
  const rawZones: Array<{
    cellCount: number;
    sumX: number;
    sumY: number;
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
    idx: number;
  }> = [];

  for (let start = 0; start < totalCells; start++) {
    if (grid[start] !== -2) continue;
    const zIdx = rawZones.length;
    let qHead = 0;
    let qTail = 0;
    queue[qTail++] = start;
    grid[start] = zIdx;

    let cellCount = 0;
    let sumX = 0;
    let sumY = 0;
    let minX = L;
    let minY = W;
    let maxX = 0;
    let maxY = 0;

    while (qHead < qTail) {
      const cur = queue[qHead++];
      const cr = Math.floor(cur / cols);
      const cc = cur - cr * cols;
      const wx = Math.min(L, (cc + 0.5) * stepFt);
      const wy = Math.min(W, (cr + 0.5) * stepFt);
      cellCount++;
      sumX += wx;
      sumY += wy;
      if (wx < minX) minX = wx;
      if (wx > maxX) maxX = wx;
      if (wy < minY) minY = wy;
      if (wy > maxY) maxY = wy;

      if (cc > 0 && grid[cur - 1] === -2) {
        grid[cur - 1] = zIdx;
        queue[qTail++] = cur - 1;
      }
      if (cc + 1 < cols && grid[cur + 1] === -2) {
        grid[cur + 1] = zIdx;
        queue[qTail++] = cur + 1;
      }
      if (cr > 0 && grid[cur - cols] === -2) {
        grid[cur - cols] = zIdx;
        queue[qTail++] = cur - cols;
      }
      if (cr + 1 < rows && grid[cur + cols] === -2) {
        grid[cur + cols] = zIdx;
        queue[qTail++] = cur + cols;
      }
    }

    rawZones.push({ cellCount, sumX, sumY, minX, minY, maxX, maxY, idx: zIdx });
  }

  // Keep valid enclosed zones (>= MIN_ZONE_AREA_SQFT), sorted stably by top-left centroid
  const cellArea = stepFt * stepFt;
  const kept = rawZones
    .filter(z => z.cellCount * cellArea >= MIN_ZONE_AREA_SQFT)
    .sort((a, b) => {
      const ay = Math.round((a.sumY / a.cellCount) / 2);
      const by = Math.round((b.sumY / b.cellCount) / 2);
      if (ay !== by) return ay - by;
      return a.sumX / a.cellCount - b.sumX / b.cellCount;
    });

  // Fallback if walls covered almost everything
  if (kept.length === 0) {
    return {
      stepFt,
      cols,
      rows,
      grid,
      zones: [
        {
          id: `${room.id}-zone-0`,
          name: room.name || 'Main Room',
          areaSqFt: Math.round(L * W * 10) / 10,
          volumeCuFt: Math.round(L * W * H),
          bounds: { minX: 0, minY: 0, maxX: L, maxY: W },
          center: { x: L / 2, y: W / 2 },
          doorCount: (room.placedDoors || []).length,
        },
      ],
    };
  }

  const remap = new Map<number, number>();
  kept.forEach((z, newIdx) => remap.set(z.idx, newIdx));
  for (let i = 0; i < totalCells; i++) {
    const old = grid[i];
    if (old >= 0) grid[i] = remap.get(old) ?? -1;
  }

  // Normalize zone area so total area matches L*W minus negligible wall thickness
  const keptCells = kept.reduce((s, z) => s + z.cellCount, 0);
  const scaleFactor = keptCells > 0 ? (L * W) / (keptCells * cellArea) : 1;

  // Count how many interior wall doors touch each zone
  const doorCounts = new Int16Array(kept.length);
  for (const w of walls) {
    if (!w.hasDoorway) continue;
    const dx = w.x2 - w.x1;
    const dy = w.y2 - w.y1;
    const len = Math.hypot(dx, dy);
    if (len < 3.8) continue;
    const off = Math.max(1.8, Math.min(len - 1.8, w.doorOffsetFt ?? len / 2));
    const mx = w.x1 + (off / len) * dx;
    const my = w.y1 + (off / len) * dy;
    const nx = (-dy / len) * (stepFt * 1.1);
    const ny = (dx / len) * (stepFt * 1.1);
    const touched = new Set<number>();
    for (const [tx, ty] of [[mx + nx, my + ny], [mx - nx, my - ny]]) {
      const c = Math.max(0, Math.min(cols - 1, Math.floor(tx / stepFt)));
      const r = Math.max(0, Math.min(rows - 1, Math.floor(ty / stepFt)));
      const z = grid[r * cols + c];
      if (z >= 0) touched.add(z);
    }
    touched.forEach(z => doorCounts[z]++);
  }

  // Count perimeter doors touching each zone
  for (const pd of room.placedDoors || []) {
    const off = pd.offsetFt;
    let tx = L / 2;
    let ty = W / 2;
    if (pd.wall === 'left') { tx = stepFt * 0.5; ty = off; }
    else if (pd.wall === 'right') { tx = L - stepFt * 0.5; ty = off; }
    else if (pd.wall === 'back') { tx = off; ty = stepFt * 0.5; }
    else { tx = off; ty = W - stepFt * 0.5; }
    const c = Math.max(0, Math.min(cols - 1, Math.floor(tx / stepFt)));
    const r = Math.max(0, Math.min(rows - 1, Math.floor(ty / stepFt)));
    const z = grid[r * cols + c];
    if (z >= 0) doorCounts[z]++;
  }

  const zones: DetectedRoomZone[] = kept.map((z, newIdx) => {
    const cx = z.sumX / z.cellCount;
    const cy = z.sumY / z.cellCount;
    const areaSqFt = Math.max(MIN_ZONE_AREA_SQFT, Math.round(z.cellCount * cellArea * scaleFactor * 10) / 10);
    const id = `${room.id}-zone-${Math.round(cx)}x${Math.round(cy)}`;
    return {
      id,
      name: zoneLabelForIndex(newIdx, kept.length),
      areaSqFt,
      volumeCuFt: Math.round(areaSqFt * H),
      bounds: {
        minX: Math.round(Math.max(0, z.minX - stepFt * 0.5) * 10) / 10,
        minY: Math.round(Math.max(0, z.minY - stepFt * 0.5) * 10) / 10,
        maxX: Math.round(Math.min(L, z.maxX + stepFt * 0.5) * 10) / 10,
        maxY: Math.round(Math.min(W, z.maxY + stepFt * 0.5) * 10) / 10,
      },
      center: {
        x: Math.round(cx * 10) / 10,
        y: Math.round(cy * 10) / 10,
      },
      doorCount: doorCounts[newIdx],
    };
  });

  return { stepFt, cols, rows, grid, zones };
}

/**
 * Returns the index of the enclosed zone containing point (x, y), or -1 if outside the footprint.
 * If (x, y) happens to sit right on a thin wall cell, searches immediate neighboring cells.
 */
export function findZoneIndexAtPoint(partition: RoomZonePartition, x: number, y: number): number {
  const { cols, rows, stepFt, grid, zones } = partition;
  if (zones.length === 0) return -1;
  const maxL = cols * stepFt;
  const maxW = rows * stepFt;
  if (x < 0 || y < 0 || x > maxL || y > maxW) return -1;

  const c0 = Math.max(0, Math.min(cols - 1, Math.floor(x / stepFt)));
  const r0 = Math.max(0, Math.min(rows - 1, Math.floor(y / stepFt)));
  const direct = grid[r0 * cols + c0];
  if (direct >= 0) return direct;

  // Nearby fallback if point lands exactly on a wall centerline
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      const r = r0 + dr;
      const c = c0 + dc;
      if (r < 0 || r >= rows || c < 0 || c >= cols) continue;
      const val = grid[r * cols + c];
      if (val >= 0) return val;
    }
  }
  return 0;
}
