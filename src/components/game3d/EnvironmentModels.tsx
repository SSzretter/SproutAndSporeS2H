import React, { useRef } from 'react';
import { useFrame, ThreeEvent } from '@react-three/fiber';
import { Grid } from '@react-three/drei';
import * as THREE from 'three';
import { HouseShellSpec, InteriorWall, OutsideConditions, Room, Staircase, Tent } from '../../types/sim';
import { Vec3 } from './coords';
import { AssetSlot, BreakerPanel, CagedWorkLight, RollerShutter } from './AssetModels';
import type { WallSide } from '../../types/sim';
import { roomSurfaces, SurfaceKind, useSurfaceMaps } from './surfaceTextures';
import { GardenSurroundings, HouseExteriorGrounds } from './OutdoorModels';
import { getRoomFloorLevel } from '../../utils/houseGenerator';
import { getDoorFloorCoords } from '../../utils/roomDoorways';

/**
 * A vertical wall panel that fades out whenever the camera is on its outward side,
 * so the camera can always see into rooms and tents.
 */
function FadingWall({
  center,
  width,
  height,
  normal,
  color,
  opacity,
  metalness = 0,
  fadedOpacity = 0.04,
  surface,
  nonInteractive = false
}: {
  center: Vec3;
  width: number;
  height: number;
  normal: [number, number]; // outward normal on the floor plane (x, z)
  color: string;
  opacity: number;
  metalness?: number;
  fadedOpacity?: number;
  surface?: SurfaceKind; // textured finish; `color` is used without one
  nonInteractive?: boolean;
}) {
  const maps = useSurfaceMaps(surface, width, height);
  const matRef = useRef<THREE.MeshStandardMaterial>(null);
  const meshRef = useRef<THREE.Mesh>(null);
  const worldCenter = useRef(new THREE.Vector3());
  const initialized = useRef(false);
  const rotationY = Math.atan2(normal[0], normal[1]);

  useFrame(({ camera }) => {
    if (!matRef.current || !meshRef.current) return;
    meshRef.current.getWorldPosition(worldCenter.current);
    const toCamX = camera.position.x - worldCenter.current.x;
    const toCamZ = camera.position.z - worldCenter.current.z;
    const facesCamera = toCamX * normal[0] + toCamZ * normal[1] > 0;
    const target = facesCamera ? fadedOpacity : opacity;
    // Snap on the first frame so walls never start opaque between the camera and the room
    matRef.current.opacity = initialized.current ? matRef.current.opacity + (target - matRef.current.opacity) * 0.15 : target;
    initialized.current = true;
    matRef.current.depthWrite = matRef.current.opacity > 0.9;
  });

  return (
    <mesh
      ref={meshRef}
      position={center}
      rotation={[0, rotationY, 0]}
      raycast={nonInteractive ? () => null : undefined}
    >
      <planeGeometry args={[width, height]} />
      <meshStandardMaterial
        ref={matRef}
        color={maps ? maps.color : color}
        map={maps?.map ?? null}
        normalMap={maps?.normalMap ?? null}
        normalScale={maps?.normalScale}
        roughnessMap={maps?.roughnessMap ?? null}
        aoMap={maps?.aoMap ?? null}
        transparent
        opacity={opacity}
        metalness={metalness}
        roughness={maps ? 1 : 0.6}
        side={THREE.DoubleSide}
      />
    </mesh>
  );
}

function Walls({ length, width, height, color, opacity, metalness, surface }: { length: number; width: number; height: number; color: string; opacity: number; metalness?: number; surface?: SurfaceKind }) {
  const h = height / 2;
  const common = { height, color, opacity, metalness, surface };
  return (
    <>
      <FadingWall center={[length / 2, h, 0]} width={length} normal={[0, -1]} {...common} />
      <FadingWall center={[length / 2, h, width]} width={length} normal={[0, 1]} {...common} />
      <FadingWall center={[0, h, width / 2]} width={width} normal={[-1, 0]} {...common} />
      <FadingWall center={[length, h, width / 2]} width={width} normal={[1, 0]} {...common} />
    </>
  );
}

/** Plain or textured floor plane, `L` × `W` feet centred on the room. */
function RoomFloor({ L, W, color, surface, onClick, onPointerMove }: { L: number; W: number; color: string; surface?: SurfaceKind; onClick: (e: ThreeEvent<MouseEvent>) => void; onPointerMove?: (e: ThreeEvent<PointerEvent>) => void }) {
  const maps = useSurfaceMaps(surface, L, W);
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[L / 2, 0, W / 2]} onClick={onClick} onPointerMove={onPointerMove}>
      <planeGeometry args={[L, W]} />
      <meshStandardMaterial
        color={maps ? maps.color : color}
        map={maps?.map ?? null}
        normalMap={maps?.normalMap ?? null}
        normalScale={maps?.normalScale}
        roughnessMap={maps?.roughnessMap ?? null}
        aoMap={maps?.aoMap ?? null}
        roughness={maps ? 1 : 0.95}
      />
    </mesh>
  );
}

/**
 * Ceiling at height `H`, facing down only: from above (the overview camera) it is back-facing and not drawn,
 * so the room stays visible. It never takes clicks.
 */
function RoomCeiling({ L, W, H, surface }: { L: number; W: number; H: number; surface: SurfaceKind }) {
  const maps = useSurfaceMaps(surface, L, W);
  if (!maps) return null;
  return (
    <mesh rotation={[Math.PI / 2, 0, 0]} position={[L / 2, H, W / 2]} raycast={() => null}>
      <planeGeometry args={[L, W]} />
      <meshStandardMaterial color={maps.color} map={maps.map} normalMap={maps.normalMap} normalScale={maps.normalScale} roughnessMap={maps.roughnessMap} aoMap={maps.aoMap} roughness={1} />
    </mesh>
  );
}

/**
 * Utility corner of an indoor room: a breaker panel on the back wall near the left corner and a caged work
 * light hanging from the ceiling in front of it. The light runs along the back wall unless a door there would
 * put it in the way, in which case it runs along the left wall.
 */
function RoomFixtures({ room, doorSides }: { room: Room; doorSides: WallSide[] }) {
  const { length: L, width: W, height: H } = room.dimensions;
  if (L < 6 || W < 6 || H < 6.5) return null;
  const lightSpan = 3.9; // the work light's length in feet
  const backBlocked = doorSides.includes('back') && L / 2 - 1.8 < 0.3 + lightSpan;
  const leftBlocked = doorSides.includes('left') && W / 2 - 1.8 < 0.3 + lightSpan;
  const alongLeft = backBlocked && !leftBlocked;
  const lightPos: Vec3 = alongLeft ? [1.4, H, 0.3 + lightSpan / 2] : [0.3 + lightSpan / 2, H, 1.4];
  return (
    <group>
      <group position={[1.3, 4.6, 0]}>
        <AssetSlot fallback={null}>
          <BreakerPanel />
        </AssetSlot>
      </group>
      <group position={lightPos} rotation={[0, alongLeft ? Math.PI / 2 : 0, 0]}>
        <AssetSlot fallback={null}>
          <CagedWorkLight lit />
        </AssetSlot>
      </group>
    </group>
  );
}

/** Low wooden garden fence: posts every 2 ft and two rails, with a 3 ft gap at each doorway. */
function GardenFence({ L, W, doorSides }: { L: number; W: number; doorSides: WallSide[] }) {
  const GAP = 1.6; // half the opening at a door
  const sides: Array<{ side: WallSide; from: [number, number]; to: [number, number] }> = [
    { side: 'back', from: [0, 0], to: [L, 0] },
    { side: 'front', from: [0, W], to: [L, W] },
    { side: 'left', from: [0, 0], to: [0, W] },
    { side: 'right', from: [L, 0], to: [L, W] },
  ];
  const posts: Array<[number, number]> = [];
  const rails: Array<{ c: [number, number]; len: number; alongX: boolean }> = [];
  for (const { side, from, to } of sides) {
    const alongX = from[1] === to[1];
    const len = alongX ? L : W;
    const at = (t: number): [number, number] => (alongX ? [t, from[1]] : [from[0], t]);
    const door = doorSides.includes(side);
    const open = (t: number) => door && Math.abs(t - len / 2) < GAP;
    for (let t = 0; t <= len + 1e-6; t += 2) if (!open(t)) posts.push(at(Math.min(len, t)));
    if (door) posts.push(at(len / 2 - GAP), at(len / 2 + GAP));
    const spans: Array<[number, number]> = door ? [[0, len / 2 - GAP], [len / 2 + GAP, len]] : [[0, len]];
    for (const [t0, t1] of spans) rails.push({ c: at((t0 + t1) / 2), len: t1 - t0, alongX });
  }
  return (
    <group>
      {posts.map(([x, z], i) => (
        <mesh key={i} position={[x, 0.8, z]}>
          <boxGeometry args={[0.18, 1.6, 0.18]} />
          <meshStandardMaterial color="#7a6048" roughness={0.95} />
        </mesh>
      ))}
      {rails.flatMap(({ c, len, alongX }, i) =>
        [0.55, 1.3].map(y => (
          <mesh key={`${i}-${y}`} position={[c[0], y, c[1]]} raycast={() => null}>
            <boxGeometry args={alongX ? [len, 0.14, 0.06] : [0.06, 0.14, len]} />
            <meshStandardMaterial color="#8a6e52" roughness={0.95} />
          </mesh>
        ))
      )}
    </group>
  );
}

/**
 * Auto-generated outer House Shell wrapping indoor rooms: concrete plinth, entry porch aligned
 * to the exterior door, camera-fading siding facades, and a pitched/parapet roof that fades cleanly
 * whenever looking down or inward so interior grow spaces are never obstructed.
 */
function computeShellBounds(
  L: number,
  W: number,
  houseShell: HouseShellSpec,
  outsideDoorSide?: WallSide
): { shellL: number; shellW: number; minX: number; maxX: number; minZ: number; maxZ: number; cx: number; cz: number; side: WallSide } {
  const shellL = Math.max(houseShell.footprintLengthFt, L + 1.5);
  const shellW = Math.max(houseShell.footprintWidthFt, W + 1.5);
  const side = outsideDoorSide || 'left';

  let minX = (L - shellL) / 2;
  let minZ = (W - shellW) / 2;
  if (outsideDoorSide) {
    if (side === 'left') minX = -0.75;
    else if (side === 'right') minX = L + 0.75 - shellL;
    else if (side === 'back') minZ = -0.75;
    else minZ = W + 0.75 - shellW;
  }
  const maxX = minX + shellL;
  const maxZ = minZ + shellW;
  return {
    shellL,
    shellW,
    minX,
    maxX,
    minZ,
    maxZ,
    cx: (minX + maxX) / 2,
    cz: (minZ + maxZ) / 2,
    side
  };
}

function HouseShellExterior({
  L,
  W,
  H,
  houseShell,
  outsideDoorSide,
  groundY = 0,
  isBasement = false,
  bounds
}: {
  L: number;
  W: number;
  H: number;
  houseShell: HouseShellSpec;
  outsideDoorSide?: WallSide;
  groundY?: number;
  isBasement?: boolean;
  bounds?: ReturnType<typeof computeShellBounds>;
}) {
  const { shellL, shellW, minX, maxX, minZ, maxZ, cx, cz, side } =
    bounds || computeShellBounds(L, W, houseShell, outsideDoorSide);
  const aboveGradeH = houseShell.stories === 2 ? Math.max(H + 0.8, 18.5) : Math.max(H + 0.8, 9.5);
  const baseBottomY = Math.min(0, groundY);
  const shellTopY = Math.max(H + 0.8, groundY + aboveGradeH);
  const shellH = shellTopY - baseBottomY;
  const shellCenterY = baseBottomY + shellH / 2;

  const roofMatRef = useRef<THREE.MeshStandardMaterial>(null);
  useFrame(({ camera }) => {
    if (!roofMatRef.current) return;
    // Fade the roof out when inside or looking from above so rooms stay visible
    const insideFootprint =
      camera.position.x > minX - 2 &&
      camera.position.x < maxX + 2 &&
      camera.position.z > minZ - 2 &&
      camera.position.z < maxZ + 2;
    const lookingDown = camera.position.y > H + 1.5;
    const target = insideFootprint || lookingDown ? 0.04 : 0.92;
    roofMatRef.current.opacity += (target - roofMatRef.current.opacity) * 0.16;
    roofMatRef.current.depthWrite = roofMatRef.current.opacity > 0.85;
  });

  const isFlat = houseShell.style === 'adobe' || houseShell.style === 'townhouse';
  const roofH = isFlat ? 1.1 : Math.max(3.2, Math.min(7.5, shellW * houseShell.roofPitch * 0.45));

  // Entry porch coordinates aligned right outside the exterior doorway (only when an outside door exists)
  const porchPos: Vec3 =
    side === 'left' ? [minX - 2.2, groundY + 0.2, W / 2]
      : side === 'right' ? [maxX + 2.2, groundY + 0.2, W / 2]
      : side === 'back' ? [L / 2, groundY + 0.2, minZ - 2.2]
      : [L / 2, groundY + 0.2, maxZ + 2.2];
  const porchArgs: [number, number, number] =
    side === 'left' || side === 'right' ? [4.4, 0.45, 7.5] : [7.5, 0.45, 4.4];

  return (
    <group>
      {/* Foundation Sill / Stem Wall Band at grade */}
      <mesh position={[cx, groundY + 0.18, cz]} raycast={() => null}>
        <boxGeometry args={[shellL + 0.6, 0.4, shellW + 0.6]} />
        <meshStandardMaterial color="#44403c" roughness={0.95} />
      </mesh>

      {/* Opaque house subfloor deck at grade (or basement slab) so terrain never shows inside the shell */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[cx, isBasement ? -0.04 : groundY - 0.02, cz]} raycast={() => null}>
        <planeGeometry args={[shellL, shellW]} />
        <meshStandardMaterial color="#27272a" roughness={0.95} />
      </mesh>

      {/* Partially-below-ground concrete basement stem wall collar visible above basement ceiling */}
      {isBasement && (
        <mesh position={[cx, Math.max(0.5, groundY / 2), cz]} raycast={() => null}>
          <boxGeometry args={[shellL + 0.4, groundY, shellW + 0.4]} />
          <meshStandardMaterial color="#52525b" transparent opacity={0.22} roughness={0.95} depthWrite={false} />
        </mesh>
      )}

      {/* Exterior Entry Porch Platform (only rendered once an exterior door is placed) */}
      {outsideDoorSide && (
        <mesh position={porchPos} raycast={() => null}>
          <boxGeometry args={porchArgs} />
          <meshStandardMaterial color="#78716c" roughness={0.92} />
        </mesh>
      )}

      {/* Corner Trim Posts */}
      {(
        [
          [minX, minZ],
          [maxX, minZ],
          [minX, maxZ],
          [maxX, maxZ]
        ] as Array<[number, number]>
      ).map(([px, pz], idx) => (
        <mesh key={idx} position={[px, shellCenterY, pz]} raycast={() => null}>
          <boxGeometry args={[0.38, shellH, 0.38]} />
          <meshStandardMaterial color={houseShell.trimColor} roughness={0.75} />
        </mesh>
      ))}

      {/* Camera-Fading Exterior Siding Facades */}
      <FadingWall center={[cx, shellCenterY, minZ]} width={shellL} height={shellH} normal={[0, -1]} color={houseShell.sidingColor} opacity={0.94} fadedOpacity={0.03} nonInteractive />
      <FadingWall center={[cx, shellCenterY, maxZ]} width={shellL} height={shellH} normal={[0, 1]} color={houseShell.sidingColor} opacity={0.94} fadedOpacity={0.03} nonInteractive />
      <FadingWall center={[minX, shellCenterY, cz]} width={shellW} height={shellH} normal={[-1, 0]} color={houseShell.sidingColor} opacity={0.94} fadedOpacity={0.03} nonInteractive />
      <FadingWall center={[maxX, shellCenterY, cz]} width={shellW} height={shellH} normal={[1, 0]} color={houseShell.sidingColor} opacity={0.94} fadedOpacity={0.03} nonInteractive />

      {/* Camera-Fading Roof (scaled along X and Z so hip roof matches rectangular footprint) */}
      {isFlat ? (
        <mesh position={[cx, shellTopY + roofH / 2, cz]} raycast={() => null}>
          <boxGeometry args={[shellL + 0.5, roofH, shellW + 0.5]} />
          <meshStandardMaterial ref={roofMatRef} color={houseShell.roofColor} transparent opacity={0.1} roughness={0.9} />
        </mesh>
      ) : (
        <mesh
          position={[cx, shellTopY + roofH / 2, cz]}
          rotation={[0, Math.PI / 4, 0]}
          scale={[shellL + 1.0, roofH, shellW + 1.0]}
          raycast={() => null}
        >
          <coneGeometry args={[Math.SQRT1_2, 1, 4]} />
          <meshStandardMaterial ref={roofMatRef} color={houseShell.roofColor} transparent opacity={0.1} roughness={0.9} flatShading />
        </mesh>
      )}
    </group>
  );
}

/** High hopper basement egress windows near the ceiling when floorLevel < 0 */
function BasementWindows({ L, W, H }: { L: number; W: number; H: number }) {
  const winY = Math.max(2.5, H - 1.15);
  const windows: Array<{ pos: Vec3; rotY: number }> = [
    { pos: [L * 0.28, winY, 0.08], rotY: 0 },
    { pos: [L * 0.72, winY, 0.08], rotY: 0 },
    { pos: [0.08, winY, W * 0.5], rotY: Math.PI / 2 },
    { pos: [L - 0.08, winY, W * 0.5], rotY: -Math.PI / 2 }
  ];
  return (
    <group>
      {windows.map((w, idx) => (
        <group key={idx} position={w.pos} rotation={[0, w.rotY, 0]} raycast={() => null}>
          <mesh>
            <boxGeometry args={[3.2, 1.35, 0.14]} />
            <meshStandardMaterial color="#3f3f46" roughness={0.8} />
          </mesh>
          <mesh position={[0, 0, 0.04]}>
            <boxGeometry args={[2.8, 1.0, 0.1]} />
            <meshStandardMaterial color="#bae6fd" emissive="#e0f2fe" emissiveIntensity={0.35} roughness={0.15} metalness={0.2} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

export function RoomModel({
  room,
  onFloorClick,
  onFloorHover,
  doorSides = [],
  outsideDoorSide,
  houseShell
}: {
  room: Room;
  onFloorClick: (e: ThreeEvent<MouseEvent>) => void;
  onFloorHover?: (e: ThreeEvent<PointerEvent>) => void;
  doorSides?: WallSide[];
  outsideDoorSide?: WallSide;
  houseShell?: HouseShellSpec;
  outside?: OutsideConditions;
}) {
  const { length: L, width: W, height: H } = room.dimensions;
  const isOutdoor = room.environmentType === 'outdoor_garden';
  const isGreenhouse = room.environmentType === 'greenhouse';
  const floorLevel = getRoomFloorLevel(room);
  const isBasement = !isOutdoor && !isGreenhouse && floorLevel < 0;
  // Basements sit partially below grade (~6 ft underground, ~2 ft foundation exposed above grade)
  const groundY = isOutdoor || isGreenhouse
    ? 0
    : floorLevel < 0
      ? Math.max(4.5, H - 2.0) * Math.abs(floorLevel)
      : -floorLevel * 9.0;

  const floorColor = isOutdoor ? '#3f6212' : isGreenhouse ? '#57534e' : isBasement ? '#3f3f46' : '#27272a';
  const surfaces = roomSurfaces(room);
  const faintGrid = !!surfaces.floor;

  const shellBounds = !isOutdoor && !isGreenhouse && houseShell
    ? computeShellBounds(L, W, houseShell, outsideDoorSide)
    : undefined;

  return (
    <group>
      {/* Surrounding biome terrain & auto-generated house exterior */}
      {isOutdoor ? (
        <GardenSurroundings room={room} doorSides={doorSides} outsideDoorSide={outsideDoorSide} houseShell={houseShell} />
      ) : (
        <>
          <HouseExteriorGrounds
            L={L}
            W={W}
            houseShell={houseShell}
            outsideDoorSide={outsideDoorSide}
            groundY={groundY}
            shellBounds={shellBounds}
          />
          {!isGreenhouse && houseShell && (
            <HouseShellExterior
              L={L}
              W={W}
              H={H}
              houseShell={houseShell}
              outsideDoorSide={outsideDoorSide}
              groundY={groundY}
              isBasement={isBasement}
              bounds={shellBounds}
            />
          )}
        </>
      )}

      {/* Walkable floor */}
      <RoomFloor L={L} W={W} color={floorColor} surface={surfaces.floor} onClick={onFloorClick} onPointerMove={onFloorHover} />
      {surfaces.ceiling && <RoomCeiling L={L} W={W} H={H} surface={surfaces.ceiling} />}
      <Grid
        position={[L / 2, 0.005, W / 2]}
        args={[L, W]}
        cellSize={1}
        cellThickness={faintGrid ? 0.25 : 0.6}
        cellColor={isOutdoor ? '#4d7c0f' : '#3f3f46'}
        sectionSize={4}
        sectionThickness={faintGrid ? 0.5 : 1}
        sectionColor={isOutdoor ? '#65a30d' : '#52525b'}
        fadeDistance={faintGrid ? 30 : 80}
        infiniteGrid={false}
      />

      {isOutdoor ? (
        <GardenFence L={L} W={W} doorSides={doorSides} />
      ) : isGreenhouse ? (
        <Walls length={L} width={W} height={H} color="#e0f2fe" opacity={0.18} />
      ) : (
        <>
          <Walls
            length={L}
            width={W}
            height={H}
            color={isBasement ? '#52525b' : '#3f3f46'}
            opacity={1}
            surface={surfaces.wall}
          />
          {isBasement && <BasementWindows L={L} W={W} H={H} />}
          <RoomFixtures room={room} doorSides={doorSides} />
        </>
      )}
    </group>
  );
}

/** Marks a scene-graph subtree as an item, so container hit areas can defer to it. */
export const ITEM_USER_DATA = { isItem: true };

function pointerHitsItem(e: ThreeEvent<MouseEvent | PointerEvent>): boolean {
  return e.intersections.some(hit => {
    for (let o: THREE.Object3D | null = hit.object; o; o = o.parent) {
      if (o.userData.isItem) return true;
    }
    return false;
  });
}

export type { Doorway } from '../../utils/roomDoorways';
import { Doorway, OUTSIDE_DOOR_ID } from '../../utils/roomDoorways';

export function DoorwayModel({
  door,
  room,
  highlighted = false,
  isPreview = false,
  onClick,
  onRightClick,
  onHover
}: {
  door: Doorway;
  room: Room;
  highlighted?: boolean;
  isPreview?: boolean;
  onClick?: (door: Doorway) => void;
  onRightClick?: (door: Doorway) => void;
  onHover?: (door: Doorway | null, e?: ThreeEvent<PointerEvent>) => void;
}) {
  const { length: L, width: W } = room.dimensions;
  const isAdd = door.roomId === 'ADD_ROOM';
  const isOutside = door.roomId === OUTSIDE_DOOR_ID || !!door.isExterior;
  const isShutter = isOutside && /garage|workshop|shed|barn|warehouse/i.test(room.name);
  const coords = getDoorFloorCoords(door, room);

  let position: Vec3;
  let rotation: [number, number, number];

  if (door.side === 'left') {
    position = [0.04, 0, coords.y];
    rotation = [0, Math.PI / 2, 0];
  } else if (door.side === 'right') {
    position = [L - 0.04, 0, coords.y];
    rotation = [0, -Math.PI / 2, 0];
  } else if (door.side === 'back') {
    position = [coords.x, 0, 0.04];
    rotation = [0, 0, 0];
  } else {
    position = [coords.x, 0, W - 0.04];
    rotation = [0, Math.PI, 0];
  }

  return (
    <group position={position} rotation={rotation}>
      {/* Outer Door Frame */}
      <mesh position={[0, 3.5, 0]} raycast={isPreview ? () => null : undefined}>
        <boxGeometry args={[3.4, 7.2, 0.22]} />
        <meshStandardMaterial 
          color={isPreview ? '#34d399' : highlighted ? '#fbbf24' : isAdd ? '#064e3b' : '#3f3f46'} 
          emissive={isPreview ? '#10b981' : highlighted ? '#d97706' : isAdd ? '#047857' : '#000000'}
          emissiveIntensity={isPreview ? 0.5 : highlighted ? 0.45 : isAdd ? 0.25 : 0}
          transparent={isPreview}
          opacity={isPreview ? 0.55 : 1}
          roughness={0.6} 
        />
      </mesh>

      {/* Door Panel (Interactive Click Target) */}
      <mesh
        position={[0, 3.5, 0.02]}
        raycast={isPreview ? () => null : undefined}
        onClick={onClick ? (e => { if (e.delta > 5) return; e.stopPropagation(); onClick(door); }) : undefined}
        onContextMenu={onRightClick ? (e => { e.nativeEvent.preventDefault(); if (e.delta > 5) return; e.stopPropagation(); onRightClick(door); }) : undefined}
        onPointerOver={onHover ? (e => { e.stopPropagation(); onHover(door, e); }) : undefined}
        onPointerOut={onHover ? (() => onHover(null)) : undefined}
      >
        <boxGeometry args={[3.0, 7.0, 0.16]} />
        <meshStandardMaterial 
          color={isPreview ? '#6ee7b7' : isAdd ? '#047857' : isShutter ? '#52525b' : isOutside ? '#e7e5e4' : '#991b1b'} 
          emissive={isPreview ? '#34d399' : highlighted ? '#fbbf24' : isAdd ? '#10b981' : isOutside ? '#000000' : '#7f1d1d'} 
          emissiveIntensity={isPreview ? 0.35 : highlighted ? 0.3 : isAdd ? 0.35 : isOutside ? 0 : 0.18} 
          transparent={isPreview}
          opacity={isPreview ? 0.45 : 1}
          roughness={0.5} 
        />
        {isShutter && (
          // Child of the click target, so clicks on the shutter open the door too
          <group position={[0, -3.5, 0.09]}>
            <AssetSlot fallback={null}>
              <RollerShutter width={3.0} height={7.0} />
            </AssetSlot>
          </group>
        )}
      </mesh>

      {/* Visual Door Styling Details */}
      {isAdd ? (
        // Glowing Add Room portal sign (+)
        <group position={[0, 3.8, 0.11]}>
          <mesh>
            <boxGeometry args={[0.28, 1.2, 0.05]} />
            <meshStandardMaterial color="#6ee7b7" emissive="#34d399" emissiveIntensity={0.8} />
          </mesh>
          <mesh>
            <boxGeometry args={[1.2, 0.28, 0.05]} />
            <meshStandardMaterial color="#6ee7b7" emissive="#34d399" emissiveIntensity={0.8} />
          </mesh>
        </group>
      ) : isShutter ? null : isOutside ? (
        // White exterior door with a daylight window and a brass handle
        <group position={[0, 0, 0.11]}>
          <mesh position={[0, 5.2, 0]}>
            <boxGeometry args={[2.0, 1.8, 0.04]} />
            <meshStandardMaterial color="#bae6fd" emissive="#7dd3fc" emissiveIntensity={0.35} roughness={0.1} metalness={0.2} />
          </mesh>
          <mesh position={[0, 2.0, 0]}>
            <boxGeometry args={[2.2, 2.5, 0.04]} />
            <meshStandardMaterial color="#d6d3d1" roughness={0.5} />
          </mesh>
          <mesh position={[1.1, 3.3, 0.05]}>
            <cylinderGeometry args={[0.06, 0.06, 0.38, 8]} />
            <meshStandardMaterial color="#fbbf24" metalness={0.8} roughness={0.2} />
          </mesh>
        </group>
      ) : (
        // Red return & passage door with recessed panels and brass handle
        <group position={[0, 0, 0.11]}>
          <mesh position={[0, 5.0, 0]}>
            <boxGeometry args={[2.2, 2.5, 0.04]} />
            <meshStandardMaterial color="#7f1d1d" roughness={0.4} />
          </mesh>
          <mesh position={[0, 2.0, 0]}>
            <boxGeometry args={[2.2, 2.5, 0.04]} />
            <meshStandardMaterial color="#7f1d1d" roughness={0.4} />
          </mesh>
          <mesh position={[1.1, 3.3, 0.05]}>
            <cylinderGeometry args={[0.06, 0.06, 0.38, 8]} />
            <meshStandardMaterial color="#fbbf24" metalness={0.8} roughness={0.2} />
          </mesh>
        </group>
      )}
    </group>
  );
}

export function TentModel({
  tent,
  origin,
  highlighted,
  onClick,
  onRightClick,
  onHover
}: {
  tent: Tent;
  origin: Vec3;
  highlighted: boolean;
  onClick: (tent: Tent) => void;
  onRightClick: (tent: Tent) => void;
  onHover: (tent: Tent | null, e?: ThreeEvent<PointerEvent>) => void;
}) {
  const { length: L, width: W, height: H } = tent.dimensions;
  const frameColor = highlighted ? '#34d399' : '#18181b';
  const poles: Array<[number, number]> = [[0, 0], [L, 0], [0, W], [L, W]];
  const topBars: Array<{ pos: Vec3; size: Vec3 }> = [
    { pos: [L / 2, H, 0], size: [L, 0.06, 0.06] },
    { pos: [L / 2, H, W], size: [L, 0.06, 0.06] },
    { pos: [0, H, W / 2], size: [0.06, 0.06, W] },
    { pos: [L, H, W / 2], size: [0.06, 0.06, W] }
  ];

  // The whole tent (floor, frame, mylar walls) is clickable, but it steps aside whenever an
  // item is also under the pointer so plants and gear inside stay clickable through the walls.
  const handlers = {
    onClick: (e: ThreeEvent<MouseEvent>) => {
      if (e.delta > 5 || pointerHitsItem(e)) return;
      e.stopPropagation();
      onClick(tent);
    },
    // Right click (not a camera orbit drag) opens the tent's properties
    onContextMenu: (e: ThreeEvent<MouseEvent>) => {
      e.nativeEvent.preventDefault();
      if (e.delta > 5 || pointerHitsItem(e)) return;
      e.stopPropagation();
      onRightClick(tent);
    },
    onPointerMove: (e: ThreeEvent<PointerEvent>) => {
      if (pointerHitsItem(e)) return;
      e.stopPropagation();
      onHover(tent, e);
    },
    onPointerOut: () => onHover(null)
  };

  return (
    <group position={origin} {...handlers}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[L / 2, 0.01, W / 2]}>
        <planeGeometry args={[L, W]} />
        <meshStandardMaterial 
          color={highlighted ? '#134e4a' : '#1c1c20'} 
          emissive={highlighted ? '#047857' : '#000000'}
          emissiveIntensity={highlighted ? 0.25 : 0}
          roughness={0.8} 
        />
      </mesh>
      <group>
        {poles.map(([x, z], i) => (
          <mesh key={i} position={[x, H / 2, z]}>
            <cylinderGeometry args={[0.04, 0.04, H, 6]} />
            <meshStandardMaterial 
              color={frameColor} 
              emissive={highlighted ? '#10b981' : '#000000'}
              emissiveIntensity={highlighted ? 0.4 : 0}
            />
          </mesh>
        ))}
        {topBars.map((bar, i) => (
          <mesh key={i} position={bar.pos}>
            <boxGeometry args={bar.size} />
            <meshStandardMaterial 
              color={frameColor} 
              emissive={highlighted ? '#10b981' : '#000000'}
              emissiveIntensity={highlighted ? 0.4 : 0}
            />
          </mesh>
        ))}
      </group>
      {/* Reflective mylar walls (fade on the camera side) */}
      <group>
        <FadingWall center={[L / 2, H / 2, 0]} width={L} height={H} normal={[0, -1]} color="#d4d4d8" opacity={0.35} metalness={0.8} fadedOpacity={0.06} />
        <FadingWall center={[L / 2, H / 2, W]} width={L} height={H} normal={[0, 1]} color="#d4d4d8" opacity={0.35} metalness={0.8} fadedOpacity={0.06} />
        <FadingWall center={[0, H / 2, W / 2]} width={W} height={H} normal={[-1, 0]} color="#d4d4d8" opacity={0.35} metalness={0.8} fadedOpacity={0.06} />
        <FadingWall center={[L, H / 2, W / 2]} width={W} height={H} normal={[1, 0]} color="#d4d4d8" opacity={0.35} metalness={0.8} fadedOpacity={0.06} />
      </group>
    </group>
  );
}

/** User-placed interior partition wall inside a room (with optional 3 ft cased doorway opening). */
export function InteriorWallModel({
  wall,
  roomHeight,
  isPreview = false,
  highlighted = false,
  onClick,
  onHover
}: {
  wall: InteriorWall;
  roomHeight: number;
  isPreview?: boolean;
  highlighted?: boolean;
  onClick?: (wall: InteriorWall, pointX: number, pointZ: number) => void;
  onHover?: (wall: InteriorWall | null) => void;
}) {
  const dx = wall.x2 - wall.x1;
  const dz = wall.y2 - wall.y1;
  const len = Math.hypot(dx, dz);
  if (len < 0.4) return null;

  const angleY = -Math.atan2(dz, dx);
  const wallH = wall.heightFt ?? Math.min(roomHeight, 8.5);
  const thick = wall.thicknessFt ?? 0.36;
  const doorWidth = 3.0;
  const doorHeight = Math.min(7.0, wallH - 0.5);
  const canHaveDoor = !!wall.hasDoorway && len >= 3.8;
  const doorCenter = canHaveDoor
    ? Math.max(doorWidth / 2 + 0.3, Math.min(len - doorWidth / 2 - 0.3, wall.doorOffsetFt ?? len / 2))
    : 0;

  const segments: Array<{ start: number; end: number }> = canHaveDoor
    ? [
        { start: 0, end: doorCenter - doorWidth / 2 },
        { start: doorCenter + doorWidth / 2, end: len }
      ]
    : [{ start: 0, end: len }];

  const wallColor = isPreview ? '#34d399' : highlighted ? '#fbbf24' : '#d4d4d8';
  const wallOpacity = isPreview ? 0.55 : 0.9;

  return (
    <group
      position={[wall.x1, 0, wall.y1]}
      rotation={[0, angleY, 0]}
      onClick={onClick ? (e) => { if (e.delta > 5) return; e.stopPropagation(); onClick(wall, e.point.x, e.point.z); } : undefined}
      onPointerOver={onHover ? (e) => { e.stopPropagation(); onHover(wall); } : undefined}
      onPointerOut={onHover ? () => onHover(null) : undefined}
    >
      {segments.map((seg, i) => {
        const segLen = seg.end - seg.start;
        if (segLen < 0.08) return null;
        return (
          <group key={i} position={[seg.start + segLen / 2, wallH / 2, 0]}>
            <mesh castShadow={!isPreview} receiveShadow={!isPreview} raycast={isPreview ? () => null : undefined}>
              <boxGeometry args={[segLen, wallH, thick]} />
              <meshStandardMaterial color={wallColor} transparent={isPreview || wallOpacity < 1} opacity={wallOpacity} roughness={0.85} />
            </mesh>
            {/* Dark wooden baseboard & top plate */}
            {!isPreview && (
              <>
                <mesh position={[0, -wallH / 2 + 0.16, 0]} raycast={() => null}>
                  <boxGeometry args={[segLen + 0.02, 0.32, thick + 0.05]} />
                  <meshStandardMaterial color="#57534e" roughness={0.8} />
                </mesh>
                <mesh position={[0, wallH / 2 - 0.08, 0]} raycast={() => null}>
                  <boxGeometry args={[segLen + 0.02, 0.16, thick + 0.05]} />
                  <meshStandardMaterial color="#78716c" roughness={0.8} />
                </mesh>
              </>
            )}
          </group>
        );
      })}

      {/* Doorway header & wooden casing when wall has a doorway */}
      {canHaveDoor && (
        <group position={[doorCenter, 0, 0]}>
          {wallH - doorHeight > 0.15 && (
            <mesh position={[0, doorHeight + (wallH - doorHeight) / 2, 0]} castShadow={!isPreview}>
              <boxGeometry args={[doorWidth, wallH - doorHeight, thick]} />
              <meshStandardMaterial color={wallColor} transparent={isPreview || wallOpacity < 1} opacity={wallOpacity} roughness={0.85} />
            </mesh>
          )}
          {/* Left & right jambs + top lintel */}
          <mesh position={[-doorWidth / 2 + 0.08, doorHeight / 2, 0]} raycast={() => null}>
            <boxGeometry args={[0.16, doorHeight, thick + 0.1]} />
            <meshStandardMaterial color="#78350f" roughness={0.7} />
          </mesh>
          <mesh position={[doorWidth / 2 - 0.08, doorHeight / 2, 0]} raycast={() => null}>
            <boxGeometry args={[0.16, doorHeight, thick + 0.1]} />
            <meshStandardMaterial color="#78350f" roughness={0.7} />
          </mesh>
          <mesh position={[0, doorHeight - 0.08, 0]} raycast={() => null}>
            <boxGeometry args={[doorWidth + 0.16, 0.18, thick + 0.1]} />
            <meshStandardMaterial color="#78350f" roughness={0.7} />
          </mesh>
        </group>
      )}
    </group>
  );
}

/** Placed staircase (up to next floor or down into basement) with oak treads and handrails. */
export function StaircaseModel({
  stair,
  roomHeight,
  isPreview = false,
  highlighted = false,
  onClick,
  onHover
}: {
  stair: Staircase;
  roomHeight: number;
  isPreview?: boolean;
  highlighted?: boolean;
  onClick?: (stair: Staircase) => void;
  onHover?: (stair: Staircase | null) => void;
}) {
  const rotY =
    stair.orientation === 'north' ? 0
      : stair.orientation === 'south' ? Math.PI
      : stair.orientation === 'east' ? -Math.PI / 2
      : Math.PI / 2;

  const isUp = stair.direction === 'up';
  const stepCount = 10;
  const runFt = 7.2;
  const widthFt = 3.4;
  const riseTotal = isUp ? Math.min(roomHeight - 0.4, 7.6) : -5.8;
  const stepRun = runFt / stepCount;
  const stepRise = riseTotal / stepCount;

  const treadColor = isPreview ? '#34d399' : highlighted ? '#fbbf24' : '#b45309';
  const railColor = isPreview ? '#6ee7b7' : '#57534e';

  return (
    <group
      position={[stair.x, 0, stair.y]}
      rotation={[0, rotY, 0]}
      onClick={onClick ? (e) => { if (e.delta > 5) return; e.stopPropagation(); onClick(stair); } : undefined}
      onPointerOver={onHover ? (e) => { e.stopPropagation(); onHover(stair); } : undefined}
      onPointerOut={onHover ? () => onHover(null) : undefined}
    >
      {/* Base footprint / stairwell opening */}
      <mesh position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[widthFt, runFt]} />
        <meshStandardMaterial
          color={isUp ? '#292524' : '#09090b'}
          transparent={isPreview}
          opacity={isPreview ? 0.55 : 0.95}
          roughness={0.95}
        />
      </mesh>

      {/* Individual steps */}
      {Array.from({ length: stepCount }, (_, idx) => {
        const z = runFt / 2 - (idx + 0.5) * stepRun;
        const y = (idx + 0.5) * stepRise;
        return (
          <mesh
            key={idx}
            position={[0, isUp ? y : Math.max(-5.5, y), z]}
            castShadow={!isPreview}
            receiveShadow={!isPreview}
          >
            <boxGeometry args={[widthFt - 0.24, Math.abs(stepRise) * 0.92, stepRun * 1.04]} />
            <meshStandardMaterial color={treadColor} transparent={isPreview} opacity={isPreview ? 0.6 : 1} roughness={0.75} />
          </mesh>
        );
      })}

      {/* Left & Right guardrails / posts */}
      {[-widthFt / 2 + 0.08, widthFt / 2 - 0.08].map((rx, idx) => (
        <group key={idx} position={[rx, 0, 0]} raycast={() => null}>
          <mesh position={[0, 1.6, runFt / 2 - 0.15]}>
            <boxGeometry args={[0.14, 3.2, 0.14]} />
            <meshStandardMaterial color={railColor} roughness={0.7} />
          </mesh>
          <mesh position={[0, isUp ? riseTotal + 1.4 : 1.6, -runFt / 2 + 0.15]}>
            <boxGeometry args={[0.14, 3.2, 0.14]} />
            <meshStandardMaterial color={railColor} roughness={0.7} />
          </mesh>
          <mesh
            position={[0, isUp ? riseTotal / 2 + 1.55 : 3.1, 0]}
            rotation={[isUp ? Math.atan2(riseTotal, runFt) : 0, 0, 0]}
          >
            <boxGeometry args={[0.12, 0.12, isUp ? Math.hypot(runFt, riseTotal) : runFt]} />
            <meshStandardMaterial color={railColor} roughness={0.65} />
          </mesh>
        </group>
      ))}
    </group>
  );
}
