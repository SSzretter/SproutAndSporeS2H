import React from 'react';
import { ClimateBiome, PropItem } from '../../types/sim';
import { hashString } from '../../utils/rng';
import { PROP_CATALOG } from '../../utils/outdoorProps';
import { AssetSlot } from './AssetModels';
import { BreakerPanelModel, RoomLightModel, WindowModel } from './IndoorFixtureModels';
import { BIOME_VISUALS, InteractiveGLBProp, OUTDOOR_URLS, Tree } from './OutdoorModels';
import { OutdoorLightModel } from './OutdoorLightModels';

/**
 * Interactive 3D representation for any placeable/editable yard or architectural prop
 * (fences, posts, hose post + reel, watering can, sprinkler, planter box, shrubs, boulders, stumps, trees, outdoor lights).
 */
export function PropModel({
  prop,
  biome = 'temperate_forest',
  daylight = 1,
  isPreview = false,
  hangFt = 0,
}: {
  prop: PropItem;
  biome?: ClimateBiome;
  daylight?: number;
  isPreview?: boolean;
  /** Gap between a ceiling fixture's top and the ceiling, bridged by rods. */
  hangFt?: number;
}) {
  const rotY = ((prop.rotationDeg || 0) * Math.PI) / 180;
  const s = prop.scale ?? 1;
  const vis = BIOME_VISUALS[biome];
  const color = prop.color || vis.fenceColor;

  if (prop.propType === 'ceiling_light' || prop.propType === 'work_light') {
    return (
      <group rotation={[0, rotY, 0]}>
        <RoomLightModel prop={prop} hangFt={hangFt} isPreview={isPreview} />
      </group>
    );
  }

  if (prop.propType === 'breaker_panel' || prop.propType === 'window') {
    return (
      <group rotation={[0, rotY, 0]} scale={[s, s, s]}>
        {prop.propType === 'window' ? <WindowModel prop={prop} daylight={daylight} isPreview={isPreview} /> : <BreakerPanelModel prop={prop} isPreview={isPreview} />}
      </group>
    );
  }

  if (PROP_CATALOG[prop.propType]?.isLight) {
    return (
      <group rotation={[0, rotY, 0]} scale={[s, s, s]}>
        <OutdoorLightModel prop={prop} daylight={daylight} isPreview={isPreview} />
      </group>
    );
  }

  if (prop.propType === 'fence_post') {
    const h = prop.dimensions.height || 1.7;
    const w = Math.max(0.16, prop.dimensions.length || 0.22);
    const d = Math.max(0.16, prop.dimensions.width || 0.22);
    return (
      <group rotation={[0, rotY, 0]}>
        <mesh position={[0, h / 2, 0]} raycast={isPreview ? () => null : undefined} castShadow={!isPreview}>
          <boxGeometry args={[w, h, d]} />
          <meshStandardMaterial color={color} roughness={0.95} transparent={isPreview} opacity={isPreview ? 0.55 : 1} />
        </mesh>
      </group>
    );
  }

  if (prop.propType === 'fence_segment') {
    const len = Math.max(0.6, prop.dimensions.length || 4.0);
    const thick = Math.max(0.06, prop.dimensions.width || 0.08);
    const h = prop.dimensions.height || 1.5;
    return (
      <group rotation={[0, rotY, 0]}>
        <mesh position={[0, h * 0.36, 0]} raycast={isPreview ? () => null : undefined} castShadow={!isPreview}>
          <boxGeometry args={[len, 0.16, thick]} />
          <meshStandardMaterial color={color} roughness={0.95} transparent={isPreview} opacity={isPreview ? 0.55 : 1} />
        </mesh>
        <mesh position={[0, h * 0.85, 0]} raycast={isPreview ? () => null : undefined} castShadow={!isPreview}>
          <boxGeometry args={[len, 0.16, thick]} />
          <meshStandardMaterial color={color} roughness={0.95} transparent={isPreview} opacity={isPreview ? 0.55 : 1} />
        </mesh>
        {/* Invisible hitbox filling gap between rails so clicking/selecting the fence is effortless */}
        {!isPreview && (
          <mesh position={[0, h * 0.55, 0]} visible={false}>
            <boxGeometry args={[len, h * 0.9, 0.28]} />
            <meshBasicMaterial transparent opacity={0} />
          </mesh>
        )}
      </group>
    );
  }

  if (prop.propType === 'hose_reel') {
    const h = prop.dimensions.height || 3.5;
    return (
      <group rotation={[0, rotY, 0]} scale={[s, s, s]}>
        <mesh position={[0, h / 2, 0]} raycast={isPreview ? () => null : undefined} castShadow={!isPreview}>
          <boxGeometry args={[0.32, h, 0.32]} />
          <meshStandardMaterial color={prop.color || '#7c5a3a'} roughness={0.95} transparent={isPreview} opacity={isPreview ? 0.55 : 1} />
        </mesh>
        <group position={[0, 1.5, 0.16]} rotation={[0, -Math.PI / 2, 0]}>
          <AssetSlot fallback={null}>
            <InteractiveGLBProp src={OUTDOOR_URLS.hoseReel} scale={1} interactive={!isPreview} />
          </AssetSlot>
        </group>
      </group>
    );
  }

  if (prop.propType === 'tree') {
    const seed = prop.seed ?? hashString(prop.id);
    return (
      <group rotation={[0, rotY, 0]}>
        <Tree seed={seed} kind={vis.treeKind} scale={s} interactive={!isPreview} />
      </group>
    );
  }

  const src =
    prop.propType === 'shrub' ? OUTDOOR_URLS.shrub
      : prop.propType === 'boulder' ? OUTDOOR_URLS.boulder
      : prop.propType === 'stump' ? OUTDOOR_URLS.stump
      : prop.propType === 'planter_box' ? OUTDOOR_URLS.planter
      : prop.propType === 'sprinkler' ? OUTDOOR_URLS.sprinkler
      : OUTDOOR_URLS.wateringCan;

  const node = prop.propType === 'shrub' ? 'shrub_04' : undefined;

  return (
    <group rotation={[0, rotY, 0]}>
      <AssetSlot fallback={null}>
        <InteractiveGLBProp src={src} node={node} scale={s} interactive={!isPreview} />
      </AssetSlot>
    </group>
  );
}
