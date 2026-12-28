import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Canvas, useFrame, useThree, ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { HouseShellSpec, InteriorWall, OutsideConditions, Room, Staircase, Tent, Item, PlantItem, MushroomItem, EquipmentItem, PersonItem, PropItem, PropType, Position3D, WallSide } from '../../types/sim';
import { ROLE_METADATA, isCropHarvestReady } from '../../utils/npcWorker';
import { PendingPlacement } from '../../utils/spatial';
import { canGoOnShelf, getShelfUnder, hasShelves, placementThing, resolveAim, stepShelfLevel } from '../../utils/shelfPlacement';
import { isStorageShelf } from '../../utils/shelves';
import { tentWorldOrigin, itemWorldPosition, isCeilingMounted, Vec3 } from './coords';
import { PlantModel } from './PlantModel';
import { MushroomModel } from './MushroomModel';
import { EquipmentModel, HeatMatMount } from './EquipmentModel';
import { OccupantModel, PlayerAvatar, PlayerState } from './CharacterModels';
import { NpcAgent } from './NpcAgent';
import { PropModel } from './PropModel';
import { OpeningLight, OutdoorLightPoolRig } from './OutdoorLightModels';
import { getDaylightFromSimTime, getEffectiveOutdoorLightOutput, isCeilingMountedProp, isOutdoorLightProp, isPropInsideRoom, isWallMountedProp, snapPropToCeiling, snapPropToExteriorWall } from '../../utils/outdoorProps';
import { RoomModel, TentModel, DoorwayModel, Doorway, InteriorWallModel, StaircaseModel, ITEM_USER_DATA } from './EnvironmentModels';
import { getDoorFloorCoords } from '../../utils/roomDoorways';
import { LabelProjector, LabelLayer, WorldLabel, LabelRegistry } from './ScreenLabels';
import { FollowCamera, OcclusionFader, TENT_USER_DATA, CameraFocus } from './FollowCamera';
import { SceneEnvironment, KeyLight, GrowLightSpot, ShadowManager, ContactShadowDecal, CASTS_SHADOW_USER_DATA } from './SceneFx';
import { getVpdZone } from '../../utils/physics';
import { getCropIssues, issueBadgeText } from '../../utils/cropIssues';
import { createRoomPlantLight } from '../../utils/plantLight';
import { HoseModel, ExhaustDuctModel, FeedLinesModel } from './HoseModel';
import { getEquipmentActivity, EquipmentActivity } from '../../utils/equipmentStatus';
import { getDuctTargetTent, getHeatMatTarget } from '../../utils/equipmentLinks';
import { isLightScheduledOn } from '../../utils/roomThermal';
import { getTrayMicroclimate, isSeedTray } from '../../utils/planters';

export type { Doorway } from './EnvironmentModels';
export type { PlayerState } from './CharacterModels';

export type HoverTarget =
  | { kind: 'item'; item: Item; tentId?: string }
  | { kind: 'tent'; tent: Tent }
  | { kind: 'door'; door: Doorway }
  | { kind: 'wall'; wall: InteriorWall }
  | { kind: 'stair'; stair: Staircase };

export type BuildPreview =
  | { kind: 'wall'; wall: InteriorWall }
  | { kind: 'door'; door: Doorway }
  | { kind: 'interior_door'; wallId: string; offsetFt: number }
  | { kind: 'stair'; stair: Staircase }
  | { kind: 'prop'; prop: PropItem };

/** Short-lived action popup, anchored at room-floor feet (x, y). */
export interface FloatingText {
  id: string;
  text: string;
  x: number;
  y: number;
  color: string;
  createdAt: number;
}

interface GameSceneProps {
  room: Room;
  houseShell?: HouseShellSpec;
  outside?: OutsideConditions;
  simTime: number;
  doorways: Doorway[];
  hoveredId: string | null;
  hoverTarget?: HoverTarget | null;
  // The item / tent picked with a left click; the wheel and middle-drag act on it until it is deselected
  selectedTarget?: HoverTarget | null;
  buildPreview?: BuildPreview | null;
  /** A new tent or item being placed with the mouse: its ghost follows the pointer and takes every click. */
  placing?: PendingPlacement | null;
  placeOnFloor?: boolean; // ignore shelves the pointer meets
  /** `pos` is in the saved form: a tent's corner, or an item's centre within its room or tent. */
  onPlace?: (pos: Position3D, issue: string | null) => void;
  floatingTexts: FloatingText[];
  playerRef: React.MutableRefObject<PlayerState>;
  /** Moves the cultivator one frame; called first thing in the player's frame callback. */
  moveStepRef?: React.MutableRefObject<(() => void) | null>;
  cameraYawRef: React.MutableRefObject<number>;
  onHover: (target: HoverTarget | null) => void;
  onClickItem: (item: Item, tentId: string | undefined, worldPos: Vec3, hitPoint?: Vec3) => void;
  onClickTent: (tent: Tent) => void;
  onClickDoor: (door: Doorway) => void;
  onRightClickDoor?: (door: Doorway) => void;
  onClickWall?: (wall: InteriorWall, pointX: number, pointZ: number) => void;
  onClickStair?: (stair: Staircase) => void;
  onClickFloor: (x: number, y: number) => void;
  onFloorHover?: (x: number, y: number) => void;
  onRightClickItem: (item: Item, tentId: string | undefined) => void;
  onRightClickTent: (tent: Tent) => void;
  onDeselect: () => void; // Left click on nothing at all
  onUpdateItemPosition?: (itemId: string, tentId: string | undefined, newPos: Position3D, label: string, rotationDeg?: number) => void;
  onUpdateTentPosition?: (tentId: string, newPos: Position3D, label: string) => void;
  tempUnit: 'F' | 'C';
  showTentStats: boolean; // live temp / RH / VPD / CO2 under each tent's name
  /** The camera started orbiting an object (its name), or went back to the cultivator (null). */
  onCameraFocusChange?: (name: string | null) => void;
}

const noop = () => {};

/** A world ray in a container's own feet: x, y on its floor, z up. */
function localRay(ray: THREE.Ray, [ox, oy, oz]: Vec3): { origin: Vec3; dir: Vec3 } {
  return {
    origin: [ray.origin.x - ox, ray.origin.z - oz, ray.origin.y - oy],
    dir: [ray.direction.x, ray.direction.z, ray.direction.y]
  };
}

/**
 * Ghost of a tent or item being placed. An invisible catcher is always the nearest thing under the pointer,
 * so the ghost follows the mouse over tents, gear and walls, and a click never selects what's behind it.
 */
function MousePlacer({ placing, room, floorOnly, onPlace }: { placing: PendingPlacement; room: Room; floorOnly?: boolean; onPlace: (pos: Position3D, issue: string | null) => void }) {
  const eventRaycaster = useThree(s => s.raycaster);
  const meshRef = useRef<THREE.Mesh>(null);
  const subject = placing.kind === 'tent' ? placing.tent : placing.item;
  const dims = subject.dimensions;
  const hostTent = placing.kind === 'item' && placing.tentId ? room.tents.find(t => t.id === placing.tentId) : undefined;
  // World position of the container's corner; items in a tent are saved relative to it
  const [ox, floorY, oz] = hostTent ? tentWorldOrigin(hostTent, room) : [0, 0, 0];

  // Floor point under the pointer (the footprint's centre, so turning a tent spins it in place) and the pointer's
  // ray, which may meet a shelf first
  const [aim, setAim] = useState<{ x: number; z: number; ray: THREE.Ray | null }>(() => {
    const p = subject.position ?? { x: 1, y: 1, z: 0 };
    return placing.kind === 'tent' ? { x: p.x + dims.length / 2, z: p.y + dims.width / 2, ray: null } : { x: ox + p.x, z: oz + p.y, ray: null };
  });
  const resolve = ({ x, z, ray }: typeof aim) =>
    resolveAim(placementThing(placing), ray && localRay(ray, [ox, floorY, oz]), { x: x - ox, y: z - oz }, room, hostTent, 0.25, floorOnly);
  const { pos, issue, level } = resolve(aim);

  const raycast = useCallback((raycaster: THREE.Raycaster, hits: THREE.Intersection[]) => {
    // Pointer events only: the camera's occlusion scan must not see this
    if (raycaster !== eventRaycaster || !meshRef.current) return;
    const { origin, direction } = raycaster.ray;
    // Where the pointer meets the floor; aiming at or above the horizon means "far that way"
    const t = direction.y < -0.01 ? Math.min(400, (floorY - origin.y) / direction.y) : 400;
    hits.push({ distance: 0, point: origin.clone().addScaledVector(direction, t), object: meshRef.current });
  }, [eventRaycaster, floorY]);

  const color = issue ? '#ef4444' : '#34d399';
  // Footprint centre in the world
  const cx = placing.kind === 'tent' ? pos.x + dims.length / 2 : ox + pos.x;
  const cz = placing.kind === 'tent' ? pos.y + dims.width / 2 : oz + pos.y;
  const baseY = floorY + pos.z;
  // A plant's dimensions are its pot; the plant stands on top
  const boxH = dims.height + (placing.kind === 'item' && placing.item.category === 'plant' ? (placing.item.heightInches || 0) / 12 : 0);

  return (
    <>
      <mesh
        ref={meshRef}
        raycast={raycast}
        onPointerMove={e => { e.stopPropagation(); setAim({ x: e.point.x, z: e.point.z, ray: e.ray.clone() }); }}
        onContextMenu={e => e.stopPropagation()}
        onClick={e => {
          e.stopPropagation();
          if (e.delta > DRAG_CLICK_THRESHOLD_PX) return;
          const next = { x: e.point.x, z: e.point.z, ray: e.ray.clone() };
          setAim(next);
          const at = resolve(next);
          onPlace(at.pos, at.issue);
        }}
      />
      {placing.kind === 'tent'
        ? <TentModel tent={placing.tent} origin={[pos.x, pos.z, pos.y]} highlighted={!issue} onClick={noop} onRightClick={noop} onHover={noop} />
        : (
          <group position={[cx, baseY, cz]}>
            {placing.item.category === 'plant' ? <PlantModel plant={placing.item} />
              : placing.item.category === 'mushroom' ? <MushroomModel shroom={placing.item} />
              : placing.item.category === 'equipment' ? <EquipmentModel eq={placing.item} />
              : <OccupantModel occ={placing.item} />}
          </group>
        )}
      <mesh position={[cx, baseY + boxH / 2 + 0.02, cz]} raycast={noop}>
        <boxGeometry args={[dims.length, boxH, dims.width]} />
        <meshBasicMaterial color={color} transparent opacity={issue ? 0.35 : 0.18} depthWrite={false} />
      </mesh>
      {/* Footprint on the floor, plus a drop line for anything that hangs */}
      <mesh position={[cx, floorY + 0.03, cz]} rotation={[-Math.PI / 2, 0, 0]} raycast={noop}>
        <planeGeometry args={[dims.length, dims.width]} />
        <meshBasicMaterial color={color} transparent opacity={0.45} depthWrite={false} />
      </mesh>
      {pos.z > 0.5 && level < 0 && (
        <mesh position={[cx, floorY + pos.z / 2, cz]} raycast={noop}>
          <cylinderGeometry args={[0.02, 0.02, pos.z, 6]} />
          <meshBasicMaterial color={color} transparent opacity={0.7} />
        </mesh>
      )}
    </>
  );
}

/** Camera focus for a hovered / selected item or tent, from live room data (null for doors). */
function focusFor(target: HoverTarget | null | undefined, room: Room): CameraFocus | null {
  if (!target) return null;
  if (target.kind === 'tent') {
    const tent = room.tents.find(t => t.id === target.tent.id) || target.tent;
    const [x, y, z] = tentWorldOrigin(tent, room);
    const { length: l, width: w, height: h } = tent.dimensions;
    return { id: tent.id, name: tent.name, center: new THREE.Vector3(x + l / 2, y + h * 0.45, z + w / 2), radius: Math.max(l, w, h * 0.8) / 2 };
  }
  if (target.kind === 'item') {
    const tent = target.tentId ? room.tents.find(t => t.id === target.tentId) : undefined;
    const item = (tent ? tent.items : room.items).find(i => i.id === target.item.id) || target.item;
    const [x, y, z] = itemWorldPosition(item, room, tent);
    const { length: l, width: w } = item.dimensions;
    // A plant's dimensions are its pot; the plant itself stands on top.
    const h = item.dimensions.height + (item.category === 'plant' ? (item.heightInches || 0) / 12 : 0);
    const spread = item.category === 'plant' ? Math.max(l, w, (item.canopyWidthInches || 0) / 12) : Math.max(l, w);
    return { id: item.id, name: item.name, center: new THREE.Vector3(x, y + h / 2, z), radius: Math.max(0.4, Math.max(spread, h) / 2) };
  }
  return null;
}

// Clicks that end a camera drag are ignored (pixels moved between pointer down and up)
const DRAG_CLICK_THRESHOLD_PX = 5;
const MAX_GROW_LIGHTS = 4;
// Open-world prop render radius around the player (ft) so distant yard objects aren't drawn unnecessarily
const OPEN_WORLD_PROP_RADIUS_FT = 90;

/**
 * Heading (radians about +Y, 0 = +Z, like the player's `facing`) for a person: toward the item they're working on,
 * else the nearest living crop in their room (tents included), else the middle of their tent or room.
 */
function npcFacingYaw(person: Item, position: Vec3, room: Room, tent: Tent | undefined, containerCenter: [number, number]): number {
  const toward = (x: number, z: number) => Math.atan2(x - position[0], z - position[2]);
  const placed: { item: Item; tent?: Tent }[] = [
    ...room.items.map(i => ({ item: i })),
    ...room.tents.flatMap(t => t.items.map(i => ({ item: i, tent: t })))
  ];
  const targetId = person.category === 'person' ? person.currentActionTargetId : undefined;
  const target = targetId ? placed.find(p => p.item.id === targetId) : undefined;
  if (target) {
    const [x, , z] = itemWorldPosition(target.item, room, target.tent);
    return toward(x, z);
  }
  let best: [number, number] | null = null;
  let bestD = Infinity;
  for (const p of placed) {
    const crop = p.item.category === 'plant' || p.item.category === 'mushroom';
    if (!crop || (p.item as PlantItem | MushroomItem).isHarvested) continue;
    const [x, , z] = itemWorldPosition(p.item, room, p.tent);
    const d = Math.hypot(x - position[0], z - position[2]);
    if (d > 0.3 && d < bestD) { bestD = d; best = [x, z]; }
  }
  if (best) return toward(best[0], best[1]);
  return toward(containerCenter[0], containerCenter[1]);
}

function HoverRing({ item, elevation = 0, color = '#34d399' }: { item: Item; elevation?: number; color?: string }) {
  const r = Math.max(item.dimensions.length, item.dimensions.width) / 2 + 0.14;
  const isElevated = elevation > 0.4;
  return (
    <group raycast={() => null}>
      {/* Floor projection / shadow footprint ring */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -elevation + 0.02, 0]}>
        <ringGeometry args={[r * 0.88, r, 36]} />
        <meshBasicMaterial color="#38bdf8" transparent opacity={0.65} />
      </mesh>
      {/* Fixture highlight ring */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, item.dimensions.height * 0.5, 0]}>
        <ringGeometry args={[r * 0.92, r * 1.06, 36]} />
        <meshBasicMaterial color={color} transparent opacity={0.9} />
      </mesh>
      {/* Vertical guideline between floor and elevated fixture */}
      {isElevated && (
        <mesh position={[0, (-elevation + item.dimensions.height * 0.5) / 2, 0]}>
          <cylinderGeometry args={[0.015, 0.015, elevation, 6]} />
          <meshBasicMaterial color="#38bdf8" transparent opacity={0.5} />
        </mesh>
      )}
    </group>
  );
}

const ACTIVITY_COLORS: Record<EquipmentActivity, string> = {
  running: '#22c55e',
  idle: '#f59e0b',
  blocked: '#ef4444',
  off: '#52525b'
};

/** Status LED on a piece of equipment: pulsing green while it works, amber idle, flashing red blocked, grey off. */
function ActivityLight({ activity, y, x }: { activity: EquipmentActivity; y: number; x: number }) {
  const ref = useRef<THREE.MeshBasicMaterial>(null);
  useFrame(({ clock }) => {
    if (!ref.current) return;
    ref.current.opacity = activity === 'running' ? 0.65 + 0.35 * Math.sin(clock.elapsedTime * 4)
      : activity === 'blocked' ? (Math.sin(clock.elapsedTime * 8) > 0 ? 1 : 0.25)
      : activity === 'idle' ? 0.75 : 0.5;
  });
  return (
    <mesh position={[x, y, 0]} raycast={() => null}>
      <sphereGeometry args={[0.07, 12, 10]} />
      <meshBasicMaterial ref={ref} color={ACTIVITY_COLORS[activity]} transparent toneMapped={false} />
    </mesh>
  );
}


function ItemNode({
  item,
  room,
  tent,
  hour,
  daylight = 1,
  hovered,
  selected,
  biome,
  onHover,
  onClickItem,
  onRightClickItem,
  playerRef
}: {
  item: Item;
  room: Room;
  tent?: Tent;
  hour: number;
  daylight?: number;
  hovered: boolean;
  selected: boolean;
  biome?: HouseShellSpec['biome'];
  onHover: GameSceneProps['onHover'];
  onClickItem: GameSceneProps['onClickItem'];
  onRightClickItem: GameSceneProps['onRightClickItem'];
  /** The cultivator, so walking NPCs can step round them. */
  playerRef?: GameSceneProps['playerRef'];
}) {
  const position = itemWorldPosition(item, room, tent);
  // Ceiling fixtures follow the ceiling down if the room gets lower
  const ceilingProp = item.category === 'prop' && isCeilingMountedProp(item.propType);
  if (ceilingProp) position[1] = Math.max(0, Math.min(position[1], room.dimensions.height - item.dimensions.height));
  const containerTopY = tent ? tentWorldOrigin(tent, room)[1] + tent.dimensions.height : room.dimensions.height;
  const ceilingMounted = item.category !== 'prop' && isCeilingMounted(item, tent ? tent.dimensions.height : room.dimensions.height)
    && !getShelfUnder({ kind: 'item', item }, room, tent); // on a high shelf
  const hangFt = Math.max(0, containerTopY - (position[1] + item.dimensions.height));
  // Gear with a front (fans) turns toward the middle of its tent or room; items have no stored rotation
  const containerCenter: [number, number] = tent
    ? [tentWorldOrigin(tent, room)[0] + tent.dimensions.length / 2, tentWorldOrigin(tent, room)[2] + tent.dimensions.width / 2]
    : [room.dimensions.length / 2, room.dimensions.width / 2];
  const faceYaw = Math.atan2(containerCenter[0] - position[0], containerCenter[1] - position[2]);

  // House walls don't take clicks, so from indoors the pointer would reach yard props behind them
  const behindHouseWall = (e: ThreeEvent<MouseEvent | PointerEvent>) => {
    if (item.category !== 'prop' || room.environmentType === 'outdoor_garden' || room.environmentType === 'greenhouse') return false;
    const { length: L, width: W, height: H } = room.dimensions;
    const inside = (x: number, z: number) => x >= 0 && x <= L && z >= 0 && z <= W;
    const eye = e.ray.origin;
    return inside(eye.x, eye.z) && eye.y <= H && !inside(position[0], position[2]);
  };

  // You look through a wire shelf at what stands on the shelves below, so that gets the click
  const passesThrough = (e: ThreeEvent<MouseEvent | PointerEvent>) => {
    if (!isStorageShelf(item)) return false;
    const own = (tent ? tent.items : room.items).filter(i => i.id !== item.id && i.position && Math.abs(i.position.x - item.position!.x) < item.dimensions.length / 2 && Math.abs(i.position.y - item.position!.y) < item.dimensions.width / 2);
    return e.intersections.some(hit => {
      for (let o: THREE.Object3D | null = hit.eventObject; o; o = o.parent) if (o.userData?.itemId) return own.some(i => i.id === o!.userData.itemId);
      return false;
    });
  };
  const handlers = {
    onClick: (e: ThreeEvent<MouseEvent>) => {
      if (e.delta > DRAG_CLICK_THRESHOLD_PX || behindHouseWall(e) || passesThrough(e)) return;
      e.stopPropagation();
      onClickItem(item, tent?.id, position, [e.point.x, e.point.y, e.point.z]);
    },
    // Right click (not a camera orbit drag) opens the properties panel
    onContextMenu: (e: ThreeEvent<MouseEvent>) => {
      e.nativeEvent.preventDefault();
      if (e.delta > DRAG_CLICK_THRESHOLD_PX || behindHouseWall(e) || passesThrough(e)) return;
      e.stopPropagation();
      onRightClickItem(item, tent?.id);
    },
    onPointerOver: (e: ThreeEvent<PointerEvent>) => { if (behindHouseWall(e) || passesThrough(e)) return; e.stopPropagation(); onHover({ kind: 'item', item, tentId: tent?.id }); },
    onPointerOut: () => onHover(null)
  };

  let model: React.ReactNode;
  if (item.category === 'plant') model = <PlantModel plant={item as PlantItem} />;
  else if (item.category === 'mushroom') model = <MushroomModel shroom={item as MushroomItem} />;
  else if (item.category === 'equipment') {
    // Attached heat mats are drawn around / under whatever they're attached to
    const matTarget = getHeatMatTarget(item, tent ? tent.items : room.items, tent);
    const matMount: HeatMatMount | undefined = !matTarget ? undefined
      : matTarget.kind === 'tent_floor' ? { kind: 'under_tray' }
      : isSeedTray(matTarget.item) ? { kind: 'seed_tray', longAlongX: matTarget.item.dimensions.length >= matTarget.item.dimensions.width }
      : matTarget.wrapped ? { kind: 'wrap', radius: matTarget.item.dimensions.length / 2, height: matTarget.item.dimensions.height }
      : undefined;
    model = <EquipmentModel eq={item as EquipmentItem} hangFt={ceilingMounted ? hangFt : 0} matMount={matMount} simHour={hour} faceYaw={faceYaw} />;
  }
  else if (item.category === 'person') {
    // People walk to what they're working on (NpcAgent); they start out facing it (items have no stored rotation)
    const ring = selected ? <HoverRing item={item} color="#fbbf24" /> : hovered ? <HoverRing item={item} /> : null;
    model = <NpcAgent person={item} room={room} tent={tent} home={position} initialYaw={npcFacingYaw(item, position, room, tent, containerCenter)} ring={ring} playerRef={playerRef} />;
  }
  else if (item.category === 'prop') {
    model = <PropModel prop={item as PropItem} biome={biome} daylight={daylight} hangFt={ceilingProp ? hangFt : 0} />;
  }
  else model = <OccupantModel occ={item} />;

  return (
    <group position={position} userData={{ ...ITEM_USER_DATA, itemId: item.id }}>
      {ceilingMounted ? (
        <group {...handlers}>
          {model}
          {/* Top bracket handle */}
          <mesh position={[0, item.dimensions.height + 0.15, 0]}>
            <boxGeometry args={[Math.min(1, item.dimensions.length * 0.5), 0.3, Math.min(1, item.dimensions.width * 0.5)]} />
            <meshStandardMaterial color={hovered ? '#34d399' : '#3f3f46'} transparent opacity={hovered ? 0.9 : 0.6} />
          </mesh>
          {/* Invisible hover hitbox covering fixture body */}
          <mesh position={[0, item.dimensions.height / 2, 0]} visible={false}>
            <boxGeometry args={[item.dimensions.length + 0.3, item.dimensions.height + 0.3, item.dimensions.width + 0.3]} />
            <meshBasicMaterial transparent opacity={0} />
          </mesh>
        </group>
      ) : (
        <group {...handlers}>
          {model}
        </group>
      )}
      {item.category !== 'person' && (selected ? <HoverRing item={item} elevation={position[1]} color="#fbbf24" /> : hovered && <HoverRing item={item} elevation={position[1]} />)}
      {item.category === 'equipment' && !(item.type === 'heat_mat' && item.attachedToId) && (() => {
        const activity = getEquipmentActivity(item, hour);
        if (!activity) return null;
        // On top near one end; under ceiling-hung gear so it stays visible from below
        return <ActivityLight activity={activity.activity} x={item.dimensions.length * 0.35} y={ceilingMounted ? -0.1 : item.dimensions.height + 0.1} />;
      })()}
    </group>
  );
}

/**
 * Camera and object moving. The camera itself is the over-the-shoulder `FollowCamera` (drag to look, wheel to zoom,
 * Shift + wheel for aim height, middle-drag / Ctrl + drag to pan, F to focus on an object, R to re-centre). While an
 * item or tent is selected, the wheel raises / lowers it and middle-drag slides it instead (unless the camera is
 * focused, when the wheel zooms).
 */
function CameraRig({
  playerRef,
  cameraYawRef,
  room,
  selectedTarget,
  hoverTarget,
  onUpdateItemPosition,
  onUpdateTentPosition,
  onCameraFocusChange
}: {
  playerRef: GameSceneProps['playerRef'];
  cameraYawRef: GameSceneProps['cameraYawRef'];
  room: Room;
  selectedTarget?: HoverTarget | null;
  hoverTarget?: HoverTarget | null;
  onUpdateItemPosition?: GameSceneProps['onUpdateItemPosition'];
  onUpdateTentPosition?: GameSceneProps['onUpdateTentPosition'];
  onCameraFocusChange?: GameSceneProps['onCameraFocusChange'];
}) {
  const { camera, gl } = useThree();

  const selectedRef = useRef<HoverTarget | null>(selectedTarget || null);
  selectedRef.current = selectedTarget || null;
  const focusRef = useRef<CameraFocus | null>(null);
  // F focuses on what's under the mouse, else on the selection
  const pickFocusRef = useRef<() => CameraFocus | null>(() => null);
  pickFocusRef.current = () => focusFor(hoverTarget, room) || focusFor(selectedTarget, room);
  // The wheel belongs to selected non-prop items & tents; doors, walls, stairs, and outdoor props let the wheel zoom the camera.
  const wheelOwnsSelection =
    !!selectedTarget &&
    (selectedTarget.kind === 'tent' || (selectedTarget.kind === 'item' && selectedTarget.item.category !== 'prop'));
  const wheelBlockedRef = useRef(wheelOwnsSelection);
  wheelBlockedRef.current = wheelOwnsSelection;
  // Middle-drag slides any selected item (including outdoor props) or tent; otherwise it pans the camera.
  const panOwnsSelection =
    !!selectedTarget && (selectedTarget.kind === 'tent' || selectedTarget.kind === 'item');
  const panBlockedRef = useRef(panOwnsSelection);
  panBlockedRef.current = panOwnsSelection;

  const isDraggingItemRef = useRef<{
    itemId: string;
    tentId?: string;
    isProp?: boolean;
    propType?: PropType;
    rotationDeg?: number;
    itemDims: { length: number; width: number; height: number };
    containerDims: { length: number; width: number; height: number };
    tentOrigin: [number, number];
    plane: THREE.Plane;
    offset: THREE.Vector3;
    currentZ: number;
    itemName: string;
    grab?: THREE.Vector2; // see grabForShelves
  } | null>(null);

  const isDraggingTentRef = useRef<{
    tentId: string;
    tentDims: { length: number; width: number; height: number };
    roomDims: { length: number; width: number; height: number };
    plane: THREE.Plane;
    offset: THREE.Vector3;
    currentZ: number;
    tentName: string;
    grab?: THREE.Vector2;
  } | null>(null);

  // Pointer & Wheel listeners for item Z-height scrolling and middle-drag X,Y sliding
  useEffect(() => {
    const el = gl.domElement;

    const ndcOf = (e: PointerEvent) => {
      const rect = el.getBoundingClientRect();
      return new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    };
    /**
     * Screen offset from the pointer to the base of something that can be dragged between the floor and shelves,
     * so the drag aims with its base. Undefined when it should just slide at its own height.
     */
    const grabForShelves = (thing: Parameters<typeof canGoOnShelf>[0], z: number, base: Vec3, e: PointerEvent, tent?: Tent) => {
      // Shelf units too: they're tall, and a pointer high up on one is above the floor's horizon
      if (!(thing.kind === 'item' && isStorageShelf(thing.item))) {
        if (!canGoOnShelf(thing) || !hasShelves(room, tent)) return undefined;
        if (z > 0.05 && !getShelfUnder(thing, room, tent)) return undefined; // hanging
      }
      const p = new THREE.Vector3(...base).project(camera);
      return new THREE.Vector2(p.x, p.y).sub(ndcOf(e));
    };
    /** Drag target on the floor or a shelf; null when it can't go there. */
    const aimDrag = (thing: Parameters<typeof canGoOnShelf>[0], grab: THREE.Vector2, e: PointerEvent, tent?: Tent) => {
      const raycaster = new THREE.Raycaster();
      raycaster.setFromCamera(ndcOf(e).add(grab), camera);
      const [ox, oy, oz] = tent ? tentWorldOrigin(tent, room) : [0, 0, 0];
      const hit = raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -oy), new THREE.Vector3());
      const at = resolveAim(thing, localRay(raycaster.ray, [ox, oy, oz]), { x: (hit?.x ?? 0) - ox, y: (hit?.z ?? 0) - oz }, room, tent, 0);
      return (at.level >= 0 && at.issue) || (at.level < 0 && !hit) ? null : at;
    };

    const onDown = (e: PointerEvent) => {
      if (e.button === 1) {
        // Middle button: slides the selected item / tent
        const target = selectedRef.current;
        if (target && target.kind === 'item' && onUpdateItemPosition) {
          e.preventDefault();
          e.stopPropagation();

          const item = target.item;
          const tent = target.tentId ? room.tents.find(t => t.id === target.tentId) : undefined;
          const container = tent ? tent.dimensions : room.dimensions;
          const worldPos = itemWorldPosition(item, room, tent);
          const [tx, , tz] = tent ? tentWorldOrigin(tent, room) : [0, 0, 0];

          // Horizontal plane at the item's world elevation Y
          const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -worldPos[1]);

          const rect = el.getBoundingClientRect();
          const ndcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
          const ndcY = -((e.clientY - rect.top) / rect.height) * 2 + 1;
          const raycaster = new THREE.Raycaster();
          raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
          const hitPoint = new THREE.Vector3();
          raycaster.ray.intersectPlane(plane, hitPoint);

          const offset = new THREE.Vector3(worldPos[0] - hitPoint.x, 0, worldPos[2] - hitPoint.z);
          const currentZ = item.position?.z ?? (isCeilingMounted(item, container.height) ? Math.max(0, container.height - item.dimensions.height - 0.2) : 0);

          isDraggingItemRef.current = {
            itemId: item.id,
            tentId: target.tentId,
            isProp: item.category === 'prop',
            propType: item.category === 'prop' ? item.propType : undefined,
            rotationDeg: item.category === 'prop' ? item.rotationDeg : undefined,
            itemDims: item.dimensions,
            containerDims: container,
            tentOrigin: [tx, tz],
            plane,
            offset,
            currentZ,
            itemName: item.name,
            grab: grabForShelves({ kind: 'item', item }, currentZ, worldPos, e, tent)
          };
          document.body.style.cursor = 'move';
          return;
        }

        if (target && target.kind === 'tent' && onUpdateTentPosition) {
          e.preventDefault();
          e.stopPropagation();

          const tent = target.tent;
          const tentOrigin = tentWorldOrigin(tent, room);
          const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -tentOrigin[1]);

          const rect = el.getBoundingClientRect();
          const ndcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
          const ndcY = -((e.clientY - rect.top) / rect.height) * 2 + 1;
          const raycaster = new THREE.Raycaster();
          raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
          const hitPoint = new THREE.Vector3();
          raycaster.ray.intersectPlane(plane, hitPoint);

          const offset = new THREE.Vector3(tentOrigin[0] - hitPoint.x, 0, tentOrigin[2] - hitPoint.z);
          const currentZ = tent.position?.z ?? 0;

          isDraggingTentRef.current = {
            tentId: tent.id,
            tentDims: tent.dimensions,
            roomDims: room.dimensions,
            plane,
            offset,
            currentZ,
            tentName: tent.name,
            grab: grabForShelves({ kind: 'tent', tent }, currentZ, [tentOrigin[0] + tent.dimensions.length / 2, tentOrigin[1], tentOrigin[2] + tent.dimensions.width / 2], e)
          };
          document.body.style.cursor = 'move';
          return;
        }

      }
    };

    const onMove = (e: PointerEvent) => {
      if (isDraggingTentRef.current && onUpdateTentPosition) {
        e.preventDefault();
        const drag = isDraggingTentRef.current;
        if (drag.grab) {
          const tent = room.tents.find(t => t.id === drag.tentId);
          const at = tent && aimDrag({ kind: 'tent', tent }, drag.grab, e);
          if (at) onUpdateTentPosition(drag.tentId, at.pos, `🎪 ${drag.tentName}: ${at.level >= 0 ? `on a shelf, ${at.pos.z.toFixed(1)} ft up` : `(${at.pos.x.toFixed(1)}, ${at.pos.y.toFixed(1)}) ft`}`);
          return;
        }
        const rect = el.getBoundingClientRect();
        const ndcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        const ndcY = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        const raycaster = new THREE.Raycaster();
        raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
        const hitPoint = new THREE.Vector3();

        if (raycaster.ray.intersectPlane(drag.plane, hitPoint)) {
          const worldX = hitPoint.x + drag.offset.x;
          const worldZ = hitPoint.z + drag.offset.z;

          // Clamp tent footprint within room floor
          const maxX = Math.max(0.5, drag.roomDims.length - drag.tentDims.length - 0.5);
          const maxZ = Math.max(0.5, drag.roomDims.width - drag.tentDims.width - 0.5);
          const clampedX = Math.round(Math.max(0.5, Math.min(maxX, worldX)) * 10) / 10;
          const clampedY = Math.round(Math.max(0.5, Math.min(maxZ, worldZ)) * 10) / 10;

          onUpdateTentPosition(
            drag.tentId,
            { x: clampedX, y: clampedY, z: drag.currentZ },
            `🎪 ${drag.tentName}: (${clampedX.toFixed(1)}, ${clampedY.toFixed(1)}) ft`
          );
        }
        return;
      }

      if (isDraggingItemRef.current && onUpdateItemPosition) {
        e.preventDefault();
        const drag = isDraggingItemRef.current;
        if (drag.grab) {
          const tent = drag.tentId ? room.tents.find(t => t.id === drag.tentId) : undefined;
          const live = (tent ? tent.items : room.items).find(i => i.id === drag.itemId);
          // Off the shelves it goes to the floor, or up to the ceiling for a light
          const floorZ = live?.category === 'equipment' && live.type === 'grow_light' ? drag.containerDims.height - live.dimensions.height - 0.2 : 0;
          const at = live && aimDrag({ kind: 'item', item: { ...live, position: { x: 0, y: 0, ...live.position, z: floorZ } } }, drag.grab, e, tent);
          if (at) onUpdateItemPosition(drag.itemId, drag.tentId, at.pos, `✥ ${drag.itemName}: X ${at.pos.x.toFixed(1)} ft, Y ${at.pos.y.toFixed(1)} ft${at.level >= 0 ? `, ${at.pos.z.toFixed(1)} ft up` : ''}`);
          return;
        }
        const rect = el.getBoundingClientRect();
        const ndcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        const ndcY = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        const raycaster = new THREE.Raycaster();
        raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
        const hitPoint = new THREE.Vector3();

        if (raycaster.ray.intersectPlane(drag.plane, hitPoint)) {
          const worldX = hitPoint.x + drag.offset.x;
          const worldZ = hitPoint.z + drag.offset.z;

          // Convert from world to container local
          const localX = worldX - drag.tentOrigin[0];
          const localY = worldZ - drag.tentOrigin[1];

          // Wall fixtures slide along the walls and ceiling fixtures stay under the ceiling
          if (drag.propType && isWallMountedProp(drag.propType)) {
            const snapped = snapPropToExteriorWall(localX, localY, room, drag.propType, playerRef.current, 60);
            if (snapped) onUpdateItemPosition(drag.itemId, drag.tentId, { x: snapped.x, y: snapped.y, z: drag.currentZ }, `✥ ${drag.itemName}: ${snapped.side} wall`, snapped.rotationDeg);
            return;
          }
          if (drag.propType && isCeilingMountedProp(drag.propType)) {
            const at = snapPropToCeiling(localX, localY, room, drag.propType, drag.rotationDeg);
            if (at) onUpdateItemPosition(drag.itemId, drag.tentId, { ...at, z: drag.currentZ }, `✥ ${drag.itemName}: X ${at.x.toFixed(1)} ft, Y ${at.y.toFixed(1)} ft`);
            return;
          }

          // Props may sit anywhere in the surrounding yard; indoor equipment/crops stay inside container bounds
          const halfL = drag.itemDims.length / 2;
          const halfW = drag.itemDims.width / 2;
          const clampedX = drag.isProp
            ? Math.round(Math.max(-65, Math.min(drag.containerDims.length + 65, localX)) * 100) / 100
            : Math.round(Math.max(halfL, Math.min(drag.containerDims.length - halfL, localX)) * 100) / 100;
          const clampedY = drag.isProp
            ? Math.round(Math.max(-65, Math.min(drag.containerDims.width + 65, localY)) * 100) / 100
            : Math.round(Math.max(halfW, Math.min(drag.containerDims.width - halfW, localY)) * 100) / 100;

          onUpdateItemPosition(
            drag.itemId,
            drag.tentId,
            { x: clampedX, y: clampedY, z: drag.currentZ },
            `✥ ${drag.itemName}: X ${clampedX.toFixed(1)} ft, Y ${clampedY.toFixed(1)} ft`
          );
        }
      }
    };

    const onUp = (e: PointerEvent) => {
      if (e.button === 1) {
        if (isDraggingTentRef.current) {
          isDraggingTentRef.current = null;
          document.body.style.cursor = 'default';
        }
        if (isDraggingItemRef.current) {
          isDraggingItemRef.current = null;
          document.body.style.cursor = 'default';
        }
      }
    };

    // Scroll wheel: raises / lowers the selected item or tent wherever the cursor is (zooms when nothing is selected)
    const onWheel = (e: WheelEvent) => {
      const target = selectedRef.current;
      if (!target || focusRef.current) return; // Focused: the wheel zooms the camera instead

      if (target.kind === 'tent' && onUpdateTentPosition) {
        e.preventDefault();
        e.stopPropagation();

        // Fetch live tent from room so every successive scroll reads the new Z
        const liveTent = room.tents.find(t => t.id === target.tent.id) || target.tent;
        const currentZ = liveTent.position?.z ?? 0;
        const level = e.shiftKey ? null : stepShelfLevel({ kind: 'tent', tent: liveTent }, e.deltaY < 0 ? 1 : -1, room);
        if (level) {
          if (level.pos) onUpdateTentPosition(liveTent.id, level.pos, `🎪 ${liveTent.name}: shelf at ${level.pos.z.toFixed(1)} ft`);
          return;
        }
        const currentX = liveTent.position?.x ?? 1;
        const currentY = liveTent.position?.y ?? 1;

        const step = e.shiftKey ? 0.05 : 0.2;
        const dir = e.deltaY < 0 ? 1 : -1;
        const maxZ = Math.max(0, room.dimensions.height - liveTent.dimensions.height);
        const newZ = Math.round(Math.max(0, Math.min(maxZ, currentZ + dir * step)) * 100) / 100;

        onUpdateTentPosition(
          liveTent.id,
          { x: currentX, y: currentY, z: newZ },
          `🎪 ${liveTent.name} Height: ${newZ.toFixed(2)} ft (Z)`
        );
        return;
      }

      if (target.kind === 'item' && target.item.category !== 'prop' && onUpdateItemPosition) {
        e.preventDefault();
        e.stopPropagation();

        // Fetch live item from tent/room so every successive scroll reads the new Z
        const tent = target.tentId ? room.tents.find(t => t.id === target.tentId) : undefined;
        const liveItem = (tent ? tent.items : room.items).find(i => i.id === target.item.id) || target.item;
        const container = tent ? tent.dimensions : room.dimensions;
        if (isStorageShelf(liveItem)) return; // stands on its wheels
        const level = e.shiftKey ? null : stepShelfLevel({ kind: 'item', item: liveItem }, e.deltaY < 0 ? 1 : -1, room, tent);
        if (level) {
          if (level.pos) onUpdateItemPosition(liveItem.id, target.tentId, level.pos, `↕️ ${liveItem.name}: shelf at ${level.pos.z.toFixed(1)} ft`);
          return;
        }

        const currentZ = liveItem.position?.z ?? (isCeilingMounted(liveItem, container.height) ? Math.max(0, container.height - liveItem.dimensions.height - 0.2) : 0);
        const currentX = liveItem.position?.x ?? container.length / 2;
        const currentY = liveItem.position?.y ?? container.width / 2;

        const step = e.shiftKey ? 0.05 : 0.2;
        const dir = e.deltaY < 0 ? 1 : -1; // scroll up raises height, scroll down lowers height
        const maxZ = Math.max(0, container.height - liveItem.dimensions.height);
        const newZ = Math.round(Math.max(0, Math.min(maxZ, currentZ + dir * step)) * 100) / 100;

        onUpdateItemPosition(
          liveItem.id,
          target.tentId,
          { x: currentX, y: currentY, z: newZ },
          `↕️ ${liveItem.name} Height: ${newZ.toFixed(2)} ft (Z)`
        );
      }
    };

    const onMouseDown = (e: MouseEvent) => {
      if (e.button === 1) {
        e.preventDefault(); // no browser autoscroll: middle-drag moves the selection or pans the camera
      }
    };

    el.addEventListener('pointerdown', onDown);
    el.addEventListener('mousedown', onMouseDown);
    el.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);

    return () => {
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('mousedown', onMouseDown);
      el.removeEventListener('wheel', onWheel);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      document.body.style.cursor = 'default';
    };
  }, [gl, camera, room, onUpdateItemPosition]);

  return (
    <>
      <FollowCamera
        playerRef={playerRef}
        cameraYawRef={cameraYawRef}
        room={room}
        wheelBlockedRef={wheelBlockedRef}
        panBlockedRef={panBlockedRef}
        focusRef={focusRef}
        pickFocusRef={pickFocusRef}
        onFocusChange={f => onCameraFocusChange?.(f ? f.name : null)}
      />
      <OcclusionFader playerRef={playerRef} focusRef={focusRef} />
    </>
  );
}

const MAX_LIT_WINDOWS = 4;
const MAX_LIT_DOORS = 2;
const DOOR_OPENS_WITHIN_FT = 4.5; // matches DoorwayModel

/**
 * Time-of-day sun and sky outside. Indoors only real sources count: room lights, grow lights, windows and open
 * outside doors.
 */
function SceneLighting({
  room,
  simTime,
  houseShell,
  playerRef,
  selectedId,
  exteriorDoors,
}: {
  room: Room;
  simTime: number;
  houseShell?: HouseShellSpec;
  playerRef: React.MutableRefObject<PlayerState>;
  selectedId?: string | null;
  exteriorDoors: Array<{ side: WallSide; x: number; y: number }>;
}) {
  const date = new Date(simTime);
  const hour = date.getHours() + date.getMinutes() / 60;
  const daylight = getDaylightFromSimTime(simTime);
  const p = playerRef.current;
  const { length: L, width: W } = room.dimensions;
  const { camera } = useThree();
  // Outside once the camera has followed the cultivator out, so the room doesn't go dark while still in view.
  // Checked every frame: the swap shouldn't wait for the next sim tick.
  const isOutside = () => {
    if (p.x >= -0.1 && p.x <= L + 0.1 && p.y >= -0.1 && p.y <= W + 0.1) return false;
    const c = camera.position;
    return !(c.x > 0 && c.x < L && c.z > 0 && c.z < W && c.y < room.dimensions.height);
  };
  const [, relight] = useState(false);
  const playerOutside = isOutside();
  useFrame(() => { if (isOutside() !== playerOutside) relight(v => !v); });
  const exposed = playerOutside || room.environmentType === 'outdoor_garden' || room.environmentType === 'greenhouse';
  const growLights: Vec3[] = [];
  let roomGrowLights = 0;
  const addLights = (items: Item[], tent?: Tent) => {
    for (const it of items) {
      if (it.category === 'equipment' && it.type === 'grow_light' && it.powerOn && isLightScheduledOn(hour, it.schedule)) {
        if (!tent) roomGrowLights++;
        if (growLights.length >= MAX_GROW_LIGHTS) continue;
        const [x, y, z] = itemWorldPosition(it, room, tent);
        growLights.push([x, y - 0.1, z]);
      }
    }
  };
  room.tents.forEach(t => addLights(t.items, t));
  addLights(room.items);

  // The renderer's lamps shine straight through walls, so in an enclosed room only those on the cultivator's
  // side of them are lit. Outside light gets in through windows and open doors (OpeningLight).
  const enclosed = !room.environmentType || room.environmentType === 'indoor';
  const lightProps = room.items.filter((it): it is PropItem => isOutdoorLightProp(it));
  const litProps = enclosed ? lightProps.filter(it => isPropInsideRoom(it, room) !== playerOutside) : lightProps;

  const openings: Array<{ key: string; pos: Vec3; inward: [number, number]; size: number; door?: boolean }> = [];
  if (enclosed && !playerOutside) {
    const inwardOf: Record<WallSide, [number, number]> = { back: [0, 1], front: [0, -1], left: [1, 0], right: [-1, 0] };
    const mouth = (x: number, height: number, z: number, side: WallSide): Vec3 => [x + inwardOf[side][0] * 0.3, height, z + inwardOf[side][1] * 0.3];
    for (const it of room.items) {
      if (openings.length >= MAX_LIT_WINDOWS) break;
      if (it.category !== 'prop' || it.propType !== 'window' || !it.position) continue;
      const { x, y, z } = it.position;
      const gaps: Array<[WallSide, number]> = [['back', y], ['front', W - y], ['left', x], ['right', L - x]];
      const [side, gap] = gaps.reduce((a, b) => (Math.abs(b[1]) < Math.abs(a[1]) ? b : a));
      if (Math.abs(gap) > 1) continue; // not on an outside wall
      const s = it.scale ?? 1;
      // size 1 = a standard 3.2 × 3.4 ft window
      openings.push({ key: it.id, pos: mouth(x, z, y, side), inward: inwardOf[side], size: (it.dimensions.length * it.dimensions.height * s * s) / 11 });
    }
    exteriorDoors.slice(0, MAX_LIT_DOORS).forEach((d, i) => openings.push({
      key: `door-${i}`, pos: mouth(d.x, 5.5, d.y, d.side), inward: inwardOf[d.side], size: 1.8, door: true
    }));
  }
  // What's outside an opening: daylight, a trace of night sky, and any lamps near it
  const outsideLightAt = ([x, , z]: Vec3) => {
    const lamps = lightProps.filter(it => !isPropInsideRoom(it, room)).reduce((sum, it) => {
      const d = Math.hypot((it.position?.x ?? 0) - x, (it.position?.y ?? 0) - z);
      return sum + getEffectiveOutdoorLightOutput(it, daylight) * Math.max(0, 1 - d / 16);
    }, 0);
    return 0.01 + daylight + Math.min(0.2, lamps * 0.1);
  };

  // How well the room's own lights cover it (1 = one per ~170 sq ft). It drives the bounced light, which is all
  // that reaches corners: with everything off an indoor room is almost black.
  const roomOutput = litProps.reduce((sum, it) => sum + getEffectiveOutdoorLightOutput(it, daylight), 0)
    + roomGrowLights * 0.7
    + openings.reduce((sum, o) => sum + (o.door ? 0 : o.size * outsideLightAt(o.pos) * 0.8), 0);
  const indoorLight = Math.min(1.3, (roomOutput * 170) / Math.max(120, L * W));

  const biome = houseShell?.biome || 'temperate_forest';
  const daySkyHex = biome === 'arid_desert' ? '#fcd34d' : biome === 'coastal_pacific' ? '#94a3b8' : '#7dd3fc';
  const sky = exposed
    ? new THREE.Color('#0b1020').lerp(new THREE.Color(daySkyHex), daylight)
    : new THREE.Color('#05070b').lerp(new THREE.Color('#334155'), daylight * 0.6);

  return (
    <>
      <color attach="background" args={[sky]} />
      <fog attach="fog" args={[sky.getStyle(), 44, 140]} />
      {/* Image-based fill and reflections; the flat fills are lower than before since the environment adds light */}
      <SceneEnvironment exposed={exposed} daylight={daylight} indoorLight={indoorLight} biome={biome} />
      <hemisphereLight args={['#e0f2fe', '#1c1917', exposed ? 0.2 + daylight * 0.45 : 0.28 + indoorLight * 0.5]} />
      <ambientLight intensity={exposed ? 0.1 + daylight * 0.15 : 0.2 + indoorLight * 0.2} />
      <KeyLight room={room} exposed={exposed} daylight={daylight} indoorLight={indoorLight} />
      {growLights.map((pos, i) => (
        <GrowLightSpot key={i} position={pos} />
      ))}
      <OutdoorLightPoolRig
        items={litProps}
        daylight={daylight}
        playerPos={p}
        selectedId={selectedId}
      />
      {openings.map(o => (
        <OpeningLight
          key={o.key}
          position={o.pos}
          inward={o.inward}
          strength={o.size * outsideLightAt(o.pos) * 30}
          color={daylight > 0.1 ? '#e8f3ff' : '#ffe3b8'}
          openFor={o.door ? () => (Math.hypot(p.x - o.pos[0], p.y - o.pos[2]) < DOOR_OPENS_WITHIN_FT ? 1 : 0) : undefined}
        />
      ))}
      <ShadowManager />
      <ContactShadowDecal room={room} />
    </>
  );
}

/** Every world-anchored label in the room: tent names, doors, harvest-ready badges, action popups. */
function buildWorldLabels(
  room: Room,
  doorways: Doorway[],
  floatingTexts: FloatingText[],
  hoveredId: string | null,
  tempUnit: 'F' | 'C',
  showTentStats: boolean,
  simTime: number
): WorldLabel[] {
  const labels: WorldLabel[] = [];
  for (const tent of room.tents) {
    const [ox, oy, oz] = tentWorldOrigin(tent, room);
    const { climate } = tent;
    // VPD is coloured by the zone that suits this tent's crop
    const vpdZone = getVpdZone(climate.vpdKpa, tent.items.some(i => i.category === 'mushroom') ? 'mushroom' : 'plant');
    labels.push({
      id: `tent-${tent.id}`,
      position: [ox + tent.dimensions.length / 2, oy + tent.dimensions.height + 0.3, oz + tent.dimensions.width / 2],
      text: `⛺ ${tent.name}`,
      variant: hoveredId === tent.id ? 'tentActive' : 'tent',
      stats: showTentStats ? [
        { icon: '🌡️', value: tempUnit === 'F' ? `${climate.tempF.toFixed(1)}°F` : `${climate.tempC.toFixed(1)}°C`, className: 'text-amber-300' },
        { icon: '💧', value: `${Math.round(climate.rh)}%`, className: 'text-cyan-300' },
        { icon: '🌿', value: `${climate.vpdKpa.toFixed(2)} kPa`, className: vpdZone.color },
        { icon: '🌫️', value: `${Math.round(climate.co2Ppm || 0)} ppm`, className: 'text-purple-300' }
      ] : undefined
    });
  }
  for (const door of doorways) {
    const coords = getDoorFloorCoords(door, room);
    const isAdd = door.roomId === 'ADD_ROOM';
    labels.push({
      id: door.id ? `door-${door.id}` : `door-${door.side}-${Math.round(coords.x)}-${Math.round(coords.y)}`,
      position: [coords.x, 7.4, coords.y],
      text: door.label,
      variant: isAdd ? 'doorAdd' : 'door'
    });
  }
  for (const stair of room.stairs || []) {
    labels.push({
      id: `stair-${stair.id}`,
      position: [stair.x, stair.direction === 'up' ? 6.2 : 3.4, stair.y],
      text: stair.label || (stair.direction === 'up' ? '⬆️ Stairs Up' : '⬇️ Stairs Down'),
      variant: hoveredId === stair.id ? 'tentActive' : 'door'
    });
  }
  const roomItems = [...room.items, ...room.tents.flatMap(t => t.items)];
  const lightAt = createRoomPlantLight(room, simTime);
  const addBadges = (items: Item[], tent?: Tent) => {
    // Plants in a tray or bed share its badge (a tray can hold hundreds of them)
    const rackTallies = new Map<string, { ready: number; sprouted: boolean; issues: Map<string, number>; critical: boolean }>();
    for (const item of items) {
      if (item.category !== 'plant' && item.category !== 'mushroom') continue;
      if (item.category === 'plant' && item.rackSlot) {
        const tally = rackTallies.get(item.rackSlot.rackId) ?? { ready: 0, sprouted: false, issues: new Map<string, number>(), critical: false };
        if (isCropHarvestReady(item)) tally.ready++;
        if (item.stage !== 'germination') tally.sprouted = true;
        const issues = getCropIssues(item, (tent ?? room).climate, items, roomItems, simTime, tent ? undefined : lightAt(item));
        if (issues.length > 0) {
          const text = issueBadgeText(issues[0]);
          tally.issues.set(text, (tally.issues.get(text) ?? 0) + 1);
          tally.critical ||= issues[0].severity === 'critical';
        }
        rackTallies.set(item.rackSlot.rackId, tally);
        continue;
      }
      const [x, y, z] = itemWorldPosition(item, room, tent);
      const top = y + item.dimensions.height + 0.4;
      const ready = isCropHarvestReady(item);
      if (ready) labels.push({ id: `ready-${item.id}`, position: [x, top, z], text: '✂', variant: 'badge' });
      // Most severe problem first, with a count of any others (all are listed in the hover tooltip)
      const issues = getCropIssues(item, (tent ?? room).climate, items, roomItems, simTime, tent ? undefined : lightAt(item));
      if (issues.length > 0) {
        labels.push({
          id: `issue-${item.id}`,
          position: [x, ready ? top + 0.9 : top, z],
          text: `${issues[0].severity === 'critical' ? '⛔' : '⚠'} ${issueBadgeText(issues[0])}${issues.length > 1 ? ` +${issues.length - 1}` : ''}`,
          variant: issues[0].severity === 'critical' ? 'issueCritical' : 'issueWarning'
        });
      }
    }
    for (const [rackId, tally] of rackTallies) {
      const rack = items.find(i => i.id === rackId);
      if (!rack) continue;
      const [x, y, z] = itemWorldPosition(rack, room, tent);
      const top = y + rack.dimensions.height + 0.4;
      if (tally.ready > 0) labels.push({ id: `ready-${rackId}`, position: [x, top, z], text: `✂ ${tally.ready}`, variant: 'badge' });
      if (tally.issues.size > 0) {
        // The most common problem, and how many plants in it have any problem
        const [text] = [...tally.issues.entries()].sort((a, b) => b[1] - a[1])[0];
        const affected = [...tally.issues.values()].reduce((a, b) => a + b, 0);
        labels.push({
          id: `issue-${rackId}`,
          position: [x, tally.ready > 0 ? top + 0.9 : top, z],
          text: `${tally.critical ? '⛔' : '⚠'} ${text} · ${affected} ${tally.sprouted ? 'plant' : 'seed'}${affected === 1 ? '' : 's'}`,
          variant: tally.critical ? 'issueCritical' : 'issueWarning'
        });
      }
    }
  };
  room.tents.forEach(t => addBadges(t.items, t));
  addBadges(room.items);

  // Each humidity dome is its own microclimate: small readings just above the dome
  const addDomeLabels = (items: Item[], tent?: Tent) => {
    const climate = (tent ?? room).climate;
    for (const tray of items) {
      if (!isSeedTray(tray) || !tray.dome) continue;
      const [x, y, z] = itemWorldPosition(tray, room, tent);
      const micro = getTrayMicroclimate(tray, items, tent ? climate : { ...climate, lightPPFD: lightAt(tray).ppfd }, { simTime });
      const tempC = ((micro.tempF - 32) * 5) / 9;
      labels.push({
        id: `dome-${tray.id}`,
        position: [x, y + tray.dimensions.height + 0.05, z],
        text: '',
        variant: 'dome',
        stats: [
          { icon: 'temp', value: tempUnit === 'F' ? `${micro.tempF.toFixed(1)}°F` : `${tempC.toFixed(1)}°C`, className: micro.isOverheating ? 'text-rose-300' : 'text-amber-300' },
          { icon: 'rh', value: `${micro.rh}%`, className: 'text-cyan-300' },
          { icon: 'vpd', value: `${micro.vpdKpa.toFixed(2)} kPa`, className: getVpdZone(micro.vpdKpa, 'plant').color },
          { icon: 'co2', value: `${Math.round(climate.co2Ppm || 0)} ppm`, className: 'text-purple-300' }
        ]
      });
    }
  };
  if (showTentStats) {
    room.tents.forEach(t => addDomeLabels(t.items, t));
    addDomeLabels(room.items);
  }

  // Add 3D Overhead Labels for NPCs (Residents & Workers)
  const addPersonLabels = (items: Item[], tent?: Tent) => {
    for (const item of items) {
      if (item.category !== 'person') continue;
      const person = item as PersonItem;
      const [x, y, z] = itemWorldPosition(item, room, tent);
      const top = y + (item.dimensions?.height || 5.8) + 0.6;
      const role = person.role || 'resident';
      const meta = ROLE_METADATA[role] || ROLE_METADATA.resident;
      const roleIcon = meta.badge.split(' ')[0];
      labels.push({
        id: `npc-${item.id}`,
        position: [x, top, z],
        text: `${roleIcon} ${person.name.split(' ')[0]}`,
        subText: person.currentAction || meta.title,
        variant: 'npc'
      });
    }
  };
  room.tents.forEach(t => addPersonLabels(t.items, t));
  addPersonLabels(room.items);

  for (const ft of floatingTexts) {
    labels.push({ id: ft.id, position: [ft.x, 4.5, ft.y], text: ft.text, variant: 'float', color: ft.color });
  }
  return labels;
}

/** People off shift or on a break are elsewhere, so they aren't drawn (their last tick's duty status). */
const isInGrowSpace = (item: Item) => item.category !== 'person' || !item.dutyStatus || item.dutyStatus === 'working';

function SceneContent(props: GameSceneProps & { labels: WorldLabel[]; labelRegistry: LabelRegistry }) {
  const { room, houseShell, outside, simTime, doorways, hoveredId, buildPreview, playerRef, cameraYawRef, onHover, onClickItem, onClickTent, onClickDoor, onRightClickDoor, onClickWall, onClickStair, onClickFloor, onFloorHover, onRightClickItem, onRightClickTent, labels, labelRegistry } = props;
  const sel = props.selectedTarget;
  const selectedId = !sel ? null
    : sel.kind === 'item' ? sel.item.id
    : sel.kind === 'tent' ? sel.tent.id
    : sel.kind === 'door' ? (sel.door.id || sel.door.roomId)
    : null;
  const hour = new Date(simTime).getHours();
  const daylight = getDaylightFromSimTime(simTime);
  const biome = houseShell?.biome || 'temperate_forest';
  const allDoorOpenings = doorways
    .filter(d => d.roomId !== 'ADD_ROOM')
    .map(d => {
      const c = getDoorFloorCoords(d, room);
      return { side: d.side, x: c.x, y: c.y };
    });
  const exteriorDoors = doorways
    .filter(d => d.isExterior)
    .map(d => {
      const c = getDoorFloorCoords(d, room);
      return { side: d.side, x: c.x, y: c.y };
    });

  // Open-world distance check: keep props near the player (or selected/hovered) rendered
  const isWithinViewRadius = (item: Item) => {
    if (item.category !== 'prop') return true;
    if (selectedId === item.id || hoveredId === item.id) return true;
    const pos = item.position;
    if (!pos) return true;
    return Math.hypot(pos.x - playerRef.current.x, pos.y - playerRef.current.y) <= OPEN_WORLD_PROP_RADIUS_FT;
  };

  const handleFloorClick = (e: ThreeEvent<MouseEvent>) => {
    // The lawn runs under the room floor and shares this handler: only the surface hit first counts,
    // or one click would place two of everything
    e.stopPropagation();
    if (e.delta > DRAG_CLICK_THRESHOLD_PX) return;
    onClickFloor(e.point.x, e.point.z);
  };

  const handleFloorMove = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    if (onFloorHover) onFloorHover(e.point.x, e.point.z);
  };

  return (
    <>
      <SceneLighting room={room} simTime={simTime} houseShell={houseShell} playerRef={playerRef} selectedId={selectedId} exteriorDoors={exteriorDoors} />
      <CameraRig playerRef={playerRef} cameraYawRef={cameraYawRef} room={room} selectedTarget={props.selectedTarget} hoverTarget={props.hoverTarget} onUpdateItemPosition={props.onUpdateItemPosition} onUpdateTentPosition={props.onUpdateTentPosition} onCameraFocusChange={props.onCameraFocusChange} />
      <RoomModel
        room={room}
        houseShell={houseShell}
        outside={outside}
        onFloorClick={handleFloorClick}
        onFloorHover={onFloorHover ? handleFloorMove : undefined}
        doorSides={doorways.map(d => d.side)}
        doorOpenings={allDoorOpenings}
        exteriorDoors={exteriorDoors}
        outsideDoorSide={doorways.find(d => d.isExterior)?.side}
        playerRef={playerRef}
      />
      {doorways.map((door, idx) => (
        <DoorwayModel
          key={door.id || `${door.side}-${door.roomId}-${idx}`}
          door={door}
          room={room}
          playerRef={playerRef}
          highlighted={hoveredId === (door.id || door.roomId)}
          selected={selectedId === (door.id || door.roomId)}
          onClick={onClickDoor}
          onRightClick={onRightClickDoor}
          onHover={d => onHover(d ? { kind: 'door', door: d } : null)}
        />
      ))}
      {(room.interiorWalls || []).map(wall => (
        <InteriorWallModel
          key={wall.id}
          wall={wall}
          roomHeight={room.dimensions.height}
          playerRef={playerRef}
          highlighted={hoveredId === wall.id}
          previewDoorOffsetFt={buildPreview?.kind === 'interior_door' && buildPreview.wallId === wall.id ? buildPreview.offsetFt : null}
          onClick={onClickWall}
          onHover={w => onHover(w ? { kind: 'wall', wall: w } : null)}
        />
      ))}
      {(room.stairs || []).map(stair => (
        <StaircaseModel
          key={stair.id}
          stair={stair}
          roomHeight={room.dimensions.height}
          highlighted={hoveredId === stair.id}
          onClick={onClickStair}
          onHover={s => onHover(s ? { kind: 'stair', stair: s } : null)}
        />
      ))}
      {buildPreview?.kind === 'wall' && (
        <InteriorWallModel wall={buildPreview.wall} roomHeight={room.dimensions.height} isPreview />
      )}
      {buildPreview?.kind === 'door' && (
        <DoorwayModel door={buildPreview.door} room={room} isPreview />
      )}
      {buildPreview?.kind === 'stair' && (
        <StaircaseModel stair={buildPreview.stair} roomHeight={room.dimensions.height} isPreview />
      )}
      {buildPreview?.kind === 'prop' && (
        <group position={[buildPreview.prop.position?.x ?? 0, buildPreview.prop.position?.z ?? 0, buildPreview.prop.position?.y ?? 0]}>
          <PropModel prop={buildPreview.prop} biome={biome} daylight={daylight} isPreview />
        </group>
      )}
      {props.placing && props.onPlace && (
        <MousePlacer
          key={props.placing.kind === 'tent' ? props.placing.tent.id : props.placing.item.id}
          placing={props.placing}
          room={room}
          floorOnly={props.placeOnFloor}
          onPlace={props.onPlace}
        />
      )}
      {room.tents.map(tent => (
        <group key={tent.id}>
          {/* Tagged so the follow camera's occlusion fader can fade the tent shell (not its contents) */}
          <group userData={{ ...TENT_USER_DATA, tentId: tent.id }}>
            <TentModel
              tent={tent}
              origin={tentWorldOrigin(tent, room)}
              highlighted={hoveredId === tent.id || selectedId === tent.id}
              onClick={onClickTent}
              onRightClick={onRightClickTent}
              onHover={t => onHover(t ? { kind: 'tent', tent: t } : null)}
            />
          </group>
          {tent.items.filter(isInGrowSpace).map(item => (
            <ItemNode key={item.id} item={item} room={room} tent={tent} hour={hour} daylight={daylight} hovered={hoveredId === item.id} selected={selectedId === item.id} onHover={onHover} onClickItem={onClickItem} onRightClickItem={onRightClickItem} playerRef={playerRef} />
          ))}
          {tent.items.map(item => item.category === 'equipment' && item.type === 'exhaust_fan' && item.exhaustTo === 'outdoors'
            ? <ExhaustDuctModel key={`duct-${item.id}`} eq={item} room={room} tent={tent} />
            : null)}
          {tent.items.map(item => item.category === 'equipment' && item.type === 'nutrient_reservoir'
            ? <FeedLinesModel key={`feed-${item.id}`} eq={item} room={room} tent={tent} />
            : null)}
        </group>
      ))}
      {room.items.map(item => item.category === 'equipment' && item.type === 'exhaust_fan' && item.exhaustTo === 'outdoors'
        ? <ExhaustDuctModel key={`duct-${item.id}`} eq={item} room={room} />
        : null)}
      {room.items.map(item => item.category === 'equipment' && item.type === 'nutrient_reservoir'
        ? <FeedLinesModel key={`feed-${item.id}`} eq={item} room={room} />
        : null)}
      {room.items.filter(item => isInGrowSpace(item) && isWithinViewRadius(item)).map(item => (
        <ItemNode key={item.id} item={item} room={room} hour={hour} daylight={daylight} hovered={hoveredId === item.id} selected={selectedId === item.id} biome={biome} onHover={onHover} onClickItem={onClickItem} onRightClickItem={onRightClickItem} playerRef={playerRef} />
      ))}
      {room.items.map(item => {
        const ductTent = getDuctTargetTent(room, item);
        return ductTent ? <HoseModel key={`hose-${item.id}`} eq={item as EquipmentItem} tent={ductTent} room={room} /> : null;
      })}
      {/* isPlayer: the occlusion fader hides the cultivator when it blocks the view of a focused object */}
      <group userData={{ ...CASTS_SHADOW_USER_DATA, isPlayer: true }}>
        <PlayerAvatar playerRef={playerRef} moveStepRef={props.moveStepRef} />
      </group>
      <LabelProjector labels={labels} registry={labelRegistry} />
    </>
  );
}

export function GameScene(props: GameSceneProps) {
  const labelRegistry: LabelRegistry = useRef(new Map<string, HTMLDivElement>());
  const labels = buildWorldLabels(props.room, props.doorways, props.floatingTexts, props.hoveredId, props.tempUnit, props.showTentStats, props.simTime);
  return (
    <div className="absolute inset-0">
      <Canvas
        dpr={[1, 2]}
        shadows="percentage"
        camera={{ fov: 50, near: 0.1, far: 400, position: [8, 15, 22] }}
        onPointerMissed={e => {
          props.onHover(null);
          if (e.button === 0) props.onDeselect(); // Left click on empty space
        }}
      >
        <SceneContent {...props} labels={labels} labelRegistry={labelRegistry} />
      </Canvas>
      <LabelLayer labels={labels} registry={labelRegistry} />
    </div>
  );
}
