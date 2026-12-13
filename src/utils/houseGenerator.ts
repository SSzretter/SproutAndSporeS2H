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
  SimulationState
} from '../types/sim';
import { calculateVPD } from './physics';
import { createHvacRegister } from './roomThermal';
import { connectRooms } from './roomDoorways';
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

  // House footprint in clean 2-ft increments (uses real OSM building dimensions if matched)
  const footprintLengthFt = buildingOverride?.footprintLengthFt
    ? Math.max(16, Math.min(96, Math.round(buildingOverride.footprintLengthFt / 2) * 2))
    : style === 'townhouse'
      ? 26 + Math.floor(rng() * 5) * 2
      : 36 + Math.floor(rng() * 6) * 2;
  const footprintWidthFt = buildingOverride?.footprintWidthFt
    ? Math.max(14, Math.min(84, Math.round(buildingOverride.footprintWidthFt / 2) * 2))
    : style === 'townhouse'
      ? 34 + Math.floor(rng() * 5) * 2
      : 28 + Math.floor(rng() * 5) * 2;
  const stories: 1 | 2 = buildingOverride?.stories
    ? buildingOverride.stories
    : style === 'bungalow' || style === 'adobe'
      ? (rng() > 0.72 ? 2 : 1)
      : (rng() > 0.28 ? 2 : 1);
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

  // Starter interior room inside the generated house shell: open shell floor ready for carving rooms or tents
  const shellRoomLength = Math.min(28, Math.max(14, Math.round(shell.footprintLengthFt * 0.55)));
  const shellRoomWidth = Math.min(22, Math.max(12, Math.round(shell.footprintWidthFt * 0.55)));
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

  let shellRoom: Room = {
    id: `room-${propId}-main`,
    name: `${styleLabel.replace('2005 ', '')} Main Shell`,
    dimensions: { length: shellRoomLength, width: shellRoomWidth, height: 9, unit: 'ft' },
    constructionStandard: palette.standard,
    wallRValue: palette.wallR,
    airChangesPerHour: palette.ach,
    foundationType: shell.style === 'colonial' ? 'conditioned_basement' : 'slab_on_grade',
    adjacentSpaceTempF: targetIndoorTempF,
    roomCo2BaselinePpm: co2Baseline,
    climate: starterClimate,
    tents: [],
    items: []
  };
  shellRoom.items = [createHvacRegister(shellRoom, registerMode, targetIndoorTempF)];

  // Auto-generated Outside Yard connected directly via the exterior wall door
  const yardInfo = defaultGardenForBiome(shell.biome);
  const yardClimate: Climate = {
    tempF: outside.tempF,
    tempC: outside.tempC,
    rh: outside.rh,
    lightPPFD: outside.lightPPFD,
    vpdKpa: calculateVPD(outside.tempF, outside.rh, outside.lightPPFD),
    co2Ppm: co2Baseline
  };

  const yardRoom: Room = {
    id: `room-${propId}-yard`,
    name: yardInfo.name,
    dimensions: { length: 34, width: 26, height: 12, unit: 'ft' },
    environmentType: 'outdoor_garden',
    gardenConfig: yardInfo.config,
    constructionStandard: 'older_drafty',
    wallRValue: 1,
    airChangesPerHour: 10.0,
    foundationType: 'slab_on_grade',
    adjacentSpaceTempF: outside.tempF,
    roomCo2BaselinePpm: co2Baseline,
    climate: yardClimate,
    tents: [],
    items: []
  };

  const { updatedSource, updatedTarget } = connectRooms(shellRoom, yardRoom, 'left');

  return {
    id: propId,
    name: houseName,
    addressLabel: addressLabel || `${location.cityName}${location.state ? `, ${location.state}` : ''}, ${location.country}`,
    outdoorLocation: location,
    outside,
    shell,
    rooms: [updatedSource, updatedTarget],
    activeRoomId: updatedSource.id,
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
