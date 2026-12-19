import {
  Climate,
  ClimateBiome,
  ConstructionStandard,
  GardenLayoutConfig,
  HouseProperty,
  HouseShellSpec,
  HouseStyle,
  OutdoorLocation,
  OutsideConditions,
  Room,
  SimulationState,
  Staircase
} from '../types/sim';
import { calculateVPD } from './physics';
import { createHvacRegister } from './roomThermal';
import { createRng, hashString } from './rng';

export const HOUSE_STYLE_LABELS: Record<HouseStyle, string> = {
  colonial: '2005 Colonial',
  craftsman: 'Timber Craftsman',
  adobe: 'Desert Adobe',
  bungalow: 'Coastal Bungalow',
  alpine: 'Alpine Chalet',
  townhouse: 'Brick Townhouse'
};

export const BIOME_LABELS: Record<ClimateBiome, string> = {
  temperate_forest: 'Temperate Woodland',
  arid_desert: 'Arid Desert & Scrub',
  coastal_pacific: 'Pacific Evergreen',
  subtropical: 'Subtropical Lush',
  alpine_boreal: 'Alpine & Boreal',
  urban_metro: 'Urban Courtyard'
};

export function classifyBiomeAndStyle(
  lat: number,
  lon: number,
  hintText: string = '',
  outside?: Partial<OutsideConditions>
): { biome: ClimateBiome; style: HouseStyle } {
  const hint = hintText.toLowerCase();
  const absLat = Math.abs(lat);

  // Explicit desert regions & keywords
  const isDesertHint =
    /\b(az|arizona|phoenix|tucson|sedona|nevada|las vegas|reno|nm|new mexico|albuquerque|santa fe|el paso|palm springs|joshua tree|utah|moab|cairo|dubai|riyadh|marrakech|alice springs|atacama)\b/.test(hint);
  const isDesertZone =
    (lat >= 23 && lat <= 37 && lon >= -118 && lon <= -103) || // US Southwest / Sonora
    (lat >= 15 && lat <= 33 && lon >= -12 && lon <= 58) || // Sahara / Arabian
    (lat >= -30 && lat <= -19 && lon >= 115 && lon <= 142); // Australian Outback
  if (isDesertHint || (isDesertZone && (outside?.rh ?? 35) < 55)) {
    return { biome: 'arid_desert', style: 'adobe' };
  }

  // Alpine / Nordic / Mountainous
  const isAlpineHint =
    /\b(denver|boulder|aspen|vail|colorado|bozeman|montana|jackson|wyoming|anchorage|alaska|banff|calgary|whistler|reykjavik|iceland|oslo|bergen|stockholm|helsinki|zurich|innsbruck|chamonix|sapporo)\b/.test(hint);
  if (isAlpineHint || absLat >= 56) {
    return { biome: 'alpine_boreal', style: 'alpine' };
  }

  // Pacific Northwest / Temperate Marine
  const isPacificHint =
    /\b(portland|seattle|eugene|olympia|vancouver|victoria|british columbia|oregon|washington|humboldt|eureka|dublin|edinburgh|glasgow|auckland|wellington)\b/.test(hint);
  if (isPacificHint || (lat >= 43 && lat <= 55 && lon >= -130 && lon <= -121)) {
    return { biome: 'coastal_pacific', style: 'craftsman' };
  }

  // Dense urban metro areas
  const isMetroHint =
    /\b(new york|manhattan|brooklyn|queens|chicago|boston|philadelphia|london|paris|tokyo|berlin|amsterdam|toronto|san francisco)\b/.test(hint);
  if (isMetroHint) {
    return { biome: 'urban_metro', style: 'townhouse' };
  }

  // Subtropical & Tropical latitudes
  const isSubtropicalHint =
    /\b(miami|tampa|orlando|florida|austin|houston|new orleans|honolulu|hawaii|san juan|puerto rico|cancun|bangkok|singapore|sydney|brisbane|rio)\b/.test(hint);
  if (isSubtropicalHint || absLat <= 29) {
    return { biome: 'subtropical', style: 'bungalow' };
  }

  return { biome: 'temperate_forest', style: 'colonial' };
}

const STYLE_PALETTES: Record<
  HouseStyle,
  Array<{ siding: string; trim: string; roof: string; standard: ConstructionStandard; wallR: number; ach: number }>
> = {
  colonial: [
    { siding: '#d5d9de', trim: '#f4f4f5', roof: '#374151', standard: 'colonial_2005', wallR: 19, ach: 0.35 },
    { siding: '#c7d2c8', trim: '#f5f5f4', roof: '#292524', standard: 'colonial_2005', wallR: 19, ach: 0.35 },
    { siding: '#dfd8cc', trim: '#fafaf9', roof: '#3f3f46', standard: 'colonial_2005', wallR: 19, ach: 0.35 }
  ],
  craftsman: [
    { siding: '#5a6b5c', trim: '#b48a5a', roof: '#27272a', standard: 'modern_tight', wallR: 22, ach: 0.28 },
    { siding: '#64748b', trim: '#c29b6c', roof: '#1e293b', standard: 'modern_tight', wallR: 22, ach: 0.28 }
  ],
  adobe: [
    { siding: '#d6b28d', trim: '#8c583a', roof: '#9a4a32', standard: 'modern_tight', wallR: 20, ach: 0.32 },
    { siding: '#cfa680', trim: '#784830', roof: '#853f2a', standard: 'modern_tight', wallR: 20, ach: 0.32 }
  ],
  bungalow: [
    { siding: '#d9e5e2', trim: '#f8fafc', roof: '#475569', standard: 'colonial_2005', wallR: 16, ach: 0.42 },
    { siding: '#e8dfc8', trim: '#fefce8', roof: '#334155', standard: 'colonial_2005', wallR: 16, ach: 0.42 }
  ],
  alpine: [
    { siding: '#6e523d', trim: '#d6cbbd', roof: '#1f2937', standard: 'modern_tight', wallR: 26, ach: 0.24 },
    { siding: '#52525b', trim: '#a87d56', roof: '#18181b', standard: 'modern_tight', wallR: 26, ach: 0.24 }
  ],
  townhouse: [
    { siding: '#7d443b', trim: '#d6d3d1', roof: '#27272a', standard: 'older_drafty', wallR: 15, ach: 0.48 },
    { siding: '#6e473b', trim: '#e7e5e4', roof: '#334155', standard: 'older_drafty', wallR: 15, ach: 0.48 }
  ]
};

export interface BuildingFootprintOverride {
  footprintLengthFt?: number;
  footprintWidthFt?: number;
  stories?: 1 | 2;
}

export function generateHouseShell(
  lat: number,
  lon: number,
  hintText: string = '',
  outside?: Partial<OutsideConditions>,
  buildingOverride?: BuildingFootprintOverride
): HouseShellSpec {
  const seedKey = `${lat.toFixed(4)},${lon.toFixed(4)}|${hintText.toLowerCase()}`;
  const seed = hashString(seedKey);
  const rng = createRng(seed);
  const { biome, style } = classifyBiomeAndStyle(lat, lon, hintText, outside);
  const palettes = STYLE_PALETTES[style];
  const palette = palettes[Math.floor(rng() * palettes.length)];

  // House footprint in clean increments (uses real OSM building dimensions if matched,
  // otherwise realistic residential proportions per architectural style)
  const snapShellDim = (ft: number, minFt: number, maxFt: number) => {
    const clamped = Math.max(minFt, Math.min(maxFt, ft));
    return clamped < 14 ? Math.round(clamped) : Math.round(clamped / 2) * 2;
  };
  const styleDefaults: Record<HouseStyle, { minL: number; spanL: number; minW: number; spanW: number }> = {
    colonial: { minL: 34, spanL: 4, minW: 24, spanW: 3 },
    craftsman: { minL: 32, spanL: 4, minW: 24, spanW: 4 },
    bungalow: { minL: 30, spanL: 4, minW: 24, spanW: 3 },
    adobe: { minL: 32, spanL: 4, minW: 24, spanW: 4 },
    alpine: { minL: 28, spanL: 5, minW: 22, spanW: 4 },
    townhouse: { minL: 20, spanL: 4, minW: 32, spanW: 4 }
  };
  const def = styleDefaults[style];
  const footprintLengthFt = buildingOverride?.footprintLengthFt
    ? snapShellDim(buildingOverride.footprintLengthFt, 10, 180)
    : def.minL + Math.floor(rng() * def.spanL) * 2;
  const footprintWidthFt = buildingOverride?.footprintWidthFt
    ? snapShellDim(buildingOverride.footprintWidthFt, 10, 140)
    : def.minW + Math.floor(rng() * def.spanW) * 2;
  const areaFt = footprintLengthFt * footprintWidthFt;
  const stories: 1 | 2 = buildingOverride?.stories
    ? buildingOverride.stories
    : style === 'bungalow' || style === 'adobe'
      ? (rng() > 0.78 ? 2 : 1)
      : style === 'townhouse'
        ? 2
        : areaFt < 680
          ? 1
          : (rng() > 0.35 ? 2 : 1);
  const roofPitch = style === 'alpine' ? 0.68
    : style === 'adobe' ? 0.08
    : style === 'townhouse' ? 0.12
    : style === 'bungalow' ? 0.34
    : 0.46;

  return {
    style,
    biome,
    footprintLengthFt,
    footprintWidthFt,
    stories,
    roofPitch,
    sidingColor: palette.siding,
    trimColor: palette.trim,
    roofColor: palette.roof,
    lotSizeFt: Math.max(style === 'townhouse' ? 76 : 108, Math.max(footprintLengthFt, footprintWidthFt) + 54),
    seed
  };
}

function defaultGardenForBiome(biome: ClimateBiome): { config: GardenLayoutConfig; name: string } {
  switch (biome) {
    case 'arid_desert':
      return { config: 'patio_container_deck', name: 'Desert Courtyard & Patio' };
    case 'coastal_pacific':
      return { config: 'hop_yard_trellis', name: 'Evergreen Yard & Trellis' };
    case 'subtropical':
      return { config: 'raised_beds_courtyard', name: 'Tropical Garden Lot' };
    case 'alpine_boreal':
      return { config: 'greenhouse_polytunnel', name: 'Alpine Grounds & Yard' };
    case 'urban_metro':
      return { config: 'patio_container_deck', name: 'Private Townhouse Yard' };
    default:
      return { config: 'in_ground_permaculture', name: 'Front & Back Yard' };
  }
}

export function previewHouseBlueprint(
  lat: number,
  lon: number,
  hintText: string,
  outside?: Partial<OutsideConditions>,
  buildingOverride?: BuildingFootprintOverride
): { shell: HouseShellSpec; styleLabel: string; biomeLabel: string; totalShellSqFt: number; yardName: string } {
  const shell = generateHouseShell(lat, lon, hintText, outside, buildingOverride);
  const yard = defaultGardenForBiome(shell.biome);
  return {
    shell,
    styleLabel: HOUSE_STYLE_LABELS[shell.style],
    biomeLabel: BIOME_LABELS[shell.biome],
    totalShellSqFt: shell.footprintLengthFt * shell.footprintWidthFt * shell.stories,
    yardName: yard.name
  };
}

export function getRoomFloorLevel(room: Room | undefined): number {
  if (!room) return 0;
  if (typeof room.floorLevel === 'number' && Number.isFinite(room.floorLevel)) {
    return Math.round(room.floorLevel);
  }
  if (room.foundationType === 'conditioned_basement') return -1;
  if (room.foundationType === 'second_floor') return 1;
  if (room.foundationType === 'attic') return 2;
  return 0;
}

export function getFloorLevelLabel(level: number): string {
  if (level <= -2) return `Sub-Basement (${level}F)`;
  if (level === -1) return 'Basement (B1)';
  if (level === 0) return 'Ground Floor (1F)';
  if (level === 1) return '2nd Floor (2F)';
  if (level === 2) return '3rd Floor / Attic (3F)';
  return `Level ${level + 1} (${level + 1}F)`;
}

export function createOutdoorYardForProperty(params: {
  shell: HouseShellSpec;
  outside: OutsideConditions;
  outdoorCo2Ppm?: number;
  propertyId?: string;
}): Room {
  const { shell, outside, outdoorCo2Ppm, propertyId } = params;
  const yardInfo = defaultGardenForBiome(shell.biome);
  const co2Baseline = outdoorCo2Ppm ?? outside.co2Ppm ?? 420;
  const yardClimate: Climate = {
    tempF: outside.tempF,
    tempC: outside.tempC,
    rh: outside.rh,
    lightPPFD: outside.lightPPFD,
    vpdKpa: calculateVPD(outside.tempF, outside.rh, outside.lightPPFD),
    co2Ppm: co2Baseline
  };

  return {
    id: `room-${propertyId || Date.now()}-yard-${Math.random().toString(36).slice(2, 5)}`,
    name: yardInfo.name,
    dimensions: { length: 34, width: 26, height: 12, unit: 'ft' },
    floorLevel: 0,
    environmentType: 'outdoor_garden',
    gardenConfig: yardInfo.config,
    constructionStandard: 'older_drafty',
    wallRValue: 1,
    airChangesPerHour: 10.0,
    foundationType: 'slab_on_grade',
    adjacentSpaceTempF: outside.tempF,
    roomCo2BaselinePpm: co2Baseline,
    climate: yardClimate,
    doors: {},
    placedDoors: [],
    interiorWalls: [],
    stairs: [],
    tents: [],
    items: []
  };
}

/**
 * The floor a new level is built against: the biggest indoor room on the nearest existing level
 * (the floor below a new upper floor, the floor above a new basement). Gardens and greenhouses
 * never count. Falls back to `fallback`.
 */
export function pickFloorReferenceRoom(rooms: Room[], targetLevel: number, fallback: Room): Room {
  const indoor = rooms.filter(r => r.environmentType !== 'outdoor_garden' && r.environmentType !== 'greenhouse');
  if (indoor.length === 0) return fallback;
  const distance = (r: Room) => Math.abs(getRoomFloorLevel(r) - targetLevel);
  const nearest = Math.min(...indoor.map(distance));
  return indoor
    .filter(r => distance(r) === nearest)
    .sort((a, b) => b.dimensions.length * b.dimensions.width - a.dimensions.length * a.dimensions.width)[0];
}

export function createFloorLevelRoom(params: {
  shell?: HouseShellSpec;
  referenceRoom: Room;
  targetLevel: number;
  outside: OutsideConditions;
  outdoorCo2Ppm?: number;
  /** All the property's rooms: when given, the new floor copies the nearest existing indoor floor. */
  rooms?: Room[];
}): Room {
  const { targetLevel, outside, outdoorCo2Ppm } = params;
  const referenceRoom = params.rooms ? pickFloorReferenceRoom(params.rooms, targetLevel, params.referenceRoom) : params.referenceRoom;
  const isBasement = targetLevel < 0;
  const isAttic = targetLevel >= 2;
  // A new floor matches the floor it's built against (one open floor; add walls to divide it).
  // The house footprint is only a fallback for a reference that isn't an indoor room.
  const refIsIndoor = referenceRoom.environmentType !== 'outdoor_garden' && referenceRoom.environmentType !== 'greenhouse';
  const length = refIsIndoor ? referenceRoom.dimensions.length : params.shell?.footprintLengthFt ?? referenceRoom.dimensions.length;
  const width = refIsIndoor ? referenceRoom.dimensions.width : params.shell?.footprintWidthFt ?? referenceRoom.dimensions.width;
  const height = isBasement ? 8 : isAttic ? 7.5 : 9;
  const co2Baseline = outdoorCo2Ppm ?? outside.co2Ppm ?? referenceRoom.roomCo2BaselinePpm ?? 420;
  const isCold = outside.tempF < 64;
  const targetTemp = isBasement ? 66 : isCold ? 70 : 72;

  const newRoom: Room = {
    id: `room-lvl-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    name: getFloorLevelLabel(targetLevel),
    dimensions: { length, width, height, unit: 'ft' },
    floorLevel: targetLevel,
    environmentType: 'indoor',
    constructionStandard: referenceRoom.constructionStandard || 'colonial_2005',
    foundationType: isBasement ? 'conditioned_basement' : isAttic ? 'attic' : targetLevel === 1 ? 'second_floor' : 'slab_on_grade',
    wallRValue: isBasement ? 19 : referenceRoom.wallRValue || 19,
    airChangesPerHour: referenceRoom.airChangesPerHour || 0.35,
    adjacentSpaceTempF: isBasement ? 58 : targetTemp,
    roomCo2BaselinePpm: co2Baseline,
    climate: {
      tempF: targetTemp,
      tempC: parseFloat((((targetTemp - 32) * 5) / 9).toFixed(1)),
      rh: isBasement ? 56 : 52,
      lightPPFD: 12,
      vpdKpa: calculateVPD(targetTemp, isBasement ? 56 : 52, 12),
      co2Ppm: co2Baseline
    },
    doors: {},
    placedDoors: [],
    interiorWalls: [],
    stairs: [],
    tents: [],
    items: [],
    // Yard fences, trees and props belong to the ground floor; seeded here they'd hang in mid-air
    outdoorPropsInitialized: targetLevel !== 0 ? true : undefined
  };
  newRoom.items = [createHvacRegister(newRoom, isCold ? 'heat' : 'cool', targetTemp)];
  return newRoom;
}

/** How close (ft) a return stair must be to count as the other end of the same staircase. */
const STAIR_PAIR_FT = 5;

const isIndoorRoom = (r: Room) => r.environmentType !== 'outdoor_garden' && r.environmentType !== 'greenhouse';

/** The staircase in `dest` that leads back to `room`, nearest to (x, y). */
function findReturnStair(dest: Room, room: Room, stair: Staircase): Staircase | undefined {
  const dist = (s: Staircase) => Math.hypot(s.x - stair.x, s.y - stair.y);
  return (dest.stairs || [])
    .filter(s => s.direction !== stair.direction && s.targetRoomId === room.id)
    .sort((a, b) => dist(a) - dist(b))[0];
}

export interface StairConnection {
  dest: Room; // The floor the stairs lead to (before `apply`)
  created: boolean; // True when that floor had to be built
  landing: { x: number; y: number }; // Where the stairs arrive on `dest`
  /** Adds the new floor and return stair, and links both ends. Pure, so it's safe in a state updater. */
  apply: (rooms: Room[]) => Room[];
}

/**
 * Works out where a staircase in `room` leads, building the floor if the structure doesn't have it yet:
 * one open floor with the same footprint as `room` and nothing inside but its outside walls.
 * An existing floor counts only if stairs already join it to `room` or its footprint matches, so a
 * separate building on the same level (a detached garage) is never mistaken for the next floor.
 * `newStair`: the staircase was just placed, so it needs its own return stair at the same spot.
 */
export function connectStairs(params: {
  rooms: Room[];
  room: Room;
  stair: Staircase;
  newStair?: boolean;
  shell?: HouseShellSpec;
  outside: OutsideConditions;
  outdoorCo2Ppm?: number;
}): StairConnection {
  const { rooms, room, stair, newStair, shell, outside, outdoorCo2Ppm } = params;
  const targetLevel = getRoomFloorLevel(room) + (stair.direction === 'up' ? 1 : -1);
  const others = rooms.filter(r => r.id !== room.id && isIndoorRoom(r));
  const onLevel = others.filter(r => getRoomFloorLevel(r) === targetLevel);
  const siblingTargets = (room.stairs || []).filter(s => s.direction === stair.direction).map(s => s.targetRoomId);
  const existing =
    others.find(r => r.id === stair.targetRoomId) ||
    onLevel.find(r => siblingTargets.includes(r.id)) ||
    onLevel.find(r => (r.stairs || []).some(s => s.targetRoomId === room.id)) ||
    onLevel.find(r =>
      Math.abs(r.dimensions.length - room.dimensions.length) < 0.5 &&
      Math.abs(r.dimensions.width - room.dimensions.width) < 0.5
    );
  const dest = existing ?? createFloorLevelRoom({ shell, referenceRoom: room, targetLevel, outside, outdoorCo2Ppm });

  const margin = 3.8;
  const spot = {
    x: Math.max(margin, Math.min(dest.dimensions.length - margin, stair.x)),
    y: Math.max(margin, Math.min(dest.dimensions.width - margin, stair.y))
  };
  let paired = findReturnStair(dest, room, stair);
  if (paired && newStair && Math.hypot(paired.x - spot.x, paired.y - spot.y) > STAIR_PAIR_FT) paired = undefined;

  const returnDir: 'up' | 'down' = stair.direction === 'up' ? 'down' : 'up';
  const returnStair: Staircase | null = paired ? null : {
    id: `stair-${Date.now()}-${Math.random().toString(36).slice(2, 5)}-ret`,
    ...spot,
    direction: returnDir,
    orientation: stair.orientation,
    targetRoomId: room.id,
    label: `${returnDir === 'up' ? '⬆️' : '⬇️'} ${room.name}`
  };

  return {
    dest,
    created: !existing,
    landing: paired ? { x: paired.x, y: paired.y } : spot,
    apply: current => {
      const base = current.some(r => r.id === dest.id) ? current : [...current, dest];
      return base.map(r => {
        if (r.id === room.id) {
          return { ...r, stairs: (r.stairs || []).map(s => (s.id === stair.id ? { ...s, targetRoomId: dest.id } : s)) };
        }
        if (r.id === dest.id && returnStair && !(r.stairs || []).some(s => s.id === returnStair.id)) {
          return { ...r, stairs: [...(r.stairs || []), returnStair] };
        }
        return r;
      });
    }
  };
}

/** Removes a staircase and its other end on the floor it leads to. The floor itself stays. */
export function removeStairs(rooms: Room[], roomId: string, stair: Staircase): Room[] {
  const room = rooms.find(r => r.id === roomId);
  const dest = rooms.find(r => r.id === stair.targetRoomId);
  const twin = room && dest ? findReturnStair(dest, room, stair) : undefined;
  const twinId = twin && Math.hypot(twin.x - stair.x, twin.y - stair.y) <= STAIR_PAIR_FT ? twin.id : undefined;
  return rooms.map(r =>
    r.id === roomId ? { ...r, stairs: (r.stairs || []).filter(s => s.id !== stair.id) }
      : twinId && r.id === dest?.id ? { ...r, stairs: (r.stairs || []).filter(s => s.id !== twinId) }
      : r
  );
}

export function generateHouseForLocation(params: {
  location: OutdoorLocation;
  outside: OutsideConditions;
  simTime: number;
  customName?: string;
  addressLabel?: string;
  buildingOverride?: BuildingFootprintOverride;
}): HouseProperty {
  const { location, outside, simTime, customName, addressLabel, buildingOverride } = params;
  const hint = [location.cityName, location.state, location.country, addressLabel].filter(Boolean).join(' ');
  const shell = generateHouseShell(location.lat, location.lon, hint, outside, buildingOverride);
  const styleLabel = HOUSE_STYLE_LABELS[shell.style];
  const palette = STYLE_PALETTES[shell.style][0];

  const propId = `house-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const houseName = (customName || '').trim() || `${location.cityName} ${styleLabel.replace('2005 ', '')}`;

  // Start with a single large open room sized to the actual house structure (no automatic doors)
  const shellRoomLength = shell.footprintLengthFt;
  const shellRoomWidth = shell.footprintWidthFt;
  const co2Baseline = location.customCo2Ppm ?? outside.co2Ppm ?? 420;
  const isColdClimate = outside.tempF < 64;
  const registerMode: 'cool' | 'heat' = isColdClimate ? 'heat' : 'cool';
  const targetIndoorTempF = isColdClimate ? 70 : 72;

  const starterClimate: Climate = {
    tempF: targetIndoorTempF,
    tempC: parseFloat((((targetIndoorTempF - 32) * 5) / 9).toFixed(1)),
    rh: 52,
    lightPPFD: 15,
    vpdKpa: calculateVPD(targetIndoorTempF, 52, 15),
    co2Ppm: co2Baseline
  };

  const shellRoom: Room = {
    id: `room-${propId}-main`,
    name: `${styleLabel.replace('2005 ', '')} Main Floor`,
    dimensions: { length: shellRoomLength, width: shellRoomWidth, height: 9, unit: 'ft' },
    floorLevel: 0,
    constructionStandard: palette.standard,
    wallRValue: palette.wallR,
    airChangesPerHour: palette.ach,
    foundationType: 'slab_on_grade',
    adjacentSpaceTempF: targetIndoorTempF,
    roomCo2BaselinePpm: co2Baseline,
    climate: starterClimate,
    doors: {},
    placedDoors: [],
    interiorWalls: [],
    stairs: [],
    tents: [],
    items: []
  };
  shellRoom.items = [createHvacRegister(shellRoom, registerMode, targetIndoorTempF)];

  return {
    id: propId,
    name: houseName,
    addressLabel: addressLabel || `${location.cityName}${location.state ? `, ${location.state}` : ''}, ${location.country}`,
    outdoorLocation: location,
    outside,
    shell,
    rooms: [shellRoom],
    activeRoomId: shellRoom.id,
    acquiredAt: simTime
  };
}

export function getHouseShellMetrics(property: HouseProperty | undefined): {
  totalShellSqFt: number;
  partitionedSqFt: number;
  remainingSqFt: number;
  indoorRoomCount: number;
  outdoorRoomCount: number;
} {
  if (!property) {
    return { totalShellSqFt: 1120, partitionedSqFt: 224, remainingSqFt: 896, indoorRoomCount: 1, outdoorRoomCount: 0 };
  }
  const totalShellSqFt = property.shell.footprintLengthFt * property.shell.footprintWidthFt * property.shell.stories;
  const indoorRooms = property.rooms.filter(r => r.environmentType !== 'outdoor_garden' && r.environmentType !== 'greenhouse');
  const outdoorRooms = property.rooms.filter(r => r.environmentType === 'outdoor_garden' || r.environmentType === 'greenhouse');
  const partitionedSqFt = Math.round(
    indoorRooms.reduce((sum, r) => sum + r.dimensions.length * r.dimensions.width, 0)
  );
  return {
    totalShellSqFt,
    partitionedSqFt,
    remainingSqFt: Math.max(0, totalShellSqFt - partitionedSqFt),
    indoorRoomCount: indoorRooms.length,
    outdoorRoomCount: outdoorRooms.length
  };
}

export function getActiveProperty(state: SimulationState): HouseProperty | undefined {
  if (!state.properties || state.properties.length === 0) return undefined;
  return state.properties.find(p => p.id === state.activePropertyId) || state.properties[0];
}

/** Keeps the active property inside `state.properties` in sync with top-level rooms/location/outside. */
export function syncActivePropertyOnState(state: SimulationState): SimulationState {
  const props = state.properties;
  if (!props || props.length === 0) return state;

  const activePropId = state.activePropertyId || props[0].id;
  const activeRooms = state.rooms && state.rooms.length > 0 ? state.rooms : [state.room];
  const activeRId = state.activeRoomId || activeRooms[0].id;

  const updatedProps = props.map(p => {
    if (p.id !== activePropId) return p;
    return {
      ...p,
      outdoorLocation: state.outdoorLocation,
      outside: state.outside,
      rooms: activeRooms,
      activeRoomId: activeRId
    };
  });

  return {
    ...state,
    properties: updatedProps,
    activePropertyId: activePropId
  };
}

/** Switches `activePropertyId` cleanly, saving edits on the outgoing property first. */
export function switchActiveProperty(state: SimulationState, targetPropertyId: string): SimulationState {
  const synced = syncActivePropertyOnState(state);
  const props = synced.properties || [];
  const target = props.find(p => p.id === targetPropertyId);
  if (!target) return synced;

  const targetRooms = target.rooms && target.rooms.length > 0 ? target.rooms : [synced.room];
  const targetActiveRoom = targetRooms.find(r => r.id === target.activeRoomId) || targetRooms[0];

  return {
    ...synced,
    activePropertyId: target.id,
    outdoorLocation: target.outdoorLocation,
    outside: target.outside,
    rooms: targetRooms,
    activeRoomId: targetActiveRoom.id,
    room: targetActiveRoom,
    selectedType: 'room',
    selectedId: targetActiveRoom.id,
    selectedParentTentId: null,
    playerPosition: undefined
  };
}
