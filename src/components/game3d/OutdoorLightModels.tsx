import React from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { PropItem } from '../../types/sim';
import { getEffectiveOutdoorLightOutput, PROP_CATALOG } from '../../utils/outdoorProps';

/**
 * Composite multi-part procedural 3D models for placeable outdoor lighting fixtures.
 * - Lamp Post: bottom-center pivot at y = 0 (~9.5 ft tall).
 * - Wall Sconce & Floodlight: backplate pivot at z = 0 facing outward along local +Z.
 */
export function OutdoorLightModel({
  prop,
  daylight = 1,
  isPreview = false,
}: {
  prop: PropItem;
  daylight?: number;
  isPreview?: boolean;
}) {
  const spec = PROP_CATALOG[prop.propType];
  const housingColor = prop.color || spec.defaultColor || '#2c3036';
  const bulbColor = prop.lightColor || spec.defaultLightColor || '#ffd28a';
  const output = isPreview ? 0.8 : getEffectiveOutdoorLightOutput(prop, daylight);
  const isLit = output > 0.02;
  const glow = isLit ? Math.min(2.6, 0.35 + output * 1.65) : 0;
  const transparent = isPreview;
  const bodyOpacity = isPreview ? 0.55 : 1;

  if (prop.propType === 'lamp_post') {
    return (
      <group>
        {/* Stepped octagonal plinth base */}
        <mesh position={[0, 0.32, 0]} castShadow={!isPreview} raycast={isPreview ? () => null : undefined}>
          <cylinderGeometry args={[0.52, 0.72, 0.64, 8]} />
          <meshStandardMaterial color={housingColor} metalness={0.55} roughness={0.62} transparent={transparent} opacity={bodyOpacity} />
        </mesh>
        {/* Lower molded pedestal */}
        <mesh position={[0, 1.24, 0]} castShadow={!isPreview} raycast={isPreview ? () => null : undefined}>
          <cylinderGeometry args={[0.26, 0.44, 1.24, 8]} />
          <meshStandardMaterial color={housingColor} metalness={0.62} roughness={0.52} transparent={transparent} opacity={bodyOpacity} />
        </mesh>
        {/* Tapered steel pole */}
        <mesh position={[0, 4.9, 0]} castShadow={!isPreview} raycast={isPreview ? () => null : undefined}>
          <cylinderGeometry args={[0.11, 0.17, 6.2, 10]} />
          <meshStandardMaterial color={housingColor} metalness={0.72} roughness={0.42} transparent={transparent} opacity={bodyOpacity} />
        </mesh>
        {/* Decorative collar rings */}
        <mesh position={[0, 1.9, 0]} rotation={[Math.PI / 2, 0, 0]} raycast={isPreview ? () => null : undefined}>
          <torusGeometry args={[0.24, 0.045, 8, 16]} />
          <meshStandardMaterial color="#52525b" metalness={0.8} roughness={0.35} transparent={transparent} opacity={bodyOpacity} />
        </mesh>
        <mesh position={[0, 7.6, 0]} rotation={[Math.PI / 2, 0, 0]} raycast={isPreview ? () => null : undefined}>
          <torusGeometry args={[0.16, 0.04, 8, 16]} />
          <meshStandardMaterial color="#52525b" metalness={0.8} roughness={0.35} transparent={transparent} opacity={bodyOpacity} />
        </mesh>
        {/* Classic cross-arm bar */}
        <mesh position={[0, 7.1, 0]} castShadow={!isPreview} raycast={isPreview ? () => null : undefined}>
          <boxGeometry args={[1.3, 0.08, 0.08]} />
          <meshStandardMaterial color={housingColor} metalness={0.72} roughness={0.42} transparent={transparent} opacity={bodyOpacity} />
        </mesh>
        <mesh position={[-0.68, 7.1, 0]} raycast={isPreview ? () => null : undefined}>
          <sphereGeometry args={[0.065, 8, 8]} />
          <meshStandardMaterial color="#52525b" metalness={0.82} roughness={0.3} transparent={transparent} opacity={bodyOpacity} />
        </mesh>
        <mesh position={[0.68, 7.1, 0]} raycast={isPreview ? () => null : undefined}>
          <sphereGeometry args={[0.065, 8, 8]} />
          <meshStandardMaterial color="#52525b" metalness={0.82} roughness={0.3} transparent={transparent} opacity={bodyOpacity} />
        </mesh>
        {/* Lantern gallery base */}
        <mesh position={[0, 8.02, 0]} castShadow={!isPreview} raycast={isPreview ? () => null : undefined}>
          <cylinderGeometry args={[0.42, 0.22, 0.22, 6]} />
          <meshStandardMaterial color={housingColor} metalness={0.7} roughness={0.44} transparent={transparent} opacity={bodyOpacity} />
        </mesh>
        {/* Glowing glass enclosure */}
        <mesh position={[0, 8.65, 0]} raycast={isPreview ? () => null : undefined}>
          <cylinderGeometry args={[0.46, 0.34, 1.06, 6]} />
          <meshStandardMaterial
            color={isLit ? bulbColor : '#d6d3d1'}
            emissive={isLit ? bulbColor : '#000000'}
            emissiveIntensity={glow * 0.72}
            roughness={0.18}
            metalness={0.05}
            transparent
            opacity={isPreview ? 0.45 : isLit ? 0.88 : 0.48}
          />
        </mesh>
        {/* Inner glowing bulb */}
        <mesh position={[0, 8.62, 0]} raycast={() => null}>
          <sphereGeometry args={[0.16, 10, 10]} />
          <meshStandardMaterial
            color={isLit ? bulbColor : '#fef3c7'}
            emissive={isLit ? bulbColor : '#000000'}
            emissiveIntensity={glow * 1.4}
            roughness={0.2}
          />
        </mesh>
        {/* Lantern frame corner ribs */}
        {[0, 1, 2, 3, 4, 5].map(i => {
          const a = (i / 6) * Math.PI * 2;
          return (
            <mesh key={i} position={[Math.cos(a) * 0.42, 8.65, Math.sin(a) * 0.42]} raycast={() => null}>
              <boxGeometry args={[0.045, 1.1, 0.045]} />
              <meshStandardMaterial color={housingColor} metalness={0.78} roughness={0.38} transparent={transparent} opacity={bodyOpacity} />
            </mesh>
          );
        })}
        {/* Peaked hexagonal cap & finial */}
        <mesh position={[0, 9.38, 0]} castShadow={!isPreview} raycast={isPreview ? () => null : undefined}>
          <coneGeometry args={[0.68, 0.46, 6]} />
          <meshStandardMaterial color={housingColor} metalness={0.7} roughness={0.42} transparent={transparent} opacity={bodyOpacity} />
        </mesh>
        <mesh position={[0, 9.66, 0]} raycast={() => null}>
          <sphereGeometry args={[0.08, 8, 8]} />
          <meshStandardMaterial color="#71717a" metalness={0.85} roughness={0.28} transparent={transparent} opacity={bodyOpacity} />
        </mesh>
      </group>
    );
  }

  if (prop.propType === 'wall_sconce') {
    return (
      <group>
        {/* Beveled rectangular wall backplate flush at z = 0 */}
        <mesh position={[0, 0, 0.045]} castShadow={!isPreview} raycast={isPreview ? () => null : undefined}>
          <boxGeometry args={[0.48, 0.88, 0.09]} />
          <meshStandardMaterial color={housingColor} metalness={0.68} roughness={0.46} transparent={transparent} opacity={bodyOpacity} />
        </mesh>
        {/* Inner trim flange */}
        <mesh position={[0, 0, 0.1]} raycast={() => null}>
          <boxGeometry args={[0.34, 0.68, 0.05]} />
          <meshStandardMaterial color="#52525b" metalness={0.78} roughness={0.34} transparent={transparent} opacity={bodyOpacity} />
        </mesh>
        {/* Projecting bracket arm */}
        <mesh position={[0, 0.28, 0.34]} castShadow={!isPreview} raycast={isPreview ? () => null : undefined}>
          <boxGeometry args={[0.1, 0.1, 0.48]} />
          <meshStandardMaterial color={housingColor} metalness={0.72} roughness={0.42} transparent={transparent} opacity={bodyOpacity} />
        </mesh>
        {/* Stepped lantern cap */}
        <mesh position={[0, 0.2, 0.56]} castShadow={!isPreview} raycast={isPreview ? () => null : undefined}>
          <cylinderGeometry args={[0.18, 0.34, 0.18, 6]} />
          <meshStandardMaterial color={housingColor} metalness={0.7} roughness={0.44} transparent={transparent} opacity={bodyOpacity} />
        </mesh>
        {/* Lantern glass diffuser */}
        <mesh position={[0, -0.2, 0.56]} raycast={isPreview ? () => null : undefined}>
          <cylinderGeometry args={[0.25, 0.19, 0.62, 6]} />
          <meshStandardMaterial
            color={isLit ? bulbColor : '#d6d3d1'}
            emissive={isLit ? bulbColor : '#000000'}
            emissiveIntensity={glow * 0.78}
            roughness={0.18}
            metalness={0.05}
            transparent
            opacity={isPreview ? 0.45 : isLit ? 0.9 : 0.48}
          />
        </mesh>
        {/* Inner bulb */}
        <mesh position={[0, -0.18, 0.56]} raycast={() => null}>
          <sphereGeometry args={[0.1, 10, 10]} />
          <meshStandardMaterial
            color={isLit ? bulbColor : '#fef3c7'}
            emissive={isLit ? bulbColor : '#000000'}
            emissiveIntensity={glow * 1.45}
            roughness={0.2}
          />
        </mesh>
        {/* Vertical cage ribs */}
        {[0, 1, 2].map(i => {
          const a = (i / 3) * Math.PI * 2 + Math.PI / 6;
          return (
            <mesh key={i} position={[Math.cos(a) * 0.23, -0.2, 0.56 + Math.sin(a) * 0.23]} raycast={() => null}>
              <boxGeometry args={[0.035, 0.64, 0.035]} />
              <meshStandardMaterial color={housingColor} metalness={0.78} roughness={0.38} transparent={transparent} opacity={bodyOpacity} />
            </mesh>
          );
        })}
        {/* Bottom cap & turned finial */}
        <mesh position={[0, -0.54, 0.56]} raycast={() => null}>
          <coneGeometry args={[0.2, 0.18, 6]} />
          <meshStandardMaterial color={housingColor} metalness={0.7} roughness={0.44} transparent={transparent} opacity={bodyOpacity} />
        </mesh>
      </group>
    );
  }

  // floodlight: dual-head weatherproof exterior fixture mounted at z = 0, aiming outward (+Z) & down
  return (
    <group>
      {/* Round junction box backplate */}
      <mesh position={[0, 0, 0.06]} rotation={[Math.PI / 2, 0, 0]} castShadow={!isPreview} raycast={isPreview ? () => null : undefined}>
        <cylinderGeometry args={[0.28, 0.3, 0.12, 12]} />
        <meshStandardMaterial color={housingColor} metalness={0.62} roughness={0.5} transparent={transparent} opacity={bodyOpacity} />
      </mesh>
      {/* Horizontal yoke bar */}
      <mesh position={[0, 0, 0.24]} castShadow={!isPreview} raycast={isPreview ? () => null : undefined}>
        <boxGeometry args={[0.14, 0.12, 0.3]} />
        <meshStandardMaterial color={housingColor} metalness={0.72} roughness={0.4} transparent={transparent} opacity={bodyOpacity} />
      </mesh>
      <mesh position={[0, 0, 0.38]} castShadow={!isPreview} raycast={isPreview ? () => null : undefined}>
        <boxGeometry args={[0.96, 0.1, 0.1]} />
        <meshStandardMaterial color={housingColor} metalness={0.75} roughness={0.38} transparent={transparent} opacity={bodyOpacity} />
      </mesh>
      {/* Twin adjustable floodlight heads */}
      {[-0.38, 0.38].map((hx, idx) => (
        <group
          key={idx}
          position={[hx, 0.04, 0.48]}
          rotation={[0.58, idx === 0 ? -0.26 : 0.26, 0]}
        >
          {/* Die-cast lamp head housing */}
          <mesh castShadow={!isPreview} raycast={isPreview ? () => null : undefined}>
            <boxGeometry args={[0.42, 0.28, 0.26]} />
            <meshStandardMaterial color={housingColor} metalness={0.68} roughness={0.44} transparent={transparent} opacity={bodyOpacity} />
          </mesh>
          {/* Cooling fin ridges on top/back */}
          <mesh position={[0, 0.04, -0.15]} raycast={() => null}>
            <boxGeometry args={[0.36, 0.2, 0.06]} />
            <meshStandardMaterial color="#18181b" metalness={0.7} roughness={0.55} transparent={transparent} opacity={bodyOpacity} />
          </mesh>
          {/* Protective glare visor */}
          <mesh position={[0, 0.15, 0.14]} raycast={() => null}>
            <boxGeometry args={[0.44, 0.04, 0.16]} />
            <meshStandardMaterial color={housingColor} metalness={0.72} roughness={0.42} transparent={transparent} opacity={bodyOpacity} />
          </mesh>
          {/* Bright LED emitter lens */}
          <mesh position={[0, 0, 0.135]} raycast={isPreview ? () => null : undefined}>
            <boxGeometry args={[0.35, 0.21, 0.025]} />
            <meshStandardMaterial
              color={isLit ? bulbColor : '#d4d4d8'}
              emissive={isLit ? bulbColor : '#000000'}
              emissiveIntensity={glow * 1.55}
              roughness={0.12}
              metalness={0.1}
            />
          </mesh>
        </group>
      ))}
    </group>
  );
}

const MAX_ACTIVE_OUTDOOR_LIGHTS = 8;

function FloodlightSpotEmitter({
  position,
  tx,
  ty,
  tz,
  color,
  intensity,
  distance,
}: {
  position: [number, number, number];
  tx: number;
  ty: number;
  tz: number;
  color: string;
  intensity: number;
  distance: number;
}) {
  const target = React.useMemo(() => new THREE.Object3D(), []);
  React.useEffect(() => {
    target.position.set(tx, ty, tz);
    target.updateMatrixWorld();
  }, [target, tx, ty, tz]);

  return (
    <>
      <primitive object={target} />
      <spotLight
        position={position}
        target={target}
        color={color}
        intensity={intensity}
        distance={distance}
        angle={0.78}
        penumbra={0.68}
        decay={2}
      />
    </>
  );
}

const OPENING_THROW_FT = 22;

/**
 * Outside light coming in through one opening (a window, or an outside door while the cultivator stands close
 * enough for it to be open). The light stays mounted and only its intensity changes: adding or removing lights
 * recompiles every material.
 */
export function OpeningLight({ position, inward, strength, color, openFor }: {
  position: [number, number, number];
  /** Unit vector into the room (x, z). */
  inward: [number, number];
  strength: number;
  color: string;
  /** Scales the light each frame, 0 shut to 1 open. */
  openFor?: () => number;
}) {
  const light = React.useRef<THREE.SpotLight>(null);
  const target = React.useMemo(() => new THREE.Object3D(), []);
  const [x, , z] = position;
  const [ix, iz] = inward;
  React.useEffect(() => {
    target.position.set(x + ix * 8, 0, z + iz * 8);
    target.updateMatrixWorld();
  }, [target, x, z, ix, iz]);
  useFrame((_, dt) => {
    if (!light.current) return;
    const goal = strength * (openFor ? openFor() : 1);
    light.current.intensity += (goal - light.current.intensity) * (1 - Math.exp(-8 * Math.min(dt, 0.1)));
  });
  return (
    <>
      <primitive object={target} />
      <spotLight ref={light} position={position} target={target} color={color} intensity={0} distance={OPENING_THROW_FT} angle={1.1} penumbra={0.9} decay={1.4} />
    </>
  );
}

/**
 * Emits real dynamic GPU illumination for up to 8 nearest active outdoor light fixtures
 * (prioritizing any currently selected fixture). Uses physical decay=2 and no per-light
 * shadow maps so frame rates stay smooth across large yards.
 */
export function OutdoorLightPoolRig({
  items,
  daylight,
  playerPos,
  selectedId,
}: {
  items: PropItem[];
  daylight: number;
  playerPos: { x: number; y: number };
  selectedId?: string | null;
}) {
  const candidates = items
    .map(prop => {
      const output = getEffectiveOutdoorLightOutput(prop, daylight);
      if (output <= 0.02) return null;
      const px = prop.position?.x ?? 0;
      const py = prop.position?.y ?? 0;
      const pz = prop.position?.z ?? 0;
      const dist = Math.hypot(px - playerPos.x, py - playerPos.y);
      const priority = prop.id === selectedId ? -1 : dist;
      return { prop, output, px, py, pz, priority };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => a.priority - b.priority)
    .slice(0, MAX_ACTIVE_OUTDOOR_LIGHTS);

  return (
    <>
      {candidates.map(({ prop, output, px, py, pz }) => {
        const s = prop.scale ?? 1;
        const rotY = ((prop.rotationDeg || 0) * Math.PI) / 180;
        const fwdX = Math.sin(rotY);
        const fwdZ = Math.cos(rotY);
        const color = prop.lightColor || (prop.propType === 'floodlight' ? '#fff3d6' : '#ffd28a');

        if (prop.propType === 'lamp_post') {
          return (
            <pointLight
              key={`ol-${prop.id}`}
              position={[px, pz + 8.6 * s, py]}
              color={color}
              intensity={output * 28}
              distance={34}
              decay={2}
            />
          );
        }

        if (prop.propType === 'wall_sconce') {
          return (
            <pointLight
              key={`ol-${prop.id}`}
              position={[px + fwdX * 0.9 * s, pz - 0.15 * s, py + fwdZ * 0.9 * s]}
              color={color}
              intensity={output * 16}
              distance={22}
              decay={2}
            />
          );
        }

        if (prop.propType === 'ceiling_light' || prop.propType === 'work_light') {
          return (
            <pointLight
              key={`ol-${prop.id}`}
              position={[px, pz + prop.dimensions.height * (1 - s) - 0.35, py]}
              color={color}
              intensity={output * 40}
              distance={34}
              decay={1.6}
            />
          );
        }

        // floodlight: wide downward-and-outward directional beam
        const emitX = px + fwdX * 0.85 * s;
        const emitY = pz + 0.05 * s;
        const emitZ = py + fwdZ * 0.85 * s;
        return (
          <FloodlightSpotEmitter
            key={`ol-${prop.id}`}
            position={[emitX, emitY, emitZ]}
            tx={px + fwdX * 11}
            ty={Math.max(0, pz - 8)}
            tz={py + fwdZ * 11}
            color={color}
            intensity={output * 65}
            distance={42}
          />
        );
      })}
    </>
  );
}

