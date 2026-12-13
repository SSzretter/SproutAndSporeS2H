import { lookupZipCode } from './weatherService';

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

  try {
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=6&accept-language=en&q=${encodeURIComponent(trimmed)}`;
    const res = await fetch(url);
    if (res.ok) {
      const json = await res.json();
      if (Array.isArray(json) && json.length > 0) {
        return json.map(item => extractNominatimPlace(item));
      }
    }
  } catch (err) {
    console.warn('Nominatim search failed, falling back to preset match:', err);
  }

  // Local fallback search across presets
  const lower = trimmed.toLowerCase();
  return WORLD_PRESET_LOCATIONS.filter(p =>
    p.displayName.toLowerCase().includes(lower) || p.zipCode.toLowerCase().includes(lower)
  );
}

export async function reverseGeocodePoint(lat: number, lon: number): Promise<GeocodedPlace> {
  const clampedLat = Math.max(-85, Math.min(85, lat));
  const wrappedLon = ((((lon + 180) % 360) + 360) % 360) - 180;

  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&zoom=18&accept-language=en&lat=${clampedLat.toFixed(6)}&lon=${wrappedLon.toFixed(6)}`;
    const res = await fetch(url);
    if (res.ok) {
      const json = await res.json();
      if (json && !json.error && json.address) {
        return extractNominatimPlace(json, clampedLat, wrappedLon, true);
      }
    }
  } catch (err) {
    console.warn('Nominatim reverse geocode failed, synthesizing plot label:', err);
  }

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
