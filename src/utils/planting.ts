import { ContainerType, CultivationSystemType, EquipmentItem, GrowingMedium, Item, NutrientProgram, PlantItem } from '../types/sim';
import { getContainerSizeFactor, getPlantTargetSize } from './plantLifecycle';
import { getCellContainer, getFreeCells, getSownPlants, hasCells, isPlantPot, isRaisedBed, isSeedTray } from './planters';
import { getPlantContainerDimensions } from './spatial';

/** Putting plants into seed trays, beds and pots, and taking them out again. */

export const MEDIUM_LABELS: Record<GrowingMedium, string> = {
  living_organic_soil: 'Living soil',
  peat_potting_mix: 'Potting mix',
  coco_perlite: 'Coco & perlite',
  coco_coir: 'Coco coir',
  native_garden_loam: 'Garden soil',
  hydroton_clay_pebbles: 'Clay pebbles (hydro)',
  rockwool_cubes: 'Rockwool (hydro)',
  rockwool_cubes_1in: 'Rockwool plugs (hydro)',
  aeroponic_mist: 'Mist only'
};

export const POT_LABELS: Partial<Record<ContainerType, string>> = {
  fabric_pot: 'Fabric Pot',
  plastic_nursery_pot: 'Plastic Pot',
  terracotta_pot: 'Terracotta Pot',
  dwc_reservoir_bucket: 'Hydro Bucket'
};

/** Fills that hold no water or food of their own. */
export const INERT_MEDIA: GrowingMedium[] = ['hydroton_clay_pebbles', 'rockwool_cubes', 'rockwool_cubes_1in', 'aeroponic_mist'];

/** What a container can be filled with, the usual choice first. */
export function getFillOptions(planter: EquipmentItem): GrowingMedium[] {
  if (isRaisedBed(planter)) return planter.containerType === 'in_ground_earth' ? ['native_garden_loam', 'living_organic_soil'] : ['living_organic_soil', 'peat_potting_mix', 'native_garden_loam'];
  if (isSeedTray(planter) && planter.trayInsert === 'cells_98') return ['rockwool_cubes_1in'];
  if (isSeedTray(planter)) return ['peat_potting_mix', 'coco_perlite', 'coco_coir', 'living_organic_soil', 'rockwool_cubes_1in'];
  if (planter.containerType === 'dwc_reservoir_bucket') return ['hydroton_clay_pebbles', 'rockwool_cubes'];
  const soils: GrowingMedium[] = ['living_organic_soil', 'peat_potting_mix', 'coco_perlite', 'coco_coir'];
  return planter.containerType === 'plastic_nursery_pot' ? [...soils, 'hydroton_clay_pebbles', 'rockwool_cubes'] : soils;
}

export function getFill(planter: EquipmentItem): GrowingMedium {
  const options = getFillOptions(planter);
  return planter.growingMedium && options.includes(planter.growingMedium) ? planter.growingMedium : options[0];
}

/** How plants in this container are grown, which follows from the container and what's in it. */
function getSystem(planter: EquipmentItem): CultivationSystemType {
  if (planter.containerType === 'dwc_reservoir_bucket') return 'dwc';
  if (planter.containerType === 'in_ground_earth') return 'in_ground';
  if (isRaisedBed(planter)) return 'raised_bed';
  return planter.rackType === 'ebb_and_flow' || INERT_MEDIA.includes(getFill(planter)) ? 'ebb_and_flow' : 'soil_container';
}

/** Whether another plant can go in. */
export function hasSpace(planter: Item, items: Item[]): planter is EquipmentItem {
  return isPlantPot(planter) || (hasCells(planter) && getFreeCells(planter, items).length > 0);
}

/** "12 of 72 free", "empty" */
export function describeSpace(planter: EquipmentItem, items: Item[]): string {
  if (isPlantPot(planter)) return 'empty';
  const free = getFreeCells(planter, items).length;
  return `${free} of ${free + getSownPlants(planter, items).length} free`;
}

/**
 * A plant as it is once put in a container: in one cell of a tray or bed, or in a pot. In a pot it takes over the
 * pot's id and place, so heat mats and feed lines stay connected; the pot item itself has to go (App replaces it).
 */
export function putInContainer(plant: PlantItem, planter: EquipmentItem, cell?: number): PlantItem {
  const { rackSlot: _cell, containerDimensions: _size, ...rest } = plant;
  if (cell !== undefined && hasCells(planter)) {
    return { ...rest, rackSlot: { rackId: planter.id, cell }, ...getCellContainer(planter, 1), growingMedium: getFill(planter), systemType: getSystem(planter), position: planter.position };
  }
  return {
    ...rest,
    id: planter.id,
    position: planter.position,
    containerType: planter.containerType,
    containerVolumeGallons: planter.containerVolumeGallons,
    containerDimensions: getPlantContainerDimensions(planter.containerType, planter.containerVolumeGallons),
    growingMedium: getFill(planter),
    systemType: getSystem(planter)
  };
}

/** Sets a new plant's root zone and starting size for the container it went in. */
export function startInContainer(plant: PlantItem, planter: EquipmentItem, cell?: number): PlantItem {
  const seated = putInContainer(plant, planter, cell);
  const medium = seated.growingMedium!;
  const hydro = seated.systemType === 'dwc' || seated.systemType === 'ebb_and_flow';
  const soil = medium === 'living_organic_soil' || medium === 'native_garden_loam';
  const program: NutrientProgram = soil || medium === 'peat_potting_mix' ? 'organic_living_soil' : 'salt_mineral_ab';
  const size = getPlantTargetSize(seated, getContainerSizeFactor(seated.containerVolumeGallons ?? 5));
  return {
    ...seated,
    nutrientProgram: program,
    soilPh: hydro ? 5.8 : 6.4,
    ecTdsPpm: program === 'salt_mineral_ab' ? 1100 : 850,
    microbialHealth: soil ? 95 : 40,
    aerationOxygenPct: seated.systemType === 'dwc' || seated.containerType === 'fabric_pot' ? 92 : 76,
    reservoirTempF: hydro ? 68 : undefined,
    heightInches: Math.round(size.heightInches * 10) / 10,
    canopyWidthInches: Math.round(size.canopyWidthInches * 10) / 10
  };
}

/** The empty container a plant leaves behind, or null when it has none of its own (sown in a tray or bed). */
export function getEmptyPot(plant: PlantItem): EquipmentItem | null {
  const type = plant.containerType ?? 'fabric_pot';
  const bed = type === 'raised_bed_cedar' || type === 'in_ground_earth'; // older saves: a bed of its own
  if (plant.rackSlot || !(bed || POT_LABELS[type])) return null;
  return {
    id: plant.id,
    name: bed ? (type === 'in_ground_earth' ? 'Garden Plot' : 'Raised Bed') : `${plant.containerVolumeGallons ?? 5} gal ${POT_LABELS[type]}`,
    category: 'equipment',
    type: bed ? 'raised_bed' : 'plant_pot',
    powerOn: true,
    powerWatts: 0,
    setting: 0,
    containerType: type,
    containerVolumeGallons: plant.containerVolumeGallons ?? 5,
    growingMedium: plant.growingMedium,
    dimensions: getPlantContainerDimensions(type, plant.containerVolumeGallons),
    position: plant.position
  };
}

/** Clears away plants a worker has harvested: their pots stay, empty, and their cells are free again. */
export function clearHarvestedPlants(items: Item[]): Item[] {
  if (!items.some(i => i.category === 'plant' && i.isHarvested)) return items;
  return items.flatMap(i => (i.category === 'plant' && i.isHarvested ? getEmptyPot(i) ?? [] : i));
}
