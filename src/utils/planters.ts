import { Climate, Dimensions, EquipmentItem, Item, PlantItem, PlantStage, Position3D, RackSlot, TrayInsertType } from '../types/sim';
import { getRackTrayMatRiseF, hasRackFloorHeatMat } from './equipmentLinks';
import { TRAY_LONG_FT, TRAY_SHORT_FT } from './shelves';

/**
 * What plants grow in. Seed trays (with an insert), raised beds and dug plots are items holding many plants: each
 * plant is its own PlantItem linked by `rackSlot` to one cell / spot, and takes its position, size and root volume
 * from it (syncRackedPlants in spatial.ts). A pot or bucket holds one plant: empty it's a `plant_pot`, and planting
 * turns it into the PlantItem, which carries the pot (planting.ts).
 *
 * Cells are numbered across the planter's short side, then along its long side.
 */

const IN = 1 / 12;
const roundFt = (v: number) => Math.round(v * 1000) / 1000;
const GALLONS_PER_CUBIC_FT = 7.48;

export const SEED_TRAY_HEIGHT_FT = 2.5 * IN;
export const DOME_HEIGHT_IN = 7;
// Cells sit on the tray floor
const TRAY_FLOOR_FT = 0.25 * IN;

export const BED_HEIGHT_FT = 11 * IN;
export const PLOT_HEIGHT_FT = 0.2; // Dug 1 ft deep; only a low mound shows above the ground
const BED_ROOT_DEPTH_FT = 1;
const MAX_BED_GALLONS_PER_PLANT = 50;

export interface TrayInsertSpec {
  label: string;
  kind: 'cell' | 'pot';
  cols: number;     // across the tray's 10" side
  rows: number;     // along the tray's 20" side
  cellSizeIn: number;  // top opening (square)
  depthIn: number;
}

export const TRAY_INSERTS: Record<TrayInsertType, TrayInsertSpec> = {
  cells_18: { label: '18-cell jumbo insert', kind: 'cell', cols: 3, rows: 6, cellSizeIn: 3.0, depthIn: 3.0 },
  cells_24: { label: '24-cell insert', kind: 'cell', cols: 4, rows: 6, cellSizeIn: 2.5, depthIn: 2.5 },
  cells_32: { label: '32-cell insert', kind: 'cell', cols: 4, rows: 8, cellSizeIn: 2.4, depthIn: 2.3 },
  cells_50: { label: '50-cell insert', kind: 'cell', cols: 5, rows: 10, cellSizeIn: 2.0, depthIn: 2.3 },
  cells_72: { label: '72-cell insert', kind: 'cell', cols: 6, rows: 12, cellSizeIn: 1.6, depthIn: 2.25 },
  cells_98: { label: '98-site rockwool sheet', kind: 'cell', cols: 7, rows: 14, cellSizeIn: 1.4, depthIn: 1.5 },
  cells_128: { label: '128-cell plug tray', kind: 'cell', cols: 8, rows: 16, cellSizeIn: 1.25, depthIn: 1.9 },
  cells_200: { label: '200-cell plug tray', kind: 'cell', cols: 10, rows: 20, cellSizeIn: 1.0, depthIn: 1.75 },
  pots_4in_8: { label: '8 × 4" square pots', kind: 'pot', cols: 2, rows: 4, cellSizeIn: 4, depthIn: 3.5 },
  pots_3_5in_18: { label: '18 × 3.5" square pots', kind: 'pot', cols: 3, rows: 6, cellSizeIn: 3.5, depthIn: 3.5 },
  microgreens_mesh: { label: 'Open mesh / flood mat', kind: 'cell', cols: 1, rows: 1, cellSizeIn: 10.0, depthIn: 1.5 }
};

export const TRAY_INSERT_TYPES = Object.keys(TRAY_INSERTS) as TrayInsertType[];

type Gear<T extends EquipmentItem['type']> = EquipmentItem & { type: T };
const isGear = (item: Item, type: EquipmentItem['type']) => item.category === 'equipment' && item.type === type;

export function isSeedTray(item: Item): item is Gear<'seed_tray'> {
  return isGear(item, 'seed_tray');
}

export function isRaisedBed(item: Item): item is Gear<'raised_bed'> {
  return isGear(item, 'raised_bed');
}

/** An empty pot or bucket. */
export function isPlantPot(item: Item): item is Gear<'plant_pot'> {
  return isGear(item, 'plant_pot');
}

/** A seed tray or bed: something whose plants sit in numbered cells. */
export function hasCells(item: Item): item is Gear<'seed_tray' | 'raised_bed'> {
  return isSeedTray(item) || isRaisedBed(item);
}

/** Anything a plant can be put in. */
export function isPlanter(item: Item): item is Gear<'seed_tray' | 'raised_bed' | 'plant_pot'> {
  return hasCells(item) || isPlantPot(item);
}

export function isRackedPlant(item: Item): boolean {
  return item.category === 'plant' && !!item.rackSlot;
}

export const getTrayInsert = (tray: EquipmentItem): TrayInsertType => tray.trayInsert ?? 'cells_72';

const longAlongX = (d: Pick<Dimensions, 'length' | 'width'>) => d.length >= d.width;

/** Cells across the planter's short side (cols) and along its long side (rows). */
export function getCellGrid(planter: EquipmentItem): { cols: number; rows: number } {
  if (isSeedTray(planter)) return TRAY_INSERTS[getTrayInsert(planter)];
  const { length, width } = planter.dimensions;
  return { cols: Math.max(1, Math.round(Math.min(length, width))), rows: Math.max(1, Math.round(Math.max(length, width))) };
}

export function getCellCount(planter: EquipmentItem): number {
  const { cols, rows } = getCellGrid(planter);
  return cols * rows;
}

export function getSeedTrayDimensions(tray: Pick<EquipmentItem, 'dome'>, alongX: boolean): Dimensions {
  return {
    length: alongX ? TRAY_LONG_FT : TRAY_SHORT_FT,
    width: alongX ? TRAY_SHORT_FT : TRAY_LONG_FT,
    height: roundFt(SEED_TRAY_HEIGHT_FT + (tray.dome ? tray.dome.heightIn * IN : 0)),
    unit: 'ft'
  };
}

/** Keeps a tray's size in step with its dome. */
export function syncSeedTray(tray: EquipmentItem): EquipmentItem {
  return { ...tray, dimensions: getSeedTrayDimensions(tray, longAlongX(tray.dimensions)) };
}

/** Root-zone volume of one cell / pot (gal); cells taper, so ~70% of the square prism. */
export function getInsertCellVolumeGallons(insert: TrayInsertType): number {
  const spec = TRAY_INSERTS[insert];
  return (spec.cellSizeIn * spec.cellSizeIn * spec.depthIn * 0.7) / 231;
}

export function getInsertCellDimensions(insert: TrayInsertType): Dimensions {
  const spec = TRAY_INSERTS[insert];
  const side = roundFt(spec.cellSizeIn * IN);
  return { length: side, width: side, height: roundFt(spec.depthIn * IN), unit: 'ft' };
}

/** What a plant in this planter grows in. Plants in a bed share its soil, `plantsInBed` of them. */
export function getCellContainer(planter: EquipmentItem, plantsInBed: number): Pick<PlantItem, 'containerType' | 'containerVolumeGallons' | 'containerDimensions'> {
  if (isSeedTray(planter)) {
    const insert = getTrayInsert(planter);
    return {
      containerType: TRAY_INSERTS[insert].kind === 'pot' ? 'tray_pot' : 'tray_cell',
      containerVolumeGallons: getInsertCellVolumeGallons(insert),
      containerDimensions: getInsertCellDimensions(insert)
    };
  }
  const { length, width, height } = planter.dimensions;
  const gallons = (length * width * BED_ROOT_DEPTH_FT * GALLONS_PER_CUBIC_FT) / Math.max(1, plantsInBed);
  return {
    containerType: planter.containerType ?? 'raised_bed_cedar',
    containerVolumeGallons: Math.round(Math.min(MAX_BED_GALLONS_PER_PLANT, gallons) * 10) / 10,
    containerDimensions: { length: 1, width: 1, height, unit: 'ft' }
  };
}

export function isValidSlot(planter: EquipmentItem, slot: RackSlot): boolean {
  return slot.cell >= 0 && slot.cell < getCellCount(planter);
}

/** Base centre of a cell in the planter's container coordinates. */
export function getSlotPosition(planter: EquipmentItem, cell: number): Position3D {
  const { cols, rows } = getCellGrid(planter);
  const base = planter.position || { x: 0, y: 0, z: 0 };
  const across = ((cell % cols) + 0.5) / cols - 0.5;
  const along = (Math.floor(cell / cols) + 0.5) / rows - 0.5;
  const { length, width } = planter.dimensions;
  const [fx, fy] = longAlongX(planter.dimensions) ? [along, across] : [across, along];
  return {
    x: roundFt(base.x + fx * length),
    y: roundFt(base.y + fy * width),
    z: roundFt((base.z || 0) + (isSeedTray(planter) ? TRAY_FLOOR_FT : 0))
  };
}

/** Cell label: row letter along the long side, column number across, e.g. "C4". */
export function getCellLabel(planter: EquipmentItem, cell: number): string {
  const { cols } = getCellGrid(planter);
  return `${String.fromCharCode(65 + Math.floor(cell / cols))}${(cell % cols) + 1}`;
}

/** The plants growing in a tray or bed. */
export function getSownPlants(planter: EquipmentItem, items: Item[]): PlantItem[] {
  return items.filter((i): i is PlantItem => i.category === 'plant' && i.rackSlot?.rackId === planter.id);
}

/** Those plants by cell. */
export function getOccupancy(planter: EquipmentItem, items: Item[]): Map<number, PlantItem> {
  return new Map(getSownPlants(planter, items).map(p => [p.rackSlot!.cell, p]));
}

export function getFreeCells(planter: EquipmentItem, items: Item[]): number[] {
  const taken = getOccupancy(planter, items);
  return Array.from({ length: getCellCount(planter) }, (_, cell) => cell).filter(cell => !taken.has(cell));
}

/** Which free cells `count` new plants take: in order in a tray, as far apart as possible in a bed. */
export function pickCells(planter: EquipmentItem, items: Item[], count: number): number[] {
  const free = getFreeCells(planter, items);
  if (isSeedTray(planter) || count >= free.length) return free.slice(0, count);
  const { cols, rows } = getCellGrid(planter);
  const at = (cell: number) => [cell % cols, Math.floor(cell / cols)];
  const used = [...getOccupancy(planter, items).keys()];
  const picked: number[] = [];
  while (picked.length < count) {
    const near = [...used, ...picked].map(at);
    // A lone plant goes in the middle
    const room = (cell: number) => {
      const [x, y] = at(cell);
      return near.length === 0 ? -Math.hypot(x - (cols - 1) / 2, y - (rows - 1) / 2) : Math.min(...near.map(([a, b]) => Math.hypot(x - a, y - b)));
    };
    if (near.length === 0 && count > 1) picked.push(free[0]);
    else picked.push(free.filter(c => !picked.includes(c)).reduce((best, c) => (room(c) > room(best) ? c : best)));
  }
  return picked;
}

/** True when a tray's cells hold sown, still damp media, i.e. something a dome can trap moisture from. */
export function isTrayWet(tray: EquipmentItem, items: Item[]): boolean {
  return items.some(i => i.category === 'plant' && i.rackSlot?.rackId === tray.id && i.soilMoisture > 15);
}

// ---------------------------------------------------------------------------
// Humidity domes and the microclimate in a tray
// ---------------------------------------------------------------------------

// Misting wets the media surface a little and fills the air under a dome with fine droplets
const MIST_SURFACE_MOISTURE_PCT = 8;
// How long that mist lingers (e-folding minutes): a sealed dome holds it, vents and open air lose it fast
const MIST_LINGER_MIN = { sealed: 240, vented: 60, open: 15 };

/** 0–1: how much of a tray's last misting is still wet (1 right after, fading with time). */
export function getTrayMistWetness(tray: EquipmentItem, simTime: number): number {
  if (!tray.mistedAt || simTime < tray.mistedAt) return 0;
  const linger = !tray.dome ? MIST_LINGER_MIN.open : tray.dome.ventsOpen ? MIST_LINGER_MIN.vented : MIST_LINGER_MIN.sealed;
  return Math.exp(-(simTime - tray.mistedAt) / 60000 / linger);
}

/**
 * Mists one tray: records the time on it and dampens the surface of every sown cell. Takes and returns the whole
 * item list of its container (the tray and its plants both change).
 */
export function mistSeedTray(trayId: string, items: Item[], simTime: number): Item[] {
  return items.map(item => {
    if (item.id === trayId && isSeedTray(item)) return { ...item, mistedAt: simTime };
    if (item.category === 'plant' && item.rackSlot?.rackId === trayId) {
      return { ...item, soilMoisture: Math.min(100, item.soilMoisture + MIST_SURFACE_MOISTURE_PCT) };
    }
    return item;
  });
}

export interface TrayMicroclimate {
  hasDome: boolean;
  ventsOpen: boolean;
  tempF: number;
  rh: number;
  vpdKpa: number;
  lightPPFD: number;
  soilMoistureEvapMultiplier: number;
  conductedMatHeatF: number;
  statusLabel: string;
  warning?: string;
  isOverheating: boolean;
  isDampingOffRisk: boolean;
}

const FLOOR_MAT_RISE_F = 8;

function calcSimpleVPD(tempF: number, rh: number, lightPPFD: number = 0): number {
  const tempC = ((tempF - 32) * 5) / 9;
  const leafOffsetC = lightPPFD > 50 ? -1.8 : -0.2;
  const leafTempC = tempC + leafOffsetC;
  const svpLeaf = 0.61078 * Math.exp((17.27 * leafTempC) / (leafTempC + 237.3));
  const avpAir = (0.61078 * Math.exp((17.27 * tempC) / (tempC + 237.3))) * (Math.max(0, Math.min(100, rh)) / 100);
  return Math.max(0.01, parseFloat((svpLeaf - avpAir).toFixed(2)));
}

/** Whether another seed tray stands above this one, on a higher shelf. */
function isShaded(tray: EquipmentItem, items: Item[]): boolean {
  const p = tray.position;
  return !!p && items.some(o => o.id !== tray.id && isSeedTray(o) && !!o.position && (o.position.z || 0) > (p.z || 0) + 0.1 &&
    Math.abs(o.position.x - p.x) < (o.dimensions.length + tray.dimensions.length) / 4 &&
    Math.abs(o.position.y - p.y) < (o.dimensions.width + tray.dimensions.width) / 4);
}

/**
 * The air a tray's plants are in, from the climate around it: warmth from heat mats, shade from trays above, and a
 * dome's trapped moisture and greenhouse heat. `climate.lightPPFD` is the light reaching the top of the tray's spot,
 * `items` everything in the same container.
 */
export function getTrayMicroclimate(tray: EquipmentItem, items: Item[], climate: Climate, { plantStage, simTime }: { plantStage?: PlantStage; simTime?: number } = {}): TrayMicroclimate {
  const hasDome = !!tray.dome;
  const ventsOpen = !!tray.dome?.ventsOpen;

  // 1. A tray near the floor gets 85% of a floor heat mat's warmth, higher ones only 20%. A mat right under the tray
  // gives all of its own.
  const matShare = (tray.position?.z || 0) < 0.7 ? 0.85 : 0.20;
  const conductedMatHeatF = (hasRackFloorHeatMat(items) ? FLOOR_MAT_RISE_F * matShare : 0) + getRackTrayMatRiseF(tray.id, items);

  // 2. Trays below others get ~30% of the light
  const effectivePpfd = isShaded(tray, items) ? Math.round(climate.lightPPFD * 0.3) : climate.lightPPFD;

  // 3. Temperature: the mat warms the tray from below. A dome adds nothing on its own; it only traps
  // the heat of light absorbed inside it (≈ +5°F sealed at 800 PPFD, about half with vents open).
  let effectiveTempF = climate.tempF + conductedMatHeatF;
  if (hasDome) {
    const domeRisePerPpfd = ventsOpen ? 0.0032 : 0.0065;
    effectiveTempF += Math.min(ventsOpen ? 4 : 8, effectivePpfd * domeRisePerPpfd);
  }

  // 4. Humidity: the air keeps the enclosure's moisture, so warming it lowers RH. Only a dome over
  // wet cells adds vapour: sealed it approaches saturation, vented it settles halfway there.
  const svpKpa = (tF: number) => {
    const tC = ((tF - 32) * 5) / 9;
    return 0.61078 * Math.exp((17.27 * tC) / (tC + 237.3));
  };
  // A fresh misting wets the tray's surfaces too, and the droplets push RH toward saturation for a while.
  const mistWetness = simTime !== undefined ? getTrayMistWetness(tray, simTime) : 0;
  const isWet = isTrayWet(tray, items) || mistWetness > 0.25;
  let effectiveRh = Math.min(100, climate.rh * (svpKpa(climate.tempF) / svpKpa(effectiveTempF)));
  if (hasDome && isWet) {
    const sealedRh = 95;
    effectiveRh = Math.max(effectiveRh, ventsOpen ? effectiveRh + (sealedRh - effectiveRh) * 0.5 : sealedRh);
  }
  const mistReach = !hasDome ? 0.3 : ventsOpen ? 0.6 : 1;
  effectiveRh = Math.min(99, effectiveRh + (99 - effectiveRh) * mistWetness * mistReach);

  let warning: string | undefined;
  let isOverheating = false;
  let isDampingOffRisk = false;

  if (hasDome) {
    // Check Negative Scenarios:
    // A. Overheating:
    if (effectiveTempF > 88) {
      isOverheating = true;
      warning = `Greenhouse overheating under dome (${effectiveTempF.toFixed(1)}°F > 88°F)! Crack vents open or dim/raise lights.`;
    }

    // B. Damping-Off Fungal Risk:
    // When seedlings have emerged (cotyledons/first leaves) and dome is still on with high humidity
    if ((plantStage === 'seedling' || plantStage === 'mature_seedling' || plantStage === 'vegetative') && !ventsOpen) {
      isDampingOffRisk = true;
      warning = `High damping-off fungal risk! Seedling emerged under closed dome. Open vents or remove dome to prevent stem rot.`;
    } else if ((plantStage === 'seedling' || plantStage === 'mature_seedling') && ventsOpen && effectiveRh > 80) {
      isDampingOffRisk = true;
      warning = `Transition to open air: Seedlings require moderate humidity (65-70%) to build sturdy vascular stems.`;
    }
  }

  const vpdKpa = calcSimpleVPD(effectiveTempF, effectiveRh, effectivePpfd);
  const soilMoistureEvapMultiplier = hasDome ? (ventsOpen ? 0.35 : 0.15) : 1.0;

  let statusLabel = 'Ambient Enclosure';
  if (hasDome) {
    statusLabel = ventsOpen ? 'Dome (Vented Microclimate)' : 'Dome (Sealed Microclimate)';
  }

  return {
    hasDome,
    ventsOpen,
    tempF: parseFloat(effectiveTempF.toFixed(1)),
    rh: Math.round(effectiveRh),
    vpdKpa,
    lightPPFD: effectivePpfd,
    soilMoistureEvapMultiplier,
    conductedMatHeatF: parseFloat(conductedMatHeatF.toFixed(1)),
    statusLabel,
    warning,
    isOverheating,
    isDampingOffRisk
  };
}

export interface PlantAir<C> {
  climate: C;
  tray?: EquipmentItem;
  trayMicro?: TrayMicroclimate;
  domeInfo?: { domed: boolean; vented: boolean; trappedHeatF: number }; // for evaluatePlantStageSuitability
}

/**
 * The air a plant is really in: its tray's microclimate (dome, mats, shade), else the climate around it. The
 * simulation, the inspector and the 3D badges must all judge a plant by this, never by the room or tent directly.
 */
export function getPlantAir<C extends Pick<Climate, 'tempF' | 'tempC' | 'rh' | 'vpdKpa' | 'lightPPFD'>>(plant: PlantItem, items: Item[], climate: C, simTime?: number): PlantAir<C> {
  const planter = plant.rackSlot && items.find(i => i.id === plant.rackSlot!.rackId);
  if (!planter || !isSeedTray(planter)) return { climate };
  const micro = getTrayMicroclimate(planter, items, climate as unknown as Climate, { plantStage: plant.stage, simTime });
  return {
    climate: { ...climate, tempF: micro.tempF, tempC: Math.round(((micro.tempF - 32) * 50) / 9) / 10, rh: micro.rh, vpdKpa: micro.vpdKpa, lightPPFD: micro.lightPPFD },
    tray: planter,
    trayMicro: micro,
    domeInfo: { domed: micro.hasDome, vented: micro.ventsOpen, trappedHeatF: micro.tempF - climate.tempF }
  };
}
