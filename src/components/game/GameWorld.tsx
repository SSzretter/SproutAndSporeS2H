import React, { useState, useEffect, useRef, useCallback } from 'react';
import { calculateVPD } from '../../utils/physics';
import { 
  SimulationState, 
  Room, 
  Tent, 
  Item, 
  PlantItem, 
  MushroomItem, 
  EquipmentItem,
  HarvestRecord,
  JournalEntry,
  JournalCategory,
  Position3D,
  InteriorWall,
  Staircase,
  StairOrientation,
  PropType
} from '../../types/sim';
import { GameScene, HoverTarget, FloatingText, Doorway, PlayerState, BuildPreview } from '../game3d/GameScene';
import { WallSide, PlayerPosition } from '../../types/sim';
import {
  OUTSIDE_DOOR_ID,
  resolveRoomDoorways,
  getDefaultOutsideDoorLabel,
  getDoorSpawnPoint,
  getOppositeWall,
  getWallDisplayName,
  getWallLengthFt,
  resolveOutsideDestination,
  getOutsideDoorSide,
  getDoorFloorCoords,
  clampDoorOffsetFt,
  addPlacedDoorToRoom,
  removeDoorFromRoom,
  updateDoorInRoom
} from '../../utils/roomDoorways';
import {
  findInteriorWallDoorSnap,
  partitionRoomByWalls,
  findZoneIndexAtPoint
} from '../../utils/roomZones';
import {
  PROP_CATALOG,
  PROP_LIST,
  createPropItem,
  generateDefaultIndoorFixtures,
  generateDefaultOutdoorPropsForRoom,
  isCeilingMountedProp,
  isWallMountedProp,
  snapPropToCeiling,
  snapPropToExteriorWall
} from '../../utils/outdoorProps';
import {
  getActiveProperty,
  getRoomFloorLevel,
  getFloorLevelLabel,
  createOutdoorYardForProperty,
  createFloorLevelRoom,
  connectStairs,
  removeStairs,
  generateHouseShell
} from '../../utils/houseGenerator';
import { itemWorldPosition, tentWorldOrigin, Vec3 } from '../game3d/coords';
import { soundEffects } from './AudioEffects';
import { TentInspectorModal } from './TentInspectorModal';
import { PlayerInventoryModal } from './PlayerInventoryModal';
import { ItemInspector } from '../ItemInspector';
import { broadcastSimulationState } from '../../utils/syncChannel';
import { getCropIssues } from '../../utils/cropIssues';
import { createRoomPlantLight } from '../../utils/plantLight';
import { isPlantHarvestable } from '../../utils/plantLifecycle';
import { carryShelfContents, hasShelves } from '../../utils/shelfPlacement';
import { isStorageShelf } from '../../utils/shelves';
import { PendingPlacement, syncRoomRacks } from '../../utils/spatial';
import { hasCells, isPlanter, isSeedTray, mistSeedTray } from '../../utils/planters';
import { getEmptyPot } from '../../utils/planting';
import { getEquipmentActivity } from '../../utils/equipmentStatus';
import { migrateEquipmentLinks, getReservoirLiters, getReservoirLevelL, isReservoirEmpty, refillReservoir, getBucketCapacityL, getBucketLevelL, isBucketFull, emptyBucket } from '../../utils/equipmentLinks';
import { 
  Volume2, 
  VolumeX, 
  ExternalLink, 
  Play, 
  Pause, 
  FastForward, 
  Layers, 
  Sparkles, 
  Droplets, 
  Scissors, 
  Plus, 
  Search, 
  ArrowLeft, 
  Package, 
  X,
  Box,
  Home,
  Gauge,
  Cloud,
  Globe,
  Hammer,
  DoorOpen,
  Columns3,
  ArrowUp,
  ArrowDown,
  RotateCw,
  Trash2,
  Pencil,
  Check
} from 'lucide-react';

// Cultivator speeds per 1/60 s: an easy walk (~4.3 ft/s), or a run (~13 ft/s) while Shift is held.
// Steps scale by the real time since the last one, so dropped timer ticks don't slow the walk.
const WALK_SPEED_FT_PER_TICK = 0.072;
const JOG_SPEED_FT_PER_TICK = 0.22; // ~13 ft/s: a proper run (about 9 mph)
const MOVE_TICK_MS = 1000 / 60;
// How far (ft, beyond a crop's footprint edge) the cultivator can reach with E / Space
const REACH_FT = 3;
// Doorways are 3ft wide openings centered on the left/right walls
const DOOR_HALF_WIDTH_FT = 1.5;
// A door click must land this close (ft) to a perimeter wall
const DOOR_WALL_SNAP_FT = 2.5;
// How far outside the building footprint the player can roam freely in the unified open world
const OPEN_WORLD_YARD_RADIUS_FT = 56;

/** Where the cultivator appears when entering a room: front-center of the floor. */
function getSpawnPoint(room: Room): { x: number; y: number; facing: number } {
  const x = room.dimensions.length / 2;
  const y = room.dimensions.width * 0.75;
  return { x, y, facing: Math.PI };
}

interface GameWorldProps {
  state: SimulationState;
  onUpdateState: (updater: (prev: SimulationState) => SimulationState) => void;
  onOpenAddItem: (tentId?: string, planterId?: string) => void;
  /** A tent or item picked in the Add dialog, waiting for a spot to be clicked. */
  pendingPlacement?: PendingPlacement | null;
  /** Adds it. `exact`: at its current position (it was clicked into place), else wherever there's room. */
  onPlacePending?: (placement: PendingPlacement, exact: boolean) => void;
  onCancelPending?: () => void;
  onOpenAddRoom: (sourceWall?: WallSide) => void;
  onOpenHarvestModal: () => void;
  onOpenCloudSimulations?: () => void;
  onOpenWorldMap?: () => void;
  onSelectProperty?: (propertyId: string) => void;
  onRenameProperty?: (propertyId: string, newName: string) => void;
  onSwitchToDashboard: () => void;
  onUpdateRoom?: (room: Room) => void;
  onUpdateTent?: (tent: Tent) => void;
  onUpdateItem?: (item: Item, parentTentId?: string | null) => void;
  onDeleteTent?: (tentId: string) => void;
  onDeleteItem?: (itemId: string, parentTentId?: string | null) => void;
  onRemoveItems?: (itemIds: string[], parentTentId?: string | null) => void;
  onDeleteRoom?: (roomId: string) => void;
  onHarvestPlant?: (plant: PlantItem, tentId?: string) => void;
  onHarvestMushroom?: (mushroom: MushroomItem, tentId?: string) => void;
  onLogJournalEntry?: (entry: { title: string; message: string; type: JournalEntry['type']; category?: JournalCategory }) => void;
}

type ToolType = 'inspect' | 'water' | 'harvest' | 'feed' | 'mist' | 'build';

export const GameWorld: React.FC<GameWorldProps> = ({
  state,
  onUpdateState,
  onOpenAddItem,
  pendingPlacement,
  onPlacePending,
  onCancelPending,
  onOpenAddRoom,
  onOpenHarvestModal,
  onOpenCloudSimulations,
  onOpenWorldMap,
  onSelectProperty,
  onRenameProperty,
  onSwitchToDashboard,
  onUpdateRoom,
  onUpdateTent,
  onUpdateItem,
  onDeleteTent,
  onDeleteItem,
  onRemoveItems,
  onDeleteRoom,
  onHarvestPlant,
  onHarvestMushroom,
  onLogJournalEntry
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const lastMouseRef = useRef({ x: 0, y: 0 });
  const lastDoorTravelTimeRef = useRef<number>(0);
  const lastAdjustActionTimeRef = useRef<number>(0);
  const cameraYawRef = useRef(0);

  // Sound state
  const [isMuted, setIsMuted] = useState(() => soundEffects.isMuted());

  // Controls help: shown for a few seconds on entry, then collapses to a chip. Hovering peeks at it;
  // clicking the chip or pressing [H] pins it open (remembered per browser).
  const [controlsIntro, setControlsIntro] = useState(true);
  const [controlsHover, setControlsHover] = useState(false);
  const [controlsPinned, setControlsPinned] = useState(() => {
    try {
      return localStorage.getItem('sprout_spore_controls_pinned') === 'true';
    } catch {
      return false;
    }
  });
  const toggleControlsPinned = () => {
    setControlsIntro(false);
    setControlsPinned(prev => {
      try {
        localStorage.setItem('sprout_spore_controls_pinned', String(!prev));
      } catch {
        // Not persisted; the toggle still works for this session
      }
      return !prev;
    });
  };
  useEffect(() => {
    const timer = setTimeout(() => setControlsIntro(false), 6000);
    return () => clearTimeout(timer);
  }, []);
  const controlsExpanded = controlsPinned || controlsHover || controlsIntro;

  // Live climate readouts over each tent (remembered per browser; storage may be unavailable)
  const [showTentStats, setShowTentStats] = useState(() => {
    try {
      return localStorage.getItem('sprout_spore_show_tent_stats') !== 'false';
    } catch {
      return true;
    }
  });
  const toggleTentStats = () => {
    setShowTentStats(prev => {
      try {
        localStorage.setItem('sprout_spore_show_tent_stats', String(!prev));
      } catch {
        // Not persisted; the toggle still works for this session
      }
      return !prev;
    });
  };
  const toggleMute = () => {
    const next = soundEffects.toggleMute();
    setIsMuted(next);
  };

  // Selected tool hotbar + Build Mode state
  const [activeTool, setActiveTool] = useState<ToolType>('inspect');
  const [buildSubTool, setBuildSubTool] = useState<'door' | 'wall' | 'stair_up' | 'stair_down' | 'prop' | 'remove'>('door');
  const [selectedPropType, setSelectedPropType] = useState<PropType>('fence_segment');
  const [propRotationDeg, setPropRotationDeg] = useState<number>(0);
  const [wallStart, setWallStart] = useState<{ x: number; y: number } | null>(null);
  const [stairOrientation, setStairOrientation] = useState<StairOrientation>('north');
  const [doorTargetRoomId, setDoorTargetRoomId] = useState<string>(OUTSIDE_DOOR_ID);
  const [hoverFloorPt, setHoverFloorPt] = useState<{ x: number; y: number } | null>(null);
  const [isRenamingHouse, setIsRenamingHouse] = useState(false);
  const [houseNameDraft, setHouseNameDraft] = useState('');
  // Track right-button down position so short right-click exits Build mode without blocking right-drag camera look
  const rightDownRef = useRef<{ x: number; y: number } | null>(null);

  // Player cultivator avatar state (world/room-floor feet; may sit outside building bounds in open world)
  const initialRoom = (state.rooms && state.rooms.find(r => r.id === (state.activeRoomId || state.room.id))) || state.room;
  const keysPressedRef = useRef<Record<string, boolean>>({});
  const moveStepRef = useRef<(() => void) | null>(null);
  const lastMoveAtRef = useRef(performance.now());
  const playerRef = useRef<PlayerState>((() => {
    const saved = state.playerPosition;
    const start = saved && saved.roomId === initialRoom.id
      ? {
          x: Math.min(Math.max(saved.x, -OPEN_WORLD_YARD_RADIUS_FT), initialRoom.dimensions.length + OPEN_WORLD_YARD_RADIUS_FT),
          y: Math.min(Math.max(saved.y, -OPEN_WORLD_YARD_RADIUS_FT), initialRoom.dimensions.width + OPEN_WORLD_YARD_RADIUS_FT),
          facing: saved.facing
        }
      : { ...getSpawnPoint(initialRoom), facing: 0 };
    return { x: start.x, y: start.y, facing: start.facing, isMoving: false, walkFrame: 0, stepTimer: 0 };
  })());
  // Room the avatar's coordinates belong to (changes together with playerRef on door travel)
  const playerRoomIdRef = useRef(initialRoom.id);
  // Last indoor room walked out of, so a garden's exterior door leads back to it
  const lastIndoorRoomIdRef = useRef<string | undefined>(undefined);

  // Persist the avatar's position into the sim state every few seconds when it has moved
  const onUpdateStateRef = useRef(onUpdateState);
  onUpdateStateRef.current = onUpdateState;
  useEffect(() => {
    let last = '';
    const persist = () => {
      const p = playerRef.current;
      const pos: PlayerPosition = {
        roomId: playerRoomIdRef.current,
        x: Math.round(p.x * 100) / 100,
        y: Math.round(p.y * 100) / 100,
        facing: Math.round(p.facing * 1000) / 1000
      };
      const key = `${pos.roomId}|${pos.x}|${pos.y}|${pos.facing}`;
      if (key === last) return;
      last = key;
      onUpdateStateRef.current(prev => ({ ...prev, playerPosition: pos }));
    };
    const interval = setInterval(persist, 2000);
    return () => {
      clearInterval(interval);
      persist();
    };
  }, []);

  // Currently inspected target in the In-Game Pro Inspector (Tent, Item, Door, or Room)
  const [inGameInspectorTarget, setInGameInspectorTarget] = useState<{
    type: 'tent' | 'item' | 'room' | 'door';
    id: string;
    parentTentId?: string | null;
    doorSide?: WallSide;
  } | null>(null);

  // Player Harvest Inventory Modal state
  const [isInventoryOpen, setIsInventoryOpen] = useState(false);

  // Tent, Item, and Room update & delete handlers for 3D game mode
  const handleUpdateTentFromGame = (updatedTent: Tent) => {
    if (onUpdateTent) {
      onUpdateTent(updatedTent);
    } else {
      onUpdateState(prev => {
        const activeRId = prev.activeRoomId || prev.room.id;
        const rooms = prev.rooms && prev.rooms.length > 0 ? prev.rooms : [prev.room];
        const nextRooms = rooms.map(rm => {
          if (!rm.tents.some(t => t.id === updatedTent.id)) return rm;
          return {
            ...rm,
            tents: rm.tents.map(t => t.id === updatedTent.id ? updatedTent : t)
          };
        });
        const nextActiveRoom = nextRooms.find(r => r.id === activeRId) || nextRooms[0];
        const nextState: SimulationState = {
          ...prev,
          rooms: nextRooms,
          room: nextActiveRoom
        };
        broadcastSimulationState(nextState);
        return nextState;
      });
    }
  };

  const handleDeleteTentFromGame = (tentId: string) => {
    if (onDeleteTent) {
      onDeleteTent(tentId);
    } else {
      onUpdateState(prev => {
        const activeRId = prev.activeRoomId || prev.room.id;
        const rooms = prev.rooms && prev.rooms.length > 0 ? prev.rooms : [prev.room];
        const nextRooms = rooms.map(rm => {
          if (!rm.tents.some(t => t.id === tentId)) return rm;
          // Unlink any hoses that fed the removed tent
          return migrateEquipmentLinks({
            ...rm,
            tents: rm.tents.filter(t => t.id !== tentId)
          });
        });
        const nextActiveRoom = nextRooms.find(r => r.id === activeRId) || nextRooms[0];
        const nextState: SimulationState = {
          ...prev,
          rooms: nextRooms,
          room: nextActiveRoom
        };
        broadcastSimulationState(nextState);
        return nextState;
      });
    }
    setInGameInspectorTarget(null);
  };

  const handleUpdateItemFromGame = (updatedItem: Item, parentTentId?: string | null) => {
    if (onUpdateItem) {
      onUpdateItem(updatedItem, parentTentId);
    } else {
      onUpdateState(prev => {
        const activeRId = prev.activeRoomId || prev.room.id;
        const rooms = prev.rooms && prev.rooms.length > 0 ? prev.rooms : [prev.room];
        const nextRooms = rooms.map(rm => {
          if (parentTentId) {
            if (!rm.tents.some(t => t.id === parentTentId)) return rm;
            return {
              ...rm,
              tents: rm.tents.map(t => {
                if (t.id === parentTentId) {
                  return {
                    ...t,
                    items: t.items.map(it => it.id === updatedItem.id ? updatedItem : it)
                  };
                }
                return t;
              })
            };
          } else {
            if (!rm.items.some(it => it.id === updatedItem.id)) return rm;
            return {
              ...rm,
              items: rm.items.map(it => it.id === updatedItem.id ? updatedItem : it)
            };
          }
        });
        const nextActiveRoom = nextRooms.find(r => r.id === activeRId) || nextRooms[0];
        const nextState: SimulationState = {
          ...prev,
          rooms: nextRooms,
          room: nextActiveRoom
        };
        broadcastSimulationState(nextState);
        return nextState;
      });
    }
  };

  const handleDeleteItemFromGame = (itemId: string, parentTentId?: string | null) => {
    if (onDeleteItem) {
      onDeleteItem(itemId, parentTentId);
    } else {
      onUpdateState(prev => {
        const next = removeCropFromSimulation(prev, itemId, parentTentId || undefined);
        broadcastSimulationState(next);
        return next;
      });
    }
    if (parentTentId) {
      setInGameInspectorTarget({ type: 'tent', id: parentTentId, parentTentId: null });
    } else {
      setInGameInspectorTarget(null);
    }
  };

  const handleUpdateRoomFromGame = (updatedRoom: Room) => {
    if (onUpdateRoom) {
      onUpdateRoom(updatedRoom);
    } else {
      onUpdateState(prev => {
        const rooms = prev.rooms && prev.rooms.length > 0 ? prev.rooms : [prev.room];
        const nextRooms = rooms.map(r => r.id === updatedRoom.id ? updatedRoom : r);
        const nextState: SimulationState = {
          ...prev,
          rooms: nextRooms,
          room: prev.activeRoomId === updatedRoom.id ? updatedRoom : prev.room
        };
        broadcastSimulationState(nextState);
        return nextState;
      });
    }
  };

  const handleDeleteRoomFromGame = (roomId: string) => {
    if (onDeleteRoom) {
      onDeleteRoom(roomId);
    }
    setInGameInspectorTarget(null);
  };

  // Hovered interactable object in the 3D world (the tooltip follows the mouse)
  const [hoverTarget, setHoverTarget] = useState<HoverTarget | null>(null);
  // Name of the object the camera is orbiting (F), or null while it follows the cultivator
  const [cameraFocusName, setCameraFocusName] = useState<string | null>(null);
  // Left-click selection: stays until something else (or empty floor) is clicked, or Esc.
  // The wheel raises / lowers items & tents and middle-drag slides them.
  const [selection, setSelection] = useState<
    | { kind: 'item'; id: string; tentId?: string }
    | { kind: 'tent'; id: string }
    | { kind: 'door'; id: string; side: WallSide }
    | null
  >(null);

  // Floating notifications / action popups (e.g. "+30% Hydrated", "Harvested 85g!"), anchored in room feet
  const [floatingTexts, setFloatingTexts] = useState<FloatingText[]>([]);

  const addFloatingText = (text: string, x: number, y: number, color = '#34d399') => {
    const id = `float-${Date.now()}-${Math.random()}`;
    setFloatingTexts(prev => [...prev, { id, text, x, y, color, createdAt: Date.now() }]);
  };

  // Active room & property references
  const currentRoom = (state.rooms && state.rooms.find(r => r.id === (state.activeRoomId || state.room.id))) || state.room;
  const allRooms = state.rooms && state.rooms.length > 0 ? state.rooms : [state.room];
  const activeProperty = getActiveProperty(state);
  const ownedProperties = state.properties || [];

  // Reset pending wall anchor or invalid door target when switching rooms / leaving build mode
  useEffect(() => {
    setWallStart(null);
    setHoverFloorPt(null);
  }, [currentRoom.id, activeTool, buildSubTool]);

  useEffect(() => {
    if (doorTargetRoomId !== OUTSIDE_DOOR_ID && !allRooms.some(r => r.id === doorTargetRoomId && r.id !== currentRoom.id)) {
      setDoorTargetRoomId(OUTSIDE_DOOR_ID);
    }
  }, [allRooms, currentRoom.id, doorTargetRoomId]);

  // One-time seeding: convert default-placed fences, posts, hose reel, watering can, trees, shrubs,
  // boulders, stumps, planters & sprinkler into real editable/deletable PropItems.
  useEffect(() => {
    if (currentRoom.outdoorPropsInitialized) return;
    const initialDoorways = resolveRoomDoorways(currentRoom, allRooms);
    const defaultProps = generateDefaultOutdoorPropsForRoom(currentRoom, initialDoorways, activeProperty?.shell);
    onUpdateState(prev => {
      const rooms = prev.rooms && prev.rooms.length > 0 ? prev.rooms : [prev.room];
      const target = rooms.find(r => r.id === currentRoom.id);
      if (!target || target.outdoorPropsInitialized) return prev;
      const existingIds = new Set(target.items.map(i => i.id));
      const toAdd = defaultProps.filter(p => !existingIds.has(p.id));
      const updatedRoom: Room = {
        ...target,
        outdoorPropsInitialized: true,
        items: [...target.items, ...toAdd]
      };
      const nextRooms = rooms.map(r => (r.id === currentRoom.id ? updatedRoom : r));
      const nextActive = nextRooms.find(r => r.id === (prev.activeRoomId || prev.room.id)) || nextRooms[0];
      return { ...prev, rooms: nextRooms, room: nextActive };
    });
  }, [currentRoom.id, currentRoom.outdoorPropsInitialized]);

  // Same for an indoor room's lights, breaker panel and basement windows. Once only: what the player removes stays gone.
  useEffect(() => {
    if (currentRoom.indoorFixturesInitialized || (currentRoom.environmentType && currentRoom.environmentType !== 'indoor')) return;
    const fixtures = generateDefaultIndoorFixtures(currentRoom, resolveRoomDoorways(currentRoom, allRooms));
    onUpdateState(prev => {
      const rooms = prev.rooms && prev.rooms.length > 0 ? prev.rooms : [prev.room];
      const target = rooms.find(r => r.id === currentRoom.id);
      if (!target || target.indoorFixturesInitialized) return prev;
      const existingIds = new Set(target.items.map(i => i.id));
      const updatedRoom: Room = {
        ...target,
        indoorFixturesInitialized: true,
        items: [...target.items, ...fixtures.filter(f => !existingIds.has(f.id))]
      };
      const nextRooms = rooms.map(r => (r.id === currentRoom.id ? updatedRoom : r));
      const nextActive = nextRooms.find(r => r.id === (prev.activeRoomId || prev.room.id)) || nextRooms[0];
      return { ...prev, rooms: nextRooms, room: nextActive };
    });
  }, [currentRoom.id, currentRoom.indoorFixturesInitialized, currentRoom.environmentType]);

  // If the active room changed outside door travel (e.g. switching owned houses on the World Map),
  // move the cultivator neatly inside the new room.
  useEffect(() => {
    if (playerRoomIdRef.current !== currentRoom.id) {
      const spawn = getSpawnPoint(currentRoom);
      playerRef.current.x = spawn.x;
      playerRef.current.y = spawn.y;
      playerRef.current.facing = spawn.facing;
      playerRef.current.isMoving = false;
      playerRoomIdRef.current = currentRoom.id;
      setSelection(null);
      setHoverTarget(null);
    }
  }, [currentRoom]);

  // Immediate notification when a new item is added to any tent or room
  const prevItemsTotalRef = useRef<number>(-1);
  useEffect(() => {
    const totalItems = currentRoom.items.length + currentRoom.tents.reduce((sum, t) => sum + t.items.length, 0);
    if (prevItemsTotalRef.current !== -1 && totalItems > prevItemsTotalRef.current) {
      soundEffects.playClick();
      addFloatingText('✨ New Item Added to Facility!', playerRef.current.x, playerRef.current.y, '#34d399');
    }
    prevItemsTotalRef.current = totalItems;
  }, [currentRoom]);

  // Travel to room helper
  /** `enterAtWall` overrides where the cultivator appears (default: the wall opposite `fromWall`). */
  const handleTravelToRoom = (roomId: string, fromWall?: WallSide, enterAtWall?: WallSide | null) => {
    soundEffects.playDoor();
    // Remember the indoor room the cultivator stepped out of, so the garden's exterior door leads back to it
    const target = allRooms.find(r => r.id === roomId);
    const isOutdoor = (r?: Room) => r?.environmentType === 'outdoor_garden' || r?.environmentType === 'greenhouse';
    if (target && isOutdoor(target) && !isOutdoor(currentRoom)) lastIndoorRoomIdRef.current = currentRoom.id;
    onUpdateState(prev => {
      const targetRoom = (prev.rooms && prev.rooms.find(r => r.id === roomId)) || prev.room;
      const nextState: SimulationState = {
        ...prev,
        activeRoomId: roomId,
        room: targetRoom,
        journal: [
          ...prev.journal,
          {
            id: `j-${Date.now()}`,
            time: prev.simTime,
            type: 'action',
            category: 'general',
            title: 'Cultivator Traveled Rooms',
            message: `Walked through facility door into ${targetRoom.name}.`
          }
        ]
      };
      broadcastSimulationState(nextState);
      return nextState;
    });
    // Enter the new room at its corresponding return door threshold
    const targetRoom = allRooms.find(r => r.id === roomId);
    if (targetRoom) {
      const spawn = enterAtWall
        ? getDoorSpawnPoint(targetRoom, enterAtWall)
        : fromWall
          ? getDoorSpawnPoint(targetRoom, getOppositeWall(fromWall))
          : getSpawnPoint(targetRoom);
      playerRef.current.x = spawn.x;
      playerRef.current.y = spawn.y;
      playerRef.current.facing = spawn.facing;
      playerRoomIdRef.current = targetRoom.id;
      lastDoorTravelTimeRef.current = Date.now();
    }
  };

  // Placing a new tent or item with the mouse: Q turns a tent, shelf, tray or bed, Esc or right-click cancels
  const [tentTurned, setTentTurned] = useState(false);
  const [placeOnFloor, setPlaceOnFloor] = useState(false); // F: past the shelves, onto the floor or tent bottom
  const canTurn = (item: Item) => isStorageShelf(item) || hasCells(item);
  const placing: PendingPlacement | null = !pendingPlacement ? null
    : pendingPlacement.kind === 'tent' && tentTurned ? {
        kind: 'tent',
        tent: {
          ...pendingPlacement.tent,
          dimensions: { ...pendingPlacement.tent.dimensions, length: pendingPlacement.tent.dimensions.width, width: pendingPlacement.tent.dimensions.length }
        }
      }
    : pendingPlacement.kind === 'item' && tentTurned && canTurn(pendingPlacement.item) ? {
        ...pendingPlacement,
        item: {
          ...pendingPlacement.item,
          dimensions: { ...pendingPlacement.item.dimensions, length: pendingPlacement.item.dimensions.width, width: pendingPlacement.item.dimensions.length }
        }
      }
    : pendingPlacement;
  const placingSubject = !placing ? null : placing.kind === 'tent' ? placing.tent : placing.item;
  const placingHost = placing?.kind === 'item' && placing.tentId ? currentRoom.tents.find(t => t.id === placing.tentId) : undefined;
  const placingNearShelves = !!placing && !(placing.kind === 'item' && isStorageShelf(placing.item)) && hasShelves(currentRoom, placingHost);
  const placingId = placingSubject?.id;
  const cancelPendingRef = useRef(onCancelPending);
  cancelPendingRef.current = onCancelPending;
  useEffect(() => {
    if (!placingId) return;
    setTentTurned(false);
    setPlaceOnFloor(false);
    setHoverTarget(null);
    setSelection(null);
    // Capture phase: these keys mean something else in the main key handler
    const onKey = (e: KeyboardEvent) => {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement).tagName)) return;
      if (e.key === 'Escape') cancelPendingRef.current?.();
      else if (e.key.toLowerCase() === 'q') setTentTurned(prev => !prev);
      else if (e.key.toLowerCase() === 'f') setPlaceOnFloor(prev => !prev);
      else return;
      e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [placingId]);

  // Walking away from (or deleting) the tent an item was meant for ends the placement
  const placingHostMissing = placing?.kind === 'item' && !!placing.tentId && !placingHost;
  useEffect(() => {
    if (placingHostMissing) cancelPendingRef.current?.();
  }, [placingHostMissing]);

  const handlePlace = (pos: Position3D, issue: string | null) => {
    if (!placing) return;
    if (issue) {
      const [ox, , oz] = placingHost ? tentWorldOrigin(placingHost, currentRoom) : [0, 0, 0];
      const half = placing.kind === 'tent' ? placing.tent.dimensions : { length: 0, width: 0 };
      addFloatingText(`🚫 ${issue}`, ox + pos.x + half.length / 2, oz + pos.y + half.width / 2, '#fbbf24');
      return;
    }
    soundEffects.playClick();
    if (placing.kind === 'item') {
      onPlacePending?.({ ...placing, item: { ...placing.item, position: pos } }, true);
      return;
    }
    // It may have been carried to another room since it was picked
    const { tempF, tempC, rh, co2Ppm } = currentRoom.climate;
    onPlacePending?.({
      kind: 'tent',
      tent: {
        ...placing.tent,
        position: pos,
        climate: { ...placing.tent.climate, tempF, tempC, rh, co2Ppm: co2Ppm || 420, vpdKpa: calculateVPD(tempF, rh, 0) }
      }
    }, true);
  };

  // Keyboard navigation (WASD / Arrows + Hotkeys 1-6 + E / Space)
  useEffect(() => {
    // Held keys live in a ref: this effect re-runs every sim tick (currentRoom changes), and a fresh
    // map each time dropped held keys, so the walk stalled every second and a held Shift was lost.
    const keysPressed = keysPressedRef.current;
    const handleBlur = () => {
      for (const k of Object.keys(keysPressed)) keysPressed[k] = false;
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      // Don't capture inputs if typing inside an input/textarea/select
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement).tagName)) return;

      if (e.key === 'Escape') {
        if (wallStart) {
          setWallStart(null);
          return;
        }
        if (activeTool === 'build') {
          setActiveTool('inspect');
          setHoverFloorPt(null);
          return;
        }
        if (inGameInspectorTarget) {
          setInGameInspectorTarget(null);
          return;
        }
        if (isInventoryOpen) {
          setIsInventoryOpen(false);
          return;
        }
        setSelection(null);
      }

      // If an inspection modal is open, avoid hotkey / movement interference
      if (inGameInspectorTarget || isInventoryOpen) return;

      keysPressed[e.key.toLowerCase()] = true;
      keysPressed['shift'] = e.shiftKey;

      // Hotbar tool shortcuts
      if (e.key === '1') setActiveTool('inspect');
      if (e.key === '2') setActiveTool('water');
      if (e.key === '3') setActiveTool('harvest');
      if (e.key === '4') setActiveTool('feed');
      if (e.key === '5') setActiveTool('mist');
      if (e.key === '6') setActiveTool(prev => prev === 'build' ? 'inspect' : 'build');

      // Rotate staircase or prop orientation in Build Mode with [Q]
      if (e.key.toLowerCase() === 'q' && activeTool === 'build') {
        if (buildSubTool === 'prop') {
          setPropRotationDeg(prev => (prev + 45) % 360);
        } else {
          const order: StairOrientation[] = ['north', 'east', 'south', 'west'];
          setStairOrientation(prev => order[(order.indexOf(prev) + 1) % order.length]);
        }
      }

      // Interaction key [E] or [Space]
      if (e.key.toLowerCase() === 'e' || e.key === ' ') {
        e.preventDefault();
        triggerProximityAction();
      }

      // [T] to inspect nearby tent properties & internal items
      if (e.key.toLowerCase() === 't') {
        inspectNearbyTent();
      }

      // [I] to toggle Player Harvest Inventory
      if (e.key.toLowerCase() === 'i') {
        setIsInventoryOpen(prev => !prev);
      }

      // [H] to pin / unpin the controls help
      if (e.key.toLowerCase() === 'h') {
        toggleControlsPinned();
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      keysPressed[e.key.toLowerCase()] = false;
      keysPressed['shift'] = e.shiftKey;
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleBlur);

    // Continuous movement loop (room feet). WASD moves relative to the camera's view direction.
    // Stepped from the 3D view's frame loop (PlayerAvatar), so each rendered frame moves the cultivator exactly
    // once by the real time since the last frame. A separate 60 Hz timer drifted against the display's frames,
    // which moved the cultivator in uneven hops (judder) on both walk and run.
    moveStepRef.current = () => {
      const p = playerRef.current;
      const nowMs = performance.now();
      const ticks = Math.min(4, Math.max(0, (nowMs - lastMoveAtRef.current) / MOVE_TICK_MS));
      lastMoveAtRef.current = nowMs;

      if (inGameInspectorTarget || isInventoryOpen) {
        p.isMoving = false;
        return;
      }

      let forward = 0;
      let strafe = 0;
      if (keysPressed['w'] || keysPressed['arrowup']) forward += 1;
      if (keysPressed['s'] || keysPressed['arrowdown']) forward -= 1;
      if (keysPressed['d'] || keysPressed['arrowright']) strafe += 1;
      if (keysPressed['a'] || keysPressed['arrowleft']) strafe -= 1;
      if (forward === 0 && strafe === 0) {
        p.isMoving = false;
        return;
      }

      p.running = !!keysPressed['shift'];
      const speed = (p.running ? JOG_SPEED_FT_PER_TICK : WALK_SPEED_FT_PER_TICK) * ticks;

      // Camera sits at (sin yaw, cos yaw) from its target: forward = away from it, right = (cos, -sin)
      const yaw = cameraYawRef.current;
      let dx = -Math.sin(yaw) * forward + Math.cos(yaw) * strafe;
      let dy = -Math.cos(yaw) * forward - Math.sin(yaw) * strafe;
      const len = Math.hypot(dx, dy) || 1;
      dx = (dx / len) * speed;
      dy = (dy / len) * speed;

      const { length: L, width: W } = currentRoom.dimensions;
      const roomDoors = resolveRoomDoorways(currentRoom, allRooms);
      const hasExteriorDoor = roomDoors.some(d => d.isExterior);
      const isOutdoorRoom = currentRoom.environmentType === 'outdoor_garden';
      const canRoamOutside = isOutdoorRoom || hasExteriorDoor;

      const margin = 0.6;
      const clampX = (x: number) =>
        canRoamOutside
          ? Math.max(-OPEN_WORLD_YARD_RADIUS_FT, Math.min(L + OPEN_WORLD_YARD_RADIUS_FT, x))
          : Math.max(margin, Math.min(L - margin, x));
      const clampY = (y: number) =>
        canRoamOutside
          ? Math.max(-OPEN_WORLD_YARD_RADIUS_FT, Math.min(W + OPEN_WORLD_YARD_RADIUS_FT, y))
          : Math.max(margin, Math.min(W - margin, y));

      // Solid building perimeter walls block walking from both sides EXCEPT through placed exterior doorways
      const crossesWallWithoutDoor = (x0: number, y0: number, x1: number, y1: number): boolean => {
        if (isOutdoorRoom || !hasExteriorDoor) return false;
        const nearDoorOn = (side: WallSide, coord: number) =>
          roomDoors.some(d => {
            if (!d.isExterior || d.side !== side) return false;
            const c = getDoorFloorCoords(d, currentRoom);
            const along = side === 'left' || side === 'right' ? c.y : c.x;
            return Math.abs(coord - along) <= DOOR_HALF_WIDTH_FT;
          });
        const wallPad = 0.35;
        // Left wall (x = 0)
        if (((x0 >= wallPad && x1 < wallPad) || (x0 <= -wallPad && x1 > -wallPad)) && y1 >= -wallPad && y1 <= W + wallPad) {
          if (!nearDoorOn('left', y1)) return true;
        }
        // Right wall (x = L)
        if (((x0 <= L - wallPad && x1 > L - wallPad) || (x0 >= L + wallPad && x1 < L + wallPad)) && y1 >= -wallPad && y1 <= W + wallPad) {
          if (!nearDoorOn('right', y1)) return true;
        }
        // Back wall (y = 0)
        if (((y0 >= wallPad && y1 < wallPad) || (y0 <= -wallPad && y1 > -wallPad)) && x1 >= -wallPad && x1 <= L + wallPad) {
          if (!nearDoorOn('back', x1)) return true;
        }
        // Front wall (y = W)
        if (((y0 <= W - wallPad && y1 > W - wallPad) || (y0 >= W + wallPad && y1 < W + wallPad)) && x1 >= -wallPad && x1 <= L + wallPad) {
          if (!nearDoorOn('front', x1)) return true;
        }
        return false;
      };

      // Tents, solid interior partition walls, and solid exterior walls block walking (slide along free axis)
      const candidates = [[p.x + dx, p.y + dy], [p.x + dx, p.y], [p.x, p.y + dy]];
      const startsInside = isInsideTent(p.x, p.y);
      const startsInWall = isBlockedByInteriorWall(p.x, p.y);
      const next = candidates
        .map(([x, y]) => [clampX(x), clampY(y)])
        .find(([x, y]) =>
          (startsInside || !isInsideTent(x, y)) &&
          (startsInWall || !isBlockedByInteriorWall(x, y)) &&
          !crossesWallWithoutDoor(p.x, p.y, x, y)
        );
      if (!next || (next[0] === p.x && next[1] === p.y)) {
        p.isMoving = false;
        return;
      }
      const prevX = p.x;
      const prevY = p.y;
      dx = next[0] - p.x;
      dy = next[1] - p.y;
      p.x = next[0];
      p.y = next[1];
      p.facing = Math.atan2(dx, dy);
      p.isMoving = true;
      p.walkFrame += 0.2;
      p.stepTimer += ticks * (p.running ? 1.5 : 1);
      if (p.stepTimer > 14) {
        p.stepTimer = 0;
        soundEffects.playStep();
      }

      // Play door sound when stepping across an exterior doorway in the unified world,
      // and still travel between distinct indoor rooms when walking through an interior room link.
      const now = Date.now();
      if (now - lastDoorTravelTimeRef.current > 900) {
        const wasOut = prevX < 0 || prevX > L || prevY < 0 || prevY > W;
        const isOut = p.x < 0 || p.x > L || p.y < 0 || p.y > W;
        if (canRoamOutside && wasOut !== isOut) {
          lastDoorTravelTimeRef.current = now;
          soundEffects.playDoor();
        } else if (!isOut) {
          const door = getDoorwayAt(p.x, p.y);
          if (door && door.roomId !== OUTSIDE_DOOR_ID && door.roomId !== 'ADD_ROOM') {
            lastDoorTravelTimeRef.current = now;
            handleTravelToRoom(door.roomId, door.side);
          }
        }
      }
    };

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
      moveStepRef.current = null;
    };
  }, [currentRoom, inGameInspectorTarget, isInventoryOpen, activeTool, buildSubTool, wallStart]);

  // Proximity action: find nearest interactable crop (within reach of its footprint) or tent
  const triggerProximityAction = () => {
    const p = playerRef.current;
    const candidates: Array<{ item: Item; tent?: Tent }> = [
      ...currentRoom.tents.flatMap(tent => tent.items.map(item => ({ item, tent }))),
      ...currentRoom.items.map(item => ({ item, tent: undefined }))
    ];

    let closest: { item: PlantItem | MushroomItem; tentId?: string; dist: number; x: number; y: number } | null = null;
    for (const { item, tent } of candidates) {
      if (item.category !== 'plant' && item.category !== 'mushroom') continue;
      const [x, , y] = itemWorldPosition(item, currentRoom, tent);
      const dist = Math.hypot(p.x - x, p.y - y);
      const reach = REACH_FT + Math.max(item.dimensions.length, item.dimensions.width) / 2;
      if (dist < reach && (!closest || dist < closest.dist)) {
        closest = { item, tentId: tent?.id, dist, x, y };
      }
    }

    if (closest) {
      applyToolToCrop(closest.item, closest.tentId, closest.x, closest.y);
      return;
    }

    // Check nearby staircase (the nearest, when several are in reach)
    const stairDist = (s: Staircase) => Math.hypot(p.x - s.x, p.y - s.y);
    const nearbyStair = (currentRoom.stairs || []).filter(s => stairDist(s) < 5.0).sort((a, b) => stairDist(a) - stairDist(b))[0];
    if (nearbyStair) {
      handleTravelStairs(nearbyStair);
      return;
    }

    // Otherwise inspect nearest tent
    inspectNearbyTent();
  };

  const inspectNearbyTent = () => {
    const p = playerRef.current;
    let closestTent: Tent | null = null;
    let minDist = Infinity;

    for (const tent of currentRoom.tents) {
      const [ox, , oz] = tentWorldOrigin(tent, currentRoom);
      const cx = ox + tent.dimensions.length / 2;
      const cy = oz + tent.dimensions.width / 2;
      const dist = Math.hypot(p.x - cx, p.y - cy);
      const reach = REACH_FT + Math.max(tent.dimensions.length, tent.dimensions.width) / 2;
      if (dist < reach && dist < minDist) {
        minDist = dist;
        closestTent = tent;
      }
    }

    if (closestTent) {
      soundEffects.playClick();
      setInGameInspectorTarget({
        type: 'tent',
        id: closestTent.id,
        parentTentId: null
      });
      addFloatingText('Opening Tent & Items Inspector ⛺', playerRef.current.x, playerRef.current.y, '#6ee7b7');
    }
  };

  // Apply active hotbar tool to a crop
  const applyToolToCrop = (
    crop: PlantItem | MushroomItem, 
    tentId?: string, 
    popupX?: number, 
    popupY?: number
  ) => {
    const px = popupX ?? playerRef.current.x;
    const py = popupY ?? playerRef.current.y;

    if (activeTool === 'inspect') {
      soundEffects.playClick();
      setInGameInspectorTarget({ type: 'item', id: crop.id, parentTentId: tentId || null });
    } else if (activeTool === 'water') {
      soundEffects.playWater();
      onUpdateState(prev => {
        const next = updateCropInSimulation(prev, crop.id, tentId, (item) => {
          if (item.category === 'plant') {
            const p = item as PlantItem;
            return {
              ...p,
              soilMoisture: Math.min(100, Math.round(p.soilMoisture + 35)),
              health: Math.min(100, Math.round(p.health + 3))
            };
          } else if (item.category === 'mushroom') {
            const m = item as MushroomItem;
            return {
              ...m,
              substrateMoisture: Math.min(100, Math.round(m.substrateMoisture + 30)),
              health: Math.min(100, Math.round(m.health + 4))
            };
          }
          return item;
        });
        next.journal.push({
          id: `j-${Date.now()}`,
          time: next.simTime,
          type: 'action',
          category: 'care',
          title: `💧 Watered ${crop.name}`,
          message: `Supplied fresh hydration via watering can. Moisture restored to optimal zone.`
        });
        broadcastSimulationState(next);
        return next;
      });
      addFloatingText('+35% Hydrated 💧', px, py, '#38bdf8');
    } else if (activeTool === 'feed') {
      soundEffects.playWater();
      onUpdateState(prev => {
        const next = updateCropInSimulation(prev, crop.id, tentId, (item) => {
          if (item.category === 'plant') {
            const p = item as PlantItem;
            return {
              ...p,
              nutrientLevel: 'balanced',
              health: Math.min(100, Math.round(p.health + 6))
            };
          }
          return item;
        });
        next.journal.push({
          id: `j-${Date.now()}`,
          time: next.simTime,
          type: 'action',
          category: 'care',
          title: `🧪 Fed Organic Nutrients: ${crop.name}`,
          message: `Administered balanced vegetative/bloom formula. Plant vitality reinforced.`
        });
        broadcastSimulationState(next);
        return next;
      });
      addFloatingText('+Nutrients & Vitality 🧪', px, py, '#a78bfa');
    } else if (activeTool === 'mist' && crop.category === 'plant' && crop.containerType?.startsWith('tray_') && crop.rackSlot) {
      // A sown cell: mist its whole tray (seeds and seedlings share the tray and its dome)
      mistTray(crop.rackSlot.rackId, tentId, px, py);
    } else if (activeTool === 'mist') {
      soundEffects.playWater();
      onUpdateState(prev => {
        const next = updateCropInSimulation(prev, crop.id, tentId, (item) => {
          if (item.category === 'plant') {
            const p = item as PlantItem;
            return {
              ...p,
              soilMoisture: Math.min(100, Math.round(p.soilMoisture + 10))
            };
          } else if (item.category === 'mushroom') {
            const m = item as MushroomItem;
            return {
              ...m,
              substrateMoisture: Math.min(100, Math.round(m.substrateMoisture + 15)),
              health: Math.min(100, Math.round(m.health + 3))
            };
          }
          return item;
        });
        broadcastSimulationState(next);
        return next;
      });
      addFloatingText('Fine Mist Applied 💨', px, py, '#2dd4bf');
    } else if (activeTool === 'harvest') {
      const isReady = crop.category === 'plant' 
        ? isPlantHarvestable(crop as PlantItem)
        : ((crop as MushroomItem).stage === 'ready' || (crop as MushroomItem).stage === 'mature');

      if (!isReady) {
        soundEffects.playClick();
        addFloatingText('Not Ready to Harvest Yet! 🌱', px, py, '#f87171');
        return;
      }

      soundEffects.playHarvest();
      const yieldGrams = Math.round(crop.yieldPotentialGrams || 120);
      const quality = crop.health > 85 ? 'Legendary' : crop.health > 70 ? 'Excellent' : 'Good';
      const simDate = new Date(state.simTime);
      const dateStr = simDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
      const timeStr = simDate.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });

      const isPlant = crop.category === 'plant';
      const plantItem = isPlant ? (crop as PlantItem) : null;
      const shroomItem = !isPlant ? (crop as MushroomItem) : null;
      const strainName = plantItem?.strainName || shroomItem?.strainName;
      const containerType = plantItem?.containerType || plantItem?.systemType || shroomItem?.containerType;
      const growingMedium = plantItem?.growingMedium;
      const originTent = tentId ? currentRoom.tents.find(t => t.id === tentId) : null;

      const potencyNote = isPlant
        ? (crop.species === 'Hops' 
            ? `${plantItem?.alphaAcidsPct || 8.5}% Alpha Acids` 
            : crop.species === 'Chili Pepper' 
              ? `${(plantItem?.scovilleHeatUnits || 45000).toLocaleString()} SHU` 
              : `${crop.health > 85 ? '26%' : crop.health > 70 ? '22%' : '18%'} Cannabinoids`)
        : `${crop.health > 85 ? 'High' : 'Optimal'} Beta-Glucans`;

      const estimatedValue = Math.round(yieldGrams * (quality === 'Legendary' ? 12 : quality === 'Excellent' ? 9 : 6));

      const harvestRecord: HarvestRecord = {
        id: `h-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        name: crop.name,
        species: crop.species,
        strainName,
        type: isPlant ? 'plant' : 'mushroom',
        yieldGrams,
        dateStr,
        timeStr,
        timestamp: state.simTime,
        quality,
        health: crop.health,
        containerType,
        growingMedium,
        originRoomName: currentRoom.name,
        originTentName: originTent ? originTent.name : 'Room Floor / Garden',
        cureStatus: 'Fresh Cut',
        estimatedValue,
        potencyNote,
        notes: crop.notes
      };

      onUpdateState(prev => {
        const next = removeCropFromSimulation(prev, crop.id, tentId);
        next.harvests = [harvestRecord, ...prev.harvests];
        next.journal.push({
          id: `j-${Date.now()}`,
          time: next.simTime,
          type: 'success',
          category: 'crop',
          title: `🏆 Harvest Completed: ${crop.name}`,
          message: `Yielded ${yieldGrams}g (${(yieldGrams / 28.3495).toFixed(1)} oz) of ${quality} grade ${crop.species}. Added to player harvest inventory!`
        });
        broadcastSimulationState(next);
        return next;
      });

      addFloatingText(`✨ Harvested ${yieldGrams}g (${quality})!`, px, py, '#fbbf24');
    } else if (activeTool === 'build') {
      onOpenAddItem(tentId);
    }
  };

  // Helper to update crop deep in rooms/tents
  const updateCropInSimulation = (
    simState: SimulationState, 
    cropId: string, 
    tentId?: string, 
    updater?: (item: Item) => Item
  ): SimulationState => {
    if (!updater) return simState;

    const currentRooms = simState.rooms && simState.rooms.length > 0 ? simState.rooms : [simState.room];
    const activeRId = simState.activeRoomId || simState.room.id;

    const updatedRooms = currentRooms.map(rm => {
      if (rm.id !== activeRId) return rm;

      if (tentId) {
        return {
          ...rm,
          tents: rm.tents.map(t => {
            if (t.id !== tentId) return t;
            return {
              ...t,
              items: t.items.map(it => it.id === cropId ? updater(it) : it)
            };
          })
        };
      } else {
        return {
          ...rm,
          items: rm.items.map(it => it.id === cropId ? updater(it) : it)
        };
      }
    }).map(rm => (rm.id === activeRId ? syncRoomRacks(carryShelfContents(currentRooms.find(r => r.id === rm.id)!, rm)) : rm)); // dragging a rack or shelf carries what's on it

    const updatedActiveRoom = updatedRooms.find(r => r.id === activeRId) || updatedRooms[0];

    return {
      ...simState,
      rooms: updatedRooms,
      room: updatedActiveRoom
    };
  };

  // Helper to remove crop upon harvest; a pot stays behind, empty
  const removeCropFromSimulation = (
    simState: SimulationState, 
    cropId: string, 
    tentId?: string
  ): SimulationState => {
    const leavePot = (it: Item): Item[] => {
      if (it.id !== cropId) return [it];
      const pot = it.category === 'plant' ? getEmptyPot(it) : null;
      return pot ? [pot] : [];
    };
    const currentRooms = simState.rooms && simState.rooms.length > 0 ? simState.rooms : [simState.room];
    const activeRId = simState.activeRoomId || simState.room.id;

    const updatedRooms = currentRooms.map(rm => {
      if (rm.id !== activeRId) return rm;

      if (tentId) {
        return {
          ...rm,
          tents: rm.tents.map(t => {
            if (t.id !== tentId) return t;
            return {
              ...t,
              items: t.items.flatMap(leavePot)
            };
          })
        };
      } else {
        return {
          ...rm,
          items: rm.items.flatMap(leavePot)
        };
      }
    });

    const updatedActiveRoom = updatedRooms.find(r => r.id === activeRId) || updatedRooms[0];

    return {
      ...simState,
      rooms: updatedRooms,
      room: updatedActiveRoom
    };
  };

  // Mist one seed tray: dampens every sown cell's surface and fills its dome with mist
  const mistTray = (trayId: string, tentId: string | undefined, px: number, py: number) => {
    soundEffects.playWater();
    onUpdateState(prev => {
      const currentRooms = prev.rooms && prev.rooms.length > 0 ? prev.rooms : [prev.room];
      const activeRId = prev.activeRoomId || prev.room.id;
      const updatedRooms = currentRooms.map(rm => {
        if (rm.id !== activeRId) return rm;
        if (tentId) {
          return { ...rm, tents: rm.tents.map(t => (t.id === tentId ? { ...t, items: mistSeedTray(trayId, t.items, prev.simTime) } : t)) };
        }
        return { ...rm, items: mistSeedTray(trayId, rm.items, prev.simTime) };
      });
      const updatedActiveRoom = updatedRooms.find(r => r.id === activeRId) || updatedRooms[0];
      const tray = [...updatedActiveRoom.items, ...updatedActiveRoom.tents.flatMap(t => t.items)].find(i => i.id === trayId);
      const next: SimulationState = { ...prev, rooms: updatedRooms, room: updatedActiveRoom };
      next.journal = [...prev.journal, {
        id: `j-${Date.now()}`,
        time: prev.simTime,
        type: 'action',
        category: 'care',
        title: `💨 Misted ${tray?.name ?? 'seed tray'}`,
        message: 'Fine mist over the tray: cell surfaces dampened and humidity raised under the dome.'
      }];
      broadcastSimulationState(next);
      return next;
    });
    addFloatingText('Tray Misted 💨', px, py, '#2dd4bf');
  };

  // ---- 3D scene interactions ----
  const handleSceneClickItem = (item: Item, tentId: string | undefined, worldPos: Vec3, _hitPoint?: Vec3) => {
    const [x, , y] = worldPos;
    if (activeTool === 'mist' && isSeedTray(item)) {
      mistTray(item.id, tentId, x, y);
      return;
    }
    // Build tool on a pot, tray or bed: plant in it
    if (activeTool === 'build' && isPlanter(item)) {
      soundEffects.playClick();
      onOpenAddItem(tentId, item.id);
      return;
    }
    // For farming crop actions (watering/feeding/misting/harvesting plants & mushrooms with hotbar tools)
    if ((item.category === 'plant' || item.category === 'mushroom') && activeTool !== 'inspect') {
      applyToolToCrop(item, tentId, x, y);
      return;
    }

    // Left click selects it; right click opens its properties
    soundEffects.playClick();
    setSelection({ kind: 'item', id: item.id, tentId });
  };

  const handleSceneRightClickItem = (item: Item, tentId: string | undefined) => {
    if (activeTool === 'build') return; // Handled by build-mode right-click exit
    soundEffects.playClick();
    setSelection({ kind: 'item', id: item.id, tentId });
    setInGameInspectorTarget({ type: 'item', id: item.id, parentTentId: tentId || null });
  };

  const handleSceneRightClickTent = (tent: Tent) => {
    if (activeTool === 'build') return; // Handled by build-mode right-click exit
    soundEffects.playClick();
    setSelection({ kind: 'tent', id: tent.id });
    setInGameInspectorTarget({ type: 'tent', id: tent.id, parentTentId: null });
  };

  const handleSceneHover = (next: HoverTarget | null) => {
    // While the user is actively wheel-scrolling or dragging an object, ignore transient pointerout events
    if (!next && Date.now() - lastAdjustActionTimeRef.current < 1200) {
      return;
    }
    const idOf = (t: HoverTarget | null) => !t ? null
      : t.kind === 'item' ? t.item.id
      : t.kind === 'tent' ? t.tent.id
      : t.kind === 'wall' ? t.wall.id
      : t.kind === 'stair' ? t.stair.id
      : (t.door.id || t.door.roomId);
    setHoverTarget(prev => (idOf(prev) === idOf(next) ? prev : next));
  };

  // Real-time item repositioning via scroll wheel (Z height) and middle-drag (X, Y)
  const handleUpdateItemPosition = useCallback((
    itemId: string,
    tentId: string | undefined,
    newPos: Position3D,
    label?: string,
    rotationDeg?: number
  ) => {
    lastAdjustActionTimeRef.current = Date.now();
    onUpdateState(prev => {
      const next = updateCropInSimulation(prev, itemId, tentId, (item) => ({
        ...item,
        position: newPos,
        ...(rotationDeg !== undefined ? { rotationDeg } : {})
      }));
      broadcastSimulationState(next);
      return next;
    });

    if (label) {
      const tent = tentId ? currentRoom.tents.find(t => t.id === tentId) : undefined;
      const item = tent ? tent.items.find(i => i.id === itemId) : currentRoom.items.find(i => i.id === itemId);
      if (item) {
        const [wx, , wz] = itemWorldPosition(item, currentRoom, tent);
        setFloatingTexts(prev => {
          const filtered = prev.filter(t => t.id !== 'item-pos-adjust');
          return [...filtered, { id: 'item-pos-adjust', text: label, x: wx, y: wz, color: '#38bdf8', createdAt: Date.now() }];
        });
      }
    }
  }, [onUpdateState, currentRoom]);

  // Real-time tent repositioning via middle-drag (X, Y) and scroll wheel (Z height)
  // Everything inside the tent shifts smoothly with the tent while preserving relative coordinates
  const handleUpdateTentPosition = useCallback((
    tentId: string,
    newPos: Position3D,
    label?: string
  ) => {
    lastAdjustActionTimeRef.current = Date.now();
    onUpdateState(prev => {
      const activeRId = prev.activeRoomId || prev.room.id;
      const currentRooms = prev.rooms && prev.rooms.length > 0 ? prev.rooms : [prev.room];
      const updatedRooms = currentRooms.map(rm => {
        if (rm.id !== activeRId) return rm;
        return {
          ...rm,
          tents: rm.tents.map(t => t.id === tentId ? { ...t, position: newPos } : t)
        };
      });
      const updatedActive = updatedRooms.find(r => r.id === activeRId) || updatedRooms[0];
      const next = {
        ...prev,
        rooms: updatedRooms,
        room: updatedActive
      };
      broadcastSimulationState(next);
      return next;
    });

    if (label) {
      setFloatingTexts(prev => {
        const filtered = prev.filter(t => t.id !== 'tent-pos-adjust');
        return [...filtered, {
          id: 'tent-pos-adjust',
          text: label,
          x: newPos.x + 2,
          y: newPos.y + 2,
          color: '#34d399',
          createdAt: Date.now()
        }];
      });
    }
  }, [onUpdateState]);

  const handleSceneClickTent = (tent: Tent) => {
    soundEffects.playClick();
    setSelection({ kind: 'tent', id: tent.id });
  };

  // Snaps a floor point to the nearest perimeter wall for Door placement
  const snapPerimeterWall = (x: number, y: number, room: Room): { side: WallSide; offsetFt: number; distFt: number } => {
    const { length: L, width: W } = room.dimensions;
    const dists: Array<{ side: WallSide; d: number; along: number }> = [
      { side: 'left', d: Math.abs(x), along: y },
      { side: 'right', d: Math.abs(L - x), along: y },
      { side: 'back', d: Math.abs(y), along: x },
      { side: 'front', d: Math.abs(W - y), along: x }
    ];
    dists.sort((a, b) => a.d - b.d);
    const best = dists[0];
    return { side: best.side, offsetFt: clampDoorOffsetFt(room, best.side, best.along), distFt: best.d };
  };

  // Snaps a wall endpoint cleanly to 0.5ft grid + orthogonal axis alignment
  const snapWallPoint = (x: number, y: number, room: Room, anchor?: { x: number; y: number } | null): { x: number; y: number } => {
    let sx = Math.round(Math.max(0, Math.min(room.dimensions.length, x)) * 2) / 2;
    let sy = Math.round(Math.max(0, Math.min(room.dimensions.width, y)) * 2) / 2;
    if (anchor) {
      const dx = Math.abs(sx - anchor.x);
      const dy = Math.abs(sy - anchor.y);
      if (dx <= 1.2 && dy > 2) sx = anchor.x;
      else if (dy <= 1.2 && dx > 2) sy = anchor.y;
    }
    return { x: sx, y: sy };
  };

  // Doors need a wall: rooms and greenhouses have one, an outdoor garden (a fence) doesn't, and the
  // click must be near it. Stairs need a room: indoor floors only, never a garden or greenhouse.
  const roomHasWalls = currentRoom.environmentType !== 'outdoor_garden';
  const roomTakesStairs = currentRoom.environmentType !== 'outdoor_garden' && currentRoom.environmentType !== 'greenhouse';
  const doorWallAt = (x: number, y: number) => {
    if (!roomHasWalls) return null;
    const snapped = snapPerimeterWall(x, y, currentRoom);
    return snapped.distFt <= DOOR_WALL_SNAP_FT ? snapped : null;
  };

  const buildPreview: BuildPreview | null = (() => {
    if (activeTool !== 'build' || placing) return null;
    if (buildSubTool === 'door') {
      if (hoverFloorPt) {
        const perimSnap = doorWallAt(hoverFloorPt.x, hoverFloorPt.y);
        const interiorSnap = findInteriorWallDoorSnap(hoverFloorPt.x, hoverFloorPt.y, currentRoom, DOOR_WALL_SNAP_FT);
        // Prefer whichever wall (constructed interior wall or perimeter wall) is closer to cursor
        if (interiorSnap && (!perimSnap || interiorSnap.distFt < perimSnap.distFt)) {
          return {
            kind: 'interior_door',
            wallId: interiorSnap.wall.id,
            offsetFt: interiorSnap.offsetFt
          };
        }
        if (perimSnap) {
          const targetRoom = doorTargetRoomId !== OUTSIDE_DOOR_ID ? allRooms.find(r => r.id === doorTargetRoomId) : null;
          return {
            kind: 'door',
            door: {
              roomId: doorTargetRoomId,
              label: targetRoom ? targetRoom.name : getDefaultOutsideDoorLabel(perimSnap.side),
              side: perimSnap.side,
              offsetFt: perimSnap.offsetFt,
              isExterior: !targetRoom
            }
          };
        }
      }
      if (hoverTarget?.kind === 'wall') {
        const w = hoverTarget.wall;
        const len = Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
        if (len >= 3.8) {
          const snap = hoverFloorPt ? findInteriorWallDoorSnap(hoverFloorPt.x, hoverFloorPt.y, { ...currentRoom, interiorWalls: [w] }, 99) : null;
          return {
            kind: 'interior_door',
            wallId: w.id,
            offsetFt: snap ? snap.offsetFt : len / 2
          };
        }
      }
      return null;
    }
    if (!hoverFloorPt) return null;
    if (buildSubTool === 'wall' && wallStart) {
      const end = snapWallPoint(hoverFloorPt.x, hoverFloorPt.y, currentRoom, wallStart);
      if (Math.hypot(end.x - wallStart.x, end.y - wallStart.y) < 0.8) return null;
      return {
        kind: 'wall',
        wall: { id: 'preview-wall', x1: wallStart.x, y1: wallStart.y, x2: end.x, y2: end.y }
      };
    }
    if (buildSubTool === 'stair_up' || buildSubTool === 'stair_down') {
      if (!roomTakesStairs) return null;
      const margin = 3.8;
      const sx = Math.round(Math.max(margin, Math.min(currentRoom.dimensions.length - margin, hoverFloorPt.x)) * 2) / 2;
      const sy = Math.round(Math.max(margin, Math.min(currentRoom.dimensions.width - margin, hoverFloorPt.y)) * 2) / 2;
      return {
        kind: 'stair',
        stair: {
          id: 'preview-stair',
          x: sx,
          y: sy,
          direction: buildSubTool === 'stair_up' ? 'up' : 'down',
          orientation: stairOrientation
        }
      };
    }
    if (buildSubTool === 'prop') {
      const wallMount = isWallMountedProp(selectedPropType);
      if (wallMount) {
        const snapped = snapPropToExteriorWall(hoverFloorPt.x, hoverFloorPt.y, currentRoom, selectedPropType, playerRef.current);
        if (!snapped) return null;
        return {
          kind: 'prop',
          prop: createPropItem(selectedPropType, snapped.x, snapped.y, {
            id: 'preview-prop',
            z: snapped.z,
            rotationDeg: snapped.rotationDeg,
          })
        };
      }
      if (isCeilingMountedProp(selectedPropType)) {
        const at = snapPropToCeiling(hoverFloorPt.x, hoverFloorPt.y, currentRoom, selectedPropType, propRotationDeg);
        if (!at) return null;
        return { kind: 'prop', prop: createPropItem(selectedPropType, at.x, at.y, { id: 'preview-prop', z: at.z, rotationDeg: propRotationDeg }) };
      }
      const px = Math.round(hoverFloorPt.x * 2) / 2;
      const py = Math.round(hoverFloorPt.y * 2) / 2;
      return {
        kind: 'prop',
        prop: createPropItem(selectedPropType, px, py, {
          id: 'preview-prop',
          z: 0,
          rotationDeg: propRotationDeg,
        })
      };
    }
    return null;
  })();

  /**
   * Travels up or down a staircase. Placing stairs already builds the floor they lead to; stairs without
   * one (older saves, or placed from the dashboard) build it on first use.
   */
  const handleTravelStairs = (stair: Staircase) => {
    if (!roomTakesStairs) {
      // Older saves could put stairs in a yard; they lead nowhere (remove them in Build mode)
      addFloatingText('🪜 These stairs lead nowhere: stairs belong inside a room', stair.x, stair.y, '#fbbf24');
      return;
    }
    soundEffects.playDoor();
    const link = connectStairs({
      rooms: allRooms,
      room: currentRoom,
      stair,
      shell: activeProperty?.shell,
      outside: state.outside,
      outdoorCo2Ppm: state.outside.co2Ppm
    });
    const { dest, landing } = link;

    onUpdateState(prev => {
      const nextRooms = link.apply(prev.rooms && prev.rooms.length > 0 ? prev.rooms : [prev.room]);
      const nextActive = nextRooms.find(r => r.id === dest.id) || dest;
      return {
        ...prev,
        rooms: nextRooms,
        activeRoomId: nextActive.id,
        room: nextActive,
        journal: [
          ...prev.journal,
          {
            id: `j-${Date.now()}`,
            time: prev.simTime,
            type: link.created ? 'success' : 'action',
            category: 'general',
            title: link.created ? `Added ${dest.name}` : `Took Stairs ${stair.direction === 'up' ? 'Up' : 'Down'}`,
            message: link.created
              ? `Built ${dest.name} (${dest.dimensions.length}′ × ${dest.dimensions.width}′) connected by stairs.`
              : `Moved from ${currentRoom.name} to ${nextActive.name}.`
          }
        ]
      };
    });

    // Step off beside the stairs, on whichever side has room
    const side = landing.x + 3.2 <= dest.dimensions.length - 1.5 ? 3.2 : -3.2;
    playerRef.current.x = Math.max(1.5, Math.min(dest.dimensions.length - 1.5, landing.x + side));
    playerRef.current.y = landing.y;
    playerRoomIdRef.current = dest.id;
    lastDoorTravelTimeRef.current = Date.now();
  };

  /** Quick button to create and switch to Basement (-1) or Upper Level (+1, +2) from 3D mode. */
  const handleQuickCreateFloorLevel = (targetLevel: number) => {
    const existing = allRooms.find(
      r => r.environmentType !== 'outdoor_garden' && r.environmentType !== 'greenhouse' && getRoomFloorLevel(r) === targetLevel
    );
    if (existing) {
      handleTravelToRoom(existing.id);
      return;
    }
    const newLevelRoom = createFloorLevelRoom({
      shell: activeProperty?.shell,
      referenceRoom: currentRoom,
      targetLevel,
      outside: state.outside,
      outdoorCo2Ppm: state.outside.co2Ppm,
      rooms: allRooms
    });
    soundEffects.playClick();
    onUpdateState(prev => {
      const rooms = prev.rooms && prev.rooms.length > 0 ? prev.rooms : [prev.room];
      return {
        ...prev,
        rooms: [...rooms, newLevelRoom],
        activeRoomId: newLevelRoom.id,
        room: newLevelRoom,
        journal: [
          ...prev.journal,
          {
            id: `j-${Date.now()}`,
            time: prev.simTime,
            type: 'success',
            category: 'general',
            title: `Added ${newLevelRoom.name}`,
            message: `Created ${getFloorLevelLabel(targetLevel)} (${newLevelRoom.dimensions.length}′ × ${newLevelRoom.dimensions.width}′). Place stairs to link floors!`
          }
        ]
      };
    });
  };

  /**
   * Unified open world: stepping through an exterior door moves the player cleanly to the opposite side
   * of that EXACT doorway in the same world coordinate space (inside <-> real surrounding yard).
   */
  const handleUseOutsideDoor = (door: Doorway) => {
    const p = playerRef.current;
    const { length: L, width: W } = currentRoom.dimensions;
    const coords = getDoorFloorCoords(door, currentRoom);
    const isCurrentlyOutside = p.x < 0 || p.x > L || p.y < 0 || p.y > W;
    const step = 2.4;

    let nx = coords.x;
    let ny = coords.y;
    let facing = p.facing;
    if (door.side === 'left') {
      nx = isCurrentlyOutside ? step : -step;
      ny = coords.y;
      facing = isCurrentlyOutside ? Math.PI / 2 : -Math.PI / 2;
    } else if (door.side === 'right') {
      nx = isCurrentlyOutside ? L - step : L + step;
      ny = coords.y;
      facing = isCurrentlyOutside ? -Math.PI / 2 : Math.PI / 2;
    } else if (door.side === 'back') {
      nx = coords.x;
      ny = isCurrentlyOutside ? step : -step;
      facing = isCurrentlyOutside ? 0 : Math.PI;
    } else {
      nx = coords.x;
      ny = isCurrentlyOutside ? W - step : W + step;
      facing = isCurrentlyOutside ? Math.PI : 0;
    }

    soundEffects.playDoor();
    p.x = nx;
    p.y = ny;
    p.facing = facing;
    lastDoorTravelTimeRef.current = Date.now();
    addFloatingText(isCurrentlyOutside ? '🏠 Stepped Inside' : '🌳 Stepped Outside', nx, ny, '#bae6fd');
  };

  const handleRemoveDoor = (door: Doorway) => {
    soundEffects.playClick();
    onUpdateState(prev => {
      const rooms = prev.rooms && prev.rooms.length > 0 ? prev.rooms : [prev.room];
      const nextRooms = rooms.map(rm => {
        if (rm.id !== currentRoom.id) return rm;
        return removeDoorFromRoom(rm, door.id || '', door.side);
      });
      const nextActive = nextRooms.find(r => r.id === currentRoom.id) || currentRoom;
      return { ...prev, rooms: nextRooms, room: nextActive };
    });
    setHoverTarget(null);
    setSelection(null);
    setInGameInspectorTarget(null);
    addFloatingText('Removed Door', playerRef.current.x, playerRef.current.y, '#fca5a5');
  };

  const handleUpdateDoorFromGame = (
    doorId: string,
    legacySide: WallSide | undefined,
    patch: Partial<{ wall: WallSide; offsetFt: number; targetType: 'outside' | 'room'; targetRoomId?: string; label?: string }>
  ) => {
    let nextDoorId = doorId;
    let nextSide = patch.wall ?? legacySide ?? 'left';
    onUpdateState(prev => {
      const rooms = prev.rooms && prev.rooms.length > 0 ? prev.rooms : [prev.room];
      const nextRooms = rooms.map(rm => {
        if (rm.id !== currentRoom.id) return rm;
        const { updatedRoom, newDoorId } = updateDoorInRoom(rm, doorId, patch, legacySide);
        nextDoorId = newDoorId;
        const updatedDoor = (updatedRoom.placedDoors || []).find(d => d.id === newDoorId);
        if (updatedDoor) nextSide = updatedDoor.wall;
        return updatedRoom;
      });
      const nextActive = nextRooms.find(r => r.id === currentRoom.id) || currentRoom;
      return { ...prev, rooms: nextRooms, room: nextActive };
    });
    setSelection({ kind: 'door', id: nextDoorId, side: nextSide });
    setInGameInspectorTarget({ type: 'door', id: nextDoorId, doorSide: nextSide });
  };

  const handleSceneClickDoor = (door: Doorway) => {
    if (activeTool === 'build' && buildSubTool === 'remove') {
      handleRemoveDoor(door);
      return;
    }
    if (door.roomId === 'ADD_ROOM') return;
    // Left-click selects the door so it can be edited/deleted via right-click (walk through or use inspector to travel)
    soundEffects.playClick();
    setSelection({ kind: 'door', id: door.id || door.roomId, side: door.side });
  };

  const handleSceneRightClickDoor = (door: Doorway) => {
    if (activeTool === 'build') return; // Handled by build-mode right-click exit
    if (door.roomId === 'ADD_ROOM') return;
    soundEffects.playClick();
    const doorId = door.id || door.roomId;
    setSelection({ kind: 'door', id: doorId, side: door.side });
    setInGameInspectorTarget({ type: 'door', id: doorId, doorSide: door.side });
  };

  const applyDoorToInteriorWall = (wall: InteriorWall, hitX: number, hitZ: number) => {
    const dx = wall.x2 - wall.x1;
    const dy = wall.y2 - wall.y1;
    const len = Math.hypot(dx, dy);
    if (len < 3.8) {
      addFloatingText('Wall too short for a 3 ft door', hitX, hitZ, '#fbbf24');
      return;
    }
    const proj = Math.max(1.8, Math.min(len - 1.8, Math.round((((hitX - wall.x1) * dx + (hitZ - wall.y1) * dy) / len) * 2) / 2));
    const existingOff = wall.doorOffsetFt ?? len / 2;
    const clickedExisting = !!wall.hasDoorway && Math.abs(proj - existingOff) <= 2.2;
    const nextHasDoor = clickedExisting ? false : true;
    soundEffects.playClick();
    onUpdateState(prev => {
      const rooms = prev.rooms && prev.rooms.length > 0 ? prev.rooms : [prev.room];
      const nextRooms = rooms.map(rm => {
        if (rm.id !== currentRoom.id) return rm;
        return {
          ...rm,
          interiorWalls: (rm.interiorWalls || []).map(w =>
            w.id === wall.id ? { ...w, hasDoorway: nextHasDoor, doorOffsetFt: nextHasDoor ? proj : w.doorOffsetFt } : w
          )
        };
      });
      const nextActive = nextRooms.find(r => r.id === currentRoom.id) || currentRoom;
      return { ...prev, rooms: nextRooms, room: nextActive };
    });
    if (!nextHasDoor) {
      addFloatingText('Closed Interior Doorway', hitX, hitZ, '#fca5a5');
    } else if (wall.hasDoorway) {
      addFloatingText('🚪 Moved Interior Door', hitX, hitZ, '#34d399');
    } else {
      addFloatingText('🚪 Placed Interior Door', hitX, hitZ, '#34d399');
    }
  };

  const handleSceneClickWall = (wall: InteriorWall, hitX: number, hitZ: number) => {
    if (activeTool !== 'build') return;
    if (buildSubTool === 'remove') {
      soundEffects.playClick();
      onUpdateState(prev => {
        const rooms = prev.rooms && prev.rooms.length > 0 ? prev.rooms : [prev.room];
        const nextRooms = rooms.map(rm =>
          rm.id !== currentRoom.id
            ? rm
            : { ...rm, interiorWalls: (rm.interiorWalls || []).filter(w => w.id !== wall.id) }
        );
        const nextActive = nextRooms.find(r => r.id === currentRoom.id) || currentRoom;
        return { ...prev, rooms: nextRooms, room: nextActive };
      });
      setHoverTarget(null);
      addFloatingText('Removed Partition Wall', hitX, hitZ, '#fca5a5');
      return;
    }
    if (buildSubTool === 'door') {
      applyDoorToInteriorWall(wall, hitX, hitZ);
    }
  };

  const handleSceneClickStair = (stair: Staircase) => {
    if (activeTool === 'build' && buildSubTool === 'remove') {
      soundEffects.playClick();
      onUpdateState(prev => {
        const rooms = prev.rooms && prev.rooms.length > 0 ? prev.rooms : [prev.room];
        const nextRooms = removeStairs(rooms, currentRoom.id, stair);
        const nextActive = nextRooms.find(r => r.id === currentRoom.id) || currentRoom;
        return { ...prev, rooms: nextRooms, room: nextActive };
      });
      setHoverTarget(null);
      addFloatingText('Removed Staircase', stair.x, stair.y, '#fca5a5');
      return;
    }
    handleTravelStairs(stair);
  };

  const handleSceneClickFloor = (x: number, y: number) => {
    if (activeTool === 'build') {
      if (buildSubTool === 'door') {
        const perimSnap = doorWallAt(x, y);
        const interiorSnap = findInteriorWallDoorSnap(x, y, currentRoom, DOOR_WALL_SNAP_FT);
        if (interiorSnap && (!perimSnap || interiorSnap.distFt < perimSnap.distFt)) {
          applyDoorToInteriorWall(interiorSnap.wall, interiorSnap.x, interiorSnap.y);
          return;
        }
        if (!perimSnap) {
          addFloatingText(
            roomHasWalls || (currentRoom.interiorWalls?.length ?? 0) > 0
              ? '🚪 Click on or next to a wall to place a door'
              : '🚪 Doors need a wall — build a wall first',
            x,
            y,
            '#fbbf24'
          );
          return;
        }
        const targetRoom = doorTargetRoomId !== OUTSIDE_DOOR_ID ? allRooms.find(r => r.id === doorTargetRoomId) : null;
        const defaultLabel = targetRoom ? targetRoom.name : getDefaultOutsideDoorLabel(perimSnap.side);
        soundEffects.playClick();
        onUpdateState(prev => {
          const rooms = prev.rooms && prev.rooms.length > 0 ? prev.rooms : [prev.room];
          const updatedRooms = rooms.map(rm => {
            if (rm.id !== currentRoom.id) return rm;
            return addPlacedDoorToRoom(rm, {
              wall: perimSnap.side,
              offsetFt: perimSnap.offsetFt,
              targetType: targetRoom ? 'room' : 'outside',
              targetRoomId: targetRoom?.id,
              label: defaultLabel
            });
          });
          // If linking to another room, also ensure a return door back to this room if none exists
          const finalRooms = targetRoom
            ? updatedRooms.map(rm => {
                if (rm.id !== targetRoom.id) return rm;
                const alreadyLinked = (rm.placedDoors || []).some(d => d.targetRoomId === currentRoom.id) ||
                  Object.values(rm.doors || {}).includes(currentRoom.id);
                if (alreadyLinked) return rm;
                return addPlacedDoorToRoom(rm, {
                  wall: getOppositeWall(perimSnap.side),
                  targetType: 'room',
                  targetRoomId: currentRoom.id
                });
              })
            : updatedRooms;
          const nextActive = finalRooms.find(r => r.id === currentRoom.id) || currentRoom;
          return { ...prev, rooms: finalRooms, room: nextActive };
        });
        addFloatingText(targetRoom ? `🚪 Placed Door → ${targetRoom.name}` : `🚪 Placed ${defaultLabel}`, x, y, '#34d399');
        return;
      }

      if (buildSubTool === 'wall') {
        if (!wallStart) {
          const start = snapWallPoint(x, y, currentRoom, null);
          setWallStart(start);
          soundEffects.playClick();
          addFloatingText('Wall Start Set · Click End Point', start.x, start.y, '#34d399');
          return;
        }
        const end = snapWallPoint(x, y, currentRoom, wallStart);
        const len = Math.hypot(end.x - wallStart.x, end.y - wallStart.y);
        if (len < 1.5) {
          addFloatingText('Wall must be at least 1.5 ft', end.x, end.y, '#fbbf24');
          return;
        }
        const newWall: InteriorWall = {
          id: `wall-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          x1: wallStart.x,
          y1: wallStart.y,
          x2: end.x,
          y2: end.y,
          hasDoorway: false
        };
        soundEffects.playClick();
        onUpdateState(prev => {
          const rooms = prev.rooms && prev.rooms.length > 0 ? prev.rooms : [prev.room];
          const nextRooms = rooms.map(rm =>
            rm.id !== currentRoom.id ? rm : { ...rm, interiorWalls: [...(rm.interiorWalls || []), newWall] }
          );
          const nextActive = nextRooms.find(r => r.id === currentRoom.id) || currentRoom;
          return { ...prev, rooms: nextRooms, room: nextActive };
        });
        setWallStart(null);
        addFloatingText(`🧱 Built ${len.toFixed(1)}′ Wall`, end.x, end.y, '#34d399');
        return;
      }

      if (buildSubTool === 'stair_up' || buildSubTool === 'stair_down') {
        if (!roomTakesStairs) {
          addFloatingText('🪜 Stairs go inside a room, not outdoors', x, y, '#fbbf24');
          return;
        }
        const margin = 3.8;
        const sx = Math.round(Math.max(margin, Math.min(currentRoom.dimensions.length - margin, x)) * 2) / 2;
        const sy = Math.round(Math.max(margin, Math.min(currentRoom.dimensions.width - margin, y)) * 2) / 2;
        const dir: 'up' | 'down' = buildSubTool === 'stair_up' ? 'up' : 'down';
        const newStair: Staircase = {
          id: `stair-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          x: sx,
          y: sy,
          direction: dir,
          orientation: stairOrientation
        };
        soundEffects.playClick();
        // The floor the stairs lead to is built right away if this structure doesn't have it yet
        const link = connectStairs({
          rooms: allRooms,
          room: currentRoom,
          stair: newStair,
          newStair: true,
          shell: activeProperty?.shell,
          outside: state.outside,
          outdoorCo2Ppm: state.outside.co2Ppm
        });
        const size = `${link.dest.dimensions.length}′ × ${link.dest.dimensions.width}′`;
        onUpdateState(prev => {
          const rooms = prev.rooms && prev.rooms.length > 0 ? prev.rooms : [prev.room];
          const nextRooms = link.apply(rooms.map(rm =>
            rm.id !== currentRoom.id ? rm : { ...rm, stairs: [...(rm.stairs || []), newStair] }
          ));
          const nextActive = nextRooms.find(r => r.id === currentRoom.id) || currentRoom;
          return {
            ...prev,
            rooms: nextRooms,
            room: nextActive,
            journal: !link.created ? prev.journal : [
              ...prev.journal,
              {
                id: `j-${Date.now()}`,
                time: prev.simTime,
                type: 'success',
                category: 'general',
                title: `Added ${link.dest.name}`,
                message: `Built ${link.dest.name} (${size}) as one open floor, connected by stairs.`
              }
            ]
          };
        });
        const arrow = dir === 'up' ? '⬆️' : '⬇️';
        addFloatingText(link.created ? `${arrow} Built ${link.dest.name} · ${size}` : `${arrow} Stairs to ${link.dest.name}`, sx, sy, '#34d399');
        return;
      }

      if (buildSubTool === 'prop') {
        const wallMount = isWallMountedProp(selectedPropType);
        const label = PROP_CATALOG[selectedPropType].label;
        if (wallMount) {
          const snapped = snapPropToExteriorWall(x, y, currentRoom, selectedPropType, playerRef.current);
          if (!snapped) {
            addFloatingText(`Move near a wall on your side to mount ${label}`, x, y, '#fbbf24');
            return;
          }
          const newProp = createPropItem(selectedPropType, snapped.x, snapped.y, {
            z: snapped.z,
            rotationDeg: snapped.rotationDeg,
          });
          soundEffects.playClick();
          onUpdateState(prev => {
            const rooms = prev.rooms && prev.rooms.length > 0 ? prev.rooms : [prev.room];
            const nextRooms = rooms.map(rm =>
              rm.id !== currentRoom.id ? rm : { ...rm, items: [...rm.items, newProp] }
            );
            const nextActive = nextRooms.find(r => r.id === currentRoom.id) || currentRoom;
            return { ...prev, rooms: nextRooms, room: nextActive };
          });
          addFloatingText(
            `${PROP_CATALOG[selectedPropType].icon} Mounted ${label} (${snapped.side} ${snapped.face})`,
            snapped.x,
            snapped.y,
            '#34d399'
          );
          return;
        }

        const onCeiling = isCeilingMountedProp(selectedPropType);
        const ceilingSpot = onCeiling ? snapPropToCeiling(x, y, currentRoom, selectedPropType, propRotationDeg) : null;
        if (onCeiling && !ceilingSpot) {
          addFloatingText(`${label} needs a ceiling: place it inside a room`, x, y, '#fbbf24');
          return;
        }
        const px = ceilingSpot ? ceilingSpot.x : Math.round(x * 2) / 2;
        const py = ceilingSpot ? ceilingSpot.y : Math.round(y * 2) / 2;
        const newProp = createPropItem(selectedPropType, px, py, { z: ceilingSpot ? ceilingSpot.z : 0, rotationDeg: propRotationDeg });
        soundEffects.playClick();
        onUpdateState(prev => {
          const rooms = prev.rooms && prev.rooms.length > 0 ? prev.rooms : [prev.room];
          const nextRooms = rooms.map(rm =>
            rm.id !== currentRoom.id ? rm : { ...rm, items: [...rm.items, newProp] }
          );
          const nextActive = nextRooms.find(r => r.id === currentRoom.id) || currentRoom;
          return { ...prev, rooms: nextRooms, room: nextActive };
        });
        addFloatingText(`${PROP_CATALOG[selectedPropType].icon} Placed ${label}`, px, py, '#34d399');
        return;
      }

      return;
    }

    // Outside build mode, clicking empty floor only deselects
    if (selection) {
      setSelection(null);
    }
  };

  // Tooltip follows the mouse without re-rendering the scene
  const handleWorldMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    lastMouseRef.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    if (tooltipRef.current) {
      tooltipRef.current.style.left = `${lastMouseRef.current.x + 14}px`;
      tooltipRef.current.style.top = `${lastMouseRef.current.y - 34}px`;
    }
  };

  const selectedTarget: HoverTarget | null = (() => {
    if (!selection) return null;
    if (selection.kind === 'tent') {
      const tent = currentRoom.tents.find(t => t.id === selection.id);
      return tent ? { kind: 'tent', tent } : null;
    }
    if (selection.kind === 'door') {
      const door = resolveRoomDoorways(currentRoom, allRooms).find(d => (d.id || d.roomId) === selection.id);
      return door ? { kind: 'door', door } : null;
    }
    const host = selection.tentId ? currentRoom.tents.find(t => t.id === selection.tentId) : undefined;
    const item = (host ? host.items : currentRoom.items).find(i => i.id === selection.id);
    return item ? { kind: 'item', item, tentId: selection.tentId } : null;
  })();
  const selectedName = !selectedTarget ? null
    : selectedTarget.kind === 'item' ? selectedTarget.item.name
    : selectedTarget.kind === 'tent' ? selectedTarget.tent.name
    : selectedTarget.kind === 'door' ? (selectedTarget.door.label || 'Door')
    : null;

  const hoveredId = !hoverTarget ? null
    : hoverTarget.kind === 'item' ? hoverTarget.item.id
    : hoverTarget.kind === 'tent' ? hoverTarget.tent.id
    : hoverTarget.kind === 'wall' ? hoverTarget.wall.id
    : hoverTarget.kind === 'stair' ? hoverTarget.stair.id
    : (hoverTarget.door.id || hoverTarget.door.roomId);

  const hoverTitle = (() => {
    if (!hoverTarget) return null;
    if (hoverTarget.kind === 'tent') {
      const pos = hoverTarget.tent.position || { x: 1, y: 1 };
      return `🎪 ${hoverTarget.tent.name} (${pos.x.toFixed(1)}, ${pos.y.toFixed(1)})ft [Click: Select • Right-click: Edit Tent]`;
    }
    if (hoverTarget.kind === 'door') {
      if (activeTool === 'build' && buildSubTool === 'remove') return `🗑️ Remove ${hoverTarget.door.label} Door [Click]`;
      if (hoverTarget.door.roomId === 'ADD_ROOM') return '➕ Add a New Room [Click]';
      return `🚪 ${hoverTarget.door.label} [Click: Select • Right-click: Edit/Delete • Walk Through]`;
    }
    if (hoverTarget.kind === 'wall') {
      const len = Math.hypot(hoverTarget.wall.x2 - hoverTarget.wall.x1, hoverTarget.wall.y2 - hoverTarget.wall.y1).toFixed(1);
      if (activeTool === 'build' && buildSubTool === 'remove') return `🗑️ Remove ${len}′ Wall [Click]`;
      if (activeTool === 'build' && buildSubTool === 'door') return `🚪 ${hoverTarget.wall.hasDoorway ? 'Move / Close' : 'Place'} 3 ft Door in ${len}′ Wall [Click]`;
      return `🧱 Interior Wall (${len}′)${hoverTarget.wall.hasDoorway ? ' · has door' : ''}`;
    }
    if (hoverTarget.kind === 'stair') {
      if (activeTool === 'build' && buildSubTool === 'remove') return `🗑️ Remove Staircase [Click]`;
      return `${hoverTarget.stair.direction === 'up' ? '⬆️ Go Up One Floor' : '⬇️ Go Down One Floor'} [Click or Press E]`;
    }
    // Read the live item so the tooltip reflects changes made while hovering (e.g. power toggled)
    const item = [...currentRoom.items, ...currentRoom.tents.flatMap(t => t.items)].find(i => i.id === hoverTarget.item.id) || hoverTarget.item;
    if (item.category === 'plant' || item.category === 'mushroom') {
      const host = hoverTarget.tentId ? currentRoom.tents.find(t => t.id === hoverTarget.tentId) : undefined;
      const issues = getCropIssues(item, (host ?? currentRoom).climate, host ? host.items : currentRoom.items, [...currentRoom.items, ...currentRoom.tents.flatMap(t => t.items)], state.simTime, host ? undefined : createRoomPlantLight(currentRoom, state.simTime)(item));
      const problems = issues.length > 0 ? ` — ${issues.map(i => `${i.severity === 'critical' ? '⛔' : '⚠'} ${i.label}`).join(', ')}` : '';
      const zHeight = item.position?.z ? ` • Z: ${item.position.z.toFixed(1)}ft` : '';
      return `${item.name} (${item.stage})${zHeight}${problems} [${activeTool === 'inspect' ? 'Click: Select' : 'Click: Use Tool'} • Right-click: Edit]`;
    }
    if (item.category === 'equipment') {
      const activity = getEquipmentActivity(item, new Date(state.simTime).getHours());
      const statusIcon = { running: '🟢', idle: '🟡', blocked: '🔴', off: '⚫' }[activity?.activity ?? 'off'];
      const status = `${statusIcon} ${activity?.label ?? 'Off'}`;
      if (item.type === 'humidifier') {
        const water = isReservoirEmpty(item) ? '💧 EMPTY' : `💧 ${Math.round((getReservoirLevelL(item) / getReservoirLiters(item)) * 100)}%`;
        return `⚙️ ${item.name} (${status} • ${water}) [Click: Select • Right-click: Controls & Properties]`;
      }
      if (item.type === 'dehumidifier') {
        const bucket = item.drainHoseConnected ? 'drain hose'
          : isBucketFull(item) ? '🪣 FULL'
          : `🪣 ${Math.round((getBucketLevelL(item) / getBucketCapacityL(item)) * 100)}%`;
        return `⚙️ ${item.name} (${status} • ${bucket}) [Click: Select • Right-click: Controls & Properties]`;
      }
      const vent = item.type === 'exhaust_fan' ? ` • → ${item.exhaustTo === 'outdoors' ? 'outdoors' : 'room'}` : '';
      const zHeight = item.position?.z != null ? ` • Z: ${item.position.z.toFixed(1)}ft` : '';
      return `⚙️ ${item.name} (${status}${zHeight} • ${item.powerWatts}W${vent}) [Click: Select • Right-click: Edit]`;
    }
    if (item.category === 'prop') {
      const spec = PROP_CATALOG[item.propType];
      return `${spec.icon} ${item.name} [Click: Select • Right-click: Edit / Delete]`;
    }
    return `${item.category === 'person' ? '👤' : '🐾'} ${item.name} [Click: Select • Right-click: Controls]`;
  })();

  // Doorways resolved strictly from user-placed/saved doors
  const getRoomDoorways = (): Doorway[] => {
    return resolveRoomDoorways(currentRoom, allRooms);
  };

  // Is a point inside any tent's footprint (padded by the cultivator's body radius)?
  const isInsideTent = (x: number, y: number): boolean => {
    const pad = 0.35;
    return currentRoom.tents.some(tent => {
      const [ox, , oz] = tentWorldOrigin(tent, currentRoom);
      return x > ox - pad && x < ox + tent.dimensions.length + pad && y > oz - pad && y < oz + tent.dimensions.width + pad;
    });
  };

  // Checks if (x, y) collides with any placed interior partition wall (respecting 3 ft doorways)
  const isBlockedByInteriorWall = (x: number, y: number): boolean => {
    for (const wall of currentRoom.interiorWalls || []) {
      const dx = wall.x2 - wall.x1;
      const dy = wall.y2 - wall.y1;
      const len = Math.hypot(dx, dy);
      if (len < 0.4) continue;
      const t = ((x - wall.x1) * dx + (y - wall.y1) * dy) / (len * len);
      const tc = Math.max(0, Math.min(1, t));
      const cx = wall.x1 + tc * dx;
      const cy = wall.y1 + tc * dy;
      const pad = (wall.thicknessFt ?? 0.36) / 2 + 0.32;
      if (Math.hypot(x - cx, y - cy) < pad) {
        if (wall.hasDoorway && len >= 3.8) {
          const doorCenter = Math.max(1.8, Math.min(len - 1.8, wall.doorOffsetFt ?? len / 2));
          if (Math.abs(t * len - doorCenter) <= 1.35) {
            continue;
          }
        }
        return true;
      }
    }
    return false;
  };

  const getDoorwayAt = (x: number, y: number): Doorway | null => {
    const { length: L, width: W } = currentRoom.dimensions;
    const doors = getRoomDoorways();
    const thresh = 1.45;
    const span = 1.85;

    for (const door of doors) {
      const coords = getDoorFloorCoords(door, currentRoom);
      if (door.side === 'left' && x <= thresh && Math.abs(y - coords.y) <= span) return door;
      if (door.side === 'right' && x >= L - thresh && Math.abs(y - coords.y) <= span) return door;
      if (door.side === 'back' && y <= thresh && Math.abs(x - coords.x) <= span) return door;
      if (door.side === 'front' && y >= W - thresh && Math.abs(x - coords.x) <= span) return door;
    }
    return null;
  };

  // Clean expired floating texts
  useEffect(() => {
    const interval = setInterval(() => {
      const now = Date.now();
      setFloatingTexts(prev => prev.filter(t => now - t.createdAt < 2200));
    }, 300);
    return () => clearInterval(interval);
  }, []);

  // Pop out game to second screen
  const handlePopOutToScreen2 = () => {
    soundEffects.playClick();
    const width = 1280;
    const height = 800;
    const left = window.screen.availWidth ? window.screen.availWidth : 0;
    window.open(
      window.location.origin + window.location.pathname + '#game',
      'SproutSporeGameWindow',
      `width=${width},height=${height},left=${left},top=100,resizable=yes,scrollbars=yes`
    );
  };

  return (
    <div className="relative w-full h-screen bg-zinc-950 flex flex-col select-none overflow-hidden font-sans">
      {/* Top Game Bar */}
      <header className="h-14 bg-zinc-900/90 border-b border-zinc-800 px-4 flex items-center justify-between z-20 shadow-md">
        {/* Left: Room Badge & Travel Selector */}
        <div className="flex items-center gap-3">
          <button
            onClick={onSwitchToDashboard}
            className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-semibold transition-colors"
            title="Return to Pro Telemetry Dashboard"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Dashboard</span>
          </button>

          <div className="h-5 w-px bg-zinc-800" />

          {/* Property Switcher & Quick Rename */}
          {activeProperty && (
            <div className="flex items-center gap-1.5 bg-zinc-950 px-2.5 py-1 rounded-lg border border-sky-900/60">
              <Globe className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              {isRenamingHouse ? (
                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    autoFocus
                    value={houseNameDraft}
                    onChange={e => setHouseNameDraft(e.target.value)}
                    onKeyDown={e => {
                      e.stopPropagation();
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        if (houseNameDraft.trim()) {
                          onRenameProperty?.(activeProperty.id, houseNameDraft.trim());
                        }
                        setIsRenamingHouse(false);
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        setIsRenamingHouse(false);
                      }
                    }}
                    className="w-32 bg-zinc-900 border border-sky-500/80 rounded px-1.5 py-0.5 text-xs font-semibold text-zinc-100 focus:outline-none"
                    placeholder="House name"
                    maxLength={60}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (houseNameDraft.trim()) {
                        onRenameProperty?.(activeProperty.id, houseNameDraft.trim());
                      }
                      setIsRenamingHouse(false);
                    }}
                    className="p-0.5 rounded bg-emerald-600 hover:bg-emerald-500 text-zinc-950"
                    title="Save House Name"
                  >
                    <Check className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsRenamingHouse(false)}
                    className="p-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300"
                    title="Cancel"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ) : (
                <>
                  {ownedProperties.length > 1 && onSelectProperty ? (
                    <select
                      value={activeProperty.id}
                      onChange={(e) => onSelectProperty(e.target.value)}
                      className="bg-transparent text-xs font-semibold text-sky-200 outline-none cursor-pointer max-w-[140px]"
                      title="Switch Owned House"
                    >
                      {ownedProperties.map(prop => (
                        <option key={prop.id} value={prop.id} className="bg-zinc-900 text-zinc-200">
                          {prop.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="text-xs font-semibold text-sky-200 truncate max-w-[140px]">
                      {activeProperty.name}
                    </span>
                  )}
                  {onRenameProperty && (
                    <button
                      type="button"
                      onClick={() => {
                        setHouseNameDraft(activeProperty.name);
                        setIsRenamingHouse(true);
                      }}
                      className="p-0.5 rounded text-zinc-500 hover:text-sky-300 hover:bg-sky-950/60 transition-colors"
                      title={`Rename ${activeProperty.name}`}
                    >
                      <Pencil className="w-3 h-3" />
                    </button>
                  )}
                </>
              )}
            </div>
          )}

          {/* Current Room & Floor Level Selector */}
          <div className="flex items-center gap-2 bg-zinc-950 px-3 py-1 rounded-lg border border-zinc-800">
            <span className="text-emerald-400 text-xs">🏠</span>
            <select
              value={currentRoom.id}
              onChange={(e) => handleTravelToRoom(e.target.value)}
              className="bg-transparent text-xs font-bold text-zinc-100 outline-none cursor-pointer"
            >
              {allRooms.map(rm => (
                <option key={rm.id} value={rm.id} className="bg-zinc-900 text-zinc-200">
                  {rm.name} · {getFloorLevelLabel(getRoomFloorLevel(rm))}
                </option>
              ))}
            </select>
          </div>

          {onOpenWorldMap && (
            <button
              type="button"
              onClick={() => {
                soundEffects.playClick();
                onOpenWorldMap();
              }}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-zinc-950 hover:bg-zinc-800 border border-sky-900/70 text-sky-300 text-xs font-semibold whitespace-nowrap transition-colors"
              title="Open World Property Map to buy or travel between houses"
            >
              <Globe className="w-3.5 h-3.5 text-sky-400" />
              <span className="hidden md:inline">World Map</span>
            </button>
          )}

          {/* Climate Metrics Quick Bar (the room you're in) */}
          <div className="hidden lg:flex items-center gap-2 text-xs font-mono">
            <span className="text-[10px] font-sans font-semibold uppercase tracking-wide text-zinc-500">Room</span>
            <span className="px-2 py-0.5 rounded bg-zinc-950/80 border border-zinc-800 text-amber-300">
              🌡️ {state.tempUnit === 'F' ? `${currentRoom.climate.tempF.toFixed(1)}°F` : `${currentRoom.climate.tempC.toFixed(1)}°C`}
            </span>
            <span className="px-2 py-0.5 rounded bg-zinc-950/80 border border-zinc-800 text-cyan-300">
              💧 {currentRoom.climate.rh.toFixed(1)}% RH
            </span>
            <span className="px-2 py-0.5 rounded bg-zinc-950/80 border border-zinc-800 text-emerald-300">
              🌿 {currentRoom.climate.vpdKpa.toFixed(2)} kPa
            </span>
            <span className="px-2 py-0.5 rounded bg-zinc-950/80 border border-zinc-800 text-purple-300">
              🌫️ {Math.round(currentRoom.climate.co2Ppm)} ppm
            </span>
          </div>
        </div>

        {/* Center: Sim Clock Controls */}
        <div className="flex items-center gap-2 bg-zinc-950 px-3 py-1 rounded-xl border border-zinc-800">
          <span className="text-xs font-mono text-zinc-300">
            {new Date(state.simTime).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
            {' '}
            {new Date(state.simTime).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}
          </span>

          <div className="h-4 w-px bg-zinc-800 mx-1" />

          <button
            onClick={() => {
              soundEffects.playClick();
              onUpdateState(prev => {
                const next = { ...prev, speed: prev.speed === 0 ? 5 : 0 };
                broadcastSimulationState(next);
                return next;
              });
            }}
            className="p-1 rounded hover:bg-zinc-800 text-zinc-300 transition-colors"
            title={state.speed === 0 ? 'Resume Simulation' : 'Pause Simulation'}
          >
            {state.speed === 0 ? <Play className="w-3.5 h-3.5 text-emerald-400" /> : <Pause className="w-3.5 h-3.5 text-amber-400" />}
          </button>

          <span className="text-[11px] font-mono font-bold text-zinc-400">
            {state.speed === 0 ? 'PAUSED' : `${state.speed}x`}
          </span>

          <button
            onClick={() => {
              soundEffects.playClick();
              onUpdateState(prev => {
                const nextSpeed = prev.speed === 1 ? 5 : prev.speed === 5 ? 30 : prev.speed === 30 ? 120 : 1;
                const next = { ...prev, speed: nextSpeed };
                broadcastSimulationState(next);
                return next;
              });
            }}
            className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 transition-colors"
            title="Cycle Speed (1x, 5x, 30x, 120x)"
          >
            <FastForward className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Right: Sound, Player Inventory, Dual-Screen Popout */}
        <div className="flex items-center gap-2">
          {/* Tent climate readouts toggle */}
          <button
            onClick={toggleTentStats}
            className={`p-2 rounded-lg border text-xs flex items-center gap-1.5 transition-colors ${
              showTentStats
                ? 'bg-emerald-950/30 border-emerald-800/40 text-emerald-400'
                : 'bg-zinc-950 border-zinc-800 text-zinc-500 hover:text-zinc-300'
            }`}
            title={showTentStats ? 'Hide live tent climate readouts' : 'Show live tent climate readouts (temp, RH, VPD, CO₂)'}
          >
            <Gauge className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Tent Stats</span>
          </button>

          {/* Audio toggle */}
          <button
            onClick={toggleMute}
            className={`p-2 rounded-lg border text-xs flex items-center gap-1.5 transition-colors ${
              isMuted 
                ? 'bg-zinc-950 border-zinc-800 text-zinc-500 hover:text-zinc-300' 
                : 'bg-emerald-950/30 border-emerald-800/40 text-emerald-400'
            }`}
            title={isMuted ? 'Unmute Game SFX' : 'Mute Game SFX'}
          >
            {isMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
          </button>

          {/* Cloud Saves Button */}
          {onOpenCloudSimulations && (
            <button
              onClick={() => {
                soundEffects.playClick();
                onOpenCloudSimulations();
              }}
              className="px-2.5 py-1.5 rounded-lg bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 hover:text-emerald-300 text-xs font-medium flex items-center gap-1.5 transition-colors"
              title="Open Cloud Saves"
            >
              <Cloud className="w-3.5 h-3.5 text-emerald-400" />
              <span className="hidden md:inline">Cloud Saves</span>
            </button>
          )}

          {/* Player Harvest Inventory Button (Replaces Vault Button) */}
          <button
            onClick={() => {
              soundEffects.playClick();
              setIsInventoryOpen(true);
            }}
            className="px-3 py-1.5 rounded-lg bg-emerald-950/40 hover:bg-emerald-900/60 border border-emerald-750/70 text-emerald-300 text-xs font-semibold flex items-center gap-1.5 transition-all shadow-sm hover:scale-[1.02]"
            title="Open Cultivator Harvest Inventory [I]"
          >
            <Package className="w-3.5 h-3.5 text-emerald-400" />
            <span>Inventory ({state.harvests.length})</span>
          </button>

          {/* Dual Screen Popout */}
          <button
            onClick={handlePopOutToScreen2}
            className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-zinc-950 text-xs font-bold transition-colors shadow-sm"
            title="Pop out video game to Screen 2 while keeping simulator on Screen 1"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>Pop Out to Screen 2 ↗</span>
          </button>
        </div>
      </header>

      {/* Main 3D World */}
      <div
        ref={containerRef}
        onMouseMove={handleWorldMouseMove}
        onPointerDown={e => {
          if (e.button === 2) {
            rightDownRef.current = { x: e.clientX, y: e.clientY };
          }
        }}
        onContextMenu={e => {
          if (activeTool !== 'build' && !placing) return;
          const down = rightDownRef.current;
          rightDownRef.current = null;
          if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return;
          e.preventDefault();
          soundEffects.playClick();
          if (placing) {
            onCancelPending?.();
            return;
          }
          if (wallStart) {
            setWallStart(null);
            return;
          }
          setActiveTool('inspect');
          setHoverFloorPt(null);
        }}
        className={`relative flex-1 w-full bg-zinc-950 overflow-hidden ${hoverTarget ? 'cursor-pointer' : 'cursor-crosshair'}`}
      >
        <GameScene
          room={currentRoom}
          houseShell={activeProperty?.shell}
          outside={state.outside}
          simTime={state.simTime}
          doorways={getRoomDoorways()}
          hoveredId={hoveredId}
          hoverTarget={hoverTarget}
          selectedTarget={selectedTarget}
          buildPreview={buildPreview}
          placing={placing}
          placeOnFloor={placeOnFloor && placingNearShelves}
          onPlace={handlePlace}
          floatingTexts={floatingTexts}
          playerRef={playerRef}
          moveStepRef={moveStepRef}
          cameraYawRef={cameraYawRef}
          onHover={handleSceneHover}
          onClickItem={handleSceneClickItem}
          onClickTent={handleSceneClickTent}
          onClickDoor={handleSceneClickDoor}
          onRightClickDoor={handleSceneRightClickDoor}
          onClickWall={handleSceneClickWall}
          onClickStair={handleSceneClickStair}
          onClickFloor={handleSceneClickFloor}
          onFloorHover={activeTool === 'build' ? (x, y) => setHoverFloorPt({ x, y }) : undefined}
          onRightClickItem={handleSceneRightClickItem}
          onRightClickTent={handleSceneRightClickTent}
          onDeselect={() => setSelection(null)}
          onUpdateItemPosition={handleUpdateItemPosition}
          onUpdateTentPosition={handleUpdateTentPosition}
          tempUnit={state.tempUnit}
          showTentStats={showTentStats}
          onCameraFocusChange={setCameraFocusName}
        />

        {/* Placing a new tent or item */}
        {placing && placingSubject && (
          <div className="absolute top-4 left-1/2 -translate-x-1/2 z-30 flex items-center gap-3 px-4 py-2 rounded-xl bg-zinc-900/95 border border-emerald-500/50 shadow-2xl text-xs text-zinc-200 max-w-[92vw]">
            <span>
              <b className="text-emerald-300">Placing {placingSubject.name}</b>
              {placing.kind === 'tent'
                ? ` (${placingSubject.dimensions.length}′ × ${placingSubject.dimensions.width}′) · Click to place · Q: turn`
                : ` in ${placingHost ? placingHost.name : currentRoom.name} · Click to place${placing.kind === 'item' && canTurn(placing.item) ? ' · Q: turn' : ''}`}
              {placingNearShelves && !placeOnFloor && ' · Point at a shelf to put it there'}
              {' · Esc / right-click: cancel'}
            </span>
            {placingNearShelves && (
              <button
                type="button"
                aria-pressed={placeOnFloor}
                onClick={() => { soundEffects.playClick(); setPlaceOnFloor(prev => !prev); }}
                className={`px-2 py-1 rounded-lg font-semibold whitespace-nowrap ${placeOnFloor ? 'bg-emerald-600 hover:bg-emerald-500 text-white' : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-300'}`}
                title="Ignore the shelves and put it underneath them"
              >
                {placingHost ? 'Tent bottom' : 'Floor'} (F)
              </button>
            )}
            {placing.kind === 'item' && (
              <button
                type="button"
                onClick={() => { soundEffects.playClick(); onPlacePending?.(placing, false); }}
                className="px-2 py-1 rounded-lg bg-emerald-950 hover:bg-emerald-900 text-emerald-300 font-semibold whitespace-nowrap"
                title="Put it wherever there is room"
              >
                Auto-place
              </button>
            )}
            <button
              type="button"
              onClick={() => onCancelPending?.()}
              className="px-2 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 font-semibold"
            >
              Cancel
            </button>
          </div>
        )}

        {/* Hover Tooltip Overlay */}
        {hoverTitle && (
          <div
            ref={tooltipRef}
            className="absolute pointer-events-none z-30 px-2.5 py-1 rounded bg-zinc-900/95 border border-zinc-700 text-zinc-100 text-xs font-semibold shadow-xl whitespace-nowrap"
            style={{ left: `${lastMouseRef.current.x + 14}px`, top: `${lastMouseRef.current.y - 34}px` }}
          >
            {hoverTitle}
          </div>
        )}

        {/* What is selected and what the mouse does to it */}
        {cameraFocusName ? (
          <div className="absolute bottom-20 left-1/2 -translate-x-1/2 z-20 px-3 py-1.5 rounded-lg bg-zinc-900/90 border border-sky-500/60 text-xs text-zinc-200 shadow-xl whitespace-nowrap pointer-events-none">
            <span className="font-bold text-sky-300">Viewing: {cameraFocusName}</span>
            <span className="text-zinc-400"> · Drag: orbit · Wheel: zoom · Ctrl-drag: pan · F / Esc / walk: back to cultivator</span>
          </div>
        ) : selectedName && (
          <div className="absolute bottom-20 left-1/2 -translate-x-1/2 z-20 px-3 py-1.5 rounded-lg bg-zinc-900/90 border border-amber-500/60 text-xs text-zinc-200 shadow-xl whitespace-nowrap pointer-events-none">
            <span className="font-bold text-amber-300">Selected: {selectedName}</span>
            <span className="text-zinc-400">
              {selectedTarget?.kind === 'door'
                ? ' · Wheel: zoom · Right-click: Edit / Delete Door · Esc / click floor: deselect'
                : selectedTarget?.kind === 'item' && selectedTarget.item.category === 'prop'
                  ? ' · F: view up close · Wheel: zoom · Middle-drag: move · Right-click: edit · Esc / click floor: deselect'
                  : ' · F: view up close · Wheel: height · Middle-drag: move · Right-click: edit · Esc / click floor: deselect'}
            </span>
          </div>
        )}

        {/* Controls help: collapses to a chip so it doesn't cover the world */}
        <div
          className="absolute top-4 left-6 z-10"
          onMouseEnter={() => setControlsHover(true)}
          onMouseLeave={() => setControlsHover(false)}
        >
          {controlsExpanded ? (
            <div className="bg-zinc-900/85 backdrop-blur border border-zinc-800 rounded-xl px-3 py-2 text-xs text-zinc-300 shadow-md">
              <button
                type="button"
                onClick={toggleControlsPinned}
                className="w-full font-bold text-zinc-200 flex items-center gap-1.5 mb-1"
                title={controlsPinned ? 'Unpin (collapse when the mouse leaves) [H]' : 'Pin open [H]'}
              >
                <span className="w-2 h-2 rounded-full bg-emerald-400" />
                <span>Cultivator Controls</span>
                <span className="ml-auto pl-3 text-[10px] font-mono text-zinc-500">{controlsPinned ? 'pinned · H' : 'click to pin · H'}</span>
              </button>
              <div className="space-y-0.5 text-[11px] text-zinc-400 font-mono">
                <div><span className="text-zinc-200 font-semibold">[WASD / Arrows]</span> Walk around (hold Shift to run)</div>
                <div><span className="text-zinc-200 font-semibold">[Left Click]</span> Interact / select object (floor / Esc deselects)</div>
                <div><span className="text-zinc-200 font-semibold">[Right Click]</span> Edit object properties</div>
                <div><span className="text-zinc-200 font-semibold">[Drag]</span> Look around (left or right button)</div>
                <div><span className="text-zinc-200 font-semibold">[Middle Drag]</span> Move selected object, else pan the view</div>
                <div><span className="text-zinc-200 font-semibold">[Ctrl + Drag]</span> Pan the view (springs back as you walk)</div>
                <div><span className="text-zinc-200 font-semibold">[F]</span> View the object under the mouse (or selected) up close</div>
                <div><span className="text-zinc-200 font-semibold">[Scroll]</span> Raise / lower selected object, else zoom (far out = overview)</div>
                <div><span className="text-zinc-200 font-semibold">[Shift + Scroll]</span> Camera aim height</div>
                <div><span className="text-zinc-200 font-semibold">[R]</span> Camera behind the cultivator</div>
                <div><span className="text-zinc-200 font-semibold">[E / Space]</span> Interact / Water / Harvest</div>
                <div><span className="text-zinc-200 font-semibold">[Right-click Tent / T]</span> Edit Tent &amp; Inspect Internal Items</div>
                <div><span className="text-zinc-200 font-semibold">[I]</span> Harvest Inventory</div>
                <div><span className="text-zinc-200 font-semibold">[1 - 6]</span> Switch Hotbar Tool</div>
                <div><span className="text-zinc-200 font-semibold">[H]</span> Pin / hide this help</div>
                <div className="pt-0.5 text-emerald-400"><span className="text-zinc-200 font-semibold">[Grid]</span> 1 Square = 1 Foot (1:1 Scale)</div>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={toggleControlsPinned}
              className="flex items-center gap-1.5 bg-zinc-900/70 backdrop-blur border border-zinc-800 rounded-lg px-2.5 py-1 text-[11px] font-semibold text-zinc-400 hover:text-zinc-200 shadow-md transition-colors"
              title="Show controls (hover to peek, click to pin) [H]"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
              <span>Controls</span>
              <span className="font-mono text-zinc-600">H</span>
            </button>
          )}
        </div>

        {/* Sim clock, outdoor conditions (outside the building) and the dual-screen sync indicator */}
        <div className="absolute top-4 right-6 z-10 flex flex-col items-end gap-2 pointer-events-none">
          {(() => {
            const simDate = new Date(state.simTime);
            const hour = simDate.getHours();
            const outside = state.outside;
            const location = state.outdoorLocation;
            const weatherIcon: Record<string, string> = { sunny: '☀️', partly_cloudy: '⛅', cloudy: '☁️', rainy: '🌧️', clear_night: '🌙' };
            const weatherLabel = (outside.weather || 'sunny').replace('_', ' ');
            const fmtTemp = (f: number, c: number) => (state.tempUnit === 'F' ? `${f.toFixed(1)}°F` : `${c.toFixed(1)}°C`);
            return (
              <>
                <div className="bg-zinc-900/90 backdrop-blur border border-zinc-800 rounded-xl px-3 py-1.5 shadow-md text-right">
                  <div className="text-sm font-bold font-mono text-zinc-100 leading-tight">
                    {hour >= 6 && hour < 20 ? '☀️' : '🌙'} {simDate.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
                  </div>
                  <div className="text-[11px] text-zinc-400 leading-tight">
                    {simDate.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
                  </div>
                </div>
                <div className="bg-zinc-900/90 backdrop-blur border border-zinc-800 rounded-xl px-3 py-2 shadow-md text-xs min-w-[190px]">
                  <div className="flex items-center justify-between gap-3 mb-1">
                    <span className="text-[10px] font-semibold uppercase tracking-wide text-zinc-500">Outdoors</span>
                    <span className="text-[10px] text-zinc-500 truncate max-w-[130px]" title={location.isLiveWeather ? 'Live weather' : 'Regional climate normals'}>
                      {location.cityName}{location.state ? `, ${location.state}` : ''}{location.isLiveWeather ? '' : ' (est.)'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-zinc-200 font-semibold">
                    <span className="text-base leading-none">{weatherIcon[outside.weather] ?? '☀️'}</span>
                    <span className="capitalize">{weatherLabel}</span>
                    <span className="ml-auto font-mono text-amber-300">{fmtTemp(outside.tempF, outside.tempC)}</span>
                  </div>
                  <div className="grid grid-cols-3 gap-x-2 mt-1 font-mono text-[11px]">
                    <span className="text-cyan-300">💧 {Math.round(outside.rh)}%</span>
                    <span className="text-purple-300">🌫️ {Math.round(outside.co2Ppm || 420)}</span>
                    <span className="text-zinc-300">💨 {Math.round(outside.windMph)} mph</span>
                  </div>
                </div>
                {currentRoom.zones && currentRoom.zones.length >= 2 && (() => {
                  const p = playerRef.current;
                  const partition = partitionRoomByWalls(currentRoom);
                  const activeZoneIdx = findZoneIndexAtPoint(partition, p.x, p.y);
                  if (activeZoneIdx < 0) return null;
                  const activeZone = currentRoom.zones[activeZoneIdx] || currentRoom.zones[0];
                  return (
                    <div className="bg-zinc-900/90 backdrop-blur border border-emerald-500/35 rounded-xl px-3 py-2 shadow-md text-xs min-w-[190px]">
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="text-[10px] font-semibold uppercase tracking-wide text-emerald-400">
                          {currentRoom.zones.length} Enclosed Rooms
                        </span>
                        <span className="text-[10px] font-mono text-zinc-400">{activeZone.areaSqFt.toFixed(0)} sq ft</span>
                      </div>
                      <div className="flex items-center justify-between text-zinc-100 font-semibold text-xs">
                        <span>{activeZone.name}</span>
                        <span className="font-mono text-amber-300">{fmtTemp(activeZone.climate.tempF, activeZone.climate.tempC)}</span>
                      </div>
                      <div className="grid grid-cols-3 gap-x-2 mt-1 font-mono text-[11px]">
                        <span className="text-cyan-300">💧 {Math.round(activeZone.climate.rh)}%</span>
                        <span className="text-emerald-300">{activeZone.climate.vpdKpa.toFixed(2)} kPa</span>
                        <span className="text-purple-300">{Math.round(activeZone.climate.co2Ppm)} ppm</span>
                      </div>
                    </div>
                  );
                })()}
              </>
            );
          })()}
          <div className="bg-zinc-900/85 backdrop-blur border border-zinc-800 rounded-xl px-3 py-1.5 flex items-center gap-2 text-xs font-mono text-emerald-400 shadow-md">
            <span className="w-2 h-2 rounded-full bg-emerald-400" />
            <span>Screen Sync: Active</span>
          </div>
        </div>
        {/* Floating Architecture & Build Sub-Toolbar when [6 Build Mode] is active */}
        {activeTool === 'build' && (
          <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30 flex flex-wrap items-center gap-1.5 px-3 py-2 rounded-2xl bg-zinc-900/95 backdrop-blur border border-emerald-500/40 shadow-2xl max-w-[96vw]">
            <button
              type="button"
              onClick={() => { soundEffects.playClick(); setBuildSubTool('door'); }}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                buildSubTool === 'door' ? 'bg-emerald-600 text-white' : 'bg-zinc-850 text-zinc-300 hover:bg-zinc-800'
              }`}
              title="Click near a perimeter wall to place a door, or click an interior wall to cut a 3 ft doorway"
            >
              <DoorOpen className="w-3.5 h-3.5" />
              <span>Door</span>
            </button>

            {buildSubTool === 'door' && allRooms.length > 1 && (
              <select
                value={doorTargetRoomId}
                onChange={e => setDoorTargetRoomId(e.target.value)}
                className="bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1 text-[11px] text-emerald-300 font-medium outline-none"
                title="Where the placed perimeter door leads"
              >
                <option value={OUTSIDE_DOOR_ID}>→ Outside</option>
                {allRooms.filter(r => r.id !== currentRoom.id).map(r => (
                  <option key={r.id} value={r.id}>→ {r.name}</option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={() => { soundEffects.playClick(); setBuildSubTool('wall'); }}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                buildSubTool === 'wall' ? 'bg-emerald-600 text-white' : 'bg-zinc-850 text-zinc-300 hover:bg-zinc-800'
              }`}
              title="Click start and end points on the floor to build an interior partition wall"
            >
              <Columns3 className="w-3.5 h-3.5" />
              <span>Wall{wallStart ? ' (End)' : ''}</span>
            </button>

            <button
              type="button"
              onClick={() => { soundEffects.playClick(); setBuildSubTool('stair_up'); }}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                buildSubTool === 'stair_up' ? 'bg-emerald-600 text-white' : 'bg-zinc-850 text-zinc-300 hover:bg-zinc-800'
              }`}
              title="Place a staircase going UP to the next floor level"
            >
              <ArrowUp className="w-3.5 h-3.5" />
              <span>Stairs Up</span>
            </button>

            <button
              type="button"
              onClick={() => { soundEffects.playClick(); setBuildSubTool('stair_down'); }}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                buildSubTool === 'stair_down' ? 'bg-emerald-600 text-white' : 'bg-zinc-850 text-zinc-300 hover:bg-zinc-800'
              }`}
              title="Place a staircase going DOWN (into basement or lower floor)"
            >
              <ArrowDown className="w-3.5 h-3.5" />
              <span>Stairs Down</span>
            </button>

            {(buildSubTool === 'stair_up' || buildSubTool === 'stair_down') && (
              <button
                type="button"
                onClick={() => {
                  soundEffects.playClick();
                  const order: StairOrientation[] = ['north', 'east', 'south', 'west'];
                  setStairOrientation(prev => order[(order.indexOf(prev) + 1) % order.length]);
                }}
                className="flex items-center gap-1 px-2 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[11px] font-mono border border-zinc-700"
                title="Rotate staircase orientation [Q]"
              >
                <RotateCw className="w-3 h-3 text-emerald-400" />
                <span className="uppercase">{stairOrientation[0]}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => { soundEffects.playClick(); setBuildSubTool('prop'); }}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                buildSubTool === 'prop' ? 'bg-emerald-600 text-white' : 'bg-zinc-850 text-zinc-300 hover:bg-zinc-800'
              }`}
              title="Place room lights, windows, breaker panels, outdoor lights, fences, posts, hoses, trees, shrubs, boulders, planters, and sprinklers"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Props</span>
            </button>

            {buildSubTool === 'prop' && (
              <>
                <select
                  value={selectedPropType}
                  onChange={e => setSelectedPropType(e.target.value as PropType)}
                  className="bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1 text-[11px] text-emerald-300 font-medium outline-none"
                  title="Select prop to place"
                >
                  {PROP_LIST.map(spec => (
                    <option key={spec.type} value={spec.type}>
                      {spec.icon} {spec.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => { soundEffects.playClick(); setPropRotationDeg(prev => (prev + 45) % 360); }}
                  className="flex items-center gap-1 px-2 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[11px] font-mono border border-zinc-700"
                  title="Rotate prop [Q]"
                >
                  <RotateCw className="w-3 h-3 text-emerald-400" />
                  <span>{propRotationDeg}°</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => { soundEffects.playClick(); setBuildSubTool('remove'); }}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                buildSubTool === 'remove' ? 'bg-rose-600 text-white' : 'bg-zinc-850 text-zinc-300 hover:bg-zinc-800'
              }`}
              title="Click any door, interior wall, or staircase to remove it"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Remove</span>
            </button>

            <div className="h-5 w-px bg-zinc-700 mx-0.5" />

            <button
              type="button"
              onClick={() => { soundEffects.playClick(); onOpenAddItem(); }}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-950/70 hover:bg-emerald-900 text-emerald-300 text-xs font-semibold border border-emerald-700/60 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Tent / Item</span>
            </button>
          </div>
        )}
      </div>

      {/* Bottom Tool Hotbar */}
      <footer className="h-16 bg-zinc-900/95 border-t border-zinc-800 px-4 flex items-center justify-between z-20">
        <div className="flex items-center gap-1 sm:gap-2 mx-auto">
          {/* Tool 1: Inspect */}
          <button
            onClick={() => { soundEffects.playClick(); setActiveTool('inspect'); }}
            className={`flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-bold transition-all ${
              activeTool === 'inspect'
                ? 'bg-blue-600 text-white shadow-lg ring-2 ring-blue-400/50 scale-105'
                : 'bg-zinc-850 hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <span className="w-4 h-4 flex items-center justify-center rounded bg-zinc-950/40 text-[10px]">1</span>
            <Search className="w-4 h-4" />
            <span className="hidden sm:inline">Inspect &amp; Timelapse</span>
          </button>

          {/* Tool 2: Water */}
          <button
            onClick={() => { soundEffects.playClick(); setActiveTool('water'); }}
            className={`flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-bold transition-all ${
              activeTool === 'water'
                ? 'bg-sky-600 text-white shadow-lg ring-2 ring-sky-400/50 scale-105'
                : 'bg-zinc-850 hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <span className="w-4 h-4 flex items-center justify-center rounded bg-zinc-950/40 text-[10px]">2</span>
            <Droplets className="w-4 h-4 text-sky-300" />
            <span className="hidden sm:inline">Water Can</span>
          </button>

          {/* Tool 3: Harvest */}
          <button
            onClick={() => { soundEffects.playClick(); setActiveTool('harvest'); }}
            className={`flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-bold transition-all ${
              activeTool === 'harvest'
                ? 'bg-amber-600 text-white shadow-lg ring-2 ring-amber-400/50 scale-105'
                : 'bg-zinc-850 hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <span className="w-4 h-4 flex items-center justify-center rounded bg-zinc-950/40 text-[10px]">3</span>
            <Scissors className="w-4 h-4 text-amber-300" />
            <span className="hidden sm:inline">Harvest Shears</span>
          </button>

          {/* Tool 4: Feed */}
          <button
            onClick={() => { soundEffects.playClick(); setActiveTool('feed'); }}
            className={`flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-bold transition-all ${
              activeTool === 'feed'
                ? 'bg-purple-600 text-white shadow-lg ring-2 ring-purple-400/50 scale-105'
                : 'bg-zinc-850 hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <span className="w-4 h-4 flex items-center justify-center rounded bg-zinc-950/40 text-[10px]">4</span>
            <Sparkles className="w-4 h-4 text-purple-300" />
            <span className="hidden sm:inline">Feed Nutrients</span>
          </button>

          {/* Tool 5: Mist */}
          <button
            onClick={() => { soundEffects.playClick(); setActiveTool('mist'); }}
            className={`flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-bold transition-all ${
              activeTool === 'mist'
                ? 'bg-teal-600 text-white shadow-lg ring-2 ring-teal-400/50 scale-105'
                : 'bg-zinc-850 hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <span className="w-4 h-4 flex items-center justify-center rounded bg-zinc-950/40 text-[10px]">5</span>
            <span className="text-sm">💨</span>
            <span className="hidden sm:inline">Mist Canopy</span>
          </button>

          {/* Tool 6: Build & Layout Mode */}
          <button
            onClick={() => {
              soundEffects.playClick();
              setActiveTool(prev => (prev === 'build' ? 'inspect' : 'build'));
            }}
            className={`flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-bold transition-all ${
              activeTool === 'build'
                ? 'bg-emerald-600 text-white shadow-lg ring-2 ring-emerald-400/50 scale-105'
                : 'bg-zinc-850 hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <span className="w-4 h-4 flex items-center justify-center rounded bg-zinc-950/40 text-[10px]">6</span>
            <Hammer className="w-4 h-4 text-emerald-300" />
            <span className="hidden sm:inline">Build &amp; Layout</span>
          </button>

          {/* Quick + Tent / Item */}
          <button
            onClick={() => {
              soundEffects.playClick();
              onOpenAddItem();
            }}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-zinc-850 hover:bg-zinc-800 text-emerald-300 border border-emerald-800/50 transition-all"
            title="Place a new tent, light, fan, or crop"
          >
            <Plus className="w-4 h-4" />
            <span className="hidden md:inline">Tent / Item</span>
          </button>
        </div>
      </footer>

      {/* 3D Mode Pro Inspector Modal: Tent & Internal Items Manager */}
      {inGameInspectorTarget && (
        <div 
          className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-2 sm:p-4 md:p-6 animate-in fade-in duration-150"
          onClick={() => setInGameInspectorTarget(null)}
        >
          <div 
            className="bg-zinc-900 border border-zinc-800 rounded-2xl max-w-5xl w-full max-h-[92vh] flex flex-col shadow-2xl overflow-hidden"
            onClick={e => e.stopPropagation()}
          >
            {/* Top Modal Navigation & Action Bar */}
            <div className="flex items-center justify-between px-5 py-3.5 bg-zinc-950/90 border-b border-zinc-800 shrink-0">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400">
                  {inGameInspectorTarget.type === 'tent' ? (
                    <Box className="w-5 h-5" />
                  ) : inGameInspectorTarget.type === 'item' ? (
                    <Layers className="w-5 h-5" />
                  ) : inGameInspectorTarget.type === 'door' ? (
                    <DoorOpen className="w-5 h-5" />
                  ) : (
                    <Home className="w-5 h-5" />
                  )}
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-zinc-100 uppercase tracking-wide">
                      {inGameInspectorTarget.type === 'door' ? 'Door Inspector' : 'Grow Space & Tent Inspector'}
                    </span>
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-zinc-800 text-zinc-300 border border-zinc-700">
                      {inGameInspectorTarget.type === 'tent' 
                        ? '⛺ Tent & Internal Items' 
                        : inGameInspectorTarget.type === 'item' 
                          ? '🌿 Item Editor & Controls' 
                          : inGameInspectorTarget.type === 'door'
                            ? '🚪 Doorway Settings'
                            : '🏠 Room Properties'}
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-400">
                    {inGameInspectorTarget.type === 'tent'
                      ? 'Inspect tent microclimate, tweak exhaust fan speeds, and click individual items below to edit them.'
                      : inGameInspectorTarget.type === 'item'
                        ? 'Edit growth stage, health, watering, equipment power/mode/schedules, props, or care for crops.'
                        : inGameInspectorTarget.type === 'door'
                          ? 'Adjust door label, wall side, exact offset position, destination, or delete the door.'
                          : 'Adjust room dimensions, HVAC, insulation, and ambient parameters.'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setInGameInspectorTarget(null)}
                  className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 hover:text-white text-xs font-semibold border border-zinc-750 transition-colors shadow-sm"
                >
                  <span>Done / Back to Game</span>
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Modal Body: Door Inspector or Complete Dashboard ItemInspector */}
            <div className="overflow-y-auto p-4 sm:p-6 flex-1 bg-zinc-900/60">
              {inGameInspectorTarget.type === 'door' ? (() => {
                const door = resolveRoomDoorways(currentRoom, allRooms).find(
                  d => (d.id || d.roomId) === inGameInspectorTarget.id
                );
                if (!door) {
                  return (
                    <div className="text-center py-10 text-sm text-zinc-400">
                      This door was removed.
                    </div>
                  );
                }
                const placed = (currentRoom.placedDoors || []).find(pd => pd.id === door.id);
                const wallLen = getWallLengthFt(currentRoom, door.side);
                const currentOffset = placed?.offsetFt ?? door.offsetFt ?? wallLen / 2;
                const currentTargetType: 'outside' | 'room' = door.roomId === OUTSIDE_DOOR_ID ? 'outside' : 'room';
                const minOff = Math.min(2.0, wallLen * 0.25);
                const maxOff = Math.max(minOff, wallLen - minOff);
                return (
                  <div className="max-w-xl mx-auto bg-zinc-950/70 border border-zinc-800 rounded-2xl p-6 space-y-5">
                    <div className="flex items-center justify-between gap-3 pb-3 border-b border-zinc-800">
                      <div>
                        <h3 className="text-base font-bold text-zinc-100 flex items-center gap-2">
                          <DoorOpen className="w-4 h-4 text-amber-400" />
                          <span>{door.label || 'Door'}</span>
                        </h3>
                        <p className="text-xs text-zinc-400 mt-0.5">
                          {getWallDisplayName(door.side)} · {currentOffset.toFixed(1)} ft along wall
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setInGameInspectorTarget(null);
                            if (door.roomId === OUTSIDE_DOOR_ID) handleUseOutsideDoor(door);
                            else handleTravelToRoom(door.roomId, door.side, getOppositeWall(door.side));
                          }}
                          className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-colors"
                        >
                          {door.roomId === OUTSIDE_DOOR_ID ? 'Step Through' : 'Go To Room'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveDoor(door)}
                          className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold flex items-center gap-1.5 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Delete</span>
                        </button>
                      </div>
                    </div>

                    <label className="block space-y-1.5 text-xs">
                      <span className="text-zinc-400 font-medium">Label</span>
                      <input
                        type="text"
                        value={placed?.label ?? door.label ?? ''}
                        onChange={e => handleUpdateDoorFromGame(door.id || door.roomId, door.side, { label: e.target.value })}
                        placeholder="e.g. Front Door, Back Door, Side Door..."
                        className="w-full bg-zinc-900 border border-zinc-700 rounded-lg px-3 py-2 text-zinc-100 text-xs outline-none focus:border-emerald-500"
                      />
                    </label>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <label className="block space-y-1.5 text-xs">
                        <span className="text-zinc-400 font-medium">Wall Side</span>
                        <select
                          value={door.side}
                          onChange={e => handleUpdateDoorFromGame(door.id || door.roomId, door.side, { wall: e.target.value as WallSide })}
                          className="w-full bg-zinc-900 border border-zinc-700 rounded-lg px-3 py-2 text-zinc-100 text-xs outline-none focus:border-emerald-500"
                        >
                          <option value="left">Left (West) Wall</option>
                          <option value="right">Right (East) Wall</option>
                          <option value="back">Back (North) Wall</option>
                          <option value="front">Front (South) Wall</option>
                        </select>
                      </label>

                      <label className="block space-y-1.5 text-xs">
                        <span className="text-zinc-400 font-medium">Destination</span>
                        <select
                          value={currentTargetType === 'outside' ? OUTSIDE_DOOR_ID : door.roomId}
                          onChange={e => {
                            const val = e.target.value;
                            if (val === OUTSIDE_DOOR_ID) {
                              handleUpdateDoorFromGame(door.id || door.roomId, door.side, { targetType: 'outside', targetRoomId: undefined });
                            } else {
                              handleUpdateDoorFromGame(door.id || door.roomId, door.side, { targetType: 'room', targetRoomId: val });
                            }
                          }}
                          className="w-full bg-zinc-900 border border-zinc-700 rounded-lg px-3 py-2 text-zinc-100 text-xs outline-none focus:border-emerald-500"
                        >
                          <option value={OUTSIDE_DOOR_ID}>Outside (Same World)</option>
                          {allRooms.filter(r => r.id !== currentRoom.id).map(r => (
                            <option key={r.id} value={r.id}>{r.name}</option>
                          ))}
                        </select>
                      </label>
                    </div>

                    <label className="block space-y-1.5 text-xs">
                      <span className="text-zinc-400 font-medium flex justify-between">
                        <span>Position Along Wall</span>
                        <span className="font-mono text-zinc-200">{currentOffset.toFixed(1)} ft / {wallLen} ft</span>
                      </span>
                      <input
                        type="range"
                        min={minOff}
                        max={maxOff}
                        step={0.5}
                        value={currentOffset}
                        onChange={e => handleUpdateDoorFromGame(door.id || door.roomId, door.side, { offsetFt: Number(e.target.value) })}
                        className="w-full accent-amber-500"
                      />
                    </label>
                  </div>
                );
              })() : (
              <ItemInspector
                room={currentRoom}
                rooms={allRooms}
                outdoorCo2Ppm={state.outside.co2Ppm || state.outdoorLocation?.customCo2Ppm || 420}
                selectedType={inGameInspectorTarget.type}
                selectedId={inGameInspectorTarget.id}
                selectedParentTentId={inGameInspectorTarget.parentTentId}
                tempUnit={state.tempUnit}
                onSelectRoom={() => {
                  soundEffects.playClick();
                  setInGameInspectorTarget({ type: 'room', id: currentRoom.id, parentTentId: null });
                }}
                onSelectTent={(tentId) => {
                  soundEffects.playClick();
                  setInGameInspectorTarget({ type: 'tent', id: tentId, parentTentId: null });
                }}
                onSelectItem={(itemId, parentTentId) => {
                  soundEffects.playClick();
                  setInGameInspectorTarget({ 
                    type: 'item', 
                    id: itemId, 
                    parentTentId: parentTentId || (inGameInspectorTarget.type === 'tent' ? inGameInspectorTarget.id : null) 
                  });
                }}
                onUpdateRoom={handleUpdateRoomFromGame}
                onUpdateTent={handleUpdateTentFromGame}
                onUpdateItem={handleUpdateItemFromGame}
                onDeleteTent={handleDeleteTentFromGame}
                onDeleteItem={handleDeleteItemFromGame}
                onRemoveItems={onRemoveItems}
                onDeleteRoom={handleDeleteRoomFromGame}
                onOpenAddRoom={onOpenAddRoom}
                onAddHarvestsToFacility={(harvests) => {
                  onUpdateState(prev => {
                    const next: SimulationState = {
                      ...prev,
                      harvests: [...harvests, ...prev.harvests]
                    };
                    broadcastSimulationState(next);
                    return next;
                  });
                }}
                onOpenAddItem={(tentId, planterId) => {
                  setInGameInspectorTarget(null);
                  onOpenAddItem(tentId, planterId);
                }}
                onHarvestPlant={(plant, tentId) => {
                  if (onHarvestPlant) {
                    onHarvestPlant(plant, tentId);
                  } else {
                    applyToolToCrop(plant, tentId);
                  }
                }}
                onHarvestMushroom={(mushroom, tentId) => {
                  if (onHarvestMushroom) {
                    onHarvestMushroom(mushroom, tentId);
                  } else {
                    applyToolToCrop(mushroom, tentId);
                  }
                }}
                simTime={state.simTime}
                onLogJournalEntry={onLogJournalEntry}
              />
              )}
            </div>
          </div>
        </div>
      )}

      {/* Player Harvest Inventory Modal */}
      {isInventoryOpen && (
        <PlayerInventoryModal
          harvests={state.harvests}
          isOpen={isInventoryOpen}
          onClose={() => setIsInventoryOpen(false)}
          onUpdateHarvestRecord={(updatedRecord) => {
            onUpdateState(prev => {
              const nextState: SimulationState = {
                ...prev,
                harvests: prev.harvests.map(h => h.id === updatedRecord.id ? updatedRecord : h)
              };
              broadcastSimulationState(nextState);
              return nextState;
            });
          }}
          onDeleteHarvestRecord={(recordId) => {
            soundEffects.playClick();
            onUpdateState(prev => {
              const nextState: SimulationState = {
                ...prev,
                harvests: prev.harvests.filter(h => h.id !== recordId)
              };
              broadcastSimulationState(nextState);
              return nextState;
            });
          }}
        />
      )}
    </div>
  );
};
