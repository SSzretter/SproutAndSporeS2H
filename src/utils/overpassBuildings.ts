import { readLocalCache, writeLocalCache } from './localCache';

export interface OsmBuildingFootprint {
  id: number;
  polygon: [number, number][]; // [lat, lon][]
  centerLat: number;
  centerLon: number;
  footprintLengthFt: number;
  footprintWidthFt: number;
  areaSqFt: number;
  stories?: 1 | 2;
  buildingType: string;
  addressLabel?: string;
  name?: string;
  tags: Record<string, string>;
}

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://lz4.overpass-api.de/api/interpreter'
];

// In-memory + permanent (bounded) localStorage cache of fetched building cells so Overpass is never re-queried
const boundsCache = new Map<string, OsmBuildingFootprint[]>();
const BOUNDS_CACHE_PREFIX = 'ss_buildings_v1_';
const POINT_CACHE_PREFIX = 'ss_building_pt_v1_';
const MAX_PERSISTED_BOUNDS = 30;
const MAX_PERSISTED_POINTS = 50;

function roundCoord(n: number, step = 0.0025): string {
  return (Math.round(n / step) * step).toFixed(4);
}

/** Ray-casting point-in-polygon test on [lat, lon] ring */
export function isPointInPolygon(lat: number, lon: number, polygon: [number, number][]): boolean {
  if (polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i][0];
    const yi = polygon[i][1];
    const xj = polygon[j][0];
    const yj = polygon[j][1];
    const intersect =
      yi > lon !== yj > lon &&
      lat < ((xj - xi) * (lon - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/** Approximate meters between two [lat, lon] points */
function distanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const meanLatRad = (((lat1 + lat2) / 2) * Math.PI) / 180;
  const dy = (lat2 - lat1) * 110540;
  const dx = (lon2 - lon1) * 111320 * Math.cos(meanLatRad);
  return Math.hypot(dx, dy);
}

/**
 * Largest rectangle (sides along the building's own axes, angle `rad`) that fits inside the outline,
 * found on a 0.25 m raster with the maximal-rectangle-in-histogram scan. Returns its two sides in metres.
 */
function largestInscribedRect(pts: { x: number; y: number }[], rad: number): { a: number; b: number } | null {
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const uv = pts.map(p => ({ u: p.x * cosA + p.y * sinA, v: -p.x * sinA + p.y * cosA }));
  const minU = Math.min(...uv.map(p => p.u));
  const maxU = Math.max(...uv.map(p => p.u));
  const minV = Math.min(...uv.map(p => p.v));
  const maxV = Math.max(...uv.map(p => p.v));
  const cell = Math.max(0.25, Math.max(maxU - minU, maxV - minV) / 240);
  const cols = Math.ceil((maxU - minU) / cell);
  const rows = Math.ceil((maxV - minV) / cell);
  if (cols < 2 || rows < 2) return null;

  const inside = (u: number, v: number) => {
    let hit = false;
    for (let i = 0, j = uv.length - 1; i < uv.length; j = i++) {
      const a = uv[i];
      const b = uv[j];
      if (a.v > v !== b.v > v && u < ((b.u - a.u) * (v - a.v)) / (b.v - a.v) + a.u) hit = !hit;
    }
    return hit;
  };

  const heights = new Array<number>(cols).fill(0);
  let best = 0;
  let bestA = 0;
  let bestB = 0;
  for (let r = 0; r < rows; r++) {
    const v = minV + (r + 0.5) * cell;
    for (let c = 0; c < cols; c++) {
      heights[c] = inside(minU + (c + 0.5) * cell, v) ? heights[c] + 1 : 0;
    }
    const stack: number[] = [];
    for (let c = 0; c <= cols; c++) {
      const h = c === cols ? 0 : heights[c];
      while (stack.length && heights[stack[stack.length - 1]] >= h) {
        const top = stack.pop()!;
        const left = stack.length ? stack[stack.length - 1] + 1 : 0;
        const area = heights[top] * (c - left);
        if (area > best) {
          best = area;
          bestA = (c - left) * cell;
          bestB = heights[top] * cell;
        }
      }
      stack.push(c);
    }
  }
  return best > 0 ? { a: bestA, b: bestB } : null;
}

/** Compute polygon centroid, area (sq ft), and minimum-area oriented bounding box length/width (ft) */
export function computeFootprintGeometry(ring: [number, number][]): {
  centerLat: number;
  centerLon: number;
  footprintLengthFt: number;
  footprintWidthFt: number;
  areaSqFt: number;
} {
  // Exclude closing duplicate vertex if present
  const pts =
    ring.length > 3 &&
    ring[0][0] === ring[ring.length - 1][0] &&
    ring[0][1] === ring[ring.length - 1][1]
      ? ring.slice(0, -1)
      : ring;

  const avgLat = pts.reduce((s, p) => s + p[0], 0) / pts.length;
  const avgLon = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  const cosLat = Math.cos((avgLat * Math.PI) / 180);

  // Convert to local meters relative to average vertex
  const localMeters = pts.map(([lat, lon]) => ({
    x: (lon - avgLon) * 111320 * cosLat,
    y: (lat - avgLat) * 110540
  }));

  // Shoelace area & centroid in local meters
  let signedArea2 = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < localMeters.length; i++) {
    const a = localMeters[i];
    const b = localMeters[(i + 1) % localMeters.length];
    const cross = a.x * b.y - b.x * a.y;
    signedArea2 += cross;
    cx += (a.x + b.x) * cross;
    cy += (a.y + b.y) * cross;
  }

  let centerLat = avgLat;
  let centerLon = avgLon;
  const areaSqM = Math.abs(signedArea2) / 2;
  if (Math.abs(signedArea2) > 1e-4) {
    const mx = cx / (3 * signedArea2);
    const my = cy / (3 * signedArea2);
    centerLat = avgLat + my / 110540;
    centerLon = avgLon + mx / (111320 * Math.max(0.15, cosLat));
  }

  // Oriented bounding box by sweeping 1-degree increments over 0..90°
  let bestArea = Infinity;
  let bestSpanA = 10;
  let bestSpanB = 8;
  let bestRad = 0;

  for (let deg = 0; deg < 90; deg += 1) {
    const rad = (deg * Math.PI) / 180;
    const cosA = Math.cos(rad);
    const sinA = Math.sin(rad);
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const p of localMeters) {
      const u = p.x * cosA + p.y * sinA;
      const v = -p.x * sinA + p.y * cosA;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    const spanU = maxU - minU;
    const spanV = maxV - minV;
    const boxArea = spanU * spanV;
    if (boxArea < bestArea && spanU > 0.5 && spanV > 0.5) {
      bestArea = boxArea;
      bestSpanA = Math.max(spanU, spanV);
      bestSpanB = Math.min(spanU, spanV);
      bestRad = rad;
    }
  }

  // A near-rectangular building (fills >= 90% of its box) is its box. For an L, T or U shape, or a
  // house with a garage wing, the box overstates the floor, so use the main body instead: the
  // largest rectangle that fits inside the outline, when it holds most (75%+) of the floor. Its
  // sides are real wall lengths. Only when no single rectangle dominates is the box scaled down
  // to the real floor area, keeping its proportions.
  let effSpanA = bestSpanA;
  let effSpanB = bestSpanB;
  if (areaSqM > 2 && Number.isFinite(bestArea) && areaSqM < bestArea * 0.9) {
    const main = largestInscribedRect(localMeters, bestRad);
    if (main && main.a * main.b >= areaSqM * 0.75) {
      effSpanA = Math.max(main.a, main.b);
      effSpanB = Math.min(main.a, main.b);
    } else {
      const areaRatio = Math.sqrt(areaSqM / bestArea);
      effSpanA = bestSpanA * areaRatio;
      effSpanB = bestSpanB * areaRatio;
    }
  }

  const M_TO_FT = 3.28084;
  const snapDim = (ft: number, minFt: number, maxFt: number) => {
    const clamped = Math.max(minFt, Math.min(maxFt, ft));
    return clamped < 14 ? Math.round(clamped) : Math.round(clamped / 2) * 2;
  };

  return {
    centerLat,
    centerLon,
    footprintLengthFt: effSpanA > 0 ? snapDim(effSpanA * M_TO_FT, 10, 180) : 36,
    footprintWidthFt: effSpanB > 0 ? snapDim(effSpanB * M_TO_FT, 10, 140) : 26,
    areaSqFt: Math.max(80, Math.round(areaSqM * M_TO_FT * M_TO_FT))
  };
}

function parseBuildingWay(el: any): OsmBuildingFootprint | null {
  if (!el || el.type !== 'way' || !Array.isArray(el.geometry) || el.geometry.length < 3) {
    return null;
  }
  const polygon: [number, number][] = el.geometry
    .filter((pt: any) => typeof pt?.lat === 'number' && typeof pt?.lon === 'number')
    .map((pt: any) => [pt.lat, pt.lon] as [number, number]);

  if (polygon.length < 3) return null;

  const tags: Record<string, string> = el.tags || {};
  const geom = computeFootprintGeometry(polygon);

  // Parse story count from OSM levels, height tag, or building typology
  const levelsNum = parseFloat(tags['building:levels'] || '');
  const rawHeight = (tags.height || '').trim().toLowerCase();
  const heightMeters = rawHeight
    ? rawHeight.includes('ft') || rawHeight.includes("'")
      ? parseFloat(rawHeight) * 0.3048
      : parseFloat(rawHeight)
    : NaN;
  const bType = (tags.building || 'yes').toLowerCase();
  const singleStoryTypes = new Set([
    'bungalow',
    'cabin',
    'shed',
    'garage',
    'garages',
    'carport',
    'greenhouse',
    'static_caravan',
    'hut',
    'barn',
    'farm_auxiliary',
    'kiosk',
    'roof',
    'warehouse',
    'industrial'
  ]);
  const multiStoryTypes = new Set(['apartments', 'terrace', 'semidetached_house']);

  let stories: 1 | 2 | undefined = Number.isFinite(levelsNum)
    ? levelsNum >= 2
      ? 2
      : 1
    : Number.isFinite(heightMeters)
      ? heightMeters >= 6.4
        ? 2
        : 1
      : singleStoryTypes.has(bType)
        ? 1
        : multiStoryTypes.has(bType)
          ? 2
          : undefined;

  const houseStreet = [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' ');
  const cityState = [tags['addr:city'], tags['addr:state'], tags['addr:postcode']].filter(Boolean).join(', ');
  const addressLabel = [houseStreet, cityState].filter(Boolean).join(', ') || undefined;

  return {
    id: el.id,
    polygon,
    centerLat: geom.centerLat,
    centerLon: geom.centerLon,
    footprintLengthFt: geom.footprintLengthFt,
    footprintWidthFt: geom.footprintWidthFt,
    areaSqFt: geom.areaSqFt,
    stories,
    buildingType: tags.building || 'yes',
    addressLabel,
    name: tags.name || undefined,
    tags
  };
}

async function runOverpassQuery(query: string, signal?: AbortSignal): Promise<any[] | null> {
  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8'
        },
        body: `data=${encodeURIComponent(query)}`,
        signal
      });
      if (!res.ok) continue;
      const json = await res.json();
      if (Array.isArray(json?.elements)) {
        return json.elements;
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') return null;
      // Try next public Overpass mirror
    }
  }
  return null;
}

/**
 * Fetches OSM building footprints within the given map bounding box (designed for zoom >= 16).
 */
export async function fetchBuildingsInBounds(
  south: number,
  west: number,
  north: number,
  east: number,
  signal?: AbortSignal
): Promise<OsmBuildingFootprint[]> {
  // Guard against overly huge bounding boxes
  const latSpan = Math.abs(north - south);
  const lonSpan = Math.abs(east - west);
  if (latSpan > 0.035 || lonSpan > 0.045) {
    return [];
  }

  const cacheKey = `${roundCoord(south)}:${roundCoord(west)}:${roundCoord(north)}:${roundCoord(east)}`;
  const cached = boundsCache.get(cacheKey);
  if (cached) {
    return cached;
  }
  const persisted = readLocalCache<OsmBuildingFootprint[]>(BOUNDS_CACHE_PREFIX, cacheKey);
  if (persisted && Array.isArray(persisted.data)) {
    boundsCache.set(cacheKey, persisted.data);
    return persisted.data;
  }

  const query = `[out:json][timeout:10];way["building"](${south.toFixed(5)},${west.toFixed(5)},${north.toFixed(5)},${east.toFixed(5)});out body geom 450;`;
  const elements = await runOverpassQuery(query, signal);
  if (!elements) return [];

  const buildings: OsmBuildingFootprint[] = [];
  for (const el of elements) {
    const parsed = parseBuildingWay(el);
    if (parsed) buildings.push(parsed);
  }

  // Bound in-memory cache size
  if (boundsCache.size > 60) {
    const firstKey = boundsCache.keys().next().value;
    if (firstKey) boundsCache.delete(firstKey);
  }
  boundsCache.set(cacheKey, buildings);
  writeLocalCache(BOUNDS_CACHE_PREFIX, cacheKey, buildings, MAX_PERSISTED_BOUNDS);
  return buildings;
}

/**
 * Finds the exact OSM building containing (or immediately touching) a clicked [lat, lon] point.
 * Checks already-loaded buildings first for instant click response, then falls back to a tight 24m Overpass lookup.
 */
export async function findBuildingAtPoint(
  lat: number,
  lon: number,
  preloadedBuildings: OsmBuildingFootprint[] = [],
  signal?: AbortSignal
): Promise<OsmBuildingFootprint | null> {
  // 1. Instant local polygon check
  const directLocal = preloadedBuildings.find(b => isPointInPolygon(lat, lon, b.polygon));
  if (directLocal) return directLocal;

  // Check if user clicked just on the edge/eaves (within 10m of polygon center/vertices)
  let nearestLocal: OsmBuildingFootprint | null = null;
  let nearestLocalDist = 11;
  for (const b of preloadedBuildings) {
    const dCenter = distanceMeters(lat, lon, b.centerLat, b.centerLon);
    if (dCenter < nearestLocalDist) {
      nearestLocalDist = dCenter;
      nearestLocal = b;
    } else {
      for (const pt of b.polygon) {
        const dVert = distanceMeters(lat, lon, pt[0], pt[1]);
        if (dVert < 6 && dVert < nearestLocalDist) {
          nearestLocalDist = dVert;
          nearestLocal = b;
        }
      }
    }
  }
  if (nearestLocal) return nearestLocal;

  // 2. Check persisted point cache (~11 m grid) permanently before hitting Overpass
  const ptKey = `${lat.toFixed(4)}:${lon.toFixed(4)}`;
  const persistedPt = readLocalCache<OsmBuildingFootprint | null>(POINT_CACHE_PREFIX, ptKey);
  if (persistedPt && persistedPt.data) {
    return persistedPt.data;
  }

  // 3. Targeted Overpass query around clicked point (24m radius)
  const query = `[out:json][timeout:8];way["building"](around:24,${lat.toFixed(6)},${lon.toFixed(6)});out body geom 12;`;
  const elements = await runOverpassQuery(query, signal);
  if (!elements || elements.length === 0) return null;

  const candidates = elements
    .map(parseBuildingWay)
    .filter((b): b is OsmBuildingFootprint => b !== null);

  if (candidates.length === 0) return null;

  // Prefer polygon that strictly contains the clicked point
  const containing = candidates.find(b => isPointInPolygon(lat, lon, b.polygon));
  if (containing) {
    writeLocalCache(POINT_CACHE_PREFIX, ptKey, containing, MAX_PERSISTED_POINTS);
    return containing;
  }

  // Otherwise pick the closest building within 22m
  let best: OsmBuildingFootprint | null = null;
  let bestDist = 22;
  for (const b of candidates) {
    const d = distanceMeters(lat, lon, b.centerLat, b.centerLon);
    if (d < bestDist) {
      bestDist = d;
      best = b;
    }
  }
  if (best) {
    writeLocalCache(POINT_CACHE_PREFIX, ptKey, best, MAX_PERSISTED_POINTS);
  }
  return best;
}
