import { ClimateBiome, HouseShellSpec, PropItem, PropType, Room, WallSide } from '../types/sim';
import { createRng, hashString } from './rng';
import { getDoorFloorCoords, Doorway } from './roomDoorways';

export interface PropSpec {
  type: PropType;
  label: string;
  icon: string;
  description: string;
  dimensions: { length: number; width: number; height: number };
  defaultScale: number;
  defaultColor?: string;
  supportsColor?: boolean;
  mountStyle?: 'ground' | 'wall' | 'ceiling';
  defaultMountHeightFt?: number;
  isLight?: boolean;
  isRoomLight?: boolean; // Indoor fixture: simply on or off, never dusk-to-dawn
  defaultLightColor?: string;
  defaultLightIntensity?: number;
  lightWatts?: number; // Electricity a light draws at 100% brightness
}

export const PROP_CATALOG: Record<PropType, PropSpec> = {
  tree: {
    type: 'tree',
    label: 'Tree',
    icon: '🌳',
    description: 'Biome-matched tree (broadleaf, pine, palm, or desert)',
    dimensions: { length: 4.5, width: 4.5, height: 14 },
    defaultScale: 1,
  },
  shrub: {
    type: 'shrub',
    label: 'Shrub',
    icon: '🌿',
    description: 'Decorative garden bush',
    dimensions: { length: 2.5, width: 2.5, height: 2.5 },
    defaultScale: 1.8,
  },
  boulder: {
    type: 'boulder',
    label: 'Boulder',
    icon: '🪨',
    description: 'Natural landscape stone',
    dimensions: { length: 2.8, width: 2.4, height: 1.8 },
    defaultScale: 0.9,
  },
  stump: {
    type: 'stump',
    label: 'Tree Stump',
    icon: '🪵',
    description: 'Weathered wooden stump',
    dimensions: { length: 1.8, width: 1.8, height: 1.5 },
    defaultScale: 1,
  },
  planter_box: {
    type: 'planter_box',
    label: 'Planter Box',
    icon: '🪴',
    description: 'Wooden outdoor planter box',
    dimensions: { length: 3.0, width: 1.6, height: 1.8 },
    defaultScale: 1,
  },
  sprinkler: {
    type: 'sprinkler',
    label: 'Sprinkler',
    icon: '💦',
    description: 'Lawn irrigation sprinkler',
    dimensions: { length: 1.0, width: 1.0, height: 0.9 },
    defaultScale: 1,
  },
  hose_reel: {
    type: 'hose_reel',
    label: 'Hose Post & Reel',
    icon: '🧵',
    description: 'Wooden mounting post with garden hose reel',
    dimensions: { length: 1.0, width: 1.0, height: 3.5 },
    defaultScale: 1,
    defaultColor: '#7c5a3a',
    supportsColor: true,
  },
  watering_can: {
    type: 'watering_can',
    label: 'Watering Can',
    icon: '🚿',
    description: 'Garden watering can',
    dimensions: { length: 1.2, width: 0.9, height: 1.1 },
    defaultScale: 1,
  },
  fence_post: {
    type: 'fence_post',
    label: 'Fence Post',
    icon: '📍',
    description: 'Wooden fence corner / line post',
    dimensions: { length: 0.25, width: 0.25, height: 1.7 },
    defaultScale: 1,
    defaultColor: '#7a6048',
    supportsColor: true,
  },
  fence_segment: {
    type: 'fence_segment',
    label: 'Fence Rail',
    icon: '🪵',
    description: 'Double-rail wooden fence section (rotatable & resizable)',
    dimensions: { length: 4.0, width: 0.16, height: 1.5 },
    defaultScale: 1,
    defaultColor: '#8a6e52',
    supportsColor: true,
  },
  lamp_post: {
    type: 'lamp_post',
    label: 'Lamp Post',
    icon: '🏮',
    description: 'Freestanding yard lantern post with auto dusk-to-dawn glow',
    dimensions: { length: 1.4, width: 1.4, height: 9.5 },
    defaultScale: 1,
    defaultColor: '#2c3036',
    supportsColor: true,
    mountStyle: 'ground',
    isLight: true,
    defaultLightColor: '#ffd28a',
    defaultLightIntensity: 1.0,
    lightWatts: 20,
  },
  wall_sconce: {
    type: 'wall_sconce',
    label: 'Wall Sconce',
    icon: '💡',
    description: 'Exterior wall-mounted lantern (snaps flush to building walls)',
    dimensions: { length: 0.65, width: 0.8, height: 1.6 },
    defaultScale: 1,
    defaultColor: '#30343a',
    supportsColor: true,
    mountStyle: 'wall',
    defaultMountHeightFt: 6.2,
    isLight: true,
    defaultLightColor: '#ffd28a',
    defaultLightIntensity: 1.0,
    lightWatts: 12,
  },
  floodlight: {
    type: 'floodlight',
    label: 'Floodlight',
    icon: '🔦',
    description: 'Dual-head exterior security floodlight (snaps flush to walls)',
    dimensions: { length: 1.25, width: 0.85, height: 0.8 },
    defaultScale: 1,
    defaultColor: '#27272a',
    supportsColor: true,
    mountStyle: 'wall',
    defaultMountHeightFt: 8.2,
    isLight: true,
    defaultLightColor: '#fff3d6',
    defaultLightIntensity: 1.25,
    lightWatts: 40,
  },
  ceiling_light: {
    type: 'ceiling_light',
    label: 'Ceiling Light',
    icon: '💡',
    description: 'Flush LED room light (hangs from the ceiling)',
    dimensions: { length: 4.0, width: 0.9, height: 0.3 },
    defaultScale: 1,
    defaultColor: '#e4e4e7',
    supportsColor: true,
    mountStyle: 'ceiling',
    isLight: true,
    isRoomLight: true,
    defaultLightColor: '#fff0d4',
    defaultLightIntensity: 1.0,
    lightWatts: 40,
  },
  work_light: {
    type: 'work_light',
    label: 'Caged Work Light',
    icon: '🔦',
    description: 'Hanging utility light in a wire cage (hangs from the ceiling)',
    dimensions: { length: 3.8, width: 1.05, height: 2.45 },
    defaultScale: 1,
    mountStyle: 'ceiling',
    isLight: true,
    isRoomLight: true,
    defaultLightColor: '#fff0d4',
    defaultLightIntensity: 0.7,
    lightWatts: 40,
  },
  breaker_panel: {
    type: 'breaker_panel',
    label: 'Breaker Panel',
    icon: '🔌',
    description: 'Electrical breaker box (snaps flush to walls)',
    dimensions: { length: 1.5, width: 1.3, height: 1.7 },
    defaultScale: 1,
    mountStyle: 'wall',
    defaultMountHeightFt: 4.6,
  },
  window: {
    type: 'window',
    label: 'Window',
    icon: '🪟',
    description: 'Wall window that lets daylight (and nearby yard lights) into the room',
    dimensions: { length: 3.2, width: 0.3, height: 3.4 },
    defaultScale: 1,
    defaultColor: '#e4e4e7',
    supportsColor: true,
    mountStyle: 'wall',
    defaultMountHeightFt: 5,
  },
};

export const PROP_LIST: PropSpec[] = Object.values(PROP_CATALOG);

export function createPropItem(
  propType: PropType,
  x: number,
  y: number,
  opts?: {
    id?: string;
    name?: string;
    rotationDeg?: number;
    scale?: number;
    color?: string;
    seed?: number;
    dimensions?: { length: number; width: number; height: number };
    z?: number;
  }
): PropItem {
  const spec = PROP_CATALOG[propType];
  const dims = opts?.dimensions ?? spec.dimensions;
  return {
    id: opts?.id ?? `prop-${propType}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: opts?.name ?? spec.label,
    category: 'prop',
    propType,
    dimensions: {
      length: dims.length,
      width: dims.width,
      height: dims.height,
      unit: 'ft',
    },
    position: {
      x: Math.round(x * 100) / 100,
      y: Math.round(y * 100) / 100,
      z: opts?.z ?? 0,
    },
    rotationDeg: opts?.rotationDeg ?? 0,
    scale: opts?.scale ?? spec.defaultScale,
    color: opts?.color ?? spec.defaultColor,
    seed: opts?.seed,
    ...(spec.isLight
      ? {
          lightMode: spec.isRoomLight ? ('on' as const) : ('auto' as const),
          lightColor: spec.defaultLightColor ?? '#ffd28a',
          lightIntensity: spec.defaultLightIntensity ?? 1.0,
        }
      : {}),
  };
}

export const OUTDOOR_LIGHT_COLOR_PRESETS: Array<{ label: string; color: string }> = [
  { label: 'Warm Amber', color: '#ffd28a' },
  { label: 'Soft White', color: '#fff0d4' },
  { label: 'Cool Daylight', color: '#e2eeff' },
  { label: 'Security White', color: '#f8fafc' },
];

export function isOutdoorLightProp(item: { category?: string; propType?: PropType } | null | undefined): item is PropItem {
  if (!item || item.category !== 'prop' || !item.propType) return false;
  return !!PROP_CATALOG[item.propType]?.isLight;
}

export function isWallMountedProp(propType: PropType): boolean {
  return PROP_CATALOG[propType]?.mountStyle === 'wall';
}

export function isCeilingMountedProp(propType: PropType): boolean {
  return PROP_CATALOG[propType]?.mountStyle === 'ceiling';
}

/** True when a prop stands within the room's walls (outside fixtures sit just past them). */
export function isPropInsideRoom(prop: PropItem, room: Room): boolean {
  const { x, y } = prop.position ?? { x: 0, y: 0 };
  return x >= 0 && x <= room.dimensions.length && y >= 0 && y <= room.dimensions.width;
}

/** Centre of a ceiling fixture for a pointer at (x, y): kept inside the walls, its top against the ceiling. */
export function snapPropToCeiling(x: number, y: number, room: Room, propType: PropType, rotationDeg = 0): { x: number; y: number; z: number } | null {
  if (room.environmentType === 'outdoor_garden') return null;
  const { length: L, width: W, height: H } = room.dimensions;
  const { length, width, height } = PROP_CATALOG[propType].dimensions;
  const a = (rotationDeg * Math.PI) / 180;
  const halfX = (Math.abs(Math.cos(a)) * length + Math.abs(Math.sin(a)) * width) / 2;
  const halfY = (Math.abs(Math.sin(a)) * length + Math.abs(Math.cos(a)) * width) / 2;
  const fit = (v: number, half: number, size: number) =>
    half * 2 >= size ? size / 2 : Math.max(half, Math.min(size - half, Math.round(v * 2) / 2));
  return { x: fit(x, halfX, L), y: fit(y, halfY, W), z: Math.max(0, Math.round((H - height) * 100) / 100) };
}

const MAX_DEFAULT_CEILING_LIGHTS = 7; // plus the work light: OutdoorLightPoolRig lights 8 at most

/**
 * Starter fixtures for an indoor room, as ordinary items: ceiling lights spaced for its size, a breaker panel
 * with a work light by the back-left corner, and high windows in basements.
 */
export function generateDefaultIndoorFixtures(room: Room, doorways: Doorway[]): PropItem[] {
  const { length: L, width: W, height: H } = room.dimensions;
  const id = (name: string) => `fix-${room.id.slice(-8)}-${name}`;
  const props: PropItem[] = [];

  let cols = Math.max(1, Math.round(L / 13));
  let rows = Math.max(1, Math.round(W / 13));
  while (cols * rows > MAX_DEFAULT_CEILING_LIGHTS) {
    if (cols > 1 && (rows === 1 || L / cols <= W / rows)) cols--; else rows--;
  }
  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < rows; r++) {
      const at = snapPropToCeiling(((c + 0.5) * L) / cols, ((r + 0.5) * W) / rows, room, 'ceiling_light');
      if (at) props.push(createPropItem('ceiling_light', at.x, at.y, { id: id(`light-${c}-${r}`), z: at.z }));
    }
  }

  if (L >= 6 && W >= 6 && H >= 6.5) {
    props.push(createPropItem('breaker_panel', 1.3, 0.04, { id: id('breaker'), z: 4.6 }));
    // Along the back wall, unless a door there is in the way
    const doorNear = (side: WallSide) => doorways.some(d => {
      if (d.side !== side) return false;
      const c = getDoorFloorCoords(d, room);
      return (side === 'back' ? c.x : c.y) - 1.8 < 4.2;
    });
    const alongLeft = doorNear('back') && !doorNear('left');
    const z = Math.round((H - PROP_CATALOG.work_light.dimensions.height) * 100) / 100;
    props.push(createPropItem('work_light', alongLeft ? 1.4 : 2.25, alongLeft ? 2.25 : 1.4, { id: id('work-light'), z, rotationDeg: alongLeft ? 90 : 0 }));
  }

  if ((room.floorLevel ?? 0) < 0) {
    const z = Math.max(2.5, H - 1.15);
    const spots: Array<[number, number, number]> = [[L * 0.28, 0.04, 0], [L * 0.72, 0.04, 0], [0.04, W * 0.5, 90], [L - 0.04, W * 0.5, 270]];
    spots.forEach(([x, y, rotationDeg], i) => props.push(createPropItem('window', x, y, {
      id: id(`window-${i}`), name: 'Basement Window', z, rotationDeg, dimensions: { length: 3.2, width: 0.3, height: 1.35 }
    })));
  }
  return props;
}

/** Matches SceneLighting's solar curve: 0 at night, peaking at 1.0 at solar noon (12:00). */
export function getDaylightFromSimTime(simTime: number): number {
  const date = new Date(simTime);
  return getDaylightAtHour(date.getHours() + date.getMinutes() / 60);
}

function getDaylightAtHour(hour: number): number {
  return Math.max(0, Math.sin(((hour - 6) / 12) * Math.PI));
}

/** Watts a lamp draws at an hour of the day (0 when off, or waiting for dusk). */
export function getLampWatts(prop: PropItem, hour: number): number {
  return (PROP_CATALOG[prop.propType]?.lightWatts ?? 0) * getEffectiveOutdoorLightOutput(prop, getDaylightAtHour(hour));
}

/**
 * Returns the effective light output multiplier (0 = off, up to 2.0 = max boost).
 * In 'auto' mode, lights smoothly ramp ON during twilight as daylight falls below 0.32.
 */
export function getEffectiveOutdoorLightOutput(prop: PropItem, daylight: number): number {
  const spec = PROP_CATALOG[prop.propType];
  if (!spec?.isLight) return 0;
  const mode = prop.lightMode ?? 'auto';
  const baseIntensity = Math.max(0.1, Math.min(2.0, prop.lightIntensity ?? spec.defaultLightIntensity ?? 1.0));
  if (mode === 'off') return 0;
  if (mode === 'on' || spec.isRoomLight) return baseIntensity;
  // Smooth dusk-to-dawn ramp: full ON at night (daylight <= 0.04), OFF in bright sun (daylight >= 0.34)
  const t = Math.max(0, Math.min(1, (0.34 - daylight) / 0.3));
  const smooth = t * t * (3 - 2 * t);
  return smooth * baseIntensity;
}

export interface ExteriorWallSnap {
  x: number;
  y: number;
  z: number;
  rotationDeg: number;
  side: WallSide;
  face: 'inside' | 'outside';
}

/**
 * Snaps a wall-mountable outdoor fixture flush to the face of the nearest building wall
 * that is on the same side as the player:
 * - When the player is inside the room, mounts on the interior wall face pointing inward.
 * - When the player is outside, mounts only on exterior wall faces facing the player's side.
 * Returns null when the room has no walls, no valid wall face is reachable, or cursor is too far.
 */
export function snapPropToExteriorWall(
  x: number,
  y: number,
  room: Room,
  propType: PropType,
  playerPos: { x: number; y: number },
  snapThresholdFt = 4.0
): ExteriorWallSnap | null {
  if (room.environmentType === 'outdoor_garden') return null;
  const spec = PROP_CATALOG[propType];
  const { length: L, width: W, height: H } = room.dimensions;
  const wallOffset = 0.04; // flush on wall face without Z-fighting
  const marginX = Math.min(0.6, L * 0.1);
  const marginY = Math.min(0.6, W * 0.1);
  const clampedX = Math.max(marginX, Math.min(L - marginX, Math.round(x * 4) / 4));
  const clampedY = Math.max(marginY, Math.min(W - marginY, Math.round(y * 4) / 4));

  const playerInside = playerPos.x >= 0 && playerPos.x <= L && playerPos.y >= 0 && playerPos.y <= W;

  const candidates: Array<{
    side: WallSide;
    face: 'inside' | 'outside';
    dist: number;
    px: number;
    py: number;
    rotDeg: number;
  }> = [];

  if (playerInside) {
    // Player is inside: only mount on interior faces facing into the room (+Z local = inward)
    candidates.push(
      { side: 'back', face: 'inside', dist: Math.abs(y - 0) + (x < -snapThresholdFt || x > L + snapThresholdFt ? 999 : 0), px: clampedX, py: wallOffset, rotDeg: 0 },
      { side: 'front', face: 'inside', dist: Math.abs(y - W) + (x < -snapThresholdFt || x > L + snapThresholdFt ? 999 : 0), px: clampedX, py: W - wallOffset, rotDeg: 180 },
      { side: 'left', face: 'inside', dist: Math.abs(x - 0) + (y < -snapThresholdFt || y > W + snapThresholdFt ? 999 : 0), px: wallOffset, py: clampedY, rotDeg: 90 },
      { side: 'right', face: 'inside', dist: Math.abs(x - L) + (y < -snapThresholdFt || y > W + snapThresholdFt ? 999 : 0), px: L - wallOffset, py: clampedY, rotDeg: 270 },
    );
  } else {
    // Player is outside: only allow exterior wall faces on the side the player is actually standing on
    if (playerPos.y < 0) {
      candidates.push({ side: 'back', face: 'outside', dist: Math.abs(y - 0) + (x < -snapThresholdFt || x > L + snapThresholdFt ? 999 : 0), px: clampedX, py: -wallOffset, rotDeg: 180 });
    }
    if (playerPos.y > W) {
      candidates.push({ side: 'front', face: 'outside', dist: Math.abs(y - W) + (x < -snapThresholdFt || x > L + snapThresholdFt ? 999 : 0), px: clampedX, py: W + wallOffset, rotDeg: 0 });
    }
    if (playerPos.x < 0) {
      candidates.push({ side: 'left', face: 'outside', dist: Math.abs(x - 0) + (y < -snapThresholdFt || y > W + snapThresholdFt ? 999 : 0), px: -wallOffset, py: clampedY, rotDeg: 270 });
    }
    if (playerPos.x > L) {
      candidates.push({ side: 'right', face: 'outside', dist: Math.abs(x - L) + (y < -snapThresholdFt || y > W + snapThresholdFt ? 999 : 0), px: L + wallOffset, py: clampedY, rotDeg: 90 });
    }
  }

  if (candidates.length === 0) return null;
  const best = candidates.reduce((a, b) => (b.dist < a.dist ? b : a));
  if (best.dist > snapThresholdFt) return null;
  const mountH = Math.min(Math.max(1.5, H - 0.6), spec?.defaultMountHeightFt ?? 6.2);
  return {
    x: Math.round(best.px * 100) / 100,
    y: Math.round(best.py * 100) / 100,
    z: Math.round(mountH * 10) / 10,
    rotationDeg: best.rotDeg,
    side: best.side,
    face: best.face,
  };
}

function scatterPoints(
  rng: () => number,
  count: number,
  area: { x0: number; z0: number; x1: number; z1: number },
  ok: (x: number, z: number) => boolean,
  scaleRange: [number, number]
): Array<{ x: number; z: number; yawDeg: number; scale: number }> {
  const out: Array<{ x: number; z: number; yawDeg: number; scale: number }> = [];
  for (let tries = 0; out.length < count && tries < count * 8; tries++) {
    const x = area.x0 + rng() * (area.x1 - area.x0);
    const z = area.z0 + rng() * (area.z1 - area.z0);
    if (!ok(x, z)) continue;
    out.push({
      x,
      z,
      yawDeg: Math.round(rng() * 360),
      scale: Math.round((scaleRange[0] + rng() * (scaleRange[1] - scaleRange[0])) * 100) / 100,
    });
  }
  return out;
}

/**
 * Generates default editable fence posts & rail segments around an outdoor garden perimeter,
 * leaving openings around every placed doorway on that wall.
 */
function generateGardenFenceProps(room: Room, doorways: Doorway[], idPrefix: string): PropItem[] {
  const { length: L, width: W } = room.dimensions;
  const GAP = 1.8;
  const props: PropItem[] = [];
  const sides: Array<{ side: WallSide; alongX: boolean; len: number; fixed: number }> = [
    { side: 'back', alongX: true, len: L, fixed: 0 },
    { side: 'front', alongX: true, len: L, fixed: W },
    { side: 'left', alongX: false, len: W, fixed: 0 },
    { side: 'right', alongX: false, len: W, fixed: L },
  ];

  for (const { side, alongX, len, fixed } of sides) {
    const doorCenters = doorways
      .filter(d => d.side === side)
      .map(d => {
        const c = getDoorFloorCoords(d, room);
        return alongX ? c.x : c.y;
      })
      .sort((a, b) => a - b);

    // Build solid spans between doorway gaps
    let cursor = 0;
    const spans: Array<[number, number]> = [];
    for (const dc of doorCenters) {
      const start = Math.max(0, dc - GAP);
      const end = Math.min(len, dc + GAP);
      if (start > cursor + 0.2) spans.push([cursor, start]);
      cursor = Math.max(cursor, end);
    }
    if (len > cursor + 0.2) spans.push([cursor, len]);

    let idx = 0;
    for (const [t0, t1] of spans) {
      const segCount = Math.max(1, Math.round((t1 - t0) / 6));
      const step = (t1 - t0) / segCount;
      for (let i = 0; i <= segCount; i++) {
        // Avoid duplicating corner posts twice on adjacent walls
        const t = t0 + i * step;
        const isCornerEnd = (side === 'left' || side === 'right') && (t <= 0.05 || t >= len - 0.05);
        if (isCornerEnd) continue;
        const x = alongX ? t : fixed;
        const y = alongX ? fixed : t;
        props.push(createPropItem('fence_post', x, y, {
          id: `${idPrefix}-post-${side}-${idx++}`,
          name: `Fence Post (${side})`,
        }));
      }
      for (let i = 0; i < segCount; i++) {
        const mid = t0 + (i + 0.5) * step;
        const x = alongX ? mid : fixed;
        const y = alongX ? fixed : mid;
        props.push(createPropItem('fence_segment', x, y, {
          id: `${idPrefix}-rail-${side}-${i}-${idx}`,
          name: `Fence Rail (${side})`,
          rotationDeg: alongX ? 0 : 90,
          dimensions: { length: Math.round(step * 100) / 100, width: 0.16, height: 1.5 },
        }));
      }
    }
  }
  return props;
}

/**
 * Generates the default outdoor yard props for an `outdoor_garden` room OR the surrounding
 * grounds around an indoor building/greenhouse, as real editable & deletable PropItems.
 */
export function generateDefaultOutdoorPropsForRoom(
  room: Room,
  doorways: Doorway[],
  houseShell?: HouseShellSpec
): PropItem[] {
  const { length: L, width: W } = room.dimensions;
  const isOutdoor = room.environmentType === 'outdoor_garden';
  const biome: ClimateBiome = houseShell?.biome || 'temperate_forest';
  const seed = houseShell?.seed ?? hashString(`${room.id}|${L}x${W}|${biome}`);
  const rng = createRng(seed);
  const idPrefix = `init-${room.id.slice(-8)}`;
  const props: PropItem[] = [];
  const outsideDoor = doorways.find(d => d.isExterior) || doorways[0];

  if (isOutdoor) {
    // Editable fence posts & rails around the yard perimeter
    props.push(...generateGardenFenceProps(room, doorways, idPrefix));

    // Corner shrubs
    const corners: Array<[number, number]> = [[1.4, 1.4], [L - 1.4, 1.4], [1.4, W - 1.4], [L - 1.4, W - 1.4]];
    corners.forEach(([x, y], i) => {
      props.push(createPropItem('shrub', x, y, {
        id: `${idPrefix}-shrub-${i}`,
        rotationDeg: Math.round(rng() * 360),
        scale: Math.round((1.5 + rng() * 0.5) * 100) / 100,
      }));
    });

    // Hose post + reel & watering can beside the primary door
    if (outsideDoor) {
      const dc = getDoorFloorCoords(outsideDoor, room);
      const hx = outsideDoor.side === 'left' ? dc.x + 1.1 : outsideDoor.side === 'right' ? dc.x - 1.1 : dc.x + 3.1;
      const hy = outsideDoor.side === 'back' ? dc.y + 1.1 : outsideDoor.side === 'front' ? dc.y - 1.1 : dc.y + 3.1;
      const yaw = outsideDoor.side === 'left' ? 90 : outsideDoor.side === 'right' ? -90 : outsideDoor.side === 'back' ? 0 : 180;
      props.push(createPropItem('hose_reel', Math.max(0.8, Math.min(L - 0.8, hx)), Math.max(0.8, Math.min(W - 0.8, hy)), {
        id: `${idPrefix}-hose`,
        rotationDeg: yaw,
      }));
      props.push(createPropItem('watering_can', Math.max(0.8, Math.min(L - 0.8, hx + 1.1)), Math.max(0.8, Math.min(W - 0.8, hy + 0.6)), {
        id: `${idPrefix}-can`,
        rotationDeg: 35,
      }));
    }

    // Two planter boxes near back edge
    if (L >= 10 && W >= 10) {
      props.push(createPropItem('planter_box', L * 0.3, 1.8, { id: `${idPrefix}-planter-0`, rotationDeg: 0 }));
      props.push(createPropItem('planter_box', L * 0.7, 1.8, { id: `${idPrefix}-planter-1`, rotationDeg: 0 }));
    }

    // One lawn sprinkler
    props.push(createPropItem('sprinkler', L * 0.5, W * 0.5, { id: `${idPrefix}-sprinkler` }));

    // Boulder, stump & surrounding trees outside the fence
    props.push(createPropItem('boulder', -4.2, -4.5, { id: `${idPrefix}-boulder-0`, rotationDeg: 65, scale: 0.75 }));
    props.push(createPropItem('stump', L + 4.0, W + 4.2, { id: `${idPrefix}-stump-0`, rotationDeg: 130 }));

    const trees = scatterPoints(
      rng,
      10,
      { x0: -42, z0: -42, x1: L + 42, z1: W + 42 },
      (x, z) => {
        const dx = Math.max(-x, x - L, 0);
        const dz = Math.max(-z, z - W, 0);
        const gap = Math.hypot(dx, dz);
        return gap > 9 && gap < 36;
      },
      [0.95, 1.2]
    );
    trees.forEach((t, i) => {
      props.push(createPropItem('tree', t.x, t.z, {
        id: `${idPrefix}-tree-${i}`,
        rotationDeg: t.yawDeg,
        scale: t.scale,
        seed: seed + i * 97,
      }));
    });
    return props;
  }

  // Indoor room / greenhouse: editable trees, boulders, hose post & watering can around the real building exterior
  const margin = 48;
  const safeClear = (x: number, z: number) => {
    const dx = Math.max(-5 - x, x - (L + 5), 0);
    const dz = Math.max(-5 - z, z - (W + 5), 0);
    const gap = Math.hypot(dx, dz);
    return gap > 10 && gap < margin - 6;
  };

  const trees = scatterPoints(rng, 12, { x0: -margin, z0: -margin, x1: L + margin, z1: W + margin }, safeClear, [0.95, 1.2]);
  trees.forEach((t, i) => {
    props.push(createPropItem('tree', t.x, t.z, {
      id: `${idPrefix}-tree-${i}`,
      rotationDeg: t.yawDeg,
      scale: t.scale,
      seed: seed + i * 97,
    }));
  });

  const boulders = scatterPoints(rng, 4, { x0: -margin, z0: -margin, x1: L + margin, z1: W + margin }, safeClear, [0.75, 1.25]);
  boulders.forEach((b, i) => {
    props.push(createPropItem('boulder', b.x, b.z, {
      id: `${idPrefix}-boulder-${i}`,
      rotationDeg: b.yawDeg,
      scale: b.scale,
    }));
  });

  // Stump & corner yard hose reel right outside the exterior wall if there is space
  props.push(createPropItem('stump', L + 12, -8, { id: `${idPrefix}-stump-0`, rotationDeg: 110 }));
  props.push(createPropItem('hose_reel', -2.2, W - 2.0, { id: `${idPrefix}-hose`, rotationDeg: -90 }));
  props.push(createPropItem('watering_can', -3.3, W - 1.2, { id: `${idPrefix}-can`, rotationDeg: 40 }));

  return props;
}
