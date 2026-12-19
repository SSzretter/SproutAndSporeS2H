import { lookupZipCode } from './weatherService';
import { readLocalCache, writeLocalCache } from './localCache';

const SEARCH_CACHE_PREFIX = 'ss_geo_search_v1_';
const REVERSE_CACHE_PREFIX = 'ss_geo_rev_v1_';
const CHECK_CACHE_PREFIX = 'ss_geo_checked_v1_';
const GEO_REVALIDATE_MS = 7 * 24 * 60 * 60 * 1000;
const GEO_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const MAX_SEARCH_CACHE = 40;
const MAX_REVERSE_CACHE = 60;
const MAX_CHECK_CACHE = 80;
// Track attempts in this session so failures retry at most once per session
const sessionAttempted = new Set<string>();

interface GeoCheckRecord {
  ts: number;
  failed: boolean;
}

function shouldRevalidate(attemptKey: string, dataTs: number): boolean {
  const now = Date.now();
  if (now - dataTs < GEO_REVALIDATE_MS) return false;
  if (sessionAttempted.has(attemptKey)) return false;
  const checked = readLocalCache<GeoCheckRecord>(CHECK_CACHE_PREFIX, attemptKey);
  if (checked && !checked.data.failed && now - checked.data.ts < GEO_CHECK_INTERVAL_MS) {
    return false;
  }
  return true;
}

function recordCheckResult(attemptKey: string, failed: boolean): void {
  writeLocalCache<GeoCheckRecord>(CHECK_CACHE_PREFIX, attemptKey, { ts: Date.now(), failed }, MAX_CHECK_CACHE);
}

export interface GeocodedPlace {
  displayName: string;
  cityName: string;
  state?: string;
  country: string;
  zipCode: string;
  lat: number;
  lon: number;
}

export const WORLD_PRESET_LOCATIONS: GeocodedPlace[] = [
  { displayName: 'Charlton, MA, USA', cityName: 'Charlton', state: 'MA', country: 'US', zipCode: '01507', lat: 42.137, lon: -71.970 },
  { displayName: 'Denver, CO, USA', cityName: 'Denver', state: 'CO', country: 'US', zipCode: '80202', lat: 39.753, lon: -104.996 },
  { displayName: 'Portland, OR, USA', cityName: 'Portland', state: 'OR', country: 'US', zipCode: '97201', lat: 45.505, lon: -122.685 },
  { displayName: 'Sedona, AZ, USA', cityName: 'Sedona', state: 'AZ', country: 'US', zipCode: '86336', lat: 34.8697, lon: -111.7610 },
  { displayName: 'Austin, TX, USA', cityName: 'Austin', state: 'TX', country: 'US', zipCode: '78701', lat: 30.271, lon: -97.743 },
  { displayName: 'Miami, FL, USA', cityName: 'Miami', state: 'FL', country: 'US', zipCode: '33101', lat: 25.774, lon: -80.193 },
  { displayName: 'New York, NY, USA', cityName: 'New York', state: 'NY', country: 'US', zipCode: '10001', lat: 40.750, lon: -73.996 },
  { displayName: 'Amsterdam, Netherlands', cityName: 'Amsterdam', state: 'NH', country: 'NL', zipCode: '1012', lat: 52.3676, lon: 4.9041 },
  { displayName: 'Tokyo, Japan', cityName: 'Tokyo', state: 'Kanto', country: 'JP', zipCode: '100-0001', lat: 35.6762, lon: 139.6503 },
  { displayName: 'Reykjavik, Iceland', cityName: 'Reykjavik', state: 'Capital', country: 'IS', zipCode: '101', lat: 64.1466, lon: -21.9426 }
];

function extractNominatimPlace(
  item: any,
  fallbackLat?: number,
  fallbackLon?: number,
  preserveCoords = false
): GeocodedPlace {
  const addr = item?.address || {};
  const cityName =
    addr.city ||
    addr.town ||
    addr.village ||
    addr.hamlet ||
    addr.municipality ||
    addr.suburb ||
    addr.county ||
    addr.state_district ||
    (item?.name || '').split(',')[0] ||
    'Selected Plot';
  const state = addr.state_code || addr.state || addr.region || undefined;
  const country = (addr.country_code || addr.country || 'INTL').toUpperCase();
  const zipCode = addr.postcode || `${Math.abs(Math.round((fallbackLat ?? parseFloat(item.lat)) * 100))}`;
  const road = addr.house_number && addr.road ? `${addr.house_number} ${addr.road}` : addr.road;
  const shortParts = [road, cityName, state, country].filter(Boolean);

  const parsedLat = parseFloat(item?.lat);
  const parsedLon = parseFloat(item?.lon);
  const lat = preserveCoords && fallbackLat !== undefined
    ? fallbackLat
    : Number.isFinite(parsedLat) ? parsedLat : (fallbackLat ?? 0);
  const lon = preserveCoords && fallbackLon !== undefined
    ? fallbackLon
    : Number.isFinite(parsedLon) ? parsedLon : (fallbackLon ?? 0);

  return {
    displayName: shortParts.length > 0 ? shortParts.join(', ') : (item.display_name || `${cityName}, ${country}`),
    cityName,
    state,
    country,
    zipCode,
    lat,
    lon
  };
}

export async function searchWorldPlaces(query: string): Promise<GeocodedPlace[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  // Direct 5-digit US ZIP fast path
  if (/^\d{5}$/.test(trimmed)) {
    const zipRes = await lookupZipCode(trimmed);
    return [{
      displayName: `${zipRes.city}, ${zipRes.state} (${trimmed})`,
      cityName: zipRes.city,
      state: zipRes.state,
      country: 'US',
      zipCode: trimmed,
      lat: zipRes.lat,
      lon: zipRes.lon
    }];
  }

  // Coordinate pair search: e.g. "42.13, -71.97"
  const coordMatch = trimmed.match(/^(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)$/);
  if (coordMatch) {
    const lat = parseFloat(coordMatch[1]);
    const lon = parseFloat(coordMatch[2]);
    if (lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
      const rev = await reverseGeocodePoint(lat, lon);
      return [rev];
    }
  }

  const searchKey = trimmed.toLowerCase();
  const attemptKey = `s:${searchKey}`;
  const cachedSearch = readLocalCache<GeocodedPlace[]>(SEARCH_CACHE_PREFIX, searchKey);

  const fetchAndCacheSearch = async (): Promise<GeocodedPlace[] | null> => {
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=6&accept-language=en&q=${encodeURIComponent(trimmed)}`;
      const res = await fetch(url);
      if (res.ok) {
        const json = await res.json();
        if (Array.isArray(json) && json.length > 0) {
          const results = json.map(item => extractNominatimPlace(item));
          writeLocalCache(SEARCH_CACHE_PREFIX, searchKey, results, MAX_SEARCH_CACHE);
          recordCheckResult(attemptKey, false);
          return results;
        }
        recordCheckResult(attemptKey, false);
        return null;
      }
      recordCheckResult(attemptKey, true);
    } catch (err) {
      recordCheckResult(attemptKey, true);
      console.warn('Nominatim search failed, keeping cached/preset results:', err);
    }
    return null;
  };

  // Never expire: return cached names immediately, checking at most once per 24h (or once per session after failure)
  if (cachedSearch && cachedSearch.data.length > 0) {
    if (shouldRevalidate(attemptKey, cachedSearch.ts)) {
      sessionAttempted.add(attemptKey);
      void fetchAndCacheSearch();
    }
    return cachedSearch.data;
  }

  sessionAttempted.add(attemptKey);
  const fresh = await fetchAndCacheSearch();
  if (fresh) return fresh;

  // Local fallback search across presets
  const lower = trimmed.toLowerCase();
  return WORLD_PRESET_LOCATIONS.filter(p =>
    p.displayName.toLowerCase().includes(lower) || p.zipCode.toLowerCase().includes(lower)
  );
}

export async function reverseGeocodePoint(lat: number, lon: number): Promise<GeocodedPlace> {
  const clampedLat = Math.max(-85, Math.min(85, lat));
  const wrappedLon = ((((lon + 180) % 360) + 360) % 360) - 180;

  const revKey = `${clampedLat.toFixed(4)}:${wrappedLon.toFixed(4)}`;
  const attemptKey = `r:${revKey}`;
  const cachedRev = readLocalCache<GeocodedPlace>(REVERSE_CACHE_PREFIX, revKey);

  const fetchAndCacheReverse = async (): Promise<GeocodedPlace | null> => {
    try {
      const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&zoom=18&accept-language=en&lat=${clampedLat.toFixed(6)}&lon=${wrappedLon.toFixed(6)}`;
      const res = await fetch(url);
      if (res.ok) {
        const json = await res.json();
        if (json && !json.error && json.address) {
          const place = extractNominatimPlace(json, clampedLat, wrappedLon, true);
          writeLocalCache(REVERSE_CACHE_PREFIX, revKey, place, MAX_REVERSE_CACHE);
          recordCheckResult(attemptKey, false);
          return place;
        }
        recordCheckResult(attemptKey, false);
        return null;
      }
      recordCheckResult(attemptKey, true);
    } catch (err) {
      recordCheckResult(attemptKey, true);
      console.warn('Nominatim reverse geocode failed, keeping cached/synthesized plot label:', err);
    }
    return null;
  };

  // Never expire: return cached place name immediately, checking at most once per 24h (or once per session after failure)
  if (cachedRev) {
    if (shouldRevalidate(attemptKey, cachedRev.ts)) {
      sessionAttempted.add(attemptKey);
      void fetchAndCacheReverse();
    }
    return { ...cachedRev.data, lat: clampedLat, lon: wrappedLon };
  }

  sessionAttempted.add(attemptKey);
  const fresh = await fetchAndCacheReverse();
  if (fresh) return fresh;

  const ns = clampedLat >= 0 ? 'N' : 'S';
  const ew = wrappedLon >= 0 ? 'E' : 'W';
  const coordLabel = `${Math.abs(clampedLat).toFixed(2)}°${ns}, ${Math.abs(wrappedLon).toFixed(2)}°${ew}`;
  return {
    displayName: `Plot ${coordLabel}`,
    cityName: `Plot ${Math.abs(clampedLat).toFixed(1)}°${ns}`,
    state: undefined,
    country: `${Math.abs(wrappedLon).toFixed(1)}°${ew}`,
    zipCode: `${Math.abs(Math.round(clampedLat * 100))}`,
    lat: clampedLat,
    lon: wrappedLon
  };
}
