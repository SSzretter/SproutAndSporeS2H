import { ShelfConfigFields } from './inspector/ShelfConfigFields';
import { fitsInside, getShelfHeightsIn, isStorageShelf, SHELF_PRESETS, shelfForTent, shelfFromPreset } from '../utils/shelves';
import React, { useState } from 'react';
import { 
  X, 
  Box, 
  Sprout, 
  Flower2, 
  Zap, 
  Check, 
  Plus, 
  Layers, 
  User,
  Dog,
  Dna,
  RefreshCw
} from 'lucide-react';
import { 
  Room, 
  Tent, 
  Item, 
  MushroomItem, 
  EquipmentItem, 
  PersonItem,
  PersonActivity,
  PersonRole,
  PetItem,
  PetType,
  MushroomSpecies, 
  EquipmentType,
  InlineFanDuctSize,
  TentBrand,
  Dimensions
} from '../types/sim';
import { ROLE_METADATA, getDefaultNpcInventory, getDefaultWorkerSettings, PERSON_ACTIVITY_SPECS } from '../utils/npcWorker';
import { calculateVPD } from '../utils/physics';
import { TENT_CATALOG, CatalogTentModel } from '../utils/tentCatalog';
import { DEFAULT_MAT_THERMOSTAT_F, getHeatMatOptions, withHeatMatPlacement, getDefaultReservoirLiters, getDefaultBucketCapacityL } from '../utils/equipmentLinks';
import { INLINE_FAN_SPECS, INLINE_FAN_DUCT_SIZES } from '../utils/equipmentCatalog';
import { getPortableAcBtu, DEFAULT_REGISTER_CFM } from '../utils/roomThermal';
import { getDefaultItemDimensions, getDefaultSpatialPosition } from '../utils/spatial';
import { generateSporeTraits, SporeGeneticTraits } from '../utils/genetics';
import { hasCells, isPlantPot, isRaisedBed } from '../utils/planters';
import { getFill, INERT_MEDIA } from '../utils/planting';
import { PlantForm } from './add/PlantForm';
import { PlanterForm } from './add/PlanterForm';
import {
  DEFAULT_NUTRIENT_EC_PPM, DEFAULT_NUTRIENT_PH, getReservoirDimensions, NUTRIENT_RESERVOIR_PRESETS, RESERVOIR_FED_SYSTEMS
} from '../utils/nutrientReservoirs';

interface AddItemModalProps {
  room: Room;
  targetTentId?: string | null;
  targetPlanterId?: string | null; // Plant in this tray, bed or pot; or put containers on it when it's a wire shelf
  isOpen: boolean;
  simTime?: number;
  onClose: () => void;
  onAddTent: (tent: Tent) => void;
  onAddItem: (item: Item, tentId?: string | null) => void;
  onAddItems: (items: Item[], tentId?: string | null) => void;
}

export const AddItemModal: React.FC<AddItemModalProps> = ({
  room,
  targetTentId,
  targetPlanterId,
  isOpen,
  simTime,
  onClose,
  onAddTent,
  onAddItem,
  onAddItems,
}) => {
  const [activeTab, setActiveTab] = useState<'tent' | 'planter' | 'plant' | 'mushroom' | 'equipment' | 'person' | 'pet'>(
    targetTentId ? 'planter' : 'tent'
  );
  const [selectedDestinationTentId, setSelectedDestinationTentId] = useState<string>(
    targetTentId || 'room'
  );

  // Point the destination at the requested tent when the modal opens. This must not depend on
  // `room`, which changes every sim tick and would keep undoing the user's destination choice.
  React.useEffect(() => {
    if (isOpen && targetTentId) {
      setSelectedDestinationTentId(targetTentId);
      // Tents hold crops and gear only: no tent-in-tent, people or pets
      setActiveTab(prev => prev === 'tent' || prev === 'person' || prev === 'pet' ? 'planter' : prev);
    }
  }, [targetTentId, isOpen]);

  // Opened from a tray, bed or pot: plant in it. From a wire shelf: put containers on it.
  const targetIsShelf = [...room.items, ...room.tents.flatMap(t => t.items)].some(i => i.id === targetPlanterId && isStorageShelf(i));
  React.useEffect(() => {
    if (!isOpen || !targetPlanterId) return;
    setActiveTab(targetIsShelf ? 'planter' : 'plant');
    setSelectedDestinationTentId(targetTentId || 'room');
  }, [isOpen, targetPlanterId]);

  // Fall back if the chosen tent no longer exists
  React.useEffect(() => {
    if (!isOpen || selectedDestinationTentId === 'room') return;
    if (!room.tents.some(t => t.id === selectedDestinationTentId)) {
      setSelectedDestinationTentId(room.tents.length > 0 ? room.tents[0].id : 'room');
    }
  }, [isOpen, room.tents, selectedDestinationTentId]);

  // Tent Catalog & Form State
  const [tentBrandFilter, setTentBrandFilter] = useState<'all' | 'AC Infinity' | 'Spider Farmer' | 'Custom'>('AC Infinity');
  const [selectedCatalogTent, setSelectedCatalogTent] = useState<CatalogTentModel>(TENT_CATALOG.find(t => t.id === 'aci-cloudlab-844') ?? TENT_CATALOG[0]);
  const [tentFriendlyName, setTentFriendlyName] = useState('Grow Tent #1');
  const [customTentName, setCustomTentName] = useState('Custom Grow Tent');
  const [customLength, setCustomLength] = useState(4);
  const [customWidth, setCustomWidth] = useState(4);
  const [customHeight, setCustomHeight] = useState(6.5);

  // Spore genetics
  const [sporeGrade, setSporeGrade] = useState<'Isolated Commercial LC' | 'Multi-Spore Syringe' | 'Wild Spore Print'>('Isolated Commercial LC');
  const [sporeTraits, setSporeTraits] = useState<SporeGeneticTraits>(() =>
    generateSporeTraits('Lion\'s Mane', 'Lion\'s Mane', 'Isolated Commercial LC')
  );

  // Mushroom Form State
  const [mushroomSpecies, setMushroomSpecies] = useState<MushroomSpecies>('Lion\'s Mane');
  const [mushroomName, setMushroomName] = useState('Lion\'s Mane Fruiting Block');
  const [mushroomContainer, setMushroomContainer] = useState<'monotub' | 'grow_bag' | 'fruiting_block'>('fruiting_block');

  // Equipment Form State
  const [eqType, setEqType] = useState<EquipmentType>('grow_light');
  const [shelfDraft, setShelfDraft] = useState<{ for: string; shelf: EquipmentItem } | null>(null); // Wire shelf being set up for a destination
  const [eqName, setEqName] = useState('Pro-Quantum 240W LED');
  const [eqWatts, setEqWatts] = useState(240);
  const [eqHoseTentId, setEqHoseTentId] = useState(''); // Room-level humidifier / CO2 controller ducted into a tent by hose
  const [eqDuctSize, setEqDuctSize] = useState<InlineFanDuctSize>(6); // Inline fan duct / port diameter
  const [eqExhaustTo, setEqExhaustTo] = useState<'room' | 'outdoors'>('room'); // Where an exhaust fan's duct discharges
  const [eqMatTargetId, setEqMatTargetId] = useState(''); // Heat mat: tent floor tray or the item it sits under / wraps
  const [resLiters, setResLiters] = useState(NUTRIENT_RESERVOIR_PRESETS[1].liters); // Nutrient reservoir tank size
  const [resPumpMode, setResPumpMode] = useState<'flood' | 'continuous'>('flood');
  const [resFeedIds, setResFeedIds] = useState<string[] | null>(null); // null = every rack and unfed hydro plant here

  // Person Form State
  const [personName, setPersonName] = useState('Grower Alex');
  const [personRole, setPersonRole] = useState<PersonRole>('grower');
  const [personActivity, setPersonActivity] = useState<PersonActivity>('normal');

  // Pet Form State
  const [petName, setPetName] = useState('Golden Retriever');
  const [petType, setPetType] = useState<PetType>('dog_large');
  const [petBreed, setPetBreed] = useState('Golden Retriever');

  if (!isOpen) return null;

  const handleCreateTent = () => {
    const newTentId = `tent-${Date.now()}`;
    const isCustom = tentBrandFilter === 'Custom';

    const tentName = tentFriendlyName.trim() || (isCustom 
      ? customTentName 
      : `${selectedCatalogTent.brand} ${selectedCatalogTent.modelName}`);

    const dimensions: Dimensions = isCustom
      ? { length: Number(customLength) || 4, width: Number(customWidth) || 4, height: Number(customHeight) || 6.5, unit: 'ft' }
      : selectedCatalogTent.dimensions;

    const newTent: Tent = {
      id: newTentId,
      name: tentName,
      brand: isCustom ? 'Custom' : selectedCatalogTent.brand,
      modelName: isCustom ? undefined : selectedCatalogTent.modelName,
      mylarRating: isCustom ? '600D Mylar' : selectedCatalogTent.mylarRating,
      poleDiameter: isCustom ? '16mm Steel' : selectedCatalogTent.poleDiameter,
      ventPorts: isCustom ? 'Dual Cinch Ports' : selectedCatalogTent.ventPorts,
      dimensions,
      position: getDefaultSpatialPosition('tent', room.dimensions, room.tents.length),
      climate: {
        tempF: room.climate.tempF,
        tempC: room.climate.tempC,
        rh: room.climate.rh,
        lightPPFD: 0,
        vpdKpa: calculateVPD(room.climate.tempF, room.climate.rh, 0),
        co2Ppm: room.climate.co2Ppm || 420
      },
      exhaustFanSpeed: 0, // Defaults to 0! No running fan in an empty tent
      items: []
    };

    onAddTent(newTent);
    onClose();
  };

  const handleCreateMushroom = () => {
    const targetDims = selectedDestinationTentId && selectedDestinationTentId !== 'room' 
      ? (room.tents.find(t => t.id === selectedDestinationTentId)?.dimensions || room.dimensions)
      : room.dimensions;
    const count = selectedDestinationTentId && selectedDestinationTentId !== 'room'
      ? (room.tents.find(t => t.id === selectedDestinationTentId)?.items.length || 0)
      : room.items.length;

    const newMushroom: MushroomItem = {
      id: `shroom-${Date.now()}`,
      name: mushroomName || `${mushroomSpecies} Culture`,
      category: 'mushroom',
      species: mushroomSpecies,
      strainName: `${mushroomSpecies} Premium Spores`,
      stage: 'pinning',
      stageProgress: 15,
      ageDays: 14,
      health: 96,
      substrateMoisture: 88,
      myceliumColonization: 95,
      flushCount: 0,
      yieldPotentialGrams: 280,
      isHarvested: false,
      containerType: mushroomContainer,
      dimensions: getDefaultItemDimensions({ category: 'mushroom', containerType: mushroomContainer }),
      position: getDefaultSpatialPosition('mushroom', targetDims, count),
      traits: sporeTraits
    };
    onAddItem(newMushroom, selectedDestinationTentId === 'room' ? null : selectedDestinationTentId);
    onClose();
  };

  // Where a new heat mat can go in the chosen destination: under a tent's floor tray, under a pot or
  // mushroom container, or wrapped around a humidifier
  const destinationTent = selectedDestinationTentId && selectedDestinationTentId !== 'room'
    ? room.tents.find(t => t.id === selectedDestinationTentId)
    : undefined;
  const destinationItems = destinationTent ? destinationTent.items : room.items;
  const heatMatOptions = getHeatMatOptions(destinationItems, destinationTent);
  const heatMatPlacement = heatMatOptions.some(o => o.value === eqMatTargetId) ? eqMatTargetId : heatMatOptions[0]?.value ?? '';

  // What a new nutrient reservoir could feed anywhere in this room: trays, beds and hydro plants or pots. By default it
  // takes the hydro ones and trays in its own destination that nothing feeds yet.
  const roomLocations = [{ id: 'room', name: `${room.name} floor`, items: room.items }, ...room.tents.map(t => ({ id: t.id, name: t.name, items: t.items }))];
  const roomWideItems = roomLocations.flatMap(l => l.items);
  const alreadyFed = (id: string) => roomWideItems.some(i => i.category === 'equipment' && i.type === 'nutrient_reservoir' && (i.feedTargets ?? []).some(t => t.id === id));
  const reservoirFeedOptions = roomLocations.flatMap(l => l.items
    .filter(i => hasCells(i)
      || (isPlantPot(i) && INERT_MEDIA.includes(getFill(i)))
      || (i.category === 'plant' && !i.rackSlot && !!i.systemType && RESERVOIR_FED_SYSTEMS.includes(i.systemType)))
    .map(i => ({ id: i.id, local: l.id === selectedDestinationTentId && !isRaisedBed(i), label: `${i.name} · ${l.name}` })));
  const reservoirFeedIds = resFeedIds ?? reservoirFeedOptions.filter(o => o.local && !alreadyFed(o.id)).map(o => o.id);

  // Portable A/Cs and supply registers condition the room itself, not a tent
  const isRoomOnly = (type: EquipmentType) => type === 'portable_ac' || type === 'hvac_register';
  const roomOnlyEquipment = isRoomOnly(eqType);

  // Options that can't go in the chosen tent are greyed out
  const fits = (d: Dimensions) => !destinationTent || fitsInside(d, destinationTent.dimensions);
  const equipmentFits = (type: EquipmentType) => {
    if (type === 'storage_shelf' || type === 'grow_light') return true; // made to the tent's size
    if (type === 'nutrient_reservoir') return NUTRIENT_RESERVOIR_PRESETS.some(p => fits(getReservoirDimensions(p.liters)));
    if (type === 'exhaust_fan') return INLINE_FAN_DUCT_SIZES.some(s => fits(INLINE_FAN_SPECS[s].dimensions));
    return fits(getDefaultItemDimensions({ category: 'equipment', type }));
  };

  const plainShelf: EquipmentItem = {
    id: 'draft', name: 'Wire Shelf', category: 'equipment', type: 'storage_shelf', powerOn: true, powerWatts: 0, setting: 0,
    shelfCasters: false, dimensions: { length: 3, width: 2, height: 6, unit: 'ft' }
  };
  const shelf = shelfDraft?.for === selectedDestinationTentId ? shelfDraft.shelf
    : destinationTent ? shelfForTent(plainShelf, destinationTent.dimensions) : shelfFromPreset(plainShelf, SHELF_PRESETS[0]);
  const setShelf = (next: EquipmentItem) => setShelfDraft({ for: selectedDestinationTentId, shelf: next });
  const inches = (d: Dimensions) => [d.length, d.width, d.height].map(v => `${Math.round(v * 120) / 10}″`).join(' × ');

  const equipmentDims = eqType === 'storage_shelf' ? shelf.dimensions
    : eqType === 'nutrient_reservoir' ? getReservoirDimensions(resLiters)
    : eqType === 'exhaust_fan' ? INLINE_FAN_SPECS[eqDuctSize].dimensions
    : getDefaultItemDimensions({ category: 'equipment', type: eqType });
  const equipmentTooBig = eqType !== 'grow_light' && !fits(equipmentDims);

  const mushroomFits = (type: MushroomItem['containerType']) => fits(getDefaultItemDimensions({ category: 'mushroom', containerType: type }));

  const handleCreateEquipment = () => {
    const targetDims = selectedDestinationTentId && selectedDestinationTentId !== 'room' 
      ? (room.tents.find(t => t.id === selectedDestinationTentId)?.dimensions || room.dimensions)
      : room.dimensions;
    const count = selectedDestinationTentId && selectedDestinationTentId !== 'room'
      ? (room.tents.find(t => t.id === selectedDestinationTentId)?.items.length || 0)
      : room.items.length;

    const newEq: EquipmentItem = {
      id: `eq-${Date.now()}`,
      name: eqName || `${eqType.replace('_', ' ')}`,
      category: 'equipment',
      type: eqType,
      powerOn: true,
      powerWatts: Number(eqWatts) || (eqType === 'co2_bag' ? 0 : 25),
      setting: 75,
      targetRh: eqType === 'humidifier' ? 65 : eqType === 'dehumidifier' ? 50 : undefined,
      targetCo2Ppm: eqType === 'co2_regulator' ? 1200 : undefined,
      schedule: eqType === 'grow_light' ? { enabled: true, onHour: 6, offHour: 0 } : undefined,
      dimensions: getDefaultItemDimensions({ category: 'equipment', type: eqType }),
      position: getDefaultSpatialPosition('equipment', targetDims, count, eqType)
    };
    if ((eqType === 'humidifier' || eqType === 'co2_regulator') && selectedDestinationTentId === 'room' && room.tents.some(t => t.id === eqHoseTentId)) {
      newEq.ductedToTentId = eqHoseTentId;
    }
    // Thermostat equipment for the room itself
    if (eqType === 'heater') newEq.targetTempF = 74;
    if (eqType === 'portable_ac') {
      newEq.targetTempF = 72;
      newEq.coolingCapacityBtu = getPortableAcBtu(newEq);
    }
    if (eqType === 'hvac_register') {
      newEq.registerMode = 'cool';
      newEq.targetTempF = 72;
      newEq.flowRateCfm = DEFAULT_REGISTER_CFM;
      newEq.setting = 100;
    }
    if (eqType === 'exhaust_fan') {
      const spec = INLINE_FAN_SPECS[eqDuctSize];
      newEq.ductSizeIn = eqDuctSize;
      newEq.flowRateCfm = spec.cfm;
      newEq.dimensions = { ...spec.dimensions };
      newEq.exhaustTo = eqExhaustTo;
    }
    if (eqType === 'heat_mat') {
      newEq.targetTempF = DEFAULT_MAT_THERMOSTAT_F;
      if (heatMatPlacement) Object.assign(newEq, withHeatMatPlacement(newEq, heatMatPlacement));
    }
    if (eqType === 'nutrient_reservoir') {
      newEq.setting = 100;
      newEq.nutrientCapacityL = resLiters;
      newEq.nutrientLevelL = resLiters;
      newEq.nutrientEcPpm = DEFAULT_NUTRIENT_EC_PPM;
      newEq.nutrientPh = DEFAULT_NUTRIENT_PH;
      newEq.nutrientTargetEcPpm = DEFAULT_NUTRIENT_EC_PPM;
      newEq.nutrientTargetPh = DEFAULT_NUTRIENT_PH;
      newEq.pumpMode = resPumpMode;
      newEq.floodsPerDay = 6;
      newEq.floodMinutes = 15;
      newEq.floodStartHour = 6;
      newEq.feedTargets = reservoirFeedIds.filter(id => reservoirFeedOptions.some(o => o.id === id)).map(id => ({ id }));
      newEq.lastSolutionChangeTime = simTime;
      newEq.airStone = true;
      newEq.dimensions = getReservoirDimensions(resLiters);
    }
    if (eqType === 'storage_shelf') {
      Object.assign(newEq, { powerWatts: 0, setting: 0, dimensions: shelf.dimensions, shelfHeightsIn: getShelfHeightsIn(shelf), shelfCasters: shelf.shelfCasters });
    }
    if (eqType === 'grow_light' && destinationTent) {
      // Small tents take a smaller fixture
      const { length, width } = destinationTent.dimensions;
      newEq.dimensions = { ...newEq.dimensions, length: Math.min(newEq.dimensions.length, length - 0.2), width: Math.min(newEq.dimensions.width, width - 0.2) };
    }
    // Tank / bucket capacity is an explicit property, sized to fit the unit's body
    if (eqType === 'humidifier') {
      newEq.reservoirCapacityL = getDefaultReservoirLiters(newEq);
      newEq.reservoirLevelL = newEq.reservoirCapacityL;
    }
    if (eqType === 'dehumidifier') {
      newEq.bucketCapacityL = getDefaultBucketCapacityL(newEq);
      newEq.bucketLevelL = 0;
    }
    onAddItem(newEq, selectedDestinationTentId === 'room' ? null : selectedDestinationTentId);
    onClose();
  };

  const handleCreatePerson = () => {
    const spec = PERSON_ACTIVITY_SPECS[personActivity];

    const meta = ROLE_METADATA[personRole] || ROLE_METADATA.resident;
    const now = simTime || Date.now();

    const newPerson: PersonItem = {
      id: `person-${Date.now()}`,
      name: personName.trim() || meta.badge.split(' ').slice(1).join(' '),
      category: 'person',
      role: personRole,
      customTitle: meta.title,
      activity: personActivity,
      co2RateLitersPerHour: spec.co2,
      heatOutputWatts: spec.watts,
      moistureLitersPerDay: spec.moisture,
      dimensions: getDefaultItemDimensions({ category: 'person' }),
      position: getDefaultSpatialPosition('person', room.dimensions, room.items.length),
      currentAction: personRole === 'resident' ? 'Resting in facility space' : 'On standby for duties',
      shirtColor: meta.shirtColor,
      hatColor: meta.hatColor,
      workerSettings: getDefaultWorkerSettings(personRole),
      inventory: getDefaultNpcInventory(personRole),
      actionLog: [
        {
          id: `act-init-${Date.now()}`,
          timestamp: now,
          actionType: 'patrol',
          title: `Assigned as ${meta.badge}`,
          details: `Joined facility roster as ${meta.title}. Ready for duties and ambient CO₂ enrichment.`,
          result: 'info'
        }
      ],
      notes: `${meta.title} (${spec.label}) exhaling ~${spec.co2} L/hr CO₂ with ${spec.watts}W metabolic heat.`
    };
    onAddItem(newPerson, null); // People and pets live in rooms, never in a tent
    onClose();
  };

  const handleCreatePet = () => {
    const petSpecs: Record<PetType, { co2: number; watts: number; moisture: number; label: string }> = {
      dog_large: { co2: 10, watts: 45, moisture: 0.6, label: 'Large Dog (50-85 lbs)' },
      dog_medium: { co2: 6, watts: 28, moisture: 0.4, label: 'Medium Dog (25-50 lbs)' },
      dog_small: { co2: 3.5, watts: 18, moisture: 0.25, label: 'Small Dog / Puppy (<25 lbs)' },
      cat: { co2: 2.2, watts: 12, moisture: 0.18, label: 'Domestic Cat (8-15 lbs)' }
    };
    const spec = petSpecs[petType];

    const newPet: PetItem = {
      id: `pet-${Date.now()}`,
      name: petName.trim() || spec.label,
      category: 'pet',
      petType,
      breed: petBreed.trim() || undefined,
      co2RateLitersPerHour: spec.co2,
      heatOutputWatts: spec.watts,
      moistureLitersPerDay: spec.moisture,
      dimensions: getDefaultItemDimensions({ category: 'pet', petType }),
      position: getDefaultSpatialPosition('pet', room.dimensions, room.items.length),
      notes: `Pet occupant exhaling ~${spec.co2} L/hr CO₂ with ${spec.watts}W body warmth.`
    };
    onAddItem(newPet, null); // People and pets live in rooms, never in a tent
    onClose();
  };

  const filteredCatalog = TENT_CATALOG.filter(t => {
    if (tentBrandFilter === 'all') return true;
    return t.brand === tentBrandFilter;
  });

  return (
    <div className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="bg-zinc-900 border border-zinc-800 rounded-2xl max-w-2xl w-full p-6 shadow-2xl text-zinc-100 max-h-[92vh] overflow-y-auto">
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-zinc-800">
          <div className="flex items-center gap-2">
            <div className="p-2 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400">
              <Plus className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-zinc-100">Add to Grow Operation</h3>
              <p className="text-xs text-zinc-400">Tents, containers, crops and gear</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab Selection */}
        <div className={`grid gap-2 my-4 ${targetTentId ? 'grid-cols-4' : 'grid-cols-4 sm:grid-cols-7'}`}>
          {!targetTentId && (
            <button
              onClick={() => setActiveTab('tent')}
              className={`py-2 px-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 border transition-all ${
                activeTab === 'tent'
                  ? 'bg-sky-600 border-sky-500 text-white shadow-sm'
                  : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Box className="w-3.5 h-3.5" />
              <span>Tent</span>
            </button>
          )}

          <button
            onClick={() => setActiveTab('planter')}
            className={`py-2 px-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 border transition-all ${
              activeTab === 'planter'
                ? 'bg-lime-700 border-lime-600 text-white shadow-sm'
                : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Layers className="w-3.5 h-3.5 shrink-0" />
            <span>Pots &amp; Trays</span>
          </button>

          <button
            onClick={() => setActiveTab('plant')}
            className={`py-2 px-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 border transition-all ${
              activeTab === 'plant'
                ? 'bg-emerald-600 border-emerald-500 text-white shadow-sm'
                : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Flower2 className="w-3.5 h-3.5" />
            <span>Plant</span>
          </button>

          <button
            onClick={() => setActiveTab('mushroom')}
            className={`py-2 px-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 border transition-all ${
              activeTab === 'mushroom'
                ? 'bg-amber-600 border-amber-500 text-white shadow-sm'
                : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Sprout className="w-3.5 h-3.5" />
            <span>Fungi</span>
          </button>

          <button
            onClick={() => setActiveTab('equipment')}
            className={`py-2 px-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 border transition-all ${
              activeTab === 'equipment'
                ? 'bg-teal-600 border-teal-500 text-white shadow-sm'
                : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Zap className="w-3.5 h-3.5" />
            <span>Gear</span>
          </button>

          {!targetTentId && (
            <>
              <button
                onClick={() => setActiveTab('person')}
                className={`py-2 px-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 border transition-all ${
                  activeTab === 'person'
                    ? 'bg-violet-600 border-violet-500 text-white shadow-sm'
                    : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <User className="w-3.5 h-3.5" />
                <span>Person</span>
              </button>

              <button
                onClick={() => setActiveTab('pet')}
                className={`py-2 px-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 border transition-all ${
                  activeTab === 'pet'
                    ? 'bg-rose-600 border-rose-500 text-white shadow-sm'
                    : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Dog className="w-3.5 h-3.5" />
                <span>Pet</span>
              </button>
            </>
          )}
        </div>

        {/* Destination Target (plants go into a container, people and pets into the room) */}
        {activeTab !== 'tent' && activeTab !== 'plant' && activeTab !== 'person' && activeTab !== 'pet' && (
          <div className="mb-4 bg-zinc-950/70 border border-zinc-800 rounded-xl p-3">
            <label className="text-xs font-semibold text-zinc-300 block mb-1">
              Where
            </label>
            <select
              value={selectedDestinationTentId}
              onChange={e => setSelectedDestinationTentId(e.target.value)}
              className="w-full bg-zinc-900 border border-zinc-750 rounded-lg px-3 py-1.5 text-xs text-zinc-200 focus:outline-none focus:border-emerald-500"
            >
              <option value="room">{room.name} (room floor)</option>
              {room.tents.map(t => (
                <option key={t.id} value={t.id}>{t.name} ({t.dimensions.length}x{t.dimensions.width}ft)</option>
              ))}
            </select>
          </div>
        )}

        {/* 1. STANDARD TENT CATALOG TAB */}
        {activeTab === 'tent' && (
          <div className="space-y-4">
            {/* Brand Filter Pills */}
            <div className="flex items-center gap-2 border-b border-zinc-800 pb-2">
              {(['AC Infinity', 'Spider Farmer', 'all', 'Custom'] as const).map(b => (
                <button
                  key={b}
                  type="button"
                  onClick={() => setTentBrandFilter(b as any)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                    tentBrandFilter === b
                      ? b === 'AC Infinity'
                        ? 'bg-sky-600 text-white'
                        : b === 'Spider Farmer'
                          ? 'bg-amber-600 text-white'
                          : 'bg-zinc-750 text-white'
                      : 'bg-zinc-950 text-zinc-400 hover:text-zinc-200 border border-zinc-800'
                  }`}
                >
                  {b === 'all' ? 'All Models' : b}
                </button>
              ))}
            </div>

            {tentBrandFilter !== 'Custom' ? (
              <div className="space-y-3">
                <span className="text-xs text-zinc-400 block">
                  Select official factory tent enclosure from inventory:
                </span>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-[380px] overflow-y-auto pr-1">
                  {filteredCatalog.map(item => {
                    const isSelected = selectedCatalogTent.id === item.id;
                    const vol = Math.round(item.dimensions.length * item.dimensions.width * item.dimensions.height);
                    const isACI = item.brand === 'AC Infinity';

                    return (
                      <div
                        key={item.id}
                        onClick={() => setSelectedCatalogTent(item)}
                        className={`p-3 rounded-xl border cursor-pointer transition-all flex flex-col justify-between ${
                          isSelected
                            ? isACI 
                              ? 'bg-sky-950/70 border-sky-500 shadow-md ring-1 ring-sky-500/30' 
                              : 'bg-amber-950/70 border-amber-500 shadow-md ring-1 ring-amber-500/30'
                            : 'bg-zinc-950/80 border-zinc-800 hover:border-zinc-700 hover:bg-zinc-900/60'
                        }`}
                      >
                        <div>
                          <div className="flex items-center justify-between mb-1.5">
                            <span className={`text-[10px] font-mono uppercase tracking-wider font-bold px-1.5 py-0.2 rounded ${
                              isACI ? 'bg-sky-950 border border-sky-800 text-sky-300' : 'bg-amber-950 border border-amber-800 text-amber-300'
                            }`}>
                              {item.brand}
                            </span>
                            <span className="text-[11px] font-mono font-bold text-zinc-200">
                              {item.dimensionsInches}
                            </span>
                          </div>

                          <h4 className="text-xs font-bold text-zinc-100 flex items-center justify-between">
                            <span>{item.modelName}</span>
                            <span className="text-[10px] font-mono text-zinc-400">{vol} cu ft</span>
                          </h4>

                          <p className="text-[11px] text-zinc-400 mt-1 line-clamp-2 leading-tight">
                            {item.description}
                          </p>
                        </div>

                        <div className="mt-2.5 pt-2 border-t border-zinc-850 flex items-center justify-between text-[10px] text-zinc-400 font-mono">
                          <span>{item.mylarRating.split(' ')[0]} Mylar · {item.poleDiameter.split(' ')[0]}</span>
                          <span className={isSelected ? 'text-sky-400 font-bold flex items-center gap-0.5' : 'text-zinc-500'}>
                            {isSelected ? '✓ Selected' : 'Click to Pick'}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Custom Name for the Tent */}
                <div className="bg-zinc-950/80 border border-zinc-800 rounded-xl p-3 space-y-1.5">
                  <label className="text-xs font-semibold text-zinc-200 block">
                    Tent Custom Name / Label (Displayed in Simulation &amp; 3D Game):
                  </label>
                  <input
                    type="text"
                    value={tentFriendlyName}
                    onChange={e => setTentFriendlyName(e.target.value)}
                    placeholder="e.g. Veg Tent #1, Propagation Nursery, Flower Tent 4x4"
                    className="w-full bg-zinc-900 border border-zinc-750 focus:border-sky-500 rounded-lg px-3 py-1.5 text-xs text-zinc-100 focus:outline-none"
                  />
                  <p className="text-[10px] text-zinc-400">
                    Selected Model: <span className="font-mono text-zinc-300 font-semibold">{selectedCatalogTent.brand} {selectedCatalogTent.modelName} ({selectedCatalogTent.dimensionsInches})</span>
                  </p>
                </div>

                {/* Selected Tent Highlight Bar */}
                <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-3 flex items-center justify-between text-xs">
                  <div>
                    <span className="text-[10px] font-mono uppercase text-sky-400 block">Hardware Spec</span>
                    <strong className="text-zinc-200 font-bold">{selectedCatalogTent.brand} {selectedCatalogTent.modelName}</strong>
                    <span className="text-zinc-400 block text-[11px]">{selectedCatalogTent.recommendedUse}</span>
                  </div>
                  <button
                    onClick={handleCreateTent}
                    className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-xs font-bold text-white shadow-md shadow-sky-950/50"
                  >
                    Deploy Tent
                  </button>
                </div>
              </div>
            ) : (
              /* Custom Dimensions Form */
              <div className="space-y-4">
                <div>
                  <label className="text-xs font-semibold text-zinc-300 block mb-1">Custom Tent Name</label>
                  <input
                    type="text"
                    value={customTentName}
                    onChange={e => setCustomTentName(e.target.value)}
                    className="w-full bg-zinc-950 border border-zinc-800 focus:border-teal-500 rounded-lg px-3 py-1.5 text-xs text-zinc-200"
                  />
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="text-[10px] font-mono uppercase text-zinc-400 block mb-1">Length (ft)</label>
                    <input
                      type="number"
                      step="0.5"
                      min="2"
                      max="20"
                      value={customLength}
                      onChange={e => setCustomLength(parseFloat(e.target.value))}
                      className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-2.5 py-1 text-xs text-zinc-200"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-mono uppercase text-zinc-400 block mb-1">Width (ft)</label>
                    <input
                      type="number"
                      step="0.5"
                      min="2"
                      max="20"
                      value={customWidth}
                      onChange={e => setCustomWidth(parseFloat(e.target.value))}
                      className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-2.5 py-1 text-xs text-zinc-200"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-mono uppercase text-zinc-400 block mb-1">Height (ft)</label>
                    <input
                      type="number"
                      step="0.5"
                      min="3"
                      max="12"
                      value={customHeight}
                      onChange={e => setCustomHeight(parseFloat(e.target.value))}
                      className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-2.5 py-1 text-xs text-zinc-200"
                    />
                  </div>
                </div>

                <div className="pt-2 flex justify-end gap-2">
                  <button
                    onClick={onClose}
                    className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-300"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleCreateTent}
                    className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-xs font-bold text-white shadow-md"
                  >
                    Build Custom Tent
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* 2. CONTAINERS, and the plants that go in them */}
        {activeTab === 'planter' && (
          <PlanterForm
            key={selectedDestinationTentId}
            room={room}
            tentId={selectedDestinationTentId === 'room' ? null : selectedDestinationTentId}
            shelfId={targetIsShelf ? targetPlanterId : null}
            onPlace={onAddItem}
            onAdd={onAddItems}
            onClose={onClose}
          />
        )}
        {activeTab === 'plant' && (
          <PlantForm
            key={targetPlanterId ?? ''}
            room={room}
            tentId={targetTentId}
            planterId={targetPlanterId}
            simTime={simTime}
            onAdd={onAddItems}
            onAddContainer={() => setActiveTab('planter')}
            onClose={onClose}
          />
        )}

        {/* 3. MUSHROOM FORM */}
        {activeTab === 'mushroom' && (
          <div className="space-y-4">
            <div>
              <label className="text-xs font-semibold text-zinc-300 block mb-1">Mycology Strain</label>
              <div className="grid grid-cols-2 gap-2">
                {(['Lion\'s Mane', 'Golden Oyster', 'Shiitake', 'Reishi', 'Medicinal'] as MushroomSpecies[]).map(s => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => {
                      setMushroomSpecies(s);
                      setMushroomName(`${s} Fruiting Culture`);
                    }}
                    className={`py-2 px-3 rounded-xl text-xs font-medium border text-left flex items-center justify-between ${
                      mushroomSpecies === s
                        ? 'bg-amber-950/80 border-amber-500 text-amber-300'
                        : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:border-zinc-700'
                    }`}
                  >
                    <span>{s}</span>
                    {mushroomSpecies === s && <Check className="w-3.5 h-3.5 text-amber-400" />}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-semibold text-zinc-300 block mb-1">Culture Name</label>
                <input
                  type="text"
                  value={mushroomName}
                  onChange={e => setMushroomName(e.target.value)}
                  className="w-full bg-zinc-950 border border-zinc-800 focus:border-amber-500 rounded-lg px-3 py-1.5 text-xs text-zinc-200"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-zinc-300 block mb-1">Container Format</label>
                <select
                  value={mushroomContainer}
                  onChange={e => setMushroomContainer(e.target.value as any)}
                  className="w-full bg-zinc-950 border border-zinc-800 focus:border-amber-500 rounded-lg px-3 py-1.5 text-xs text-zinc-200"
                >
                  <option value="monotub" disabled={!mushroomFits('monotub')}>Bulk Monotub (High yield)</option>
                  <option value="fruiting_block" disabled={!mushroomFits('fruiting_block')}>Sawdust Fruiting Block</option>
                  <option value="grow_bag" disabled={!mushroomFits('grow_bag')}>Filtered Grow Bag</option>
                </select>
              </div>
            </div>

            {/* Spore Genetics & Inoculant Culture Variability */}
            <div className="border border-amber-900/60 bg-amber-950/20 rounded-xl p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="p-1.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-400">
                    <Dna className="w-4 h-4" />
                  </div>
                  <div>
                    <h4 className="text-xs font-bold text-amber-300 flex items-center gap-1.5">
                      Spore Inoculant Genetics &amp; Culture Vigor
                    </h4>
                    <p className="text-[10px] text-zinc-400">MSS spores vary naturally in colonization speed, contam defense, and pinning flush capacity.</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSporeTraits(generateSporeTraits(mushroomSpecies, mushroomName, sporeGrade))}
                  className="flex items-center gap-1 px-2 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border border-zinc-700 text-[11px] font-medium transition-colors"
                  title="Roll another isolate culture"
                >
                  <RefreshCw className="w-3 h-3 text-amber-400" />
                  <span>Roll Isolate</span>
                </button>
              </div>

              {/* Inoculant Grade Selection */}
              <div>
                <label className="text-[10px] font-semibold text-zinc-400 block mb-1">Inoculant Source / Isolate Grade</label>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['Isolated Commercial LC', 'Multi-Spore Syringe', 'Wild Spore Print'] as const).map(grade => (
                    <button
                      key={grade}
                      type="button"
                      onClick={() => {
                        setSporeGrade(grade);
                        setSporeTraits(generateSporeTraits(mushroomSpecies, mushroomName, grade));
                      }}
                      className={`p-1.5 rounded-lg text-left border transition-all ${
                        sporeGrade === grade
                          ? 'bg-amber-950/80 border-amber-500 text-amber-200'
                          : 'bg-zinc-900/80 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      <div className="font-semibold text-[10px] truncate">{grade}</div>
                      <div className="text-[9px] text-zinc-500">
                        {grade === 'Isolated Commercial LC' ? '98% Viable / Pure' : grade === 'Multi-Spore Syringe' ? '86% Viable / Varied' : '78% Viable / Wild'}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Live Trait Radar Card */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-zinc-950/60 border border-zinc-800/80 rounded-lg p-2 text-[11px]">
                <div>
                  <span className="text-zinc-500 block text-[9px] uppercase font-mono">Spore Viability</span>
                  <span className="font-mono font-bold text-amber-400">{sporeTraits.viabilityPct}%</span>
                </div>
                <div>
                  <span className="text-zinc-500 block text-[9px] uppercase font-mono">Colonization</span>
                  <span className="font-mono font-bold text-yellow-400">{sporeTraits.colonizationVigor.toFixed(2)}x</span>
                </div>
                <div>
                  <span className="text-zinc-500 block text-[9px] uppercase font-mono">Flush Capacity</span>
                  <span className="font-mono font-bold text-orange-400">{sporeTraits.flushYieldMultiplier.toFixed(2)}x</span>
                </div>
                <div>
                  <span className="text-zinc-500 block text-[9px] uppercase font-mono">Contam Defense</span>
                  <span className="font-mono font-bold text-emerald-400 capitalize">{sporeTraits.contaminationResistance}</span>
                </div>
              </div>

              <div className="flex items-center gap-1.5 text-[10px] text-zinc-400 bg-zinc-900/40 rounded px-2 py-1">
                <span className="text-amber-400 font-semibold">Culture Strain:</span>
                <span className="truncate italic">"{sporeTraits.phenotypeName}"</span>
              </div>
            </div>

            <div className="pt-3 flex justify-end gap-2">
              <button
                onClick={onClose}
                className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-300"
              >
                Cancel
              </button>
              <button
                onClick={handleCreateMushroom}
                disabled={!mushroomFits(mushroomContainer)}
                className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-xs font-bold text-white shadow-md shadow-amber-950/40 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Inoculate Substrate
              </button>
            </div>
          </div>
        )}

        {/* 4. EQUIPMENT FORM */}
        {activeTab === 'equipment' && (
          <div className="space-y-4">
            <div>
              <label className="text-xs font-semibold text-zinc-300 block mb-1">Equipment Category</label>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { type: 'grow_light', label: 'Grow Light' },
                  { type: 'exhaust_fan', label: 'Inline Fan' },
                  { type: 'co2_regulator', label: 'CO₂ Regulator' },
                  { type: 'humidifier', label: 'Humidifier' },
                  { type: 'dehumidifier', label: 'Dehumidifier' },
                  { type: 'heat_mat', label: 'Root Heat Mat' },
                  { type: 'heater', label: 'Heater' },
                  { type: 'co2_bag', label: 'CO₂ Mycelium Bag' },
                  { type: 'oscillating_fan', label: 'Air Circulator' },
                  { type: 'portable_ac', label: 'Portable A/C' },
                  { type: 'hvac_register', label: 'HVAC Register' },
                  { type: 'storage_shelf', label: 'Wire Shelf' },
                  { type: 'nutrient_reservoir', label: 'Nutrient Reservoir' }
                ].map(opt => (
                  <button
                    key={opt.type}
                    type="button"
                    disabled={!!destinationTent && (isRoomOnly(opt.type as EquipmentType) || !equipmentFits(opt.type as EquipmentType))}
                    title={!destinationTent ? undefined : isRoomOnly(opt.type as EquipmentType) ? 'Goes in the room, not in a tent' : !equipmentFits(opt.type as EquipmentType) ? `Doesn't fit in ${destinationTent.name}` : undefined}
                    onClick={() => {
                      setEqType(opt.type as any);
                      if (opt.type === 'grow_light') {
                        setEqName('Full-Spectrum 300W LED');
                        setEqWatts(300);
                      } else if (opt.type === 'exhaust_fan') {
                        setEqName(INLINE_FAN_SPECS[eqDuctSize].name);
                        setEqWatts(INLINE_FAN_SPECS[eqDuctSize].watts);
                      } else if (opt.type === 'co2_regulator') {
                        setEqName('Digital CO₂ Solenoid Regulator');
                        setEqWatts(15);
                      } else if (opt.type === 'co2_bag') {
                        setEqName('Mycelium CO₂ Bag');
                        setEqWatts(0);
                      } else if (opt.type === 'heat_mat') {
                        setEqName('Waterproof Seedling Heat Mat');
                        setEqWatts(25);
                      } else if (opt.type === 'humidifier') {
                        setEqName('Sonic Fogger');
                        setEqWatts(50);
                      } else if (opt.type === 'dehumidifier') {
                        setEqName('50-Pint Dehumidifier');
                        setEqWatts(350);
                      } else if (opt.type === 'oscillating_fan') {
                        setEqName('8" Clip-On Air Circulator');
                        setEqWatts(15);
                      } else if (opt.type === 'portable_ac') {
                        setEqName('8,000 BTU Portable Air Conditioner');
                        setEqWatts(900);
                      } else if (opt.type === 'hvac_register') {
                        setEqName('Ceiling Supply Register (Central HVAC)');
                        setEqWatts(0);
                      } else if (opt.type === 'storage_shelf') {
                        setEqName('Wire Shelf');
                        setEqWatts(0);
                      } else if (opt.type === 'nutrient_reservoir') {
                        const preset = NUTRIENT_RESERVOIR_PRESETS[1];
                        setEqName(preset.name);
                        setEqWatts(preset.pumpWatts);
                        setResLiters(preset.liters);
                        setResFeedIds(null);
                      } else {
                        setEqName('Ceramic Heater');
                        setEqWatts(500);
                      }
                    }}
                    className={`py-2 px-2.5 rounded-xl text-xs font-medium border text-center disabled:opacity-35 disabled:cursor-not-allowed ${
                      eqType === opt.type
                        ? 'bg-blue-950 border-blue-500 text-blue-300'
                        : 'bg-zinc-950 border-zinc-800 text-zinc-400'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-semibold text-zinc-300 block mb-1">Device Name</label>
                <input
                  type="text"
                  value={eqName}
                  onChange={e => setEqName(e.target.value)}
                  className="w-full bg-zinc-950 border border-zinc-800 focus:border-blue-500 rounded-lg px-3 py-1.5 text-xs text-zinc-200"
                />
              </div>
              {eqType !== 'storage_shelf' && <div>
                <label className="text-xs font-semibold text-zinc-300 block mb-1">{eqType === 'nutrient_reservoir' ? 'Pump Power (Watts)' : 'Rated Power (Watts)'}</label>
                <input
                  type="number"
                  min="5"
                  max="3000"
                  value={eqWatts}
                  onChange={e => setEqWatts(parseInt(e.target.value))}
                  className="w-full bg-zinc-950 border border-zinc-800 focus:border-blue-500 rounded-lg px-3 py-1.5 text-xs text-zinc-200"
                />
              </div>}
            </div>

            {eqType === 'nutrient_reservoir' && (
              <div className="space-y-3 bg-zinc-950/60 border border-zinc-800 rounded-xl p-3">
                <div>
                  <label className="text-xs font-semibold text-zinc-300 block mb-1">Reservoir Presets</label>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                    {NUTRIENT_RESERVOIR_PRESETS.map(p => (
                      <button
                        key={p.name}
                        type="button"
                        disabled={!fits(getReservoirDimensions(p.liters))}
                        onClick={() => { setEqName(p.name); setEqWatts(p.pumpWatts); setResLiters(p.liters); }}
                        className={`p-1.5 rounded-lg border text-left disabled:opacity-35 disabled:cursor-not-allowed ${eqName === p.name ? 'bg-blue-950 border-blue-500 text-blue-200' : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:border-zinc-700'}`}
                      >
                        <div className="font-semibold text-[11px] truncate">{p.name}</div>
                        <div className="text-[9px] text-zinc-500">{p.liters} L · {p.pumpWatts} W pump</div>
                      </button>
                    ))}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[11px] font-semibold text-zinc-400 block mb-1">Tank Size (L)</label>
                    <input type="number" min="5" max="1000" value={resLiters}
                      onChange={e => setResLiters(Math.max(5, Math.min(1000, parseInt(e.target.value) || 5)))}
                      className="w-full bg-zinc-900 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-zinc-200" />
                    <span className="text-[10px] text-zinc-500">≈ {(resLiters / 3.785).toFixed(1)} gal</span>
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-zinc-400 block mb-1">Pump</label>
                    <select value={resPumpMode} onChange={e => setResPumpMode(e.target.value as 'flood' | 'continuous')}
                      className="w-full bg-zinc-900 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-zinc-200">
                      <option value="flood">Flood timer (ebb &amp; flow, drip): 6 × 15 min/day</option>
                      <option value="continuous">Continuous (recirculating DWC, aeroponics)</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-zinc-400 block mb-1">Feed Lines To</label>
                  {reservoirFeedOptions.length === 0 ? (
                    <span className="text-[11px] text-zinc-400 block">No seed trays or hydro plants in this room yet. Connect feed lines later from the reservoir's inspector.</span>
                  ) : (
                    <div className="space-y-1">
                      {reservoirFeedOptions.map(o => (
                        <label key={o.id} className="flex items-center gap-2 text-[11px] text-zinc-300">
                          <input
                            type="checkbox"
                            checked={reservoirFeedIds.includes(o.id)}
                            onChange={e => setResFeedIds(e.target.checked ? [...reservoirFeedIds, o.id] : reservoirFeedIds.filter(id => id !== o.id))}
                            className="accent-blue-500"
                          />
                          {o.label}
                        </label>
                      ))}
                    </div>
                  )}
                </div>
                <span className="text-[10px] text-zinc-500 block">
                  Starts full of fresh solution at {DEFAULT_NUTRIENT_EC_PPM} ppm, pH {DEFAULT_NUTRIENT_PH}. Each flood soaks the fed root zones and sets their EC, pH and water temperature; the tank drains as plants drink.
                </span>
              </div>
            )}

            {eqType === 'storage_shelf' && (
              <div className="space-y-3 bg-zinc-950/60 border border-zinc-800 rounded-xl p-3">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {[
                    ...(destinationTent ? [{ label: 'Fit this tent', make: () => shelfForTent({ ...plainShelf, shelfCasters: shelf.shelfCasters }, destinationTent.dimensions) }] : []),
                    ...SHELF_PRESETS.map(p => ({ label: '', make: () => shelfFromPreset({ ...plainShelf, shelfCasters: shelf.shelfCasters }, p) }))
                  ].map((p, i) => {
                    const made = p.make();
                    const active = inches(made.dimensions) === inches(shelf.dimensions) && getShelfHeightsIn(made).join() === getShelfHeightsIn(shelf).join();
                    const ok = fits(made.dimensions);
                    return (
                      <button
                        key={i}
                        type="button"
                        disabled={!ok}
                        title={ok ? undefined : `Doesn't fit in ${destinationTent?.name}`}
                        onClick={() => setShelf(made)}
                        className={`p-2 rounded-lg border text-left disabled:opacity-35 disabled:cursor-not-allowed ${active ? 'bg-blue-950/80 border-blue-500 text-blue-200' : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-700'}`}
                      >
                        <div className="font-semibold text-[11px]">{p.label || inches(made.dimensions)}</div>
                        <div className="text-[10px] text-zinc-500">{p.label ? inches(made.dimensions) : `${getShelfHeightsIn(made).length} shelves`}</div>
                      </button>
                    );
                  })}
                </div>
                <ShelfConfigFields shelf={shelf} onChange={setShelf} />
              </div>
            )}

            {eqType === 'exhaust_fan' && (
              <div>
                <label className="text-xs font-semibold text-zinc-300 block mb-1">Exhaust Ducted To</label>
                <select
                  value={eqExhaustTo}
                  onChange={e => setEqExhaustTo(e.target.value as 'room' | 'outdoors')}
                  className="w-full bg-zinc-950 border border-zinc-800 focus:border-blue-500 rounded-lg px-3 py-1.5 text-xs text-zinc-200"
                >
                  <option value="room">The room (adds the tent's heat, humidity and CO₂ to it)</option>
                  <option value="outdoors">Outdoors through a window / wall vent (room draws in outdoor air)</option>
                </select>
              </div>
            )}

            {eqType === 'exhaust_fan' && (
              <div>
                <label className="text-xs font-semibold text-zinc-300 block mb-1">Duct / Port Size</label>
                <div className="grid grid-cols-2 gap-2">
                  {INLINE_FAN_DUCT_SIZES.map(size => (
                    <button
                      key={size}
                      type="button"
                      disabled={!fits(INLINE_FAN_SPECS[size].dimensions)}
                      onClick={() => {
                        setEqDuctSize(size);
                        setEqName(INLINE_FAN_SPECS[size].name);
                        setEqWatts(INLINE_FAN_SPECS[size].watts);
                      }}
                      className={`py-1.5 px-2.5 rounded-lg text-xs font-medium border disabled:opacity-35 disabled:cursor-not-allowed ${
                        eqDuctSize === size ? 'bg-blue-950 border-blue-500 text-blue-300' : 'bg-zinc-950 border-zinc-800 text-zinc-400'
                      }`}
                    >
                      {size}" duct · {INLINE_FAN_SPECS[size].cfm} CFM
                    </button>
                  ))}
                </div>
              </div>
            )}

            {(eqType === 'humidifier' || eqType === 'co2_regulator') && selectedDestinationTentId === 'room' && room.tents.length > 0 && (
              <div>
                <label className="text-xs font-semibold text-zinc-300 block mb-1">
                  {eqType === 'humidifier' ? 'Mist Hose' : 'CO₂ Injection Tubing'}
                </label>
                <select
                  value={eqHoseTentId}
                  onChange={e => setEqHoseTentId(e.target.value)}
                  className="w-full bg-zinc-950 border border-zinc-800 focus:border-blue-500 rounded-lg px-3 py-1.5 text-xs text-zinc-200"
                >
                  <option value="">{eqType === 'humidifier' ? 'No hose — mists into the room' : 'No tubing — injects into the room'}</option>
                  {room.tents.map(t => (
                    <option key={t.id} value={t.id}>{eqType === 'humidifier' ? 'Duct by hose into' : 'Run tubing into'} {t.name}</option>
                  ))}
                </select>
                <span className="text-[10px] text-zinc-500 block mt-1">
                  {eqType === 'humidifier'
                    ? 'Keep the unit outside the tent to save space; its reservoir water follows room temperature.'
                    : 'Keep the tank and solenoid outside the tent; CO₂ is injected into the tent and follows that tent\'s controller.'}
                </span>
              </div>
            )}

            {eqType === 'heat_mat' && (
              <div>
                <label className="text-xs font-semibold text-zinc-300 block mb-1">Placed Under / Wrapped Around</label>
                {heatMatOptions.length > 0 ? (
                  <select
                    value={heatMatPlacement}
                    onChange={e => setEqMatTargetId(e.target.value)}
                    className="w-full bg-zinc-950 border border-zinc-800 focus:border-blue-500 rounded-lg px-3 py-1.5 text-xs text-zinc-200"
                  >
                    {heatMatOptions.map(o => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                ) : (
                  <span className="text-[11px] text-zinc-400 block">Nothing here to put it under yet — it will lie on the floor unattached.</span>
                )}
                <span className="text-[10px] text-zinc-500 block mt-1">
                  Under a tent's floor tray it warms everything standing on it; under a seed tray it warms every cell in it; under a pot or monotub it warms that root zone or substrate; wrapped around a humidifier it heats the water. Comes with a thermostat controller set to {DEFAULT_MAT_THERMOSTAT_F}°F (adjust it in the inspector).
                </span>
              </div>
            )}

            <div className="pt-3 flex justify-end gap-2">
              <button
                onClick={onClose}
                className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-300"
              >
                Cancel
              </button>
              {roomOnlyEquipment && selectedDestinationTentId !== 'room' && (
                <span className="self-center text-[11px] text-amber-300 mr-auto">
                  {eqType === 'portable_ac' ? 'A portable A/C' : 'An HVAC register'} conditions the whole room: choose the room floor as the destination.
                </span>
              )}
              {!roomOnlyEquipment && equipmentTooBig && (
                <span className="self-center text-[11px] text-amber-300 mr-auto">Doesn't fit in {destinationTent?.name} ({inches(equipmentDims)}).</span>
              )}
              <button
                onClick={handleCreateEquipment}
                disabled={(roomOnlyEquipment && selectedDestinationTentId !== 'room') || equipmentTooBig}
                className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-xs font-bold text-white shadow-md shadow-teal-950/40 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Install Device
              </button>
            </div>
          </div>
        )}

        {/* 5. PERSON (HUMAN OCCUPANT & NPC WORKER) FORM */}
        {activeTab === 'person' && (
          <div className="space-y-4">
            <div className="p-3 bg-violet-950/40 border border-violet-800/60 rounded-xl flex items-start gap-3">
              <div className="p-2 rounded-lg bg-violet-500/20 text-violet-300 shrink-0">
                <User className="w-5 h-5" />
              </div>
              <div className="text-xs">
                <h4 className="font-bold text-zinc-100">3D Facility Resident &amp; Autonomous Worker</h4>
                <p className="text-zinc-300 mt-0.5">
                  Occupants appear as animated 3D characters in the game view. Residents relax and live on-site, while workers autonomously tend crops, replenish humidifiers, empty dehumidifiers, and harvest ripe yields into their inventory.
                </p>
              </div>
            </div>

            {/* Role Picker Cards */}
            <div>
              <label className="text-xs font-semibold text-zinc-300 block mb-1.5">Select Role &amp; Duties</label>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {(Object.keys(ROLE_METADATA) as PersonRole[]).map(r => {
                  const meta = ROLE_METADATA[r];
                  const isSelected = personRole === r;
                  return (
                    <button
                      key={r}
                      type="button"
                      onClick={() => {
                        setPersonRole(r);
                        if (personName === 'Grower Alex' || personName === 'Cultivator' || personName === 'Grower / Cultivator') {
                          setPersonName(r === 'resident' ? 'Resident Sam' : r === 'grower' ? 'Grower Marcus' : r === 'technician' ? 'Tech Elena' : r === 'harvester' ? 'Harvester Kai' : 'Caretaker Morgan');
                        }
                      }}
                      className={`p-2.5 rounded-xl border text-left transition-all ${
                        isSelected
                          ? 'bg-zinc-900 border-violet-500 ring-1 ring-violet-500 shadow-md'
                          : 'bg-zinc-950/90 border-zinc-800 hover:border-zinc-700 hover:bg-zinc-900/60'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-xs font-bold text-zinc-100 flex items-center gap-1.5">
                          <span>{meta.badge.split(' ')[0]}</span>
                          <span>{meta.badge.split(' ').slice(1).join(' ')}</span>
                        </span>
                        {isSelected && <Check className="w-3.5 h-3.5 text-violet-400" />}
                      </div>
                      <p className="text-[10px] text-zinc-400 leading-tight">
                        {meta.description}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-semibold text-zinc-300 block mb-1">Person Name</label>
                <input
                  type="text"
                  value={personName}
                  onChange={e => setPersonName(e.target.value)}
                  placeholder="e.g. Grower Marcus, Tech Elena"
                  className="w-full bg-zinc-950 border border-zinc-800 focus:border-violet-500 rounded-lg px-3 py-1.5 text-xs text-zinc-200"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-zinc-300 block mb-1">Activity / Exertion Level</label>
                <select
                  value={personActivity}
                  onChange={e => setPersonActivity(e.target.value as PersonActivity)}
                  className="w-full bg-zinc-950 border border-zinc-800 focus:border-violet-500 rounded-lg px-3 py-1.5 text-xs text-zinc-200"
                >
                  {(Object.keys(PERSON_ACTIVITY_SPECS) as PersonActivity[]).map(level => (
                    <option key={level} value={level}>
                      {PERSON_ACTIVITY_SPECS[level].label} ({PERSON_ACTIVITY_SPECS[level].co2} L/h CO₂, {PERSON_ACTIVITY_SPECS[level].watts}W Heat)
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Respiration & Heat Specs Preview */}
            <div className="bg-zinc-950/80 border border-zinc-800 rounded-xl p-3.5 space-y-2">
              <span className="text-[10px] font-mono uppercase tracking-wider text-violet-400 font-bold block">
                Live Environmental Dynamics &amp; 3D Avatar
              </span>
              <div className="grid grid-cols-3 gap-2 text-center text-xs">
                <div className="bg-zinc-900/80 p-2 rounded-lg border border-zinc-800">
                  <span className="text-[10px] text-zinc-400 block">CO₂ Exhalation</span>
                  <span className="font-mono font-bold text-violet-300">
                    {PERSON_ACTIVITY_SPECS[personActivity].co2} L / hour
                  </span>
                </div>
                <div className="bg-zinc-900/80 p-2 rounded-lg border border-zinc-800">
                  <span className="text-[10px] text-zinc-400 block">Metabolic Heat</span>
                  <span className="font-mono font-bold text-amber-300">
                    {PERSON_ACTIVITY_SPECS[personActivity].watts}W
                  </span>
                </div>
                <div className="bg-zinc-900/80 p-2 rounded-lg border border-zinc-800">
                  <span className="text-[10px] text-zinc-400 block">Respiration Moisture</span>
                  <span className="font-mono font-bold text-cyan-300">
                    {PERSON_ACTIVITY_SPECS[personActivity].moisture}L / day
                  </span>
                </div>
              </div>
              <p className="text-[11px] text-zinc-400 mt-1">
                In a typical 16×14ft room ({Math.round(room.dimensions.length * room.dimensions.width * room.dimensions.height)} cu ft), one person raises CO₂ by ~200–450 PPM above ambient outside air.
              </p>
            </div>

            <div className="pt-3 flex justify-end gap-2">
              <button
                onClick={onClose}
                className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-300"
              >
                Cancel
              </button>
              <button
                onClick={handleCreatePerson}
                className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-bold text-white shadow-md shadow-violet-950/40"
              >
                Add Person to Room
              </button>
            </div>
          </div>
        )}

        {/* 6. PET FORM */}
        {activeTab === 'pet' && (
          <div className="space-y-4">
            <div className="p-3 bg-rose-950/40 border border-rose-800/60 rounded-xl flex items-start gap-3">
              <div className="p-2 rounded-lg bg-rose-500/20 text-rose-300 shrink-0">
                <Dog className="w-5 h-5" />
              </div>
              <div className="text-xs">
                <h4 className="font-bold text-zinc-100">Biological Pet Respiration</h4>
                <p className="text-zinc-300 mt-0.5">
                  Dogs and cats naturally exhale CO₂ and radiate body heat proportional to their body mass.
                  Pets inside the lung room or facility gently elevate baseline CO₂ levels.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-semibold text-zinc-300 block mb-1">Pet Name</label>
                <input
                  type="text"
                  value={petName}
                  onChange={e => setPetName(e.target.value)}
                  placeholder="e.g. Barnaby, Luna, Cooper"
                  className="w-full bg-zinc-950 border border-zinc-800 focus:border-rose-500 rounded-lg px-3 py-1.5 text-xs text-zinc-200"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-zinc-300 block mb-1">Pet Type / Size</label>
                <select
                  value={petType}
                  onChange={e => {
                    const newType = e.target.value as PetType;
                    setPetType(newType);
                    if (newType === 'dog_large') setPetBreed('Golden Retriever');
                    else if (newType === 'dog_medium') setPetBreed('Border Collie');
                    else if (newType === 'dog_small') setPetBreed('French Bulldog');
                    else if (newType === 'cat') setPetBreed('Domestic Shorthair');
                  }}
                  className="w-full bg-zinc-950 border border-zinc-800 focus:border-rose-500 rounded-lg px-3 py-1.5 text-xs text-zinc-200"
                >
                  <option value="dog_large">Large Dog (50–85 lbs)</option>
                  <option value="dog_medium">Medium Dog (25–50 lbs)</option>
                  <option value="dog_small">Small Dog / Puppy (&lt;25 lbs)</option>
                  <option value="cat">Domestic Cat (8–15 lbs)</option>
                </select>
              </div>
            </div>

            <div>
              <label className="text-xs font-semibold text-zinc-300 block mb-1">Breed / Description (Optional)</label>
              <input
                type="text"
                value={petBreed}
                onChange={e => setPetBreed(e.target.value)}
                placeholder="e.g. Golden Retriever, Tabby Cat, Husky"
                className="w-full bg-zinc-950 border border-zinc-800 focus:border-rose-500 rounded-lg px-3 py-1.5 text-xs text-zinc-200"
              />
            </div>

            {/* Pet Environmental Impact Preview */}
            <div className="bg-zinc-950/80 border border-zinc-800 rounded-xl p-3.5 space-y-2">
              <span className="text-[10px] font-mono uppercase tracking-wider text-rose-400 font-bold block">
                Pet Atmospheric Telemetry
              </span>
              <div className="grid grid-cols-3 gap-2 text-center text-xs">
                <div className="bg-zinc-900/80 p-2 rounded-lg border border-zinc-800">
                  <span className="text-[10px] text-zinc-400 block">CO₂ Exhalation</span>
                  <span className="font-mono font-bold text-rose-300">
                    {petType === 'dog_large' ? '10' : petType === 'dog_medium' ? '6' : petType === 'dog_small' ? '3.5' : '2.2'} L / hour
                  </span>
                </div>
                <div className="bg-zinc-900/80 p-2 rounded-lg border border-zinc-800">
                  <span className="text-[10px] text-zinc-400 block">Body Warmth</span>
                  <span className="font-mono font-bold text-amber-300">
                    {petType === 'dog_large' ? '45W' : petType === 'dog_medium' ? '28W' : petType === 'dog_small' ? '18W' : '12W'}
                  </span>
                </div>
                <div className="bg-zinc-900/80 p-2 rounded-lg border border-zinc-800">
                  <span className="text-[10px] text-zinc-400 block">Respiration Vapor</span>
                  <span className="font-mono font-bold text-cyan-300">
                    {petType === 'dog_large' ? '0.6L' : petType === 'dog_medium' ? '0.4L' : petType === 'dog_small' ? '0.25L' : '0.18L'} / day
                  </span>
                </div>
              </div>
            </div>

            <div className="pt-3 flex justify-end gap-2">
              <button
                onClick={onClose}
                className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-300"
              >
                Cancel
              </button>
              <button
                onClick={handleCreatePet}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-bold text-white shadow-md shadow-rose-950/40"
              >
                Add Pet to Room
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
