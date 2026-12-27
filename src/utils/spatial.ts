import { Dimensions, Position3D, Item, Tent, Room, PlantItem, MushroomItem, EquipmentItem, PersonItem, PetItem } from '../types/sim';
import { getAttachedPosition } from './equipmentLinks';
import { BED_HEIGHT_FT, getCellContainer, getSeedTrayDimensions, getInsertCellDimensions, getInsertCellVolumeGallons, getSlotPosition, hasCells, isRackedPlant, isSeedTray, isValidSlot, syncSeedTray } from './planters';
import { fitsInside, getSolidSpans, isStorageShelf, getShelfHeightsIn, migrateShelf } from './shelves';
import { isCeilingMountedProp, isWallMountedProp } from './outdoorProps';
import { getNutrientCapacityL, getReservoirDimensions, isNutrientReservoir } from './nutrientReservoirs';

/**
 * Returns realistic physical dimensions (L × W × H in feet) for any object
 * based on its category, equipment type, plant species/stage, or container.
 */
export function getDefaultItemDimensions(params: {
  category: 'plant' | 'mushroom' | 'equipment' | 'person' | 'pet' | 'prop';
  type?: string;
  species?: string;
  stage?: string;
  containerType?: string;
  petType?: string;
}): Dimensions {
  const { category, type, species, stage, containerType, petType } = params;

  if (category === 'plant') {
    const isHop = species === 'Hops';
    const isChili = species === 'Chili Pepper';
    const isBasil = species === 'Basil';
    const isTomato = species === 'Tomato';

    if (stage === 'germination' || stage === 'rooting') {
      return { length: 0.35, width: 0.35, height: 0.2, unit: 'ft' }; // 4" Seedling cell plug / Rockwool cube
    }
    if (stage === 'seedling') {
      return { length: 0.5, width: 0.5, height: 0.5, unit: 'ft' }; // 0.5 gal starter pot / humidity dome
    }
    if (stage === 'mature_seedling') {
      return { length: 0.8, width: 0.8, height: 0.9, unit: 'ft' }; // 1 gal nursery pot
    }
    if (stage === 'vegetative') {
      if (isHop) return { length: 1.5, width: 1.5, height: 4.5, unit: 'ft' };
      if (isTomato) return { length: 1.8, width: 1.8, height: 2.6, unit: 'ft' };
      if (isChili) return { length: 1.4, width: 1.4, height: 1.8, unit: 'ft' };
      if (isBasil) return { length: 1.0, width: 1.0, height: 1.2, unit: 'ft' };
      return { length: 1.8, width: 1.8, height: 2.2, unit: 'ft' }; // Cannabis vegetative bush
    }
    // flowering / ripening / ready
    if (isHop) return { length: 2.2, width: 2.2, height: 8.5, unit: 'ft' }; // Vigorous tall bine on trellis
    if (isTomato) return { length: 2.0, width: 2.0, height: 4.2, unit: 'ft' }; // Indeterminate tomato cage
    if (isChili) return { length: 1.6, width: 1.6, height: 2.5, unit: 'ft' }; // Loaded pepper bush
    if (isBasil) return { length: 1.2, width: 1.2, height: 1.5, unit: 'ft' };
    return { length: 2.2, width: 2.2, height: 3.2, unit: 'ft' }; // Full flowering canopy
  }

  if (category === 'mushroom') {
    if (containerType === 'monotub') {
      return { length: 2.0, width: 1.3, height: 1.0, unit: 'ft' }; // Standard 66-quart monotub
    }
    if (containerType === 'grow_bag') {
      return { length: 0.7, width: 0.6, height: 1.2, unit: 'ft' }; // Gusseted fruiting filter bag
    }
    return { length: 0.8, width: 0.7, height: 0.9, unit: 'ft' }; // Hardwood fruiting block
  }

  if (category === 'equipment') {
    switch (type) {
      case 'grow_light':
        return { length: 2.5, width: 1.6, height: 0.3, unit: 'ft' }; // Quantum LED board / bar array
      case 'exhaust_fan':
        return { length: 1.2, width: 0.8, height: 0.8, unit: 'ft' }; // 6" Inline duct fan
      case 'humidifier':
        return { length: 0.9, width: 0.9, height: 1.4, unit: 'ft' }; // 6L ultrasonic tower
      case 'dehumidifier':
        return { length: 1.4, width: 1.1, height: 2.0, unit: 'ft' }; // 50-pint compressor
      case 'heater':
        return { length: 0.9, width: 0.9, height: 1.5, unit: 'ft' }; // Ceramic space heater
      case 'oscillating_fan':
        return { length: 0.9, width: 0.8, height: 1.2, unit: 'ft' }; // Clip-on oscillating fan
      case 'co2_regulator':
        return { length: 0.8, width: 0.8, height: 2.2, unit: 'ft' }; // 20lb aluminum tank + dual gauge solenoid
      case 'co2_bag':
        return { length: 0.8, width: 0.4, height: 1.3, unit: 'ft' }; // Mycelial CO2 bag
      case 'heat_mat':
        return { length: 1.7, width: 0.8, height: 0.05, unit: 'ft' }; // 10" x 20.75" seedling heat mat
      case 'portable_ac':
        return { length: 1.5, width: 1.2, height: 2.4, unit: 'ft' }; // 8,000-12,000 BTU single-hose unit
      case 'hvac_register':
        return { length: 1.0, width: 0.4, height: 0.08, unit: 'ft' }; // 12" x 4" ceiling supply grille
      case 'nutrient_reservoir':
        return getReservoirDimensions(102); // 27 gal tote
      case 'seed_tray':
        return getSeedTrayDimensions({}, true);
      case 'raised_bed':
        return { length: 4, width: 4, height: BED_HEIGHT_FT, unit: 'ft' };
      case 'plant_pot':
        return getPlantContainerDimensions('fabric_pot', 5);
      case 'storage_shelf':
        return { length: 3, width: 2, height: 6, unit: 'ft' }; // 36" x 24" x 72"
      default:
        return { length: 1.2, width: 1.0, height: 1.0, unit: 'ft' };
    }
  }

  if (category === 'person') {
    return { length: 1.8, width: 1.2, height: 5.8, unit: 'ft' };
  }

  if (category === 'pet') {
    if (petType === 'cat') return { length: 1.2, width: 0.6, height: 0.9, unit: 'ft' };
    if (petType === 'dog_small') return { length: 1.2, width: 0.7, height: 1.0, unit: 'ft' };
    if (petType === 'dog_medium') return { length: 1.8, width: 0.9, height: 1.5, unit: 'ft' };
    return { length: 2.5, width: 1.2, height: 2.2, unit: 'ft' }; // large dog
  }

  return { length: 1.5, width: 1.5, height: 1.5, unit: 'ft' };
}

const CUBIC_FT_PER_GALLON = 0.1337;
const roundFt = (v: number) => Math.round(v * 100) / 100;

/**
 * Default root-zone volume when a plant has no explicit containerVolumeGallons.
 */
export function getDefaultContainerVolumeGallons(containerType?: string): number {
  if (containerType === 'raised_bed_cedar') return 50;
  if (containerType === 'in_ground_earth') return 100;
  if (containerType === 'tray_cell') return getInsertCellVolumeGallons('cells_72');
  if (containerType === 'tray_pot') return getInsertCellVolumeGallons('pots_3_5in_18');
  return 5;
}

/**
 * Physical size (L × W × H in feet) of a plant's pot / bed / bucket, derived from its
 * type and root-zone volume. Round pots are modeled as cylinders (L = W = diameter);
 * beds, trays and chambers as boxes.
 */
export function getPlantContainerDimensions(containerType?: string, volumeGallons?: number): Dimensions {
  // Tray cells and pots are sized by their insert (sown plants get theirs from syncRackedPlants)
  if (containerType === 'tray_cell') return getInsertCellDimensions('cells_72');
  if (containerType === 'tray_pot') return getInsertCellDimensions('pots_3_5in_18');
  const gallons = Math.max(0.25, volumeGallons || getDefaultContainerVolumeGallons(containerType));
  const cuFt = gallons * CUBIC_FT_PER_GALLON;

  // Box-shaped containers: fixed depth, square footprint sized to hold the volume
  const box = (depthFt: number, visibleHeightFt: number = depthFt): Dimensions => {
    const side = Math.sqrt(cuFt / depthFt);
    return { length: roundFt(side), width: roundFt(side), height: roundFt(visibleHeightFt), unit: 'ft' };
  };
  // Cylinders: diameter = ratio × height
  const cylinder = (diameterToHeight: number): Dimensions => {
    const h = Math.cbrt(cuFt / (Math.PI * Math.pow(diameterToHeight / 2, 2)));
    const d = h * diameterToHeight;
    return { length: roundFt(d), width: roundFt(d), height: roundFt(h), unit: 'ft' };
  };

  switch (containerType) {
    case 'raised_bed_cedar':
      return box(1.0);
    case 'in_ground_earth':
      return box(1.0, 0.2); // Root zone dug 1ft deep; only a low soil mound shows above grade
    case 'flood_drain_tray':
      return box(0.5);
    case 'aeroponic_chamber':
      return box(1.2);
    case 'dwc_reservoir_bucket':
      return cylinder(0.85); // 5gal bucket ≈ 12" Ø × 14" tall
    case 'terracotta_pot':
    case 'plastic_nursery_pot':
      return cylinder(1.1);
    case 'fabric_pot':
    default:
      return cylinder(1.2); // 5gal fabric pot ≈ 12" Ø × 10" tall
  }
}

/**
 * Physical size of a mushroom fruiting container (monotub / grow bag / block).
 */
export function getMushroomContainerDimensions(containerType?: string): Dimensions {
  return getDefaultItemDimensions({ category: 'mushroom', containerType });
}

/**
 * Overall envelope of a plant: the larger of pot and canopy for the footprint,
 * and pot height + plant height (measured from the soil surface) for the height.
 */
export function computePlantDimensions(plant: PlantItem): Dimensions {
  const pot = plant.containerDimensions || getPlantContainerDimensions(plant.containerType, plant.containerVolumeGallons);
  const canopyFt = Math.max(0, plant.canopyWidthInches || 0) / 12;
  const heightFt = Math.max(0, plant.heightInches || 0) / 12;
  return {
    length: roundFt(Math.max(pot.length, canopyFt)),
    width: roundFt(Math.max(pot.width, canopyFt)),
    height: roundFt(pot.height + heightFt),
    unit: 'ft'
  };
}

/** Height of the fruit bodies above the substrate surface by stage (ft). */
export function getMushroomFruitHeightFt(shroom: MushroomItem): number {
  const progress = Math.max(0, Math.min(100, shroom.stageProgress || 0)) / 100;
  switch (shroom.stage) {
    case 'colonizing': return 0;
    case 'pinning': return 0.05 + 0.1 * progress;
    case 'fruiting': return 0.15 + 0.25 * progress;
    default: return 0.45; // mature / ready
  }
}

export function computeMushroomDimensions(shroom: MushroomItem): Dimensions {
  const container = shroom.containerDimensions || getMushroomContainerDimensions(shroom.containerType);
  return {
    length: container.length,
    width: container.width,
    height: roundFt(container.height + getMushroomFruitHeightFt(shroom)),
    unit: 'ft'
  };
}

/**
 * Ensures crops carry a container size and that their overall dimensions reflect
 * current growth. Non-crop items are returned unchanged.
 */
export function syncItemGeometry<T extends Item>(source: T): T {
  const item = migrateShelf(source);
  if (item.category === 'plant') {
    const plant = item as PlantItem;
    const containerDimensions = plant.containerDimensions || getPlantContainerDimensions(plant.containerType, plant.containerVolumeGallons);
    const synced = { ...plant, containerDimensions };
    return { ...synced, dimensions: computePlantDimensions(synced) } as T;
  }
  if (item.category === 'mushroom') {
    const shroom = item as MushroomItem;
    const containerDimensions = shroom.containerDimensions || getMushroomContainerDimensions(shroom.containerType);
    const synced = { ...shroom, containerDimensions };
    return { ...synced, dimensions: computeMushroomDimensions(synced) } as T;
  }
  if (isStorageShelf(item)) {
    return { ...item, shelfHeightsIn: getShelfHeightsIn(item) } as T;
  }
  if (isSeedTray(item)) return syncSeedTray(item) as T;
  if (isNutrientReservoir(item)) {
    return { ...item, dimensions: getReservoirDimensions(getNutrientCapacityL(item)) } as T;
  }
  return item;
}

/**
 * Keeps plants sown into seed trays and beds in their cells: position, container and root volume all follow the
 * planter. A plant whose planter is gone, whose cell no longer exists (other insert, smaller bed) or that shares a
 * cell with another plant is unlinked and set down on the floor where it stood.
 */
export function syncRackedPlants(items: Item[]): Item[] {
  if (!items.some(isRackedPlant)) return items;
  const planters = new Map(items.filter(hasCells).map(p => [p.id, p]));
  const counts = new Map<string, number>();
  for (const i of items) if (i.category === 'plant' && i.rackSlot) counts.set(i.rackSlot.rackId, (counts.get(i.rackSlot.rackId) ?? 0) + 1);
  const taken = new Set<string>();
  return items.map(item => {
    if (item.category !== 'plant' || !item.rackSlot) return item;
    const slot = item.rackSlot;
    const planter = planters.get(slot.rackId);
    const key = `${slot.rackId}|${slot.cell}`;
    if (!planter || !isValidSlot(planter, slot) || taken.has(key)) {
      const { rackSlot: _dropped, ...unlinked } = item;
      return { ...unlinked, position: unlinked.position ? { ...unlinked.position, z: 0 } : undefined } as PlantItem;
    }
    taken.add(key);
    const synced: PlantItem = { ...item, position: getSlotPosition(planter, slot.cell), ...getCellContainer(planter, counts.get(slot.rackId) ?? 1) };
    return { ...synced, dimensions: computePlantDimensions(synced) };
  });
}

/** syncRackedPlants for a room's floor and every tent in it. */
export function syncRoomRacks(room: Room): Room {
  return {
    ...room,
    items: syncRackedPlants(room.items),
    tents: room.tents.map(t => ({ ...t, items: syncRackedPlants(t.items) }))
  };
}

/**
 * Keeps an item's footprint (centered on position.x/y) inside its host container
 * and its body below the container ceiling. Items larger than the container are centered.
 */
export function clampItemPosition(position: Position3D, itemDims: Dimensions, containerDims: Dimensions): Position3D {
  const clampAxis = (v: number, half: number, max: number) =>
    half * 2 >= max ? max / 2 : Math.max(half, Math.min(max - half, v));
  return {
    x: roundFt(clampAxis(position.x, itemDims.length / 2, containerDims.length)),
    y: roundFt(clampAxis(position.y, itemDims.width / 2, containerDims.width)),
    z: roundFt(Math.max(0, Math.min(Math.max(0, containerDims.height - itemDims.height), position.z)))
  };
}

/** Where an item's center can go without poking through a wall, e.g. "X 1.44–1.56 · Y 1 (fills the width)". */
export function describePositionRange(itemDims: Dimensions, containerDims: Dimensions): string {
  const axis = (label: string, size: number, max: number, span: string) => {
    const lo = roundFt(Math.min(size / 2, max / 2));
    const hi = roundFt(Math.max(max - size / 2, max / 2));
    return hi - lo < 0.02 ? `${label} ${lo} (fills the ${span})` : `${label} ${lo}–${hi}`;
  };
  return `Center from the back-left corner: ${axis('X', itemDims.length, containerDims.length, 'width')} · ${axis('Y', itemDims.width, containerDims.width, 'depth')} · Z 0–${roundFt(Math.max(0, containerDims.height - itemDims.height))}`;
}

/**
 * Calculates a sensible default 3D position (X, Y, Z in feet) for a new item or tent
 * within its host container to prevent overlapping and clipping through walls.
 */
export function getDefaultSpatialPosition(
  category: 'tent' | 'plant' | 'mushroom' | 'equipment' | 'person' | 'pet' | 'prop',
  containerDimensions: Dimensions,
  index: number = 0,
  equipmentType?: string
): Position3D {
  const cL = Math.max(3, containerDimensions.length);
  const cW = Math.max(3, containerDimensions.width);
  const cH = Math.max(4, containerDimensions.height);

  // 1. TENT INSIDE A ROOM
  if (category === 'tent') {
    // Keep at least 2.5ft buffer from left doorway and 2.0ft buffer from back wall
    const cols = Math.max(1, Math.floor((cL - 3) / 4.5));
    const col = index % cols;
    const row = Math.floor(index / cols);

    const x = Math.min(cL - 3.5, 2.5 + col * 4.8);
    const y = Math.min(cW - 3.5, 2.0 + row * 4.5);
    return {
      x: Number(x.toFixed(1)),
      y: Number(y.toFixed(1)),
      z: 0 // Tents rest on the floor
    };
  }

  // 2. EQUIPMENT
  if (category === 'equipment') {
    if (equipmentType === 'grow_light') {
      // Hanging light: centered overhead near ceiling
      return {
        x: Number((cL / 2).toFixed(1)),
        y: Number((cW / 2).toFixed(1)),
        z: Number(Math.max(1, cH - 1.2).toFixed(1))
      };
    }
    if (equipmentType === 'exhaust_fan') {
      // Top rear corner for duct port
      return {
        x: Number(Math.max(0.5, cL - 0.8).toFixed(1)),
        y: Number(Math.max(0.5, cW - 0.8).toFixed(1)),
        z: Number(Math.max(1, cH - 0.9).toFixed(1))
      };
    }
    if (equipmentType === 'co2_bag') {
      // Hanging above canopy
      return {
        x: Number((cL * 0.3).toFixed(1)),
        y: Number((cW * 0.3).toFixed(1)),
        z: Number(Math.max(1, cH - 1.5).toFixed(1))
      };
    }
    if (equipmentType === 'oscillating_fan') {
      // Mid-canopy pole clip
      return {
        x: 0.5,
        y: 0.5,
        z: Number((cH * 0.5).toFixed(1))
      };
    }
    if (equipmentType === 'hvac_register') {
      // Supply grille flush with the ceiling, centered
      return {
        x: Number((cL / 2).toFixed(1)),
        y: Number((cW / 2).toFixed(1)),
        z: Number(Math.max(0, cH - 0.08).toFixed(2))
      };
    }
    if (equipmentType === 'heat_mat') {
      // Floor under seedling trays
      return {
        x: 0.8,
        y: 0.8,
        z: 0
      };
    }
    // Humidifier / Dehumidifier / Heater / CO2 Tank on floor corner
    const corners = [
      { x: 0.8, y: cW - 0.9 },
      { x: cL - 0.9, y: 0.8 },
      { x: 0.8, y: 0.8 },
      { x: cL - 0.9, y: cW - 0.9 }
    ];
    const pt = corners[index % corners.length];
    return {
      x: Number(pt.x.toFixed(1)),
      y: Number(pt.y.toFixed(1)),
      z: 0
    };
  }

  // 3. PLANTS & MUSHROOMS (Grid layout on floor)
  const cols = Math.min(3, Math.max(1, Math.floor(cL / 1.5)));
  const col = index % cols;
  const row = Math.floor(index / cols);

  const stepX = cL / (cols + 1);
  const stepY = cW / (Math.ceil((index + 1) / cols) + 1);

  const x = Math.min(cL - 0.8, Math.max(0.6, (col + 1) * stepX));
  const y = Math.min(cW - 0.8, Math.max(0.6, (row + 1) * stepY));

  return {
    x: Number(x.toFixed(1)),
    y: Number(y.toFixed(1)),
    z: 0 // Plants sit on floor/stand
  };
}

/** An occupied volume in a container: footprint centered at (x, y), from z up to z + h (feet). */
interface OccupiedBox {
  x: number;
  y: number;
  z: number;
  length: number;
  width: number;
  height: number;
}

// Clearance kept between neighbouring items' footprints when auto-placing
const PLACEMENT_GAP_FT = 0.1;
// Resolution of the free-space search grid
const PLACEMENT_STEP_FT = 0.25;

/** Wall and ceiling fixtures (room lights, breaker panel, windows) are flush and never take up placing space. */
const isMountedFixture = (item: Item) => item.category === 'prop' && (isWallMountedProp(item.propType) || isCeilingMountedProp(item.propType));

function itemBox(item: Item): OccupiedBox | null {
  if (!item.position || isMountedFixture(item)) return null;
  return { x: item.position.x, y: item.position.y, z: item.position.z || 0, ...item.dimensions };
}

/**
 * Finds a spot for a new item where its footprint (and height span) doesn't overlap anything
 * already in its container. Tent items avoid the tent's other items; room / garden items avoid
 * the room's floor items and its tents. Starts from the item's own default position and, if that
 * is taken, moves to the nearest free spot that fits inside the walls. Elevation (z) is kept, so
 * a ceiling light only conflicts with other ceiling gear, not with the plants below it.
 * If the container is full, the item goes where it overlaps the least.
 */
export function placeItemInFreeSpace<T extends Item>(item: T, room: Room, tent?: Tent): T {
  const container = tent ? tent.dimensions : room.dimensions;
  const existing = tent ? tent.items : room.items;
  const dims = item.dimensions;

  // A heat mat attached to something lives under / around it rather than in its own spot
  const attachedPos = getAttachedPosition(item, existing, tent);
  if (attachedPos) return { ...item, position: attachedPos };
  // A plant sown into a tray or bed sits in its cell (syncRackedPlants positions it)
  if (isRackedPlant(item)) return item;

  // Sown plants are inside their planter's box, which is already an obstacle
  const obstacles: OccupiedBox[] = existing
    .filter(other => other.id !== item.id && !isRackedPlant(other) && !getAttachedPosition(other, existing, tent))
    .flatMap(other => tent && isStorageShelf(other) && other.position
      // In a tent a shelf unit covers most of the bottom, so only its shelves are in the way, not the space between them
      ? getSolidSpans(other, other.position.z || 0).map(([lo, hi]) => ({ x: other.position!.x, y: other.position!.y, z: lo, length: other.dimensions.length, width: other.dimensions.width, height: hi - lo }))
      : [itemBox(other)])
    .filter((box): box is OccupiedBox => box !== null);
  if (!tent) {
    // Tents are solid obstacles for anything placed on the room floor (position = back-left corner)
    for (const t of room.tents) {
      const pos = t.position || { x: 0, y: 0, z: 0 };
      obstacles.push({
        x: pos.x + t.dimensions.length / 2,
        y: pos.y + t.dimensions.width / 2,
        z: pos.z || 0,
        ...t.dimensions
      });
    }
  }

  const preferred = clampItemPosition(
    item.position || getDefaultSpatialPosition(item.category, container, existing.length, item.category === 'equipment' ? item.type : undefined),
    dims,
    container
  );
  const z = preferred.z;

  // Footprint area (sq ft, gap included) shared with obstacles whose height span overlaps the item's
  const overlapArea = (x: number, y: number) => obstacles.reduce((sum, o) => {
    if (z >= o.z + o.height || o.z >= z + dims.height) return sum;
    const ox = (dims.length + o.length) / 2 + PLACEMENT_GAP_FT - Math.abs(x - o.x);
    const oy = (dims.width + o.width) / 2 + PLACEMENT_GAP_FT - Math.abs(y - o.y);
    return ox > 0 && oy > 0 ? sum + ox * oy : sum;
  }, 0);

  if (overlapArea(preferred.x, preferred.y) === 0) return { ...item, position: preferred };

  // Scan every spot where the footprint fits inside the walls; take the free one nearest the preferred spot
  const axis = (size: number, max: number) => {
    const half = size / 2;
    if (half * 2 >= max) return [max / 2];
    const values: number[] = [];
    for (let v = half; v <= max - half + 1e-6; v += PLACEMENT_STEP_FT) values.push(roundFt(v));
    return values;
  };
  // Prefer no overlap, then the least overlap; among equals, the spot nearest the preferred one
  let best = { x: preferred.x, y: preferred.y, overlap: overlapArea(preferred.x, preferred.y), dist: 0 };
  for (const x of axis(dims.length, container.length)) {
    for (const y of axis(dims.width, container.width)) {
      const overlap = overlapArea(x, y);
      const dist = Math.hypot(x - preferred.x, y - preferred.y);
      if (overlap < best.overlap - 1e-6 || (Math.abs(overlap - best.overlap) <= 1e-6 && dist < best.dist)) {
        best = { x, y, overlap, dist };
      }
    }
  }

  return { ...item, position: { x: best.x, y: best.y, z } };
}

/**
 * Gives a freshly built room's contents their spots: tents without a position get the default
 * tent layout, then every item without one goes through placeItemInFreeSpace (so a starter tent's
 * light hangs near its roof, its duct fan sits in the top rear corner, and nothing overlaps).
 */
export function placeNewRoomContents(room: Room): Room {
  let next: Room = {
    ...room,
    tents: room.tents.map((t, i) => ({ ...t, position: t.position || getDefaultSpatialPosition('tent', room.dimensions, i), items: [] })),
    items: []
  };
  next = {
    ...next,
    tents: next.tents.map((tent, i) => room.tents[i].items.reduce<Tent>(
      (placed, item) => ({ ...placed, items: [...placed.items, item.position ? item : placeItemInFreeSpace(item, next, placed)] }),
      tent
    ))
  };
  for (const item of room.items) {
    next = { ...next, items: [...next.items, item.position ? item : placeItemInFreeSpace(item, next)] };
  }
  return next;
}

/** Back-left corner for a tent centred on floor point (x, y): snapped to half feet, kept inside the room. */
export function snapTentPlacement(room: Room, dims: Dimensions, x: number, y: number): Position3D {
  const place = (center: number, size: number, roomSize: number) =>
    Math.max(0, Math.min(roomSize - size, Math.round((center - size / 2) * 2) / 2));
  return { x: place(x, dims.length, room.dimensions.length), y: place(y, dims.width, room.dimensions.width), z: 0 };
}

const PLACE_EPS = 0.1; // touching is fine

/** Stairs or an interior wall crossing a floor rectangle (room feet), or null when it's clear. */
function getStructureIssue(room: Room, x0: number, y0: number, x1: number, y1: number): string | null {
  const overlaps = (ax0: number, ay0: number, ax1: number, ay1: number) =>
    ax0 < x1 - PLACE_EPS && ax1 > x0 + PLACE_EPS && ay0 < y1 - PLACE_EPS && ay1 > y0 + PLACE_EPS;
  for (const s of room.stairs || []) {
    const alongY = s.orientation === 'north' || s.orientation === 'south';
    const hx = alongY ? 1.7 : 3.6; // half of the 3.4 × 7.2 ft staircase
    const hy = alongY ? 3.6 : 1.7;
    if (overlaps(s.x - hx, s.y - hy, s.x + hx, s.y + hy)) return 'Stairs are in the way';
  }
  for (const w of room.interiorWalls || []) {
    const steps = Math.max(1, Math.ceil(Math.hypot(w.x2 - w.x1, w.y2 - w.y1) / 0.25));
    for (let i = 0; i <= steps; i++) {
      const x = w.x1 + ((w.x2 - w.x1) * i) / steps;
      const y = w.y1 + ((w.y2 - w.y1) * i) / steps;
      if (overlaps(x, y, x, y)) return 'A wall is in the way';
    }
  }
  return null;
}

/** Tent back-left corner, clamped like the 3D view so checks match where the tent is drawn. */
export function getTentCorner(room: Room, t: Tent): Position3D {
  const p = t.position || { x: 1, y: 1, z: 0 };
  return {
    x: Math.max(0, Math.min(Math.max(0, room.dimensions.length - t.dimensions.length), p.x)),
    y: Math.max(0, Math.min(Math.max(0, room.dimensions.width - t.dimensions.width), p.y)),
    z: p.z || 0
  };
}

/**
 * Why a tent (`tentId` when it's already in the room) can't stand at `pos`, or null when it can: another tent, a
 * shelf unit, a wall or stairs in the way, or, up on a shelf, anything else there.
 */
export function getTentPlacementIssue(room: Room, dims: Dimensions, pos: Position3D, tentId?: string): string | null {
  const { length: L, width: W } = room.dimensions;
  if (dims.length > L + PLACE_EPS || dims.width > W + PLACE_EPS) return 'Tent is too big for this room';
  const x1 = pos.x + dims.length;
  const y1 = pos.y + dims.width;
  const spanHits = (lo: number, hi: number) => lo < pos.z + dims.height - 0.02 && pos.z < hi - 0.02;
  for (const other of room.items) {
    if (!other.position || !(isStorageShelf(other) || (pos.z > 0.05 && other.category !== 'person' && other.category !== 'pet' && other.category !== 'prop'))) continue;
    if (isRackedPlant(other) || getAttachedPosition(other, room.items)) continue;
    const { x, y, z } = other.position;
    if ((dims.length + other.dimensions.length) / 2 - Math.abs(pos.x + dims.length / 2 - x) > PLACE_EPS &&
        (dims.width + other.dimensions.width) / 2 - Math.abs(pos.y + dims.width / 2 - y) > PLACE_EPS &&
        getSolidSpans(other, z || 0).some(([lo, hi]) => spanHits(lo, hi))) return `Overlaps ${other.name}`;
  }
  for (const t of room.tents) {
    if (t.id === tentId) continue;
    const c = getTentCorner(room, t);
    if (!spanHits(c.z, c.z + t.dimensions.height)) continue;
    if (c.x < x1 - PLACE_EPS && c.x + t.dimensions.length > pos.x + PLACE_EPS &&
        c.y < y1 - PLACE_EPS && c.y + t.dimensions.width > pos.y + PLACE_EPS) return `Overlaps ${t.name}`;
  }
  return getStructureIssue(room, pos.x, pos.y, x1, y1);
}

/** Something picked in the Add dialog that the player still has to place with the mouse (3D view). */
export type PendingPlacement =
  | { kind: 'tent'; tent: Tent }
  | { kind: 'item'; item: Item; tentId: string | null }; // tentId: the tent it goes in, null = the room

/** False for things whose spot is set by what they belong to: sown plants and attached heat mats. */
export function canPlaceByHand(item: Item): boolean {
  return !isRackedPlant(item) && !(item.category === 'equipment' && !!item.attachedToId);
}

/**
 * Item centre (container feet) for a pointer at (x, y): quarter-foot steps, inside the walls. The item
 * keeps its usual height, so lights and duct fans still hang.
 */
export function snapItemPlacement(item: Item, container: Dimensions, x: number, y: number): Position3D {
  const snap = (v: number) => Math.round(v * 4) / 4;
  return clampItemPosition({ x: snap(x), y: snap(y), z: item.position?.z ?? 0 }, item.dimensions, container);
}

/** Why an item can't go at `pos` in the room or `tent`, or null when it can. People and pets move, so they never block. */
export function getItemPlacementIssue(item: Item, pos: Position3D, room: Room, tent?: Tent): string | null {
  const d = item.dimensions;
  if (isStorageShelf(item) && !fitsInside(d, (tent ?? room).dimensions)) return `Too big for ${(tent ?? room).name}`;
  const mine = getSolidSpans(item, pos.z);
  const hits = (x: number, y: number, spans: Array<[number, number]>, o: Dimensions) =>
    mine.some(([a, b]) => spans.some(([lo, hi]) => lo < b - 0.02 && a < hi - 0.02)) &&
    (d.length + o.length) / 2 - Math.abs(pos.x - x) > PLACE_EPS &&
    (d.width + o.width) / 2 - Math.abs(pos.y - y) > PLACE_EPS;

  const existing = tent ? tent.items : room.items;
  for (const other of existing) {
    if (other.id === item.id || other.category === 'person' || other.category === 'pet' || !other.position || isMountedFixture(other)) continue;
    if (isRackedPlant(other) || getAttachedPosition(other, existing, tent)) continue;
    if (hits(other.position.x, other.position.y, getSolidSpans(other, other.position.z || 0), other.dimensions)) return `Overlaps ${other.name}`;
  }
  if (tent) return null;
  for (const t of room.tents) {
    const c = getTentCorner(room, t);
    if (hits(c.x + t.dimensions.length / 2, c.y + t.dimensions.width / 2, [[c.z, c.z + t.dimensions.height]], t.dimensions)) return `Overlaps ${t.name}`;
  }
  return getStructureIssue(room, pos.x - d.length / 2, pos.y - d.width / 2, pos.x + d.length / 2, pos.y + d.width / 2);
}
