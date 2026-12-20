import React from 'react';
import { PropItem } from '../../types/sim';
import { getEffectiveOutdoorLightOutput, PROP_CATALOG } from '../../utils/outdoorProps';
import { AssetSlot, BreakerPanel, CagedWorkLight } from './AssetModels';

/** Invisible box so the whole fixture is easy to point at, whatever its model's gaps. */
function HitBox({ size, y = 0, z = 0 }: { size: [number, number, number]; y?: number; z?: number }) {
  return (
    <mesh position={[0, y, z]} visible={false}>
      <boxGeometry args={size} />
      <meshBasicMaterial />
    </mesh>
  );
}

const noRaycast = () => null;
const NO_SHADOW = { noShadow: true };

/** Ceiling light or caged work light; origin at the fixture's base, its top at the item's height. */
export function RoomLightModel({ prop, hangFt, isPreview }: { prop: PropItem; hangFt: number; isPreview: boolean }) {
  const spec = PROP_CATALOG[prop.propType];
  const { length: L, width: W, height: h } = prop.dimensions;
  const s = prop.scale ?? 1;
  const output = getEffectiveOutdoorLightOutput(prop, 1);
  const lightColor = prop.lightColor || spec.defaultLightColor || '#fff0d4';
  const opacity = isPreview ? 0.6 : 1;
  return (
    <group position={[0, h, 0]} userData={NO_SHADOW}>
      {/* Rods up to the ceiling when it hangs lower */}
      {hangFt > 0.05 && [-0.35, 0.35].map(k => (
        <mesh key={k} position={[k * L * s, hangFt / 2, 0]} raycast={noRaycast}>
          <cylinderGeometry args={[0.02, 0.02, hangFt, 6]} />
          <meshStandardMaterial color="#71717a" metalness={0.5} roughness={0.5} />
        </mesh>
      ))}
      {/* Scaled about its top, so a bigger one still touches the ceiling */}
      <group scale={[s, s, s]}>
        {prop.propType === 'work_light' ? (
          <AssetSlot fallback={null}>
            <CagedWorkLight glow={Math.min(1.8, output * 2.2)} />
          </AssetSlot>
        ) : (
          <>
            <mesh position={[0, -0.05, 0]} raycast={noRaycast}>
              <boxGeometry args={[L, 0.1, W]} />
              <meshStandardMaterial color={prop.color || spec.defaultColor} roughness={0.6} transparent={isPreview} opacity={opacity} />
            </mesh>
            <mesh position={[0, -0.1 - (h - 0.1) / 2, 0]} raycast={noRaycast}>
              <boxGeometry args={[L * 0.96, h - 0.1, W * 0.82]} />
              <meshStandardMaterial
                color={output > 0 ? lightColor : '#d4d4d8'}
                emissive={output > 0 ? lightColor : '#000000'}
                emissiveIntensity={output > 0 ? 0.5 + output * 0.7 : 0}
                roughness={0.4}
                transparent={isPreview}
                opacity={opacity}
              />
            </mesh>
          </>
        )}
        {!isPreview && <HitBox size={[L, h, W]} y={-h / 2} />}
      </group>
    </group>
  );
}

/** Origin at the panel's centre on the wall surface. */
export function BreakerPanelModel({ prop, isPreview }: { prop: PropItem; isPreview: boolean }) {
  const { length, height } = prop.dimensions;
  return (
    <>
      <AssetSlot fallback={null}>
        <BreakerPanel />
      </AssetSlot>
      {!isPreview && <HitBox size={[length, height, 0.5]} z={0.25} />}
    </>
  );
}

/** Origin at the window's centre on the wall surface. It shows on both faces of the (paper-thin) wall. */
export function WindowModel({ prop, daylight, isPreview }: { prop: PropItem; daylight: number; isPreview: boolean }) {
  const { length: L, height: h } = prop.dimensions;
  const frame = prop.color || PROP_CATALOG.window.defaultColor;
  const bar = 0.16;
  const opacity = isPreview ? 0.6 : 1;
  const bars: Array<[number, number, number, number]> = [
    [0, (h - bar) / 2, L, bar],
    [0, -(h - bar) / 2, L, bar],
    [-(L - bar) / 2, 0, bar, h],
    [(L - bar) / 2, 0, bar, h],
    [0, 0, bar * 0.6, h]
  ];
  return (
    <>
      {bars.map(([x, y, w, t], i) => (
        <mesh key={i} position={[x, y, 0]} raycast={noRaycast}>
          <boxGeometry args={[w, t, 0.3]} />
          <meshStandardMaterial color={frame} roughness={0.7} transparent={isPreview} opacity={opacity} />
        </mesh>
      ))}
      <mesh raycast={noRaycast}>
        <boxGeometry args={[L - bar, h - bar, 0.16]} />
        <meshStandardMaterial color="#1e293b" emissive="#bfe3fa" emissiveIntensity={0.02 + daylight * 0.8} roughness={0.15} transparent={isPreview} opacity={opacity} />
      </mesh>
      {!isPreview && <HitBox size={[L, h, 0.4]} />}
    </>
  );
}
