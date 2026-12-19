import React, { useEffect, useMemo, useRef } from 'react';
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
  nonInteractive = false,
  playerRef,
  roomBounds,
  cutouts = [],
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
  playerRef?: React.MutableRefObject<{ x: number; y: number }>;
  roomBounds?: { L: number; W: number };
  /** Doorway cutouts in local wall coordinates (offset from wall center). */
  cutouts?: Array<{ offset: number; width: number; height: number }>;
}) {
  const maps = useSurfaceMaps(surface, width, height);
  const matRef = useRef<THREE.MeshStandardMaterial>(null);
  const meshRef = useRef<THREE.Mesh>(null);
  const worldCenter = useRef(new THREE.Vector3());
  const initialized = useRef(false);
  const rotationY = Math.atan2(normal[0], normal[1]);

  const cutoutKey = cutouts.map(c => `${c.offset.toFixed(2)}:${c.width.toFixed(2)}:${c.height.toFixed(2)}`).join('|');
  const wallGeo = useMemo(() => {
    if (cutouts.length === 0) return null;
    const hw = width / 2;
    const hh = height / 2;
    const shape = new THREE.Shape();
    shape.moveTo(-hw, -hh);
    shape.lineTo(hw, -hh);
    shape.lineTo(hw, hh);
    shape.lineTo(-hw, hh);
    shape.closePath();

    for (const c of cutouts) {
      const x0 = Math.max(-hw + 0.05, c.offset - c.width / 2);
      const x1 = Math.min(hw - 0.05, c.offset + c.width / 2);
      const y1 = Math.min(hh - 0.05, -hh + c.height);
      if (x1 <= x0 + 0.1) continue;
      const hole = new THREE.Path();
      hole.moveTo(x0, -hh);
      hole.lineTo(x1, -hh);
      hole.lineTo(x1, y1);
      hole.lineTo(x0, y1);
      hole.closePath();
      shape.holes.push(hole);
    }

    const geo = new THREE.ShapeGeometry(shape);
    // Normalize UVs to [0..1] across the wall so surface textures match planeGeometry
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const uv = geo.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      uv.setXY(i, (pos.getX(i) + hw) / width, (pos.getY(i) + hh) / height);
    }
    uv.needsUpdate = true;
    return geo;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [width, height, cutoutKey]);

  useEffect(() => () => { wallGeo?.dispose(); }, [wallGeo]);

  useFrame(({ camera }) => {
    if (!matRef.current || !meshRef.current) return;
    const p = playerRef?.current;
    const playerOutside = !!(
      p &&
      roomBounds &&
      (p.x < -0.1 || p.x > roomBounds.L + 0.1 || p.y < -0.1 || p.y > roomBounds.W + 0.1)
    );
    // Keep exterior building walls solid while walking around outside the building
    if (playerOutside) {
      const target = opacity;
      matRef.current.opacity = initialized.current ? matRef.current.opacity + (target - matRef.current.opacity) * 0.15 : target;
      initialized.current = true;
      matRef.current.depthWrite = matRef.current.opacity > 0.9;
      return;
    }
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
      geometry={wallGeo || undefined}
      raycast={nonInteractive ? () => null : undefined}
    >
      {!wallGeo && <planeGeometry args={[width, height]} />}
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

function Walls({
  length,
  width,
  height,
  color,
  opacity,
  metalness,
  surface,
  playerRef,
  solidWhenOutside = false,
  doorOpenings = [],
}: {
  length: number;
  width: number;
  height: number;
  color: string;
  opacity: number;
  metalness?: number;
  surface?: SurfaceKind;
  playerRef?: React.MutableRefObject<{ x: number; y: number }>;
  solidWhenOutside?: boolean;
  doorOpenings?: Array<{ side: WallSide; x: number; y: number }>;
}) {
  const h = height / 2;
  const roomBounds = solidWhenOutside ? { L: length, W: width } : undefined;
  const common = { height, color, opacity, metalness, surface, playerRef, roomBounds };
  const CUT_W = 3.05;
  const CUT_H = 7.05;
  const backCutouts = doorOpenings.filter(d => d.side === 'back').map(d => ({ offset: length / 2 - d.x, width: CUT_W, height: CUT_H }));
  const frontCutouts = doorOpenings.filter(d => d.side === 'front').map(d => ({ offset: d.x - length / 2, width: CUT_W, height: CUT_H }));
  const leftCutouts = doorOpenings.filter(d => d.side === 'left').map(d => ({ offset: d.y - width / 2, width: CUT_W, height: CUT_H }));
  const rightCutouts = doorOpenings.filter(d => d.side === 'right').map(d => ({ offset: width / 2 - d.y, width: CUT_W, height: CUT_H }));
  return (
    <>
      <FadingWall center={[length / 2, h, 0]} width={length} normal={[0, -1]} cutouts={backCutouts} {...common} />
      <FadingWall center={[length / 2, h, width]} width={length} normal={[0, 1]} cutouts={frontCutouts} {...common} />
      <FadingWall center={[0, h, width / 2]} width={width} normal={[-1, 0]} cutouts={leftCutouts} {...common} />
      <FadingWall center={[length, h, width / 2]} width={width} normal={[1, 0]} cutouts={rightCutouts} {...common} />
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
  // The house's outline is the room's own walls. Drawing it at the full house footprint around a
  // smaller room put a second set of outer walls (and roof) several feet out: a room within a room.
  void houseShell;
  const shellL = L + 0.2;
  const shellW = W + 0.2;
  const side = outsideDoorSide || 'left';
  const minX = -0.1;
  const minZ = -0.1;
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
  exteriorDoors = [],
  groundY = 0,
  isBasement = false,
  bounds,
  playerRef,
}: {
  L: number;
  W: number;
  H: number;
  houseShell: HouseShellSpec;
  outsideDoorSide?: WallSide;
  exteriorDoors?: Array<{ side: WallSide; x: number; y: number }>;
  groundY?: number;
  isBasement?: boolean;
  bounds?: ReturnType<typeof computeShellBounds>;
  playerRef?: React.MutableRefObject<{ x: number; y: number }>;
}) {
  const { shellL, shellW, minX, maxX, minZ, maxZ, cx, cz } =
    bounds || computeShellBounds(L, W, houseShell, outsideDoorSide);
  const aboveGradeH = houseShell.stories === 2 ? Math.max(H + 0.8, 18.5) : Math.max(H + 0.8, 9.5);
  const shellTopY = Math.max(H + 0.8, groundY + aboveGradeH);

  const roofMatRef = useRef<THREE.MeshStandardMaterial>(null);
  useFrame(({ camera }) => {
    if (!roofMatRef.current) return;
    const p = playerRef?.current;
    const playerOutside = !!(p && (p.x < -0.1 || p.x > L + 0.1 || p.y < -0.1 || p.y > W + 0.1));
    // Fade the roof out when inside or looking from high above; keep it solid when walking outside
    const insideFootprint =
      camera.position.x > minX - 2 &&
      camera.position.x < maxX + 2 &&
      camera.position.z > minZ - 2 &&
      camera.position.z < maxZ + 2;
    const lookingDown = camera.position.y > H + (playerOutside ? 10 : 1.5);
    const target = !playerOutside || insideFootprint || lookingDown ? 0.04 : 0.96;
    roofMatRef.current.opacity += (target - roofMatRef.current.opacity) * 0.16;
    roofMatRef.current.depthWrite = roofMatRef.current.opacity > 0.85;
  });

  const isFlat = houseShell.style === 'adobe' || houseShell.style === 'townhouse';
  const roofH = isFlat ? 1.1 : Math.max(3.2, Math.min(7.5, shellW * houseShell.roofPitch * 0.45));

  // Entry stoops placed directly underneath EVERY exterior doorway so outside matches inside 1:1
  const stoops = exteriorDoors.map((d, idx) => {
    const pos: Vec3 =
      d.side === 'left' ? [minX - 1.8, groundY + 0.16, d.y]
        : d.side === 'right' ? [maxX + 1.8, groundY + 0.16, d.y]
        : d.side === 'back' ? [d.x, groundY + 0.16, minZ - 1.8]
        : [d.x, groundY + 0.16, maxZ + 1.8];
    const args: [number, number, number] =
      d.side === 'left' || d.side === 'right' ? [3.6, 0.32, 4.6] : [4.6, 0.32, 3.6];
    return { key: `stoop-${idx}`, pos, args };
  });

  return (
    <group>
      {/* Foundation stem wall at grade: a band round the outside of the walls only. A solid slab here
          covered the whole floor and hid the cultivator's feet. */}
      {(
        [
          [cx, minZ - 0.15, shellL + 0.6, 0.3],
          [cx, maxZ + 0.15, shellL + 0.6, 0.3],
          [minX - 0.15, cz, 0.3, shellW],
          [maxX + 0.15, cz, 0.3, shellW]
        ] as Array<[number, number, number, number]>
      ).map(([px, pz, sx, sz], idx) => (
        <mesh key={`sill-${idx}`} position={[px, groundY + 0.18, pz]} raycast={() => null}>
          <boxGeometry args={[sx, 0.4, sz]} />
          <meshStandardMaterial color="#44403c" roughness={0.95} />
        </mesh>
      ))}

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

      {/* Exterior Entry Stoops aligned directly to EVERY placed exterior door */}
      {stoops.map(st => (
        <mesh key={st.key} position={st.pos} raycast={() => null}>
          <boxGeometry args={st.args} />
          <meshStandardMaterial color="#78716c" roughness={0.92} />
        </mesh>
      ))}

      {/* No separate siding: the room's own walls are the house's outer walls. A second facade
          just outside them read as a wall within a wall. */}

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
  doorOpenings = [],
  exteriorDoors = [],
  outsideDoorSide,
  houseShell,
  playerRef,
}: {
  room: Room;
  onFloorClick: (e: ThreeEvent<MouseEvent>) => void;
  onFloorHover?: (e: ThreeEvent<PointerEvent>) => void;
  doorSides?: WallSide[];
  doorOpenings?: Array<{ side: WallSide; x: number; y: number }>;
  exteriorDoors?: Array<{ side: WallSide; x: number; y: number }>;
  outsideDoorSide?: WallSide;
  houseShell?: HouseShellSpec;
  outside?: OutsideConditions;
  playerRef?: React.MutableRefObject<{ x: number; y: number }>;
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
            onGroundClick={onFloorClick}
            onGroundHover={onFloorHover}
          />
          {!isGreenhouse && houseShell && (
            <HouseShellExterior
              L={L}
              W={W}
              H={H}
              houseShell={houseShell}
              outsideDoorSide={outsideDoorSide}
              exteriorDoors={exteriorDoors}
              groundY={groundY}
              isBasement={isBasement}
              bounds={shellBounds}
              playerRef={playerRef}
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

      {isOutdoor ? null : isGreenhouse ? (
        <Walls length={L} width={W} height={H} color="#e0f2fe" opacity={0.18} playerRef={playerRef} solidWhenOutside doorOpenings={doorOpenings} />
      ) : (
        <>
          <Walls
            length={L}
            width={W}
            height={H}
            color={isBasement ? '#52525b' : '#3f3f46'}
            opacity={1}
            surface={surfaces.wall}
            playerRef={playerRef}
            solidWhenOutside
            doorOpenings={doorOpenings}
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

/** True when the pointer is over something inside this tent (not something standing behind it). */
function pointerHitsTentItem(e: ThreeEvent<MouseEvent | PointerEvent>, tent: Tent): boolean {
  return e.intersections.some(hit => {
    for (let o: THREE.Object3D | null = hit.object; o; o = o.parent) {
      if (o.userData.isItem) return tent.items.some(i => i.id === o!.userData.itemId);
    }
    return false;
  });
}

export type { Doorway } from '../../utils/roomDoorways';
import { Doorway, OUTSIDE_DOOR_ID } from '../../utils/roomDoorways';

export function DoorwayModel({
  door,
  room,
  playerRef,
  highlighted = false,
  selected = false,
  isPreview = false,
  onClick,
  onRightClick,
  onHover
}: {
  door: Doorway;
  room: Room;
  playerRef?: React.MutableRefObject<{ x: number; y: number }>;
  highlighted?: boolean;
  selected?: boolean;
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
  const activeGlow = selected || highlighted;

  const hingeRef = useRef<THREE.Group>(null);
  const shutterRef = useRef<THREE.Group>(null);
  const openAmtRef = useRef(0);
  const swingSignRef = useRef(1); // 1 = swing outward (-Z), -1 = swing inward (+Z)
  const wasOpenRef = useRef(false);

  let position: Vec3;
  let rotation: [number, number, number];

  if (door.side === 'left') {
    position = [0.0, 0, coords.y];
    rotation = [0, Math.PI / 2, 0];
  } else if (door.side === 'right') {
    position = [L, 0, coords.y];
    rotation = [0, -Math.PI / 2, 0];
  } else if (door.side === 'back') {
    position = [coords.x, 0, 0.0];
    rotation = [0, 0, 0];
  } else {
    position = [coords.x, 0, W];
    rotation = [0, Math.PI, 0];
  }

  useFrame((_, rawDt) => {
    if (isPreview || isAdd || !playerRef?.current) return;
    const p = playerRef.current;
    // Transform player world position into door local coordinates (local +Z = inside room, -Z = outside)
    let localX = 0;
    let localZ = 0;
    if (door.side === 'back') {
      localX = p.x - coords.x;
      localZ = p.y;
    } else if (door.side === 'front') {
      localX = -(p.x - coords.x);
      localZ = -(p.y - W);
    } else if (door.side === 'left') {
      localX = -(p.y - coords.y);
      localZ = p.x;
    } else {
      localX = p.y - coords.y;
      localZ = -(p.x - L);
    }

    const shouldOpen = Math.abs(localX) < 2.6 && Math.abs(localZ) < 4.5;
    if (shouldOpen && !wasOpenRef.current) {
      // Latch swing direction so the door opens away from the approaching player without flipping mid-walk
      swingSignRef.current = localZ >= 0 ? 1 : -1;
    }
    wasOpenRef.current = shouldOpen;

    const dt = Math.min(rawDt, 0.1);
    const target = shouldOpen ? 1 : 0;
    openAmtRef.current += (target - openAmtRef.current) * (1 - Math.exp(-8.5 * dt));
    if (Math.abs(openAmtRef.current - target) < 0.002) openAmtRef.current = target;

    if (isShutter && shutterRef.current) {
      shutterRef.current.position.y = openAmtRef.current * 6.5;
    } else if (hingeRef.current) {
      hingeRef.current.rotation.y = openAmtRef.current * swingSignRef.current * 1.72;
    }
  });

  const frameColor = isPreview ? '#34d399' : selected ? '#f59e0b' : highlighted ? '#fbbf24' : isAdd ? '#064e3b' : '#3f3f46';
  const frameEmissive = isPreview ? '#10b981' : selected ? '#f59e0b' : highlighted ? '#d97706' : isAdd ? '#047857' : '#000000';
  const frameEmissiveIntensity = isPreview ? 0.5 : selected ? 0.65 : highlighted ? 0.4 : isAdd ? 0.25 : 0;
  const frameMatProps = {
    color: frameColor,
    emissive: frameEmissive,
    emissiveIntensity: frameEmissiveIntensity,
    transparent: isPreview,
    opacity: isPreview ? 0.55 : 1,
    roughness: 0.6,
  };

  const renderDoorFaceDetails = (zOffset: number, flipY: boolean) => (
    <group position={[0, 0, zOffset]} rotation={[0, flipY ? Math.PI : 0, 0]} raycast={() => null}>
      {isAdd ? (
        <group position={[0, 3.8, 0]}>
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
        <>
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
        </>
      ) : (
        <>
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
        </>
      )}
    </group>
  );

  const doorPanelContent = (
    <>
      <mesh
        position={[0, 3.5, 0]}
        raycast={isPreview ? () => null : undefined}
        onClick={onClick ? (e => { if (e.delta > 5) return; e.stopPropagation(); onClick(door); }) : undefined}
        onContextMenu={onRightClick ? (e => { e.nativeEvent.preventDefault(); if (e.delta > 5) return; e.stopPropagation(); onRightClick(door); }) : undefined}
        onPointerOver={onHover ? (e => { e.stopPropagation(); onHover(door, e); }) : undefined}
        onPointerOut={onHover ? (() => onHover(null)) : undefined}
      >
        <boxGeometry args={[3.0, 7.0, 0.22]} />
        <meshStandardMaterial
          color={isPreview ? '#6ee7b7' : isAdd ? '#047857' : isShutter ? '#52525b' : isOutside ? '#e7e5e4' : '#991b1b'}
          emissive={isPreview ? '#34d399' : activeGlow ? '#fbbf24' : isAdd ? '#10b981' : isOutside ? '#000000' : '#7f1d1d'}
          emissiveIntensity={isPreview ? 0.35 : selected ? 0.45 : highlighted ? 0.28 : isAdd ? 0.35 : isOutside ? 0 : 0.18}
          transparent={isPreview}
          opacity={isPreview ? 0.45 : 1}
          roughness={0.5}
        />
        {isShutter && (
          <group position={[0, -3.5, 0.12]}>
            <AssetSlot fallback={null}>
              <RollerShutter width={3.0} height={7.0} />
            </AssetSlot>
          </group>
        )}
      </mesh>
      {/* Symmetrical door styling on BOTH inside and outside faces */}
      {renderDoorFaceDetails(0.13, false)}
      {renderDoorFaceDetails(-0.13, true)}
    </>
  );

  return (
    <group position={position} rotation={rotation}>
      {/* Hollow Outer Door Frame: left jamb, right jamb, and top header so open doors reveal the opening */}
      <mesh position={[-1.62, 3.6, 0]} raycast={isPreview ? () => null : undefined}>
        <boxGeometry args={[0.24, 7.2, 0.38]} />
        <meshStandardMaterial {...frameMatProps} />
      </mesh>
      <mesh position={[1.62, 3.6, 0]} raycast={isPreview ? () => null : undefined}>
        <boxGeometry args={[0.24, 7.2, 0.38]} />
        <meshStandardMaterial {...frameMatProps} />
      </mesh>
      <mesh position={[0, 7.12, 0]} raycast={isPreview ? () => null : undefined}>
        <boxGeometry args={[3.48, 0.24, 0.38]} />
        <meshStandardMaterial {...frameMatProps} />
      </mesh>
      {/* Floor threshold plate */}
      {!isPreview && (
        <mesh position={[0, 0.02, 0]} raycast={() => null}>
          <boxGeometry args={[3.15, 0.04, 0.42]} />
          <meshStandardMaterial color="#52525b" roughness={0.8} metalness={0.3} />
        </mesh>
      )}

      {/* Animated Door Leaf: slides upward for roller shutters, swings on left hinge for standard doors */}
      {isShutter ? (
        <group ref={shutterRef}>
          {doorPanelContent}
        </group>
      ) : (
        <group ref={hingeRef} position={[-1.5, 0, 0]}>
          <group position={[1.5, 0, 0]}>
            {doorPanelContent}
          </group>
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

  // The whole tent (floor, frame, mylar walls) is clickable, but it steps aside whenever one
  // of its own items is under the pointer so plants and gear inside stay clickable through the walls.
  const handlers = {
    onClick: (e: ThreeEvent<MouseEvent>) => {
      if (e.delta > 5 || pointerHitsTentItem(e, tent)) return;
      e.stopPropagation();
      onClick(tent);
    },
    // Right click (not a camera orbit drag) opens the tent's properties
    onContextMenu: (e: ThreeEvent<MouseEvent>) => {
      e.nativeEvent.preventDefault();
      if (e.delta > 5 || pointerHitsTentItem(e, tent)) return;
      e.stopPropagation();
      onRightClick(tent);
    },
    onPointerMove: (e: ThreeEvent<PointerEvent>) => {
      if (pointerHitsTentItem(e, tent)) return;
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

/** User-placed interior partition wall inside a room (with optional animated 3 ft cased doorway). */
export function InteriorWallModel({
  wall,
  roomHeight,
  playerRef,
  isPreview = false,
  highlighted = false,
  previewDoorOffsetFt,
  onClick,
  onHover
}: {
  wall: InteriorWall;
  roomHeight: number;
  playerRef?: React.MutableRefObject<{ x: number; y: number }>;
  isPreview?: boolean;
  highlighted?: boolean;
  previewDoorOffsetFt?: number | null;
  onClick?: (wall: InteriorWall, pointX: number, pointZ: number) => void;
  onHover?: (wall: InteriorWall | null) => void;
}) {
  const dx = wall.x2 - wall.x1;
  const dz = wall.y2 - wall.y1;
  const len = Math.hypot(dx, dySafe(dz));
  const hingeRef = useRef<THREE.Group>(null);
  const openAmtRef = useRef(0);
  const swingSignRef = useRef(1);
  const wasOpenRef = useRef(false);

  const angleY = -Math.atan2(dz, dx);
  const wallH = wall.heightFt ?? Math.min(roomHeight, 8.5);
  const thick = wall.thicknessFt ?? 0.36;
  const doorWidth = 3.0;
  const doorHeight = Math.min(7.0, wallH - 0.5);
  const canHaveDoor = !!wall.hasDoorway && len >= 3.8;
  const doorCenter = canHaveDoor
    ? Math.max(doorWidth / 2 + 0.3, Math.min(len - doorWidth / 2 - 0.3, wall.doorOffsetFt ?? len / 2))
    : 0;

  useFrame((_, rawDt) => {
    if (!canHaveDoor || isPreview || !playerRef?.current || !hingeRef.current || len < 3.8) return;
    const p = playerRef.current;
    const ux = dx / len;
    const uz = dz / len;
    // Project player into wall-local coords (along = distance from x1/y1, perp = signed side)
    const relX = p.x - wall.x1;
    const relZ = p.y - wall.y1;
    const along = relX * ux + relZ * uz - doorCenter;
    const perp = -relX * uz + relZ * ux;

    const shouldOpen = Math.abs(along) < 2.6 && Math.abs(perp) < 4.5;
    if (shouldOpen && !wasOpenRef.current) {
      swingSignRef.current = perp >= 0 ? -1 : 1;
    }
    wasOpenRef.current = shouldOpen;

    const dt = Math.min(rawDt, 0.1);
    const target = shouldOpen ? 1 : 0;
    openAmtRef.current += (target - openAmtRef.current) * (1 - Math.exp(-8.5 * dt));
    if (Math.abs(openAmtRef.current - target) < 0.002) openAmtRef.current = target;
    hingeRef.current.rotation.y = openAmtRef.current * swingSignRef.current * 1.72;
  });

  if (len < 0.4) return null;

  const segments: Array<{ start: number; end: number }> = canHaveDoor
    ? [
        { start: 0, end: doorCenter - doorWidth / 2 },
        { start: doorCenter + doorWidth / 2, end: len }
      ]
    : [{ start: 0, end: len }];

  const wallColor = isPreview ? '#34d399' : highlighted ? '#fbbf24' : '#d4d4d8';
  const wallOpacity = isPreview ? 0.55 : 0.9;
  const clampedPreviewOff =
    previewDoorOffsetFt != null && len >= 3.8
      ? Math.max(doorWidth / 2 + 0.3, Math.min(len - doorWidth / 2 - 0.3, previewDoorOffsetFt))
      : null;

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

      {/* Doorway header, wooden casing, and animated swinging door leaf */}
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
          {/* Threshold plate */}
          {!isPreview && (
            <mesh position={[0, 0.02, 0]} raycast={() => null}>
              <boxGeometry args={[doorWidth, 0.04, thick + 0.14]} />
              <meshStandardMaterial color="#52525b" roughness={0.8} metalness={0.3} />
            </mesh>
          )}
          {/* Animated hinged interior door leaf */}
          <group ref={hingeRef} position={[-doorWidth / 2 + 0.14, 0, 0]}>
            <group position={[doorWidth / 2 - 0.14, 0, 0]}>
              <mesh position={[0, doorHeight / 2, 0]}>
                <boxGeometry args={[doorWidth - 0.3, doorHeight - 0.12, 0.16]} />
                <meshStandardMaterial color="#7c2d12" roughness={0.55} />
              </mesh>
              <mesh position={[0, doorHeight * 0.72, 0.09]} raycast={() => null}>
                <boxGeometry args={[doorWidth - 0.85, doorHeight * 0.32, 0.03]} />
                <meshStandardMaterial color="#9a3412" roughness={0.45} />
              </mesh>
              <mesh position={[0, doorHeight * 0.72, -0.09]} raycast={() => null}>
                <boxGeometry args={[doorWidth - 0.85, doorHeight * 0.32, 0.03]} />
                <meshStandardMaterial color="#9a3412" roughness={0.45} />
              </mesh>
              <mesh position={[0, doorHeight * 0.28, 0.09]} raycast={() => null}>
                <boxGeometry args={[doorWidth - 0.85, doorHeight * 0.32, 0.03]} />
                <meshStandardMaterial color="#9a3412" roughness={0.45} />
              </mesh>
              <mesh position={[0, doorHeight * 0.28, -0.09]} raycast={() => null}>
                <boxGeometry args={[doorWidth - 0.85, doorHeight * 0.32, 0.03]} />
                <meshStandardMaterial color="#9a3412" roughness={0.45} />
              </mesh>
              {/* Handles on both faces */}
              <mesh position={[doorWidth / 2 - 0.42, 3.25, 0.13]} raycast={() => null}>
                <cylinderGeometry args={[0.055, 0.055, 0.34, 8]} />
                <meshStandardMaterial color="#fbbf24" metalness={0.8} roughness={0.2} />
              </mesh>
              <mesh position={[doorWidth / 2 - 0.42, 3.25, -0.13]} raycast={() => null}>
                <cylinderGeometry args={[0.055, 0.055, 0.34, 8]} />
                <meshStandardMaterial color="#fbbf24" metalness={0.8} roughness={0.2} />
              </mesh>
            </group>
          </group>
        </group>
      )}

      {/* Translucent placement preview when hovering this wall with the Door tool */}
      {clampedPreviewOff != null && (
        <group position={[clampedPreviewOff, 0, 0]} raycast={() => null}>
          <mesh position={[0, doorHeight / 2, 0]}>
            <boxGeometry args={[doorWidth, doorHeight, thick + 0.18]} />
            <meshStandardMaterial color="#34d399" emissive="#10b981" emissiveIntensity={0.45} transparent opacity={0.48} />
          </mesh>
        </group>
      )}
    </group>
  );
}

function dySafe(v: number): number {
  return Number.isFinite(v) ? v : 0;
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
