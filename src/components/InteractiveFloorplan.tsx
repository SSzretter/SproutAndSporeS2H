import { describeShelfCount } from '../utils/shelves';
import React, { useState } from 'react';
import { 
  Box, 
  Sprout, 
  Flower2, 
  Sparkles, 
  Wind, 
  Sun, 
  Droplets, 
  Layers, 
  Maximize2,
  Check,
  Zap,
  Info,
  Trash2,
  User,
  Dog,
  Cat,
  Flame,
  DoorOpen,
  Columns3,
  ArrowUp,
  ArrowDown,
  Plus
} from 'lucide-react';
import { 
  Room, 
  Item, 
  PlantItem, 
  MushroomItem, 
  EquipmentItem, 
  PersonItem, 
  PetItem,
  HouseProperty,
  WallSide
} from '../types/sim';
import { ROLE_METADATA } from '../utils/npcWorker';
import { getCellCount, getSownPlants, hasCells, isRackedPlant } from '../utils/planters';
import { getHouseShellMetrics, HOUSE_STYLE_LABELS, BIOME_LABELS, getRoomFloorLevel, getFloorLevelLabel } from '../utils/houseGenerator';
import { addPlacedDoorToRoom, removeDoorFromRoom, resolveRoomDoorways, OUTSIDE_DOOR_ID } from '../utils/roomDoorways';

interface InteractiveFloorplanProps {
  room: Room;
  rooms?: Room[];
  activeRoomId?: string;
  houseProperty?: HouseProperty;
  selectedId: string | null;
  selectedType: 'room' | 'tent' | 'item' | null;
  onSelectRoom: () => void;
  onSelectTent: (tentId: string) => void;
  onSelectItem: (itemId: string, parentTentId?: string) => void;
  onSelectActiveRoom?: (roomId: string) => void;
  onUpdateRoom?: (room: Room) => void;
  onCreateFloorLevel?: (targetLevel: number) => void;
  onOpenAddRoom?: () => void;
  onDeleteTent?: (tentId: string) => void;
  onDeleteItem?: (itemId: string, parentTentId?: string | null) => void;
}

export const InteractiveFloorplan: React.FC<InteractiveFloorplanProps> = ({
  room,
  rooms = [],
  houseProperty,
  selectedId,
  selectedType,
  onSelectRoom,
  onSelectTent,
  onSelectItem,
  onSelectActiveRoom,
  onUpdateRoom,
  onCreateFloorLevel,
  onOpenAddRoom,
  onDeleteTent,
  onDeleteItem,
}) => {
  const [itemToDelete, setItemToDelete] = useState<{ id: string; name: string; kind: 'tent' | 'item'; parentTentId?: string | null } | null>(null);
  const [quickDoorWall, setQuickDoorWall] = useState<WallSide>('front');
  const [quickDoorTarget, setQuickDoorTarget] = useState<string>(OUTSIDE_DOOR_ID);

  const isRoomSelected = selectedType === 'room' && selectedId === room.id;
  const isOutdoor = room.environmentType === 'outdoor_garden';
  const isGreenhouse = room.environmentType === 'greenhouse';

  const renderPlantGraphic = (plant: PlantItem) => {
    const isReady = plant.stage === 'ready';
    const isFlowering = plant.stage === 'flowering' || plant.stage === 'ripening';

    return (
      <div className="relative flex flex-col items-center group/plant">
        {/* Pot */}
        <div className="relative">
          {plant.species === 'Hops' ? (
            <div className={`w-8 h-8 rounded-full flex items-center justify-center transition-transform group-hover/plant:scale-110 ${
              isReady 
                ? 'bg-amber-500/40 border-2 border-amber-400 text-amber-200 shadow-md shadow-amber-500/30' 
                : isFlowering
                  ? 'bg-emerald-800/60 border border-amber-400/80 text-amber-300'
                  : 'bg-emerald-950/70 border border-emerald-600/70 text-emerald-300'
            }`}>
              <span className="text-xs">🍺</span>
            </div>
          ) : plant.species === 'Cannabis' ? (
            <div className={`w-8 h-8 rounded-full flex items-center justify-center transition-transform group-hover/plant:scale-110 ${
              isReady 
                ? 'bg-amber-500/30 border-2 border-amber-400 text-amber-300 shadow-md shadow-amber-500/20' 
                : isFlowering
                  ? 'bg-emerald-500/30 border border-emerald-400 text-emerald-300'
                  : 'bg-emerald-950/60 border border-emerald-600/70 text-emerald-400'
            }`}>
              <Flower2 className={`w-4 h-4 ${isReady ? 'animate-bounce' : ''}`} />
            </div>
          ) : plant.species === 'Tomato' ? (
            <div className="w-8 h-8 rounded-full bg-rose-950/60 border border-rose-500/70 text-rose-400 flex items-center justify-center transition-transform group-hover/plant:scale-110">
              <span className="text-xs font-bold">🍅</span>
            </div>
          ) : (
            <div className="w-8 h-8 rounded-full bg-teal-950/60 border border-teal-500/70 text-teal-400 flex items-center justify-center transition-transform group-hover/plant:scale-110">
              <Sprout className="w-4 h-4" />
            </div>
          )}

          {/* Health indicator dot */}
          <span className={`absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full border border-zinc-900 ${
            plant.health > 80 ? 'bg-emerald-400' : plant.health > 50 ? 'bg-amber-400' : 'bg-rose-500'
          }`} />
        </div>
        <span className="text-[10px] font-medium text-zinc-300 truncate max-w-[64px] text-center mt-1">
          {plant.name.split(' ')[0]}
        </span>
      </div>
    );
  };

  const renderMushroomGraphic = (shroom: MushroomItem) => {
    return (
      <div className="relative flex flex-col items-center group/shroom">
        <div className="w-8 h-8 rounded-lg bg-amber-950/60 border border-amber-500/70 text-amber-300 flex items-center justify-center transition-transform group-hover/shroom:scale-110 shadow-sm">
          <span className="text-xs">🍄</span>
          {/* Moisture droplet dot */}
          <span className={`absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full border border-zinc-900 ${
            shroom.substrateMoisture > 70 ? 'bg-cyan-400' : 'bg-amber-400'
          }`} />
        </div>
        <span className="text-[10px] font-medium text-amber-200/90 truncate max-w-[64px] text-center mt-1">
          {shroom.species.split(' ')[0]}
        </span>
      </div>
    );
  };

  const renderPersonGraphic = (person: PersonItem) => {
    const roleMeta = ROLE_METADATA[person.role || 'resident'] || ROLE_METADATA.resident;
    const roleIcon = roleMeta.badge.split(' ')[0];
    const isWorking = person.role !== 'resident';
    // Off shift or on a break: elsewhere, so shown faded (and not breathing into this space)
    const away = !!person.dutyStatus && person.dutyStatus !== 'working';
    return (
      <div
        className={`relative flex flex-col items-center group/person ${away ? 'opacity-35 grayscale' : ''}`}
        title={`${person.name} (${roleMeta.title})\nStatus: ${person.currentAction || 'Idle'}${away ? '' : `\nCO₂: +${person.co2RateLitersPerHour} L/h | Heat: ${person.heatOutputWatts}W`}`}
      >
        <div 
          className="w-8 h-8 rounded-full border flex items-center justify-center transition-transform group-hover/person:scale-110 shadow-sm relative"
          style={{ 
            backgroundColor: `${person.shirtColor || roleMeta.shirtColor}33`, 
            borderColor: person.shirtColor || roleMeta.shirtColor 
          }}
        >
          <User className="w-4 h-4" style={{ color: person.shirtColor || '#c084fc' }} />
          <span className="absolute -top-1.5 -right-1.5 text-[11px]" title={roleMeta.title}>
            {roleIcon}
          </span>
          {isWorking && !away && (
            <span className="absolute -bottom-0.5 -left-0.5 w-2 h-2 rounded-full bg-emerald-400 border border-zinc-950" title="Active Worker" />
          )}
        </div>
        <span className="text-[10px] font-medium text-zinc-200 truncate max-w-[70px] text-center mt-1">
          {person.name.split(' ')[0]}
        </span>
      </div>
    );
  };

  const renderPetGraphic = (pet: PetItem) => {
    return (
      <div className="relative flex flex-col items-center group/pet">
        <div className="w-8 h-8 rounded-full bg-rose-950/70 border border-rose-500/80 text-rose-300 flex items-center justify-center transition-transform group-hover/pet:scale-110 shadow-sm">
          {pet.petType === 'cat' ? <Cat className="w-4 h-4 text-rose-300" /> : <Dog className="w-4 h-4 text-rose-300" />}
          <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-rose-400 border border-zinc-900" title={`+${pet.co2RateLitersPerHour} L/h CO₂`} />
        </div>
        <span className="text-[10px] font-medium text-rose-200 truncate max-w-[64px] text-center mt-1">
          {pet.name.split(' ')[0]}
        </span>
      </div>
    );
  };

  const getEquipmentIcon = (type: string) => {
    switch (type) {
      case 'grow_light': return <Sun className="w-3.5 h-3.5 text-yellow-400" />;
      case 'humidifier':
      case 'dehumidifier': return <Droplets className="w-3.5 h-3.5 text-cyan-400" />;
      case 'nutrient_reservoir': return <Droplets className="w-3.5 h-3.5 text-sky-400" />;
      case 'heater': return <Flame className="w-3.5 h-3.5 text-amber-400" />;
      case 'exhaust_fan':
      case 'oscillating_fan': return <Wind className="w-3.5 h-3.5 text-teal-400" />;
      case 'seed_tray':
      case 'raised_bed':
      case 'plant_pot': return <Sprout className="w-3.5 h-3.5 text-lime-400" />;
      case 'storage_shelf': return <Layers className="w-3.5 h-3.5 text-emerald-400" />;
      default: return <Zap className="w-3.5 h-3.5 text-emerald-400" />;
    }
  };

  return (
    <div className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-4 shadow-sm space-y-3">
      {/* Visual Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Layers className="w-4 h-4 text-emerald-400" />
          <h3 className="text-sm font-bold text-zinc-100">
            Interactive Floorplan &amp; Spatial View
          </h3>
          <span className="text-[11px] text-zinc-400 hidden sm:inline">
            (Click room, tents, or individual items to inspect; click trash icon to remove)
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {rooms && rooms.length > 1 && (
            <select
              value={room.id}
              onChange={e => onSelectActiveRoom?.(e.target.value)}
              className="bg-zinc-950 border border-zinc-750 text-xs text-emerald-400 font-semibold rounded-lg px-2.5 py-1 focus:outline-none focus:border-emerald-500"
              title="Switch Active Room"
            >
              {rooms.map(r => (
                <option key={r.id} value={r.id}>
                  {r.name} · {getFloorLevelLabel(getRoomFloorLevel(r))} ({r.dimensions.length}′×{r.dimensions.width}′)
                </option>
              ))}
            </select>
          )}

          {onCreateFloorLevel && (
            <>
              <button
                type="button"
                onClick={() => onCreateFloorLevel(getRoomFloorLevel(room) - 1)}
                className="px-2.5 py-1 rounded-lg text-xs font-medium border border-zinc-700 bg-zinc-800 text-zinc-200 hover:bg-zinc-750 transition-colors"
                title="Switch to or build one floor level down"
              >
                {getRoomFloorLevel(room) === 0 ? '+ Basement' : `Level ${getRoomFloorLevel(room) - 1}`}
              </button>
              <button
                type="button"
                onClick={() => onCreateFloorLevel(getRoomFloorLevel(room) + 1)}
                className="px-2.5 py-1 rounded-lg text-xs font-medium border border-zinc-700 bg-zinc-800 text-zinc-200 hover:bg-zinc-750 transition-colors"
                title="Switch to or build one floor level up"
              >
                + Level Up
              </button>
            </>
          )}

          {onOpenAddRoom && (
            <button
              onClick={onOpenAddRoom}
              className="px-2.5 py-1 rounded-lg text-xs font-medium border border-zinc-700 bg-zinc-800 text-emerald-400 hover:bg-zinc-750 transition-colors"
              title="Add New Room"
            >
              + Room
            </button>
          )}

          <button
            onClick={onSelectRoom}
            className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap ${
              isRoomSelected
                ? 'bg-emerald-600 text-white border-emerald-500 shadow-sm'
                : 'bg-zinc-800 border-zinc-700 text-zinc-300 hover:text-white'
            }`}
          >
            Select Room Floor
          </button>
        </div>
      </div>

      {/* Auto-Generated House Shell Envelope Strip */}
      {houseProperty && (() => {
        const metrics = getHouseShellMetrics(houseProperty);
        const pct = Math.min(100, Math.round((metrics.partitionedSqFt / Math.max(1, metrics.totalShellSqFt)) * 100));
        return (
          <div className="bg-zinc-950/90 border border-zinc-800 rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="font-semibold text-zinc-100">{houseProperty.name}</span>
              <span className="text-zinc-500">·</span>
              <span className="text-zinc-300">{HOUSE_STYLE_LABELS[houseProperty.shell.style]}</span>
              <span className="text-zinc-500">·</span>
              <span className="font-mono text-zinc-400 tabular-nums">
                {houseProperty.shell.footprintLengthFt}′ × {houseProperty.shell.footprintWidthFt}′ Shell ({houseProperty.shell.stories} {houseProperty.shell.stories === 1 ? 'Story' : 'Stories'})
              </span>
              <span className="text-zinc-500">·</span>
              <span className="text-sky-300">{BIOME_LABELS[houseProperty.shell.biome]} Outside</span>
            </div>
            <div className="flex items-center gap-3">
              <div className="w-28 h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                <div className="h-full bg-emerald-500" style={{ width: `${pct}%` }} />
              </div>
              <span className="font-mono text-[11px] text-emerald-400 tabular-nums whitespace-nowrap">
                {metrics.partitionedSqFt.toLocaleString()} / {metrics.totalShellSqFt.toLocaleString()} sq ft partitioned
              </span>
            </div>
          </div>
        );
      })()}

      {/* Main Floorplan Container */}
      <div 
        onClick={(e) => {
          // If clicked directly on the room background
          if (e.target === e.currentTarget) {
            onSelectRoom();
          }
        }}
        className={`w-full min-h-[380px] rounded-2xl p-5 border-2 transition-all relative overflow-hidden flex flex-col justify-between ${
          isOutdoor
            ? 'bg-gradient-to-b from-emerald-950/40 via-zinc-950/90 to-amber-950/30'
            : isGreenhouse
              ? 'bg-gradient-to-b from-teal-950/30 via-zinc-950/90 to-emerald-950/20'
              : 'bg-zinc-950/90'
        } ${
          isRoomSelected 
            ? 'border-emerald-500 ring-2 ring-emerald-500/20' 
            : isOutdoor
              ? 'border-emerald-800/60 hover:border-emerald-700'
              : 'border-zinc-800 hover:border-zinc-750'
        }`}
        style={{
          backgroundImage: isOutdoor
            ? 'radial-gradient(circle at 1px 1px, rgba(52, 211, 153, 0.08) 1px, transparent 0)'
            : 'radial-gradient(circle at 1px 1px, rgba(255, 255, 255, 0.04) 1px, transparent 0)',
          backgroundSize: '24px 24px'
        }}
      >
        {/* Room Header Label inside canvas */}
        <div className="flex items-center justify-between pointer-events-none mb-3">
          <div className="flex items-center gap-2 bg-zinc-900/90 border border-zinc-800 rounded-lg px-2.5 py-1 pointer-events-auto">
            <span className={`w-2 h-2 rounded-full ${isOutdoor ? 'bg-amber-400' : 'bg-emerald-400'}`} />
            <span className="text-xs font-semibold text-zinc-200">
              {room.name} {isOutdoor ? '(☀️ Outdoor Garden)' : isGreenhouse ? '(🌿 Greenhouse Polytunnel)' : `(${getFloorLevelLabel(getRoomFloorLevel(room))})`}
            </span>
            <span className="text-[11px] font-mono text-zinc-400">
              {room.dimensions.length}′ × {room.dimensions.width}′ ({Math.round(room.dimensions.length * room.dimensions.width * room.dimensions.height)} cu ft)
            </span>
          </div>

          <div className="flex items-center gap-2 bg-zinc-900/90 border border-zinc-800 rounded-lg px-2.5 py-1 text-[11px] text-zinc-400 pointer-events-auto">
            <span>{isOutdoor ? 'Ambient: ' : 'Temp: '}<strong className="text-zinc-200">{room.climate.tempF.toFixed(1)}°F</strong></span>
            <span className="text-zinc-600">·</span>
            <span>RH: <strong className="text-zinc-200">{room.climate.rh.toFixed(1)}%</strong></span>
            <span className="text-zinc-600">·</span>
            <span>{isOutdoor ? 'Sunlight: ' : 'Light: '}<strong className="text-amber-400 font-mono">{room.climate.lightPPFD || 0} μmol</strong></span>
          </div>
        </div>

        {/* Tents Layout Area */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5 z-10 my-auto">
          {room.tents.map(tent => {
            const isTentSelected = selectedType === 'tent' && selectedId === tent.id;
            const hasLightsOn = (tent.climate?.lightPPFD ?? 0) > 20 || tent.items.some(
              i => i.category === 'equipment' && i.type === 'grow_light' && i.powerOn && (i.effectiveSetting ?? (i.schedule?.enabled === false && i.schedule?.disabledState !== 'on' ? 0 : 100)) > 0
            );
            const isShroomTent = tent.items.some(i => i.category === 'mushroom');

            // Plants in rack trays show as the rack's sown count, not one by one
            const plants = tent.items.filter(i => i.category === 'plant' && !i.rackSlot) as PlantItem[];
            const shrooms = tent.items.filter(i => i.category === 'mushroom') as MushroomItem[];
            const people = tent.items.filter(i => i.category === 'person') as PersonItem[];
            const pets = tent.items.filter(i => i.category === 'pet') as PetItem[];
            const equipment = tent.items.filter(i => i.category === 'equipment') as EquipmentItem[];

            return (
              <div
                key={tent.id}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectTent(tent.id);
                }}
                className={`relative rounded-xl border-2 p-4 transition-all cursor-pointer overflow-hidden ${
                  isTentSelected
                    ? 'border-emerald-400 bg-zinc-900/95 shadow-xl shadow-emerald-950/40'
                    : 'border-zinc-700/80 bg-zinc-900/70 hover:border-zinc-500 hover:bg-zinc-900/90'
                }`}
              >
                {/* Simulated Light Glow Effect */}
                {hasLightsOn && (
                  <div className={`absolute inset-0 pointer-events-none transition-opacity ${
                    isShroomTent 
                      ? 'bg-radial-gradient from-blue-400/10 via-teal-500/5 to-transparent' 
                      : 'bg-radial-gradient from-amber-400/15 via-yellow-500/5 to-transparent'
                  }`} />
                )}

                {/* Tent Frame & Status */}
                <div className="flex items-center justify-between mb-3 relative z-10">
                  <div className="flex items-center gap-2">
                    <div className={`p-1.5 rounded-lg border ${
                      isTentSelected 
                        ? 'bg-emerald-500/20 border-emerald-400 text-emerald-400' 
                        : 'bg-zinc-800 border-zinc-700 text-zinc-300'
                    }`}>
                      <Box className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="text-xs font-bold text-zinc-100 flex items-center gap-1.5">
                        {tent.name}
                        {hasLightsOn && (
                          <span className="w-1.5 h-1.5 rounded-full bg-yellow-400" title="Grow lights active" />
                        )}
                      </h4>
                      <span className="text-[10px] font-mono text-zinc-400">
                        {tent.dimensions.length}′ × {tent.dimensions.width}′ × {tent.dimensions.height}′
                        {tent.position && (
                          <span className="text-zinc-500 ml-1 font-mono">· ({tent.position.x}′, {tent.position.y}′, {tent.position.z}′)</span>
                        )}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span className={`text-[10px] font-medium px-2 py-0.5 rounded-full border ${
                      isTentSelected
                        ? 'bg-emerald-950 text-emerald-300 border-emerald-600'
                        : 'bg-zinc-800/80 text-zinc-400 border-zinc-700'
                    }`}>
                      {isTentSelected ? 'Selected' : 'Click to Inspect'}
                    </span>
                    {onDeleteTent && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setItemToDelete({ id: tent.id, name: tent.name, kind: 'tent' });
                        }}
                        className="p-1 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-950/60 transition-colors"
                        title={`Remove ${tent.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Inside Canopy / Tubs / Occupants Visualization */}
                <div className="bg-zinc-950/80 border border-zinc-800/90 rounded-lg p-3 relative z-10 min-h-[110px] flex flex-col justify-between">
                  <div className="flex flex-wrap items-center justify-around gap-2">
                    {/* Plants in Tent */}
                    {plants.map(plant => {
                      const isItemSelected = selectedType === 'item' && selectedId === plant.id;
                      return (
                        <div
                          key={plant.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectItem(plant.id, tent.id);
                          }}
                          className={`cursor-pointer p-1.5 rounded-xl border transition-all ${
                            isItemSelected
                              ? 'bg-emerald-950/70 border-emerald-400 ring-2 ring-emerald-500/30'
                              : 'border-transparent hover:border-zinc-700 hover:bg-zinc-900'
                          }`}
                        >
                          {renderPlantGraphic(plant)}
                        </div>
                      );
                    })}

                    {/* Mushrooms in Tent */}
                    {shrooms.map(shroom => {
                      const isItemSelected = selectedType === 'item' && selectedId === shroom.id;
                      return (
                        <div
                          key={shroom.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectItem(shroom.id, tent.id);
                          }}
                          className={`cursor-pointer p-1.5 rounded-xl border transition-all ${
                            isItemSelected
                              ? 'bg-amber-950/70 border-amber-400 ring-2 ring-amber-500/30'
                              : 'border-transparent hover:border-zinc-700 hover:bg-zinc-900'
                          }`}
                        >
                          {renderMushroomGraphic(shroom)}
                        </div>
                      );
                    })}

                    {/* People inside Tent */}
                    {people.map(person => {
                      const isItemSelected = selectedType === 'item' && selectedId === person.id;
                      return (
                        <div
                          key={person.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectItem(person.id, tent.id);
                          }}
                          className={`cursor-pointer p-1.5 rounded-xl border transition-all ${
                            isItemSelected
                              ? 'bg-violet-950/70 border-violet-400 ring-2 ring-violet-500/30'
                              : 'border-transparent hover:border-zinc-700 hover:bg-zinc-900'
                          }`}
                        >
                          {renderPersonGraphic(person)}
                        </div>
                      );
                    })}

                    {/* Pets inside Tent */}
                    {pets.map(pet => {
                      const isItemSelected = selectedType === 'item' && selectedId === pet.id;
                      return (
                        <div
                          key={pet.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectItem(pet.id, tent.id);
                          }}
                          className={`cursor-pointer p-1.5 rounded-xl border transition-all ${
                            isItemSelected
                              ? 'bg-rose-950/70 border-rose-400 ring-2 ring-rose-500/30'
                              : 'border-transparent hover:border-zinc-700 hover:bg-zinc-900'
                          }`}
                        >
                          {renderPetGraphic(pet)}
                        </div>
                      );
                    })}

                    {plants.length === 0 && shrooms.length === 0 && people.length === 0 && pets.length === 0 && !tent.items.some(isRackedPlant) && (
                      <div className="text-xs text-zinc-400 py-4 flex items-center gap-1.5">
                        <Info className="w-3.5 h-3.5" />
                        <span>Empty tent interior. Add plants, mushroom tubs, or equipment.</span>
                      </div>
                    )}
                  </div>

                  {/* Microclimate status bar inside tent visual */}
                  <div className="mt-2 pt-2 border-t border-zinc-800/80 flex items-center justify-between text-[11px] text-zinc-400">
                    <span className="font-mono text-zinc-300">
                      {tent.climate.tempF.toFixed(1)}°F · {tent.climate.rh}% RH
                    </span>
                    <span className="font-mono text-emerald-400">
                      CO₂ {tent.climate.co2Ppm || 420} PPM · VPD {tent.climate.vpdKpa.toFixed(2)} kPa
                    </span>
                  </div>
                </div>

                {/* Equipment Strip */}
                <div className="mt-2.5 flex items-center justify-between text-[11px] text-zinc-400">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {equipment.map(eq => {
                      const isItemSelected = selectedType === 'item' && selectedId === eq.id;
                      return (
                        <button
                          key={eq.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectItem(eq.id, tent.id);
                          }}
                          className={`px-1.5 py-0.5 rounded text-[10px] font-medium border flex items-center gap-1 transition-colors ${
                            isItemSelected
                              ? 'bg-emerald-950 border-emerald-500 text-emerald-300'
                              : eq.powerOn
                                ? 'bg-zinc-800 border-zinc-700 text-zinc-200'
                                : 'bg-zinc-900 border-zinc-850 text-zinc-400'
                          }`}
                          title={(hasCells(eq) as boolean)
                            ? `${eq.name} (${getSownPlants(eq, tent.items).length}/${getCellCount(eq)} sown)`
                            : `${eq.name} (${eq.powerOn ? 'ON' : 'OFF'})`}
                        >
                          {getEquipmentIcon(eq.type)}
                          <span>{eq.name.split(' ')[0]}</span>
                          {hasCells(eq) && <span className="font-mono text-emerald-400">{getSownPlants(eq, tent.items).length}/{getCellCount(eq)}</span>}
                        </button>
                      );
                    })}
                  </div>
                  <span className="text-[10px] text-zinc-400 shrink-0 ml-2">
                    Fan: {tent.exhaustFanSpeed}%
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        {/* Free-standing Room Items & Biological Occupants Floor Strip */}
        <div className="mt-4 pt-3 border-t border-zinc-800/80 space-y-2 z-10">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-zinc-300 flex items-center gap-1.5">
              <span>Room Floor Items &amp; Occupants ({room.items.filter(i => !isRackedPlant(i)).length}):</span>
            </span>
            <span className="text-[11px] text-zinc-400 font-mono">
              Total footprint: {room.dimensions.length * room.dimensions.width} sq ft
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {room.items.filter(i => !isRackedPlant(i)).map(item => {
              const isItemSelected = selectedType === 'item' && selectedId === item.id;
              const isPerson = item.category === 'person';
              const isPet = item.category === 'pet';

              let badgeBg = 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-700';
              let icon = <Zap className="w-3.5 h-3.5 text-teal-400" />;
              let subtitle = '';

              if (isPerson) {
                const p = item as PersonItem;
                badgeBg = 'bg-violet-950/60 border-violet-850 text-violet-200 hover:border-violet-600';
                icon = <User className="w-3.5 h-3.5 text-violet-400" />;
                subtitle = `+${p.co2RateLitersPerHour}L/h CO₂`;
              } else if (isPet) {
                const pet = item as PetItem;
                badgeBg = 'bg-rose-950/60 border-rose-850 text-rose-200 hover:border-rose-600';
                icon = pet.petType === 'cat' ? <Cat className="w-3.5 h-3.5 text-rose-400" /> : <Dog className="w-3.5 h-3.5 text-rose-400" />;
                subtitle = `+${pet.co2RateLitersPerHour}L/h CO₂`;
              } else if (item.category === 'equipment') {
                const eq = item as EquipmentItem;
                icon = getEquipmentIcon(eq.type);
                subtitle = eq.type === 'plant_pot' ? 'empty' : (hasCells(eq) as boolean)
                  ? `${getSownPlants(eq, room.items).length}/${getCellCount(eq)} sown`
                  : eq.type === 'storage_shelf' ? describeShelfCount(eq)
                  : eq.powerOn ? `${eq.powerWatts}W` : 'Standby';
              }

              return (
                <div
                  key={item.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectItem(item.id);
                  }}
                  className={`group/rItem cursor-pointer px-2.5 py-1.5 rounded-lg text-xs font-medium border flex items-center gap-2 transition-all ${badgeBg} ${
                    isItemSelected ? 'ring-2 ring-emerald-500 border-emerald-400' : ''
                  }`}
                >
                  {icon}
                  <div className="flex flex-col">
                    <span className="font-semibold text-zinc-200">{item.name}</span>
                    {subtitle && <span className="text-[9px] text-zinc-400 font-mono">{subtitle}</span>}
                  </div>
                  {onDeleteItem && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setItemToDelete({ id: item.id, name: item.name, kind: 'item', parentTentId: null });
                      }}
                      className="opacity-0 group-hover/rItem:opacity-100 p-1 rounded hover:bg-rose-950 hover:text-rose-400 text-zinc-500 transition-opacity ml-1"
                      title={`Remove ${item.name}`}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              );
            })}

            {room.items.length === 0 && (
              <span className="text-xs text-zinc-500 italic">
                No freestanding equipment or occupants placed on the room floor.
              </span>
            )}
          </div>
        </div>

        {/* Architectural Doors, Interior Walls & Stairs Strip */}
        {onUpdateRoom && (() => {
          const doors = resolveRoomDoorways(room, rooms);
          const walls = room.interiorWalls || [];
          const stairs = room.stairs || [];
          const L = room.dimensions.length;
          const W = room.dimensions.width;
          return (
            <div className="mt-3 pt-3 border-t border-zinc-800/80 space-y-2.5 z-10">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-zinc-300">
                  Doors ({doors.length}) · Interior Walls ({walls.length}) · Stairs ({stairs.length})
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <select
                    value={quickDoorWall}
                    onChange={e => setQuickDoorWall(e.target.value as WallSide)}
                    className="bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-[11px] text-zinc-200"
                  >
                    <option value="front">Front (South)</option>
                    <option value="back">Back (North)</option>
                    <option value="left">Left (West)</option>
                    <option value="right">Right (East)</option>
                  </select>
                  <select
                    value={quickDoorTarget}
                    onChange={e => setQuickDoorTarget(e.target.value)}
                    className="bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-[11px] text-emerald-300"
                  >
                    <option value={OUTSIDE_DOOR_ID}>→ Outside</option>
                    {rooms.filter(r => r.id !== room.id).map(r => (
                      <option key={r.id} value={r.id}>→ {r.name}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      const target = quickDoorTarget !== OUTSIDE_DOOR_ID ? rooms.find(r => r.id === quickDoorTarget) : null;
                      onUpdateRoom(addPlacedDoorToRoom(room, {
                        wall: quickDoorWall,
                        targetType: target ? 'room' : 'outside',
                        targetRoomId: target?.id,
                        label: target?.name
                      }));
                    }}
                    className="flex items-center gap-1 px-2 py-1 rounded bg-emerald-950/60 hover:bg-emerald-900 text-emerald-300 border border-emerald-700/60 text-[11px] font-semibold"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Door</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const nextWall = {
                        id: `wall-${Date.now()}`,
                        x1: Math.round(L * 0.5),
                        y1: 2,
                        x2: Math.round(L * 0.5),
                        y2: Math.max(4, Math.round(W - 2)),
                        hasDoorway: true
                      };
                      onUpdateRoom({ ...room, interiorWalls: [...walls, nextWall] });
                    }}
                    className="flex items-center gap-1 px-2 py-1 rounded bg-zinc-850 hover:bg-zinc-800 text-sky-300 border border-zinc-700 text-[11px] font-semibold"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Divider Wall</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onUpdateRoom({
                        ...room,
                        stairs: [
                          ...stairs,
                          { id: `stair-${Date.now()}`, x: Math.max(4, Math.min(L - 4, L * 0.25)), y: Math.max(4, Math.min(W - 4, W * 0.5)), direction: 'up', orientation: 'north' }
                        ]
                      });
                    }}
                    className="flex items-center gap-1 px-2 py-1 rounded bg-zinc-850 hover:bg-zinc-800 text-amber-300 border border-zinc-700 text-[11px] font-semibold"
                  >
                    <ArrowUp className="w-3 h-3" />
                    <span>Stairs Up</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onUpdateRoom({
                        ...room,
                        stairs: [
                          ...stairs,
                          { id: `stair-${Date.now()}`, x: Math.max(4, Math.min(L - 4, L * 0.75)), y: Math.max(4, Math.min(W - 4, W * 0.5)), direction: 'down', orientation: 'north' }
                        ]
                      });
                    }}
                    className="flex items-center gap-1 px-2 py-1 rounded bg-zinc-850 hover:bg-zinc-800 text-amber-300 border border-zinc-700 text-[11px] font-semibold"
                  >
                    <ArrowDown className="w-3 h-3" />
                    <span>Stairs Down</span>
                  </button>
                </div>
              </div>

              {(doors.length > 0 || walls.length > 0 || stairs.length > 0) && (
                <div className="flex flex-wrap gap-2">
                  {doors.map(door => (
                    <div key={door.id || `${door.side}-${door.roomId}`} className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-zinc-900 border border-zinc-800 text-[11px] text-zinc-200">
                      <DoorOpen className="w-3.5 h-3.5 text-emerald-400" />
                      <span>{door.label} ({door.side})</span>
                      <button
                        type="button"
                        onClick={() => onUpdateRoom(removeDoorFromRoom(room, door.id || '', door.side))}
                        className="text-zinc-500 hover:text-rose-400 ml-1"
                        title="Remove door"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                  {walls.map((w, idx) => (
                    <div key={w.id} className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-zinc-900 border border-zinc-800 text-[11px] text-zinc-200">
                      <Columns3 className="w-3.5 h-3.5 text-sky-400" />
                      <span>Wall #{idx + 1} ({Math.hypot(w.x2 - w.x1, w.y2 - w.y1).toFixed(1)}′)</span>
                      <button
                        type="button"
                        onClick={() => onUpdateRoom({ ...room, interiorWalls: walls.filter(it => it.id !== w.id) })}
                        className="text-zinc-500 hover:text-rose-400 ml-1"
                        title="Remove wall"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                  {stairs.map(s => (
                    <div key={s.id} className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-zinc-900 border border-zinc-800 text-[11px] text-zinc-200">
                      {s.direction === 'up' ? <ArrowUp className="w-3.5 h-3.5 text-amber-400" /> : <ArrowDown className="w-3.5 h-3.5 text-amber-400" />}
                      <span>Stairs {s.direction === 'up' ? 'Up' : 'Down'}</span>
                      <button
                        type="button"
                        onClick={() => onUpdateRoom({ ...room, stairs: stairs.filter(it => it.id !== s.id) })}
                        className="text-zinc-500 hover:text-rose-400 ml-1"
                        title="Remove staircase"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })()}
      </div>

      {/* Confirmation Modal for quick floorplan deletion */}
      {itemToDelete && (
        <div 
          className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center p-4"
          onClick={() => setItemToDelete(null)}
        >
          <div 
            className="bg-zinc-900 border border-zinc-800 rounded-2xl max-w-sm w-full p-5 shadow-2xl text-zinc-100 space-y-4"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center gap-2 text-rose-400">
              <Trash2 className="w-5 h-5" />
              <h4 className="text-sm font-bold text-zinc-100">
                Remove {itemToDelete.kind === 'tent' ? 'Tent' : 'Item'}?
              </h4>
            </div>
            <p className="text-xs text-zinc-300">
              Are you sure you want to remove <strong className="text-zinc-100">{itemToDelete.name}</strong> from the facility?
              {itemToDelete.kind === 'tent' && ' All contents inside this tent will also be removed.'}
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setItemToDelete(null)}
                className="px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-300 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  if (itemToDelete.kind === 'tent' && onDeleteTent) {
                    onDeleteTent(itemToDelete.id);
                  } else if (onDeleteItem) {
                    onDeleteItem(itemToDelete.id, itemToDelete.parentTentId);
                  }
                  setItemToDelete(null);
                }}
                className="px-4 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-bold text-white shadow-md shadow-rose-950/40 transition-colors"
              >
                Confirm Remove
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
