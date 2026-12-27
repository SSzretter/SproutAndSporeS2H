import React, { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { EquipmentItem } from '../../types/sim';
import { getCellGrid, getTrayInsert, SEED_TRAY_HEIGHT_FT, TRAY_INSERTS } from '../../utils/planters';
import { getFill } from '../../utils/planting';
import { PotModel } from './PlantModel';

const FILL_COLOR: Record<string, string> = {
  hydroton_clay_pebbles: '#9a3412',
  rockwool_cubes: '#a8a29e',
  rockwool_cubes_1in: '#a8a29e',
  coco_perlite: '#5b4032',
  coco_coir: '#4a3024'
};
const fillColor = (eq: EquipmentItem) => FILL_COLOR[getFill(eq)] ?? '#2f2116';

const noRaycast = () => null;

/** Filled cells between black dividers, `across` by `along` of them. */
function useCellTexture(across: number, along: number, fill: string): THREE.CanvasTexture {
  const texture = useMemo(() => {
    const px = 24;
    const c = document.createElement('canvas');
    c.width = across * px;
    c.height = along * px;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#111113';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.fillStyle = fill;
    for (let x = 0; x < across; x++) for (let y = 0; y < along; y++) ctx.fillRect(x * px + 2, y * px + 2, px - 4, px - 4);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  }, [across, along, fill]);
  useEffect(() => () => texture.dispose(), [texture]);
  return texture;
}

/** Black seed tray with its insert and dome. Sown cells are drawn by their plants, just above the empty ones. */
export function SeedTrayModel({ eq }: { eq: EquipmentItem }) {
  const { length: L, width: W } = eq.dimensions;
  const h = SEED_TRAY_HEIGHT_FT;
  const rim = 0.02;
  const { cols, rows } = getCellGrid(eq);
  const alongX = L >= W;
  const cells = useCellTexture(alongX ? rows : cols, alongX ? cols : rows, fillColor(eq));
  const cellTop = Math.min(h - 0.01, (TRAY_INSERTS[getTrayInsert(eq)].depthIn / 12) * 0.85);
  const domeH = (eq.dome?.heightIn ?? 0) / 12;
  const plastic = <meshStandardMaterial color="#18181b" roughness={0.8} />;
  return (
    <group>
      <mesh position={[0, 0.005, 0]}>
        <boxGeometry args={[L, 0.01, W]} />
        {plastic}
      </mesh>
      <mesh position={[0, cellTop, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[L - rim * 2, W - rim * 2]} />
        <meshStandardMaterial map={cells} roughness={1} />
      </mesh>
      {[-1, 1].map(side => (
        <React.Fragment key={side}>
          <mesh position={[0, h / 2, side * (W / 2 - rim / 2)]}>
            <boxGeometry args={[L, h, rim]} />
            {plastic}
          </mesh>
          <mesh position={[side * (L / 2 - rim / 2), h / 2, 0]}>
            <boxGeometry args={[rim, h, W]} />
            {plastic}
          </mesh>
        </React.Fragment>
      ))}
      {/* The dome lets clicks through to the plants under it */}
      {eq.dome && (
        <group position={[0, h, 0]}>
          <mesh position={[0, domeH / 2, 0]} raycast={noRaycast}>
            <boxGeometry args={[L * 0.98, domeH, W * 0.98]} />
            <meshStandardMaterial color="#e0f2fe" transparent opacity={0.32} roughness={0.15} metalness={0.1} side={THREE.DoubleSide} />
          </mesh>
          <mesh position={[0, domeH, 0]} raycast={noRaycast}>
            <boxGeometry args={[L * 0.88, 0.015, W * 0.88]} />
            <meshStandardMaterial color="#bae6fd" transparent opacity={0.5} roughness={0.2} />
          </mesh>
          {[-0.25, 0.25].map(at => (
            <mesh key={at} position={alongX ? [at * L, domeH + 0.01, 0] : [0, domeH + 0.01, at * W]} rotation={[0, eq.dome!.ventsOpen ? Math.PI / 4 : 0, 0]} raycast={noRaycast}>
              <cylinderGeometry args={[0.035, 0.035, 0.015, 8]} />
              <meshStandardMaterial color={eq.dome!.ventsOpen ? '#38bdf8' : '#71717a'} roughness={0.4} />
            </mesh>
          ))}
        </group>
      )}
    </group>
  );
}

/** Raised cedar bed, or a dug plot when it's in the ground. */
export function BedModel({ eq }: { eq: EquipmentItem }) {
  const { length: L, width: W, height: H } = eq.dimensions;
  const board = 0.12;
  const soil = <meshStandardMaterial color={fillColor(eq)} roughness={1} />;
  if (eq.containerType === 'in_ground_earth') {
    return (
      <mesh position={[0, H / 2, 0]}>
        <boxGeometry args={[L, H, W]} />
        {soil}
      </mesh>
    );
  }
  const cedar = <meshStandardMaterial color="#8a4b1f" roughness={0.85} />;
  return (
    <group>
      {[-1, 1].map(side => (
        <React.Fragment key={side}>
          <mesh position={[0, H / 2, side * (W / 2 - board / 2)]}>
            <boxGeometry args={[L, H, board]} />
            {cedar}
          </mesh>
          <mesh position={[side * (L / 2 - board / 2), H / 2, 0]}>
            <boxGeometry args={[board, H, W]} />
            {cedar}
          </mesh>
        </React.Fragment>
      ))}
      <mesh position={[0, H * 0.47, 0]}>
        <boxGeometry args={[L - board, H * 0.94, W - board]} />
        {soil}
      </mesh>
    </group>
  );
}

export function EmptyPotModel({ eq }: { eq: EquipmentItem }) {
  return <PotModel size={eq.dimensions} type={eq.containerType} soil={fillColor(eq)} />;
}
