import React, { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { EquipmentItem } from '../../types/sim';
import { getRackTiers, getTierShelfHeightFt, getTrayPlace, hasSeedTrays, SEED_TRAY } from '../../utils/growRacks';
import { getShelfSurfacesFt, SHELF_THICKNESS_FT } from '../../utils/shelves';

const WHEEL_FT = 4 / 12;
const POST_FROM_FT = 5 / 12;
const POST_R = 0.042; // 1" posts
const WIRE_SPACING_FT = 1 / 12;

/** One repeat of the deck: a wire across a gap. */
let wireTexture: THREE.CanvasTexture | null = null;
function getWireTexture(): THREE.CanvasTexture {
  if (wireTexture) return wireTexture;
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(12, 0, 8, 32);
  wireTexture = new THREE.CanvasTexture(c);
  wireTexture.wrapS = wireTexture.wrapT = THREE.RepeatWrapping;
  wireTexture.anisotropy = 8;
  return wireTexture;
}

const chrome = <meshStandardMaterial color="#c4c7cc" metalness={0.45} roughness={0.35} />;

const noRaycast = () => null;

/** Black seed trays with their domes. Only the tray rims take pointer events, so the plants in the cells stay clickable. */
function SeedTrays({ eq }: { eq: EquipmentItem }) {
  const trayH = SEED_TRAY.heightFt;
  const rim = 0.02;
  return (
    <>
      {getRackTiers(eq).flatMap((tier, ti) => Array.from({ length: tier.trays }, (_, tr) => {
        const { x, y, dx: tl, dy: tw } = getTrayPlace(eq, ti, tr);
        const hasDome = !!tier.domes?.[tr];
        const ventsOpen = !!tier.domeVentsOpen?.[tr];
        const domeH = (tier.domeHeightsIn?.[tr] || 7) / 12;
        return (
          <group key={`${ti}-${tr}`} position={[x, getTierShelfHeightFt(eq, ti), y]}>
          {/* Tray base */}
            <mesh position={[0, 0.005, 0]} raycast={noRaycast}>
              <boxGeometry args={[tl, 0.01, tw]} />
              <meshStandardMaterial color="#18181b" roughness={0.8} />
            </mesh>
            {/* Tray Rims */}
            {[-1, 1].map(side => (
              <mesh key={`l${side}`} position={[0, trayH / 2, side * (tw / 2 - rim / 2)]}>
                <boxGeometry args={[tl, trayH, rim]} />
                <meshStandardMaterial color="#18181b" roughness={0.8} />
              </mesh>
            ))}
            {[-1, 1].map(side => (
              <mesh key={`w${side}`} position={[side * (tl / 2 - rim / 2), trayH / 2, 0]}>
                <boxGeometry args={[rim, trayH, tw]} />
                <meshStandardMaterial color="#18181b" roughness={0.8} />
              </mesh>
            ))}

            {/* Optional Translucent Humidity Dome */}
            {hasDome && (
              <group position={[0, trayH, 0]} raycast={noRaycast}>
                {/* Clear plastic dome body */}
                <mesh position={[0, domeH / 2, 0]}>
                  <boxGeometry args={[tl * 0.98, domeH, tw * 0.98]} />
                  <meshStandardMaterial
                    color="#e0f2fe"
                    transparent
                    opacity={0.32}
                    roughness={0.15}
                    metalness={0.1}
                    side={THREE.DoubleSide}
                  />
                </mesh>
                {/* Top rim accent */}
                <mesh position={[0, domeH, 0]}>
                  <boxGeometry args={[tl * 0.88, 0.015, tw * 0.88]} />
                  <meshStandardMaterial color="#bae6fd" transparent opacity={0.5} roughness={0.2} />
                </mesh>
                {/* Top adjustable vent dials */}
                {[-0.25, 0.25].map((vx, vi) => (
                  <mesh key={vi} position={[vx * tl, domeH + 0.01, 0]} rotation={[0, ventsOpen ? Math.PI / 4 : 0, 0]}>
                    <cylinderGeometry args={[0.035, 0.035, 0.015, 8]} />
                    <meshStandardMaterial color={ventsOpen ? '#38bdf8' : '#71717a'} roughness={0.4} />
                  </mesh>
                ))}
              </group>
            )}
          </group>
        );
      }))}
    </>
  );
}

/** Chrome wire shelving, on wheels or standing on its posts: per shelf a double-wire rim around a wire deck. */
export function StorageShelfModel({ eq }: { eq: EquipmentItem }) {
  const { length: L, width: W, height: H } = eq.dimensions;
  const longX = L >= W;
  const postFrom = eq.shelfCasters ? POST_FROM_FT : 0;
  // Decks over seed trays let clicks through to the plants below
  const deckRaycast = hasSeedTrays(eq) ? { raycast: noRaycast } : {};
  const deckMap = useMemo(() => {
    const t = getWireTexture().clone();
    // Wires run across the short side
    t.repeat.set(Math.round(Math.max(L, W) / WIRE_SPACING_FT), 1);
    t.needsUpdate = true;
    return t;
  }, [L, W]);
  useEffect(() => () => deckMap.dispose(), [deckMap]);

  const inset = POST_R + 0.01;
  const corners: Array<[number, number]> = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, z]) => [x * (L / 2 - inset), z * (W / 2 - inset)]);
  const wire = 0.022;
  return (
    <group>
      {corners.map(([x, z], i) => (
        <group key={i} position={[x, 0, z]}>
          <mesh position={[0, (postFrom + H) / 2, 0]}>
            <cylinderGeometry args={[POST_R, POST_R, H - postFrom, 10]} />
            {chrome}
          </mesh>
          {eq.shelfCasters && <>
          <mesh position={[0, WHEEL_FT / 2, 0]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[WHEEL_FT / 2, WHEEL_FT / 2, 0.09, 16]} />
            <meshStandardMaterial color="#27272a" roughness={0.8} />
          </mesh>
          <mesh position={[0, WHEEL_FT, 0]}>
            <boxGeometry args={[0.13, 0.1, 0.13]} />
            <meshStandardMaterial color="#71717a" metalness={0.5} roughness={0.4} />
          </mesh>
          </>}
        </group>
      ))}
      <SeedTrays eq={eq} />
      {getShelfSurfacesFt(eq).map((y, si) => (
        <group key={si} position={[0, y, 0]}>
          <mesh {...deckRaycast} position={[0, -wire / 2, 0]} rotation={[-Math.PI / 2, 0, longX ? 0 : Math.PI / 2]}>
            <planeGeometry args={[Math.max(L, W) - 0.06, Math.min(L, W) - 0.06]} />
            <meshStandardMaterial color="#c4c7cc" alphaMap={deckMap} alphaTest={0.35} metalness={0.45} roughness={0.35} side={THREE.DoubleSide} />
          </mesh>
          {/* Stiffening wires the long way */}
          {[-0.25, 0, 0.25].map(f => (
            <mesh key={f} position={longX ? [0, -wire * 1.5, f * W] : [f * L, -wire * 1.5, 0]}>
              <boxGeometry args={longX ? [L - 0.08, wire, wire] : [wire, wire, W - 0.08]} />
              {chrome}
            </mesh>
          ))}
          {[-wire / 2, -SHELF_THICKNESS_FT + wire / 2].map(dy => (
            <group key={dy} position={[0, dy, 0]}>
              {[-1, 1].map(s => (
                <React.Fragment key={s}>
                  <mesh position={[0, 0, s * (W / 2 - inset)]}>
                    <boxGeometry args={[L - inset * 2, wire, wire]} />
                    {chrome}
                  </mesh>
                  <mesh position={[s * (L / 2 - inset), 0, 0]}>
                    <boxGeometry args={[wire, wire, W - inset * 2]} />
                    {chrome}
                  </mesh>
                </React.Fragment>
              ))}
            </group>
          ))}
        </group>
      ))}
    </group>
  );
}
