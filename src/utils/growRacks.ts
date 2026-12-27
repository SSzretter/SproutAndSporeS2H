import { Dimensions, EquipmentItem, Item, Position3D, RackSlot, RackTier, TrayInsertType, Climate, PlantStage } from '../types/sim';
import { getShelfSurfacesFt, getShelfTiers, getTrayGrid, isStorageShelf, TRAY_LONG_FT, TRAY_SHORT_FT } from './shelves';

/**
 * Seed trays on wire shelves (shelves.ts). Each shelf ("tier", 0 at the bottom) is plain or filled with trays that
 * all use the same insert (cell plug tray or square pots). Each cell holds its own PlantItem, linked by `rackSlot`;
 * its position, cell size and container come from the shelf (see syncRackedPlants in spatial.ts).
 *
 * How the trays lie follows from the shelf's footprint (getTrayGrid). They're numbered left to right, then back to
 * front.
 */

const IN = 1 / 12;
const roundFt = (v: number) => Math.round(v * 1000) / 1000;

// Seed tray, with the usual 7" humidity dome
export const SEED_TRAY = {
  lengthFt: TRAY_LONG_FT,
  widthFt: TRAY_SHORT_FT,
  heightFt: 2.5 * IN,
  domeHeightFt: 7.0 * IN
};

// Cells sit on the tray floor
const TRAY_FLOOR_FT = 0.25 * IN;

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

/** A wire shelf unit with seed trays on at least one shelf. */
export function hasSeedTrays(item: Item): item is EquipmentItem {
  return isStorageShelf(item) && !!item.rackTiers?.some(t => t.trays > 0);
}

export function isEbbAndFlowRack(eq: EquipmentItem): boolean {
  return hasSeedTrays(eq) && eq.rackType === 'ebb_and_flow';
}

export const getRackTiers = getShelfTiers;

export function getInsertCellCount(insert: TrayInsertType): number {
  const spec = TRAY_INSERTS[insert];
  return spec.cols * spec.rows;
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

/** Height of a shelf's surface above the rack's base (ft). */
export function getTierShelfHeightFt(rack: EquipmentItem, tier: number): number {
  return getShelfSurfacesFt(rack)[tier] ?? 0;
}

/** Where a shelf sits on its unit: "Top", "Bottom" or "Level N from bottom" (tiers run bottom to top). */
export function describeTierLevel(tier: number, tierCount: number): string {
  if (tierCount <= 1) return 'Only shelf';
  if (tier === 0) return 'Bottom';
  if (tier === tierCount - 1) return 'Top';
  return `Level ${tier + 1} from bottom`;
}

/** A tray's centre from the unit's centre (ft), and its size along the unit's length (dx) and width (dy). */
export function getTrayPlace(rack: EquipmentItem, tier: number, tray: number): { x: number; y: number; dx: number; dy: number; sideBySide: boolean } {
  const { cols, sideBySide } = getTrayGrid(rack.dimensions);
  const trays = Math.max(1, getRackTiers(rack)[tier]?.trays ?? 1);
  const across = Math.max(1, Math.min(trays, cols));
  const deep = Math.ceil(trays / across);
  const dx = sideBySide ? TRAY_SHORT_FT : TRAY_LONG_FT;
  const dy = sideBySide ? TRAY_LONG_FT : TRAY_SHORT_FT;
  return { x: ((tray % across) + 0.5 - across / 2) * dx, y: (Math.floor(tray / across) + 0.5 - deep / 2) * dy, dx, dy, sideBySide };
}

export function getTierCellCount(tier: RackTier): number {
  return tier.trays * getInsertCellCount(tier.insert);
}

export function getRackCapacity(rack: EquipmentItem): number {
  return getRackTiers(rack).reduce((sum, t) => sum + getTierCellCount(t), 0);
}

export function isValidRackSlot(rack: EquipmentItem, slot: RackSlot): boolean {
  const tier = getRackTiers(rack)[slot.tier];
  return !!tier && slot.tray >= 0 && slot.tray < tier.trays && slot.cell >= 0 && slot.cell < getInsertCellCount(tier.insert);
}

export function rackSlotKey(slot: Pick<RackSlot, 'tier' | 'tray' | 'cell'>): string {
  return `${slot.tier}:${slot.tray}:${slot.cell}`;
}

/** Base center of a cell / pot in the rack's container coordinates. */
export function getRackSlotPosition(rack: EquipmentItem, slot: RackSlot): Position3D {
  const tier = getRackTiers(rack)[slot.tier];
  const spec = TRAY_INSERTS[tier.insert];
  const base = rack.position || { x: 0, y: 0, z: 0 };
  const place = getTrayPlace(rack, slot.tier, slot.tray);

  const row = Math.floor(slot.cell / spec.cols);
  const col = slot.cell % spec.cols;

  // Rows run along the tray's long side, columns across it
  const [fx, fy] = place.sideBySide ? [(col + 0.5) / spec.cols, (row + 0.5) / spec.rows] : [(row + 0.5) / spec.rows, (col + 0.5) / spec.cols];
  const cellX = base.x + place.x + (fx - 0.5) * place.dx;
  const cellY = base.y + place.y + (fy - 0.5) * place.dy;

  return {
    x: roundFt(cellX),
    y: roundFt(cellY),
    z: roundFt((base.z || 0) + getTierShelfHeightFt(rack, slot.tier) + TRAY_FLOOR_FT)
  };
}

/** Cell label within its tray: row letter along the 20" side, column number across, e.g. "C4". */
export function getCellLabel(insert: TrayInsertType, cell: number): string {
  const spec = TRAY_INSERTS[insert];
  return `${String.fromCharCode(65 + Math.floor(cell / spec.cols))}${(cell % spec.cols) + 1}`;
}

/** Short code for a slot, e.g. "S2-C4" (shelf 2) or "S2T1-C4" when the shelf holds several trays. */
export function getRackSlotCode(rack: EquipmentItem, slot: RackSlot): string {
  const tier = getRackTiers(rack)[slot.tier];
  if (!tier) return '?';
  return `S${slot.tier + 1}${tier.trays > 1 ? `T${slot.tray + 1}` : ''}-${getCellLabel(tier.insert, slot.cell)}`;
}

/** A tray named the way people find it, e.g. "Shelf 1 (Bottom), tray 2 of 3". */
export function describeRackTray(rack: EquipmentItem, tierIndex: number, trayIndex: number): string {
  const tiers = getRackTiers(rack);
  const tier = tiers[tierIndex];
  if (!tier) return 'Unknown shelf';
  const shelf = `Shelf ${tierIndex + 1} (${describeTierLevel(tierIndex, tiers.length)})`;
  return tier.trays > 1 ? `${shelf}, tray ${trayIndex + 1} of ${tier.trays}` : shelf;
}

/** Center of a tray's underside on its shelf, in the rack's container coordinates. */
export function getRackTrayPosition(rack: EquipmentItem, tierIndex: number, trayIndex: number): Position3D {
  const base = rack.position || { x: 0, y: 0, z: 0 };
  const place = getTrayPlace(rack, tierIndex, trayIndex);
  return {
    x: roundFt(base.x + place.x),
    y: roundFt(base.y + place.y),
    z: roundFt((base.z || 0) + getTierShelfHeightFt(rack, tierIndex))
  };
}

export function describeRackSlot(rack: EquipmentItem, slot: RackSlot): string {
  const tier = getRackTiers(rack)[slot.tier];
  if (!tier) return rack.name;
  const cell = getCellLabel(tier.insert, slot.cell);
  return `${rack.name} · shelf ${slot.tier + 1}${tier.trays > 1 ? `, tray ${slot.tray + 1}` : ''} · ${TRAY_INSERTS[tier.insert].kind} ${cell}`;
}

/** Plants on this rack, keyed by slot. */
export function getRackOccupancy(rack: EquipmentItem, items: Item[]): Map<string, Item> {
  const occupied = new Map<string, Item>();
  for (const item of items) {
    if (item.category === 'plant' && item.rackSlot?.rackId === rack.id) occupied.set(rackSlotKey(item.rackSlot), item);
  }
  return occupied;
}

/** Free slots in reading order, optionally limited to one shelf and / or one tray on it. */
export function getFreeRackSlots(rack: EquipmentItem, items: Item[], tier?: number, tray?: number): RackSlot[] {
  const occupied = getRackOccupancy(rack, items);
  const free: RackSlot[] = [];
  getRackTiers(rack).forEach((t, ti) => {
    if (tier !== undefined && ti !== tier) return;
    for (let tr = 0; tr < t.trays; tr++) {
      if (tray !== undefined && tr !== tray) continue;
      for (let c = 0; c < getInsertCellCount(t.insert); c++) {
        const slot = { rackId: rack.id, tier: ti, tray: tr, cell: c };
        if (!occupied.has(rackSlotKey(slot))) free.push(slot);
      }
    }
  });
  return free;
}

/** Count of plants on a given shelf (and tray). */
export function countRackPlants(rack: EquipmentItem, items: Item[], tier: number, tray?: number): number {
  let n = 0;
  for (const item of items) {
    if (item.category !== 'plant' || item.rackSlot?.rackId !== rack.id || item.rackSlot.tier !== tier) continue;
    if (tray === undefined || item.rackSlot.tray === tray) n++;
  }
  return n;
}

/** True when a tray holds sown cells whose media is still damp, i.e. something a dome can trap moisture from. */
export function isTrayWet(rack: EquipmentItem, items: Item[], tier: number, tray: number): boolean {
  return items.some(i =>
    i.category === 'plant' && i.rackSlot?.rackId === rack.id && i.rackSlot.tier === tier && i.rackSlot.tray === tray && i.soilMoisture > 15
  );
}

export function isRackedPlant(item: Item): boolean {
  return item.category === 'plant' && !!item.rackSlot;
}

// ---------------------------------------------------------------------------
// Humidity Dome per Tray Helpers & Microclimate Physics
// ---------------------------------------------------------------------------

export function isTrayDomed(rack: EquipmentItem, tierIndex: number, trayIndex: number): boolean {
  const tier = rack.rackTiers?.[tierIndex];
  return !!tier?.domes?.[trayIndex];
}

export function isTrayDomeVented(rack: EquipmentItem, tierIndex: number, trayIndex: number): boolean {
  const tier = rack.rackTiers?.[tierIndex];
  return !!tier?.domeVentsOpen?.[trayIndex];
}

export function setTrayDome(
  rack: EquipmentItem,
  tierIndex: number,
  trayIndex: number,
  domed: boolean,
  ventOpen: boolean = false
): EquipmentItem {
  const tiers = getRackTiers(rack);
  const nextTiers = tiers.map((t, ti) => {
    if (ti !== tierIndex) return t;
    const domes = [...(t.domes || [])];
    while (domes.length < t.trays) domes.push(false);
    domes[trayIndex] = domed;

    const domeVentsOpen = [...(t.domeVentsOpen || [])];
    while (domeVentsOpen.length < t.trays) domeVentsOpen.push(false);
    domeVentsOpen[trayIndex] = ventOpen;

    const domeHeightsIn = [...(t.domeHeightsIn || [])];
    while (domeHeightsIn.length < t.trays) domeHeightsIn.push(7);
    if (domed && !domeHeightsIn[trayIndex]) domeHeightsIn[trayIndex] = 7;

    return { ...t, domes, domeVentsOpen, domeHeightsIn };
  });
  return { ...rack, rackTiers: nextTiers };
}

// Misting wets the media surface a little and fills the air under a dome with fine droplets
const MIST_SURFACE_MOISTURE_PCT = 8;
// How long that mist lingers (e-folding minutes): a sealed dome holds it, vents and open air lose it fast
const MIST_LINGER_MIN = { sealed: 240, vented: 60, open: 15 };

/** 0–1: how much of a tray's last misting is still wet (1 right after, fading with time). */
export function getTrayMistWetness(rack: EquipmentItem, tierIndex: number, trayIndex: number, simTime: number): number {
  const mistedAt = rack.rackTiers?.[tierIndex]?.mistedAt?.[trayIndex];
  if (!mistedAt || simTime < mistedAt) return 0;
  const linger = !isTrayDomed(rack, tierIndex, trayIndex) ? MIST_LINGER_MIN.open
    : isTrayDomeVented(rack, tierIndex, trayIndex) ? MIST_LINGER_MIN.vented : MIST_LINGER_MIN.sealed;
  return Math.exp(-(simTime - mistedAt) / 60000 / linger);
}

/**
 * Mists one tray: records the time on the rack and dampens the surface of every cell sown in it.
 * Takes and returns the rack's whole container item list (the rack and its plants both change).
 */
export function mistRackTray(rackId: string, items: Item[], tierIndex: number, trayIndex: number, simTime: number): Item[] {
  return items.map(item => {
    if (item.id === rackId && hasSeedTrays(item)) {
      const rackTiers = getRackTiers(item).map((t, ti) => {
        if (ti !== tierIndex) return t;
        const mistedAt = [...(t.mistedAt || [])];
        while (mistedAt.length < t.trays) mistedAt.push(0);
        mistedAt[trayIndex] = simTime;
        return { ...t, mistedAt };
      });
      return { ...item, rackTiers };
    }
    if (item.category === 'plant' && item.rackSlot?.rackId === rackId && item.rackSlot.tier === tierIndex && item.rackSlot.tray === trayIndex) {
      return { ...item, soilMoisture: Math.min(100, item.soilMoisture + MIST_SURFACE_MOISTURE_PCT) };
    }
    return item;
  });
}

/** The tray nearest a point given from the unit's footprint centre (along its length and width) and base (height). */
export function getRackTrayAt(rack: EquipmentItem, alongFt: number, depthFt: number, heightFt: number): { tier: number; tray: number } | null {
  let best: { tier: number; tray: number; dist: number } | null = null;
  getRackTiers(rack).forEach((t, tier) => {
    const rise = heightFt - getTierShelfHeightFt(rack, tier);
    for (let tray = 0; tray < t.trays; tray++) {
      const place = getTrayPlace(rack, tier, tray);
      // A point belongs to the shelf below it before the one above
      const dist = Math.hypot(alongFt - place.x, depthFt - place.y) + (rise < -0.05 ? 100 - rise : rise * 10);
      if (!best || dist < best.dist) best = { tier, tray, dist };
    }
  });
  return best;
}

export interface TrayMicroclimate {
  hasDome: boolean;
  ventsOpen: boolean;
  tempF: number;
  rh: number;
  vpdKpa: number;
  lightPPFD: number;
  soilMoistureEvapMultiplier: number;
  tierElevationFt: number;
  conductedMatHeatF: number;
  statusLabel: string;
  warning?: string;
  isOverheating: boolean;
  isDampingOffRisk: boolean;
}

function calcSimpleVPD(tempF: number, rh: number, lightPPFD: number = 0): number {
  const tempC = ((tempF - 32) * 5) / 9;
  const leafOffsetC = lightPPFD > 50 ? -1.8 : -0.2;
  const leafTempC = tempC + leafOffsetC;
  const svpLeaf = 0.61078 * Math.exp((17.27 * leafTempC) / (leafTempC + 237.3));
  const avpAir = (0.61078 * Math.exp((17.27 * tempC) / (tempC + 237.3))) * (Math.max(0, Math.min(100, rh)) / 100);
  return Math.max(0.01, parseFloat((svpLeaf - avpAir).toFixed(2)));
}

/**
 * Calculates the exact microclimate inside an individual seed tray based on:
 * - Shelf height (tier 0 near floor heat mat vs tier 1 near ceiling lights)
 * - Heat mat conduction
 * - Overhead light PPFD & shelf shading
 * - Humidity dome: traps the moisture of wet, sown cells (an empty tray has none to trap)
 * - Greenhouse effect: only light heats a dome, in proportion to PPFD
 * - Damping-off and thermal shock risk indicators
 */
export function calculateTrayMicroclimate(params: {
  rack: EquipmentItem;
  tierIndex: number;
  trayIndex: number;
  ambientClimate: Climate;
  floorHeatMatActive: boolean;
  floorHeatMatRiseF?: number;
  trayMatRiseF?: number; // Mat placed directly under this tray: its full warmth, whatever the shelf height
  overheadLightPpfd?: number;
  plantStage?: PlantStage;
  hasWetMedia?: boolean; // Tray holds sown cells / damp media that can evaporate under a dome
  simTime?: number; // Needed for a recent misting to count
}): TrayMicroclimate {
  const {
    rack,
    tierIndex,
    trayIndex,
    ambientClimate,
    floorHeatMatActive,
    floorHeatMatRiseF = 8,
    trayMatRiseF = 0,
    overheadLightPpfd = 0,
    plantStage,
    hasWetMedia = false,
    simTime
  } = params;

  const tiers = getRackTiers(rack);
  const tier = tiers[tierIndex] || tiers[0];
  const hasDome = !!tier?.domes?.[trayIndex];
  const ventsOpen = !!tier?.domeVentsOpen?.[trayIndex];

  // 1. Height & Heat Mat Gradient:
  // A shelf near the floor gets 85% conducted warmth from a floor heat mat, higher ones only 20% residual warmth.
  const tierElevationFt = getTierShelfHeightFt(rack, tierIndex);
  const matShare = tierElevationFt < 0.7 ? 0.85 : 0.20;
  const conductedMatHeatF = (floorHeatMatActive ? floorHeatMatRiseF * matShare : 0) + trayMatRiseF;

  // 2. Light distribution by tier height:
  // The highest trays receive direct overhead light; trays below others receive ~30% PPFD due to shading.
  const isTopTier = !tiers.some((t, i) => i > tierIndex && t.trays > 0);
  const effectivePpfd = isTopTier ? overheadLightPpfd : Math.round(overheadLightPpfd * 0.3);

  // 3. Temperature: the mat warms the tray from below. A dome adds nothing on its own; it only traps
  // the heat of light absorbed inside it (≈ +5°F sealed at 800 PPFD, about half with vents open).
  let effectiveTempF = ambientClimate.tempF + conductedMatHeatF;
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
  const mistWetness = simTime !== undefined ? getTrayMistWetness(rack, tierIndex, trayIndex, simTime) : 0;
  const isWet = hasWetMedia || mistWetness > 0.25;
  let effectiveRh = Math.min(100, ambientClimate.rh * (svpKpa(ambientClimate.tempF) / svpKpa(effectiveTempF)));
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
    tierElevationFt,
    conductedMatHeatF: parseFloat(conductedMatHeatF.toFixed(1)),
    statusLabel,
    warning,
    isOverheating,
    isDampingOffRisk
  };
}
