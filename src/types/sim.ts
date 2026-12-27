/**
 * Simulation type definitions for Sprout & Spore Grow Simulator
 */
export type { SeedGeneticTraits, SporeGeneticTraits } from '../utils/genetics';

export interface Dimensions {
  length: number; // in feet (or unit)
  width: number;
  height: number;
  unit: 'ft' | 'in' | 'cm';
}

/**
 * Item/tent placement inside its host container (room, tent, or outdoor garden).
 * For items, (x, y) is the CENTER of the item's footprint and z is the elevation of its base.
 * For tents, (x, y) is the tent's back-left corner within the room.
 */
export interface Position3D {
  x: number; // in feet from left/west container boundary (0 <= x <= length)
  y: number; // in feet from back/north container boundary (0 <= y <= width)
  z: number; // in feet from floor/elevation (0 <= z <= height)
}

export interface Climate {
  tempF: number;
  tempC: number;
  rh: number; // 0 - 100 %
  lightPPFD: number; // micromoles / m^2 / s
  vpdKpa: number; // Vapor pressure deficit in kPa
  co2Ppm: number; // Carbon dioxide in parts per million (400 - 5000 ppm)
}

export type WeatherType = 'sunny' | 'partly_cloudy' | 'cloudy' | 'rainy' | 'clear_night';

export interface OutsideConditions {
  tempF: number;
  tempC: number;
  rh: number;
  lightPPFD: number;
  co2Ppm: number; // Atmospheric ambient baseline ~420 ppm
  weather: WeatherType;
  windMph: number;
  pressureHpa: number;
  isLiveApi?: boolean;
}

export interface OutdoorLocation {
  zipCode: string;
  cityName: string;
  state?: string;
  country: string;
  lat: number;
  lon: number;
  isLiveWeather: boolean;
  lastFetchedTime?: number;
  statusText?: string;
  customCo2Ppm?: number;
}

export type PlantSpecies = 'Cannabis' | 'Tomato' | 'Chili Pepper' | 'Basil' | 'Hops';
export type PropagationType = 'seed' | 'cutting';
export type PlantStage = 
  | 'germination' 
  | 'rooting' 
  | 'seedling' 
  | 'mature_seedling' 
  | 'vegetative' 
  | 'flowering' 
  | 'ripening' 
  | 'ready';

export type CultivationSystemType = 
  | 'soil_container'     // Living Organic Soil in Potted Container
  | 'raised_bed'          // Deep Raised Wooden Bed
  | 'in_ground'           // Native Garden Earth / Topsoil Patch
  | 'dwc'                 // Deep Water Culture Hydroponics
  | 'ebb_and_flow'        // Flood & Drain Hydroponics
  | 'drip_hydro'          // Top-Feed Drip / Dutch Bucket
  | 'aeroponics'          // High-Pressure Aeroponic Root Chamber
  | 'wick_system';        // Sub-Irrigated Planter / Passive Wick

export type ContainerType = 
  | 'fabric_pot'          // Breathable Smart Fabric Pot (aerates roots, air-prunes)
  | 'plastic_nursery_pot' // Rigid Plastic Nursery Pot
  | 'terracotta_pot'      // Porous Earthenware Terracotta
  | 'raised_bed_cedar'    // Cedar Wood Raised Bed Box
  | 'in_ground_earth'     // Direct In-Ground Earth Bed
  | 'dwc_reservoir_bucket'// 5-Gallon DWC Deep Water Reservoir Bucket with Net Pot & Air Stone
  | 'flood_drain_tray'    // Hydroponic Ebb & Flow Flood Tray
  | 'aeroponic_chamber'   // Sealed Aeroponic Mist Chamber
  | 'tray_cell'           // One cell of a 1020 cell insert on a grow rack
  | 'tray_pot';           // Square pot standing in a 1020 tray on a grow rack

// What sits in a 1020 tray on a grow rack (see TRAY_INSERTS in growRacks.ts)
export type TrayInsertType =
  | 'cells_18'      // 18-cell jumbo deep insert (3 × 6)
  | 'cells_24'      // 24-cell insert (4 × 6)
  | 'cells_32'      // 32-cell insert (4 × 8)
  | 'cells_50'      // 50-cell insert (5 × 10)
  | 'cells_72'      // 72-cell insert (6 × 12)
  | 'cells_98'      // 98-site rockwool cube sheet / plug tray (7 × 14)
  | 'cells_128'     // 128-cell plug tray (8 × 16)
  | 'cells_200'     // 200-cell plug tray (10 × 20)
  | 'pots_4in_8'    // 8 × 4" square pots (2 × 4)
  | 'pots_3_5in_18' // 18 × 3.5" square pots (3 × 6)
  | 'microgreens_mesh'; // 1-site open flood mesh / capillary mat (10" × 20")

/** One shelf of a grow rack (tiers are listed bottom to top). */
export interface RackTier {
  trays: number;          // 1020 trays side by side on this shelf
  insert: TrayInsertType; // Insert used in every tray on this shelf
  domes?: boolean[];      // Per-tray boolean: true if a humidity dome is placed over tray [tr]
  domeVentsOpen?: boolean[]; // Per-tray boolean: true if the humidity dome's top vents are rotated open
  domeHeightsIn?: number[]; // Per-tray dome height in inches: e.g. 7 (standard propagation dome) or 4
  mistedAt?: number[];      // Per-tray sim time it was last misted (wet surfaces and mist inside the dome)
}

/** What a nutrient reservoir's pump feeds: a plant, or a grow rack (one shelf, or every shelf when tier is unset). */
export interface ReservoirFeedTarget {
  id: string;
  tier?: number;
}

/** Where a plant sits on a grow rack: shelf, tray on that shelf, and cell / pot in the tray (all 0-based). */
export interface RackSlot {
  rackId: string;
  tier: number;
  tray: number;
  cell: number;
}

export type GrowingMedium = 
  | 'living_organic_soil' // Super Soil with Compost, Worm Castings, Biochar & Mycorrhizae
  | 'coco_perlite'        // 70% Coco Coir / 30% Perlite (inert, rapid drainage)
  | 'coco_coir'           // Straight buffered Coco Coir (inert, holds more water than the perlite blend)
  | 'peat_potting_mix'    // Peat Moss + Perlite + Dolomite Lime (Pro-Mix)
  | 'native_garden_loam'  // Mineral-Rich Outdoor Garden Loam
  | 'hydroton_clay_pebbles' // Expanded Clay Pellets (LECA for DWC / Ebb&Flow)
  | 'rockwool_cubes'      // Grodan Rockwool Blocks
  | 'rockwool_cubes_1in'  // 1" Rockwool starter cubes (seed / clone plugs)
  | 'aeroponic_mist';     // Bare Suspended Roots in Oxygenated Mist

export type NutrientProgram = 
  | 'organic_living_soil' // Slow-Release Organic Amendments & Compost Teas
  | 'salt_mineral_ab'     // 2-Part Mineral Synthetic Salt Nutrients (A & B)
  | 'bloom_booster_pk'    // High Phosphorus & Potassium Bloom Enhancer
  | 'compost_tea_inoculant' // Microbial Aerated Compost Tea with Mycorrhizae
  | 'water_only_flush';   // Pure pH-Balanced Water Flush

export interface PlantKeyDates {
  plantedDate: number; // Date seed sown or cutting taken (ms timestamp)
  sproutedDate?: number; // Date sprouted (for seeds)
  rootedDate?: number; // Date rooted (for cuttings/clones)
  seedlingDate?: number; // Early seedling phase entered
  matureSeedlingDate?: number; // Mature seedling phase entered
  vegetativeDate?: number; // Vegetative phase entered
  floweringDate?: number; // Flowering triggered / bloom initiated
  ripeningDate?: number; // Late flower trichome ripening
  readyDate?: number; // Ready for harvest
  harvestedDate?: number; // Date harvested
}

export interface StageConditionRequirements {
  tempMinF: number;
  tempMaxF: number;
  tempOptimalF: number;
  rhMin: number;
  rhMax: number;
  rhOptimal: number;
  vpdMin: number;
  vpdMax: number;
  vpdOptimal: number;
  ppfdMin: number;
  ppfdOptimal: number;
  soilMoistureMin: number;
  soilMoistureOptimal: number;
  targetPhotoperiodHours: number;
  summary: string;
}

export interface PlantItem {
  id: string;
  name: string;
  category: 'plant';
  species: PlantSpecies;
  strainName: string;
  propagationType: PropagationType; // 'seed' | 'cutting'
  stage: PlantStage;
  stageProgress: number; // 0 - 100%
  ageDays: number;
  currentStageDays?: number; // Days spent in current active stage
  keyDates: PlantKeyDates;
  
  // Cultivar milestone duration specs (expected days in ideal conditions):
  germinationDaysExpected?: number; // e.g. 4-6 days (or rootingDaysExpected for cuttings)
  rootingDaysExpected?: number;    // e.g. 10-14 days for clones
  seedlingDaysExpected?: number;   // e.g. 8 days
  matureSeedlingDaysExpected?: number; // e.g. 10 days
  vegetativeDaysExpected?: number; // e.g. 28 days
  floweringDaysExpected?: number;  // e.g. 60 days
  ripeningDaysExpected?: number;   // e.g. 10 days
  stageRequirements?: Partial<Record<PlantStage, StageConditionRequirements>>;

  // Container, Medium & System Customization:
  systemType?: CultivationSystemType;
  containerType?: ContainerType;
  containerVolumeGallons?: number; // 1, 3, 5, 7, 10, 15, 25, 50, 100
  containerDimensions?: Dimensions; // Physical pot / bed / bucket size (ft), derived from containerType + volume
  growingMedium?: GrowingMedium;
  nutrientProgram?: NutrientProgram;
  rackSlot?: RackSlot; // Sown into a grow rack tray: position, cell size and container follow the rack

  // Real-time Soil & Hydroponic Dynamics:
  soilPh?: number;             // 5.2 - 7.5 (soil optimal 6.2 - 6.8; hydro optimal 5.6 - 6.2)
  ecTdsPpm?: number;           // 200 - 2400 PPM (salt concentration / nutrient strength)
  microbialHealth?: number;    // 0 - 100% (vitality of mycorrhizal and beneficial rhizobacteria colonies)
  aerationOxygenPct?: number;  // 0 - 100% (root zone oxygenation / dissolved oxygen)
  drainageRate?: number;       // 0 - 100%
  reservoirTempF?: number;     // For hydro systems: 64-68°F optimal

  // Botanical metrics:
  health: number; // 0 - 100%
  soilMoisture: number; // 0 - 100%
  rootTempF: number; // Root zone temperature influenced by ambient/floor/heat mat
  nutrientLevel: 'low' | 'balanced' | 'high';
  heightInches: number;
  canopyWidthInches: number;
  yieldPotentialGrams: number;
  isHarvested: boolean;
  dimensions: Dimensions; // Overall envelope: max(pot, canopy) footprint × (pot height + plant height). Recomputed as the plant grows.
  position?: Position3D; // Coordinates (x, y, z) in feet within host container
  notes?: string;
  lastWateredTime?: number;
  lastFedTime?: number;
  alphaAcidsPct?: number; // Specific to Hops brewing potential (e.g. 4.5% - 14.0%)
  scovilleHeatUnits?: number; // Capsaicin pungency for Chili Peppers (e.g. 2,500 - 2,200,000 SHU)
  traits?: import('../utils/genetics').SeedGeneticTraits; // Genetic variability, viability, vigor, and phenotype traits
}

export type MushroomSpecies = 'Golden Oyster' | 'Lion\'s Mane' | 'Shiitake' | 'Reishi' | 'Medicinal';
export type MushroomStage = 'colonizing' | 'pinning' | 'fruiting' | 'mature' | 'ready';
export type MushroomContainer = 'monotub' | 'grow_bag' | 'fruiting_block';

export interface MushroomItem {
  id: string;
  name: string;
  category: 'mushroom';
  species: MushroomSpecies;
  strainName: string;
  stage: MushroomStage;
  stageProgress: number; // 0 - 100%
  ageDays: number;
  health: number; // 0 - 100%
  substrateMoisture: number; // 0 - 100%
  substrateTempF?: number; // Live substrate temperature (follows the air, plus any heat mat underneath)
  myceliumColonization: number; // 0 - 100%
  flushCount: number;
  yieldPotentialGrams: number;
  isHarvested: boolean;
  containerType: MushroomContainer;
  containerDimensions?: Dimensions; // Physical monotub / bag / block size (ft)
  dimensions: Dimensions; // Overall envelope: container footprint × (container height + fruit body height)
  position?: Position3D; // Coordinates (x, y, z) in feet within host container
  notes?: string;
  lastMistedTime?: number;
  traits?: import('../utils/genetics').SporeGeneticTraits; // Spore genetics, viability, pinning density, and colonizing vigor
}

export type EquipmentType = 
  | 'grow_light' 
  | 'exhaust_fan' 
  | 'humidifier' 
  | 'dehumidifier' 
  | 'heater' 
  | 'oscillating_fan'
  | 'co2_regulator'
  | 'co2_bag'
  | 'heat_mat'
  | 'portable_ac'    // Room A/C: removes heat (BTU rating) and moisture, vents its own heat outside
  | 'hvac_register'  // Supply register from the house's central system: heated / cooled air at a CFM
  | 'grow_rack'      // Multi-tier shelf of 1020 trays; plants sit in its cells (PlantItem.rackSlot)
  | 'storage_shelf'  // Wire shelf unit on wheels; items and tents stand on its shelves
  | 'nutrient_reservoir'; // Tank of nutrient solution with a pump feeding hydro plants / rack shelves (feedTargets)

export type EquipmentControlMode = 'auto' | 'manual' | 'schedule' | 'cycle';

export interface EquipmentAutoTriggers {
  tempTriggerHighF?: number;     // e.g. 78°F or 80°F (ramp fan up to cool)
  tempTriggerLowF?: number;      // e.g. 68°F (ramp down/off to prevent overcooling)
  rhTriggerHigh?: number;         // e.g. 65% in flower (exhaust fan evacuates excess humidity)
  rhTriggerLow?: number;          // e.g. 80% for mushrooms or 50% for veg (protection floor: throttles fan to save humidity)
  co2TriggerHighPpm?: number;     // e.g. 950 PPM for mushrooms (triggers FAE evacuation fan)
  co2TriggerLowPpm?: number;      // e.g. 380 PPM (triggers fan to draw fresh lung room air for depleted plants)
  minSpeedPercent?: number;       // Baseline idle speed (0 - 100%, default 0% or 10%)
  maxSpeedPercent?: number;       // Ceiling speed (0 - 100%, default 100%)
  cycleOnMinutes?: number;        // For cycle mode: minutes ON (e.g. 3 mins)
  cycleOffMinutes?: number;       // For cycle mode: minutes OFF (e.g. 20 mins)
}

// Humidifier/fogger water-reservoir conditioning: 'none' lets the water drift to the air around the unit
export type InlineFanDuctSize = 4 | 6;

export type ControllerPriority = 'humidity_first' | 'temperature_first' | 'balanced_auto' | 'co2_enrichment';

export interface EquipmentItem {
  id: string;
  name: string;
  category: 'equipment';
  type: EquipmentType;
  powerOn: boolean;
  powerWatts: number;
  setting: number; // 0 - 100 (%)
  controlMode?: EquipmentControlMode; // 'auto' | 'manual' | 'schedule' | 'cycle'
  autoTriggers?: EquipmentAutoTriggers;
  targetRh?: number; // For humidifier/dehumidifier humidistat (e.g. 60%)
  targetTempF?: number; // For heater thermostat
  targetCo2Ppm?: number; // For CO2 injection solenoid (e.g. 1200 PPM)
  flowRateCfm?: number; // CFM for fans or CO2 delivery
  schedule?: {
    enabled: boolean;
    onHour: number; // 0 - 23
    offHour: number; // 0 - 23
    disabledState?: 'off' | 'on'; // When schedule is disabled: 'off' (light stays off, 0 PPFD) or 'on' (24/0 continuous)
  };
  interlockStatus?: string; // Reason when arbitrated/suppressed by central controller
  effectiveSetting?: number; // Live arbitrated power percentage (0 - 100%)
  ductedToTentId?: string; // Humidifier / CO2 controller in room.items whose output is piped into this tent through a hose
  reservoirTempF?: number; // Live water temperature: humidifier tank (plus any wrapped heat mat) or nutrient reservoir
  reservoirLevelL?: number; // Humidifier water left in the tank (litres); drains while misting, refilled by hand
  reservoirCapacityL?: number; // Humidifier tank size (litres); must fit in the unit's body (see getMaxReservoirLiters)
  bucketLevelL?: number; // Dehumidifier condensate in its collection bucket (litres); fills while extracting, emptied by hand
  bucketCapacityL?: number; // Dehumidifier bucket size (litres); must fit in the unit's body (see getMaxBucketCapacityL)
  drainHoseConnected?: boolean; // Dehumidifier drains continuously through a hose, so its bucket never fills
  waterFlowLph?: number; // Live water use (humidifier) or collection (dehumidifier) over the last tick, L/h
  ductSizeIn?: InlineFanDuctSize; // Inline (exhaust) fan duct / port diameter in inches
  exhaustTo?: 'room' | 'outdoors'; // Exhaust fan: where its duct discharges (default: into the room)
  coolingCapacityBtu?: number; // Portable A/C rated cooling (BTU/h); defaults from the name ("8,000 BTU")
  registerMode?: 'cool' | 'heat' | 'auto' | 'off'; // HVAC register: what the house system supplies through it
  attachedToId?: string; // Heat mat: the tent id (under its floor tray) or the item it sits under / is wrapped around
  attachedRackTray?: { tier: number; tray: number }; // Heat mat under one 1020 tray of the grow rack in attachedToId
  rackTiers?: RackTier[]; // Grow rack: shelves, bottom to top
  rackTierSpacingFt?: number; // Grow rack: shelf-to-shelf spacing (ft)
  rackBottomShelfFt?: number; // Grow rack: bottom level's height off the floor (ft); 0 = trays sit on the floor (a tent's built-in shelf). Default 4"
  shelfCount?: number; // Storage shelf: number of shelves
  shelfPostSections?: 1 | 2; // Storage shelf: sections per post (1 = half height); default follows shelfCount
  shelfMiddleIn?: number[]; // Storage shelf: heights (in) of the shelves between bottom and top; default evenly spaced
  rackType?: 'standard' | 'ebb_and_flow'; // Standard wire shelving vs automated Ebb & Flow flood rack
  trayLayout?: 'side_by_side' | 'end_to_end'; // Side-by-side (3 trays in 36" width) vs end-to-end
  ebbFlowIntegratedPump?: boolean; // Ebb & Flow rack: integrated submersible flood pump
  ebbFlowFloodsPerDay?: number; // Ebb & Flow rack: automated flood cycles per day
  ebbFlowFloodDurationMin?: number; // Ebb & Flow rack: minutes per flood soak
  ebbFlowManualFloodActive?: boolean; // Ebb & Flow rack: temporary manual flood active
  integratedReservoirL?: number; // Ebb & Flow rack: capacity of integrated bottom nutrient solution tank
  nutrientCapacityL?: number; // Nutrient reservoir: tank size (litres)
  nutrientLevelL?: number; // Nutrient reservoir: solution left (litres)
  nutrientEcPpm?: number; // Nutrient reservoir: solution strength (ppm, 500 scale)
  nutrientPh?: number; // Nutrient reservoir: solution pH
  nutrientTargetEcPpm?: number; // Nutrient reservoir: strength a fresh mix / dose is made up to
  nutrientTargetPh?: number; // Nutrient reservoir: pH a fresh mix / dose is adjusted to
  pumpMode?: 'flood' | 'continuous'; // Flood & drain on a timer (ebb & flow, drip) or always circulating (RDWC, aeroponics)
  floodsPerDay?: number; // Flood mode: timer cycles per day, evenly spaced from floodStartHour
  floodMinutes?: number; // Flood mode: how long each flood runs
  floodStartHour?: number; // Flood mode: hour of the first flood of the day
  feedTargets?: ReservoirFeedTarget[]; // Nutrient reservoir: plants / rack shelves its lines run to (anywhere in its room)
  waterConditioning?: 'none' | 'chiller' | 'heater' | 'both'; // Nutrient reservoir: water chiller and / or aquarium heater
  waterTargetTempF?: number; // Nutrient reservoir: temperature the chiller / heater holds the solution at
  airStone?: boolean; // Nutrient reservoir: air pump + air stone oxygenating the solution
  dissolvedOxygenPct?: number; // Nutrient reservoir: live oxygen saturation of the solution (0 - 100%)
  conditioningWatts?: number; // Nutrient reservoir: live heat the chiller / heater put into the surrounding air (W)
  lastSolutionChangeTime?: number; // Nutrient reservoir: when the solution was last dumped and mixed fresh
  dimensions: Dimensions;
  position?: Position3D; // Coordinates (x, y, z) in feet within host container
  notes?: string;
}

export type PersonActivity = 'resting' | 'normal' | 'active' | 'exercising';

export type PersonRole = 
  | 'resident'      // Lives on-site, relaxes, roams the facility/living spaces, breathes CO2
  | 'grower'        // Master Grower: monitors plant health, waters dry pots, applies nutrients, prunes
  | 'technician'    // Equipment Tech: refills humidifier tanks, empties dehumidifier buckets, balances hardware
  | 'harvester'     // Harvester / Trimmer: checks crop maturity, harvests ready plants & mushrooms into inventory
  | 'caretaker';    // General Hand: all-rounder who waters crops, mists mushrooms, maintains equipment, and harvests

export interface NpcInventoryItem {
  id: string;
  name: string;
  type: 'tool' | 'supply' | 'harvest' | 'personal';
  description?: string;
  quantity?: number;
  unit?: string;
  icon?: string;
  acquiredAt?: number;
  harvestRecord?: HarvestRecord; // Attached full harvest record if this is a harvested crop
}

export interface NpcInventory {
  items: NpcInventoryItem[];
  maxSlots?: number;
}

export interface NpcActionLogEntry {
  id: string;
  timestamp: number;
  actionType: 'water' | 'feed' | 'mist' | 'refill_humidifier' | 'empty_dehumidifier' | 'service_reservoir' | 'adjust_equipment' | 'harvest' | 'inspect' | 'rest' | 'patrol';
  title: string;
  details: string;
  targetName?: string;
  targetId?: string;
  locationName?: string;
  result?: 'success' | 'info' | 'warning';
}

/** Jobs an NPC can do on its own. A role only sets which are on to start with (ROLE_DEFAULT_JOBS). */
export type NpcJob = 'water' | 'feed' | 'mist' | 'equipment' | 'reservoirs' | 'harvest';

/** When a person is in the grow space (npcSchedule.ts). Hours are local sim clock hours, fractions allowed (14.5 = 14:30). */
export interface NpcSchedule {
  mode: 'always' | 'shift'; // always on site (residents), or only during their shift
  startHour: number;
  endHour: number; // may be earlier than startHour for an overnight shift
  days: number[]; // shift start days, 0 = Sunday
  breaks: { atHour: number; minutes: number }[]; // spent away from the grow space
}

export interface NpcWorkerSettings {
  autoWork: boolean; // default true for worker roles, false for resident
  /** Work shift and breaks; missing means the role's default (getNpcSchedule). */
  schedule?: NpcSchedule;
  /** Per-job switches; a job missing here falls back to the role's default (getNpcJobs). */
  jobs?: Partial<Record<NpcJob, boolean>>;
  waterThresholdPct?: number; // e.g. 45% soil moisture
  mistThresholdPct?: number; // e.g. 45% substrate moisture
  refillHumidifierBelowL?: number; // e.g. 1.5 L
  emptyDehumidifierAbovePct?: number; // e.g. 80%
  refillReservoirBelowPct?: number; // Top off + dose a nutrient reservoir below this fill level (e.g. 35%)
  reservoirChangeDays?: number; // Dump and mix fresh nutrient solution this often (e.g. 14 days)
  autoHarvestCrops?: boolean; // legacy (older saves): false turns the harvest job off unless jobs.harvest says otherwise
  workCadenceMinutes?: number; // frequency of autonomous rounds
}

export interface PersonItem {
  id: string;
  name: string;
  category: 'person';
  activity: PersonActivity;
  role: PersonRole;
  customTitle?: string;
  workerSettings?: NpcWorkerSettings;
  currentAction?: string;
  currentActionTimer?: number;
  currentActionUntil?: number; // simTime when the active task finishes
  currentActionTargetId?: string;
  breakUntil?: number; // simTime a break ordered from the profile ("Take a Break") ends
  dutyStatus?: 'working' | 'break' | 'off_shift'; // last tick's presence, to log clocking in / out and breaks
  actionLog?: NpcActionLogEntry[];
  inventory?: NpcInventory;
  co2RateLitersPerHour: number; // from PERSON_ACTIVITY_SPECS: 18 L/h resting to 60 L/h heavy work
  heatOutputWatts: number; // total metabolic heat, 100 W - 380 W; the part leaving as moisture isn't sensible (getItemHeatWatts)
  moistureLitersPerDay: number; // breath + skin vapour: 1.1 - 6 L/day
  dimensions: Dimensions;
  position?: Position3D; // Coordinates (x, y, z) in feet within host container
  notes?: string;
  shirtColor?: string;
  hatColor?: string;
  hairColor?: string;
}

export type PetType = 'dog_large' | 'dog_medium' | 'dog_small' | 'cat';

export interface PetItem {
  id: string;
  name: string;
  category: 'pet';
  petType: PetType;
  breed?: string;
  co2RateLitersPerHour: number; // e.g. large dog: 10 L/h, medium dog: 6 L/h, small dog: 3.5 L/h, cat: 2.2 L/h
  heatOutputWatts: number; // metabolic heat: 12W - 45W
  moistureLitersPerDay: number; // 0.18L - 0.6L/day
  dimensions: Dimensions;
  position?: Position3D; // Coordinates (x, y, z) in feet within host container
  notes?: string;
}

export type PropType =
  | 'tree'
  | 'shrub'
  | 'boulder'
  | 'stump'
  | 'planter_box'
  | 'sprinkler'
  | 'hose_reel'
  | 'watering_can'
  | 'fence_post'
  | 'fence_segment'
  | 'lamp_post'
  | 'wall_sconce'
  | 'floodlight'
  | 'ceiling_light'
  | 'work_light'
  | 'breaker_panel'
  | 'window';

export type OutdoorLightMode = 'auto' | 'on' | 'off';

export interface PropItem {
  id: string;
  name: string;
  category: 'prop';
  propType: PropType;
  dimensions: Dimensions;
  position?: Position3D; // Coordinates (x, y, z) in feet (may sit outside room bounds for yard props)
  rotationDeg?: number; // Y-axis rotation in degrees
  scale?: number; // Uniform visual scale multiplier (default 1)
  color?: string; // Optional tint/wood/housing color override
  seed?: number; // Deterministic seed for procedural variations (e.g. trees)
  lightMode?: OutdoorLightMode; // Dusk-to-dawn automation or manual override for light fixtures
  lightColor?: string; // Emitted light hex color override
  lightIntensity?: number; // Brightness multiplier (0.1 to 2.0, default 1.0)
  notes?: string;
}

export type Item = PlantItem | MushroomItem | EquipmentItem | PersonItem | PetItem | PropItem;

export type TentBrand = 'AC Infinity' | 'Spider Farmer' | 'Gorilla Grow' | 'Custom';

export interface Tent {
  id: string;
  name: string;
  brand?: TentBrand;
  modelName?: string;
  mylarRating?: string;
  poleDiameter?: string;
  ventPorts?: string;
  dimensions: Dimensions;
  position?: Position3D; // Coordinates (x, y, z) in feet within host room
  climate: Climate;
  items: Item[];
  exhaustFanSpeed: number; // 0 - 100%
  effectiveFanSpeed?: number; // 0 - 100% arbitrated by central controller
  controllerPriority?: ControllerPriority; // 'humidity_first' | 'temperature_first' | 'balanced_auto' | 'co2_enrichment'
  activeInterlocks?: string[]; // Live interlock status messages (e.g. "Exhaust suspended: Humidifier misting")
  activePreset?: 'veg' | 'flower' | 'mushroom' | 'custom';
}

export type ConstructionStandard = 'colonial_2005' | 'modern_tight' | 'older_drafty' | 'insulated_basement';

export type RoomEnvironmentType = 'indoor' | 'outdoor_garden' | 'greenhouse';
export type GardenLayoutConfig = 
  | 'raised_beds_courtyard' // Multiple cedar raised beds (4x8 ft) with gravel walkways
  | 'hop_yard_trellis'      // Craft/commercial hop yard with 16ft bines on coir twine
  | 'in_ground_permaculture' // Deep tilled organic soil patch with woodchip paths
  | 'patio_container_deck'   // Sunny deck with fabric smart pots, terracotta, & DWC tubs
  | 'greenhouse_polytunnel'; // High-tunnel hoop house solar greenhouse

export type WallSide = 'left' | 'right' | 'back' | 'front';

export interface RoomDoorLinks {
  left?: string;   // target roomId
  right?: string;  // target roomId
  back?: string;   // target roomId
  front?: string;  // target roomId
}

export interface PlacedDoor {
  id: string;
  wall: WallSide;
  offsetFt: number; // position along that wall in feet from origin corner
  targetType: 'outside' | 'room';
  targetRoomId?: string;
  label?: string;
}

export interface InteriorWall {
  id: string;
  x1: number; // feet from left (0..length)
  y1: number; // feet from back (0..width)
  x2: number;
  y2: number;
  heightFt?: number;
  thicknessFt?: number;
  hasDoorway?: boolean;
  doorOffsetFt?: number; // distance along wall from (x1, y1) where 3ft doorway is centered
}

export type StairOrientation = 'north' | 'south' | 'east' | 'west';

export interface Staircase {
  id: string;
  x: number; // center x in feet
  y: number; // center y in feet
  direction: 'up' | 'down';
  orientation: StairOrientation;
  targetRoomId?: string;
  label?: string;
}

export interface RoomZoneClimate {
  id: string;
  name: string;
  areaSqFt: number;
  volumeCuFt: number;
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  center: { x: number; y: number };
  doorCount: number;
  climate: Climate;
}

export interface Room {
  id: string;
  name: string;
  dimensions: Dimensions;
  climate: Climate;
  tents: Tent[];
  items: Item[]; // Items placed directly in the room (outside tents)
  doors?: RoomDoorLinks; // Legacy/explicit wall room links
  placedDoors?: PlacedDoor[]; // User-placed doors along exterior/room walls
  interiorWalls?: InteriorWall[]; // User-placed interior partition walls
  stairs?: Staircase[]; // User-placed staircases connecting levels up/down
  zones?: RoomZoneClimate[]; // Enclosed sub-rooms formed by constructed walls & doors
  floorLevel?: number; // -1 = Basement (below/partially below ground), 0 = Ground Floor, 1 = 2nd Floor, etc.
  environmentType?: RoomEnvironmentType; // 'indoor' | 'outdoor_garden' | 'greenhouse'
  gardenConfig?: GardenLayoutConfig;
  gardenBedCount?: number;
  trellisHeightFt?: number;
  constructionStandard?: ConstructionStandard; // Default 'colonial_2005'
  wallRValue?: number; // R-19 exterior walls for 2005 colonial
  airChangesPerHour?: number; // 0.35 ACH
  foundationType?: 'conditioned_basement' | 'slab_on_grade' | 'second_floor' | 'attic';
  adjacentSpaceTempF?: number; // Rest of the house around an indoor room (interior walls, floor/ceiling); default 70°F
  roomCo2BaselinePpm?: number; // Baseline outdoor fresh air infiltration (420 ppm)
  controllerPriority?: ControllerPriority;
  activeInterlocks?: string[];
  energy?: RoomEnergyMeter; // Electricity used by the room's equipment (tents included); utils/energy.ts
  outdoorPropsInitialized?: boolean; // True once default fences/trees/props have been seeded as editable items
  indoorFixturesInitialized?: boolean; // True once an indoor room's default lights, breaker panel and basement windows have been seeded as items
}

export type EnergyCategory = 'lighting' | 'climate' | 'humidity' | 'airflow' | 'water' | 'heat_mats' | 'other';

/** A room's electricity meter, advanced every tick by stepRoomEnergy. */
export interface RoomEnergyMeter {
  totalKWh: number;
  todayKWh: number; // since sim midnight
  yesterdayKWh: number;
  dayStartTime: number; // sim time (ms) of the midnight that started "today"
  currentWatts: number; // draw during the last tick
  peakWattsToday: number;
  byCategoryKWh: Partial<Record<EnergyCategory, number>>; // lifetime kWh by kind of equipment
}

export type JournalCategory = 'crop' | 'care' | 'automation' | 'alert' | 'note' | 'general';

export interface JournalEntry {
  id: string;
  time: number;
  type: 'info' | 'warning' | 'success' | 'action';
  category?: JournalCategory;
  title: string;
  message: string;
  author?: string;
  tentName?: string;
}

export interface HarvestRecord {
  id: string;
  name: string;
  species: string;
  strainName?: string;
  type: 'plant' | 'mushroom';
  yieldGrams: number;
  dateStr: string;
  timeStr?: string;
  timestamp?: number;
  quality: 'Legendary' | 'Excellent' | 'Good' | 'Fair';
  health?: number;
  containerType?: string;
  growingMedium?: string;
  originRoomName?: string;
  originTentName?: string;
  cureStatus?: 'Fresh Cut' | 'Drying' | 'Curing' | 'Cured & Ready';
  estimatedValue?: number;
  potencyNote?: string;
  notes?: string;
}

export type HouseStyle =
  | 'colonial'
  | 'craftsman'
  | 'adobe'
  | 'bungalow'
  | 'alpine'
  | 'townhouse';

export type ClimateBiome =
  | 'temperate_forest'
  | 'arid_desert'
  | 'coastal_pacific'
  | 'subtropical'
  | 'alpine_boreal'
  | 'urban_metro';

export interface HouseShellSpec {
  style: HouseStyle;
  biome: ClimateBiome;
  footprintLengthFt: number;
  footprintWidthFt: number;
  stories: 1 | 2;
  roofPitch: number;
  sidingColor: string;
  trimColor: string;
  roofColor: string;
  lotSizeFt: number;
  seed: number;
}

export interface HouseProperty {
  id: string;
  name: string;
  addressLabel?: string;
  outdoorLocation: OutdoorLocation;
  outside: OutsideConditions;
  shell: HouseShellSpec;
  rooms: Room[];
  activeRoomId: string;
  acquiredAt: number;
}

export interface SimulationState {
  simTime: number; // timestamp in ms (default 2 months ago from current date)
  startTime: number;
  speed: number; // 0 = paused, 1, 5, 30, 120, 720
  outside: OutsideConditions;
  outdoorLocation: OutdoorLocation;
  properties?: HouseProperty[]; // Owned real-world houses/properties
  activePropertyId?: string; // Currently occupied HouseProperty ID
  rooms?: Room[]; // Active property's facility rooms
  activeRoomId?: string; // Currently active room ID
  room: Room; // Active room (for backwards compatibility and direct access)
  tempUnit: 'F' | 'C';
  electricityRatePerKWh: number; // cost of electricity, for the energy meter's cost estimate
  selectedType: 'room' | 'tent' | 'item' | null;
  selectedId: string | null;
  selectedParentTentId?: string | null; // If selected item is inside a tent
  journal: JournalEntry[];
  harvests: HarvestRecord[];
  playerPosition?: PlayerPosition; // Player avatar's last spot in the 3D game view
}

export interface PlayerPosition {
  roomId: string;
  x: number; // room-floor feet
  y: number;
  facing: number; // yaw in radians
}
