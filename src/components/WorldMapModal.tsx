import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  Globe,
  MapPin,
  Search,
  Home,
  Check,
  X,
  Layers,
  Navigation,
  Thermometer,
  Droplets,
  Wind,
  Trash2,
  ArrowRight,
  Loader2,
  Building2,
  Trees,
  Pencil
} from 'lucide-react';
import { HouseProperty, OutdoorLocation, OutsideConditions } from '../types/sim';
import {
  GeocodedPlace,
  WORLD_PRESET_LOCATIONS,
  reverseGeocodePoint,
  searchWorldPlaces
} from '../utils/geocoding';
import {
  getCachedHourlyWeather,
  getOutdoorConditionsForSimTime
} from '../utils/weatherService';
import {
  HOUSE_STYLE_LABELS,
  BIOME_LABELS,
  getHouseShellMetrics,
  previewHouseBlueprint,
  BuildingFootprintOverride
} from '../utils/houseGenerator';
import {
  OsmBuildingFootprint,
  fetchBuildingsInBounds,
  findBuildingAtPoint
} from '../utils/overpassBuildings';

interface WorldMapModalProps {
  isOpen: boolean;
  onClose: () => void;
  properties: HouseProperty[];
  activePropertyId: string;
  simTime: number;
  tempUnit: 'F' | 'C';
  outdoorCo2Ppm?: number;
  onSelectProperty: (propertyId: string) => void;
  onAcquireProperty: (params: {
    location: OutdoorLocation;
    outside: OutsideConditions;
    customName?: string;
    addressLabel?: string;
    buildingOverride?: BuildingFootprintOverride;
  }) => Promise<void> | void;
  onRenameProperty?: (propertyId: string, newName: string) => void;
  onDeleteProperty?: (propertyId: string) => void;
  onUpdateLocationOnly: (newLocation: OutdoorLocation) => Promise<void>;
  onUpdateOutdoorCo2?: (co2Ppm: number) => void;
}

interface CandidatePlot {
  place: GeocodedPlace;
  outside: OutsideConditions;
  isLiveWeather: boolean;
  building: OsmBuildingFootprint | null;
}

const CO2_PRESETS = [
  { ppm: 410, label: 'Forest' },
  { ppm: 420, label: 'Standard' },
  { ppm: 440, label: 'Suburban' },
  { ppm: 480, label: 'Metro' }
];

function createPinIcon(kind: 'active' | 'owned' | 'candidate', label?: string) {
  const bg =
    kind === 'active'
      ? '#10b981'
      : kind === 'owned'
        ? '#0284c7'
        : '#f59e0b';
  const ring =
    kind === 'active'
      ? 'rgba(16, 185, 129, 0.35)'
      : kind === 'owned'
        ? 'rgba(2, 132, 199, 0.3)'
        : 'rgba(245, 158, 11, 0.38)';
  const safeLabel = (label || '').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return L.divIcon({
    className: 'sprout-map-pin',
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    html: `
      <div style="position:relative;display:flex;align-items:center;justify-content:center;width:28px;height:28px;">
        <div style="width:22px;height:22px;border-radius:9999px;background:${bg};border:2.5px solid #ffffff;box-shadow:0 0 0 5px ${ring},0 4px 10px rgba(0,0,0,0.45);display:flex;align-items:center;justify-content:center;color:#09090b;font-weight:800;font-size:11px;">
          ${kind === 'candidate' ? '+' : '⌂'}
        </div>
        ${
          safeLabel
            ? `<div style="position:absolute;top:30px;left:50%;transform:translateX(-50%);white-space:nowrap;background:rgba(9,9,11,0.92);color:#f4f4f5;border:1px solid rgba(63,63,70,0.9);border-radius:6px;padding:2px 6px;font-size:10px;font-weight:600;box-shadow:0 4px 12px rgba(0,0,0,0.5);pointer-events:none;">${safeLabel}</div>`
            : ''
        }
      </div>
    `
  });
}

export const WorldMapModal: React.FC<WorldMapModalProps> = ({
  isOpen,
  onClose,
  properties,
  activePropertyId,
  simTime,
  tempUnit,
  outdoorCo2Ppm = 420,
  onSelectProperty,
  onAcquireProperty,
  onRenameProperty,
  onDeleteProperty,
  onUpdateLocationOnly,
  onUpdateOutdoorCo2
}) => {
  const activeProperty = useMemo(
    () => properties.find(p => p.id === activePropertyId) || properties[0],
    [properties, activePropertyId]
  );

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const buildingsLayerRef = useRef<L.LayerGroup | null>(null);
  const selectedBuildingLayerRef = useRef<L.LayerGroup | null>(null);
  const ownedMarkersRef = useRef<L.LayerGroup | null>(null);
  const candidateMarkerRef = useRef<L.Marker | null>(null);
  const buildingsAbortRef = useRef<AbortController | null>(null);
  const visibleBuildingsRef = useRef<OsmBuildingFootprint[]>([]);

  const [mapStyle, setMapStyle] = useState<'satellite' | 'street'>('satellite');
  const [mapZoom, setMapZoom] = useState<number>(12);
  const [visibleBuildings, setVisibleBuildings] = useState<OsmBuildingFootprint[]>([]);
  const [loadingBuildings, setLoadingBuildings] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<GeocodedPlace[]>([]);
  const [searching, setSearching] = useState(false);

  const [candidate, setCandidate] = useState<CandidatePlot | null>(null);
  const [loadingPlot, setLoadingPlot] = useState(false);
  const [customHouseName, setCustomHouseName] = useState('');
  const [acquiring, setAcquiring] = useState(false);
  const [co2Input, setCo2Input] = useState<number>(outdoorCo2Ppm);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [editingPropId, setEditingPropId] = useState<string | null>(null);
  const [editingPropName, setEditingPropName] = useState('');
  const [sidebarTab, setSidebarTab] = useState<'scout' | 'portfolio'>('scout');

  const startRenameProp = (prop: HouseProperty) => {
    setConfirmDeleteId(null);
    setEditingPropId(prop.id);
    setEditingPropName(prop.name);
  };

  const commitRenameProp = () => {
    if (editingPropId && editingPropName.trim()) {
      onRenameProperty?.(editingPropId, editingPropName.trim());
    }
    setEditingPropId(null);
    setEditingPropName('');
  };

  const cancelRenameProp = () => {
    setEditingPropId(null);
    setEditingPropName('');
  };

  useEffect(() => {
    if (!isOpen) {
      setEditingPropId(null);
      setEditingPropName('');
      setConfirmDeleteId(null);
    }
  }, [isOpen]);

  const scoutCoordinatesRef = useRef<
    (
      lat: number,
      lon: number,
      presetPlace?: GeocodedPlace,
      zoomTo?: number,
      preMatchedBuilding?: OsmBuildingFootprint | null,
      skipBuildingLookup?: boolean
    ) => Promise<void>
  >(async () => {});

  useEffect(() => {
    setCo2Input(outdoorCo2Ppm);
  }, [outdoorCo2Ppm]);

  const scoutCoordinates = async (
    lat: number,
    lon: number,
    presetPlace?: GeocodedPlace,
    zoomTo?: number,
    preMatchedBuilding?: OsmBuildingFootprint | null,
    skipBuildingLookup: boolean = false
  ) => {
    setLoadingPlot(true);
    setSidebarTab('scout');
    try {
      // Snap to an OSM building footprint via Overpass (unless selecting a quick-preset city)
      const [matchedBuilding, weatherPkg] = await Promise.all([
        preMatchedBuilding !== undefined
          ? Promise.resolve(preMatchedBuilding)
          : skipBuildingLookup
            ? Promise.resolve(null)
            : findBuildingAtPoint(lat, lon, visibleBuildingsRef.current),
        getCachedHourlyWeather(lat, lon, simTime, false)
      ]);

      const targetLat = matchedBuilding ? matchedBuilding.centerLat : lat;
      const targetLon = matchedBuilding ? matchedBuilding.centerLon : lon;

      const basePlace = presetPlace
        ? presetPlace
        : await reverseGeocodePoint(targetLat, targetLon);

      // Prefer specific building address from OSM tags when present
      const place: GeocodedPlace = matchedBuilding
        ? {
            ...basePlace,
            lat: targetLat,
            lon: targetLon,
            displayName:
              matchedBuilding.addressLabel ||
              (matchedBuilding.name ? `${matchedBuilding.name}, ${basePlace.cityName}` : basePlace.displayName)
          }
        : basePlace;

      const out = getOutdoorConditionsForSimTime(weatherPkg, simTime, co2Input);
      const buildingOverride: BuildingFootprintOverride | undefined = matchedBuilding
        ? {
            footprintLengthFt: matchedBuilding.footprintLengthFt,
            footprintWidthFt: matchedBuilding.footprintWidthFt,
            stories: matchedBuilding.stories
          }
        : undefined;

      const preview = previewHouseBlueprint(
        place.lat,
        place.lon,
        `${place.cityName} ${place.state || ''} ${place.country}`,
        out,
        buildingOverride
      );

      const cleanBuildingName = matchedBuilding?.name?.trim();
      const shortStreet = matchedBuilding?.tags?.['addr:housenumber'] && matchedBuilding?.tags?.['addr:street']
        ? `${matchedBuilding.tags['addr:housenumber']} ${matchedBuilding.tags['addr:street']}`
        : null;
      setCustomHouseName(
        cleanBuildingName ||
          (shortStreet ? `${shortStreet} (${place.cityName})` : `${place.cityName} ${preview.styleLabel.replace('2005 ', '')}`)
      );

      setCandidate({
        place,
        outside: out,
        isLiveWeather: weatherPkg.source === 'Open-Meteo',
        building: matchedBuilding
      });

      const map = mapRef.current;
      if (map) {
        const pinLabel = matchedBuilding?.name || shortStreet || place.cityName;
        if (candidateMarkerRef.current) {
          candidateMarkerRef.current.setLatLng([place.lat, place.lon]);
          candidateMarkerRef.current.setIcon(createPinIcon('candidate', pinLabel));
        } else {
          candidateMarkerRef.current = L.marker([place.lat, place.lon], {
            icon: createPinIcon('candidate', pinLabel),
            zIndexOffset: 900
          }).addTo(map);
        }

        // Highlight the selected building polygon in amber even if zoomed out
        const selLayer = selectedBuildingLayerRef.current;
        if (selLayer) {
          selLayer.clearLayers();
          if (matchedBuilding) {
            L.polygon(matchedBuilding.polygon, {
              color: '#f59e0b',
              weight: 3,
              fillColor: '#f59e0b',
              fillOpacity: 0.34,
              interactive: false
            }).addTo(selLayer);
          }
        }

        if (zoomTo) {
          map.flyTo([place.lat, place.lon], zoomTo, { duration: 0.85 });
        } else {
          map.panTo([place.lat, place.lon], { animate: true });
        }
      }
    } finally {
      setLoadingPlot(false);
    }
  };
  scoutCoordinatesRef.current = scoutCoordinates;

  // Initialize Leaflet map when modal opens
  useEffect(() => {
    if (!isOpen || !mapContainerRef.current) return;

    const startLat = activeProperty?.outdoorLocation.lat ?? 42.137;
    const startLon = activeProperty?.outdoorLocation.lon ?? -71.97;

    const map = L.map(mapContainerRef.current, {
      center: [startLat, startLon],
      zoom: 16,
      minZoom: 2,
      maxZoom: 19,
      worldCopyJump: true,
      zoomControl: false
    });

    L.control.zoom({ position: 'bottomright' }).addTo(map);

    const buildingsLayer = L.layerGroup().addTo(map);
    const selectedBuildingLayer = L.layerGroup().addTo(map);
    const ownedLayer = L.layerGroup().addTo(map);

    mapRef.current = map;
    buildingsLayerRef.current = buildingsLayer;
    selectedBuildingLayerRef.current = selectedBuildingLayer;
    ownedMarkersRef.current = ownedLayer;
    setMapZoom(map.getZoom());

    let fetchTimer: ReturnType<typeof setTimeout> | null = null;
    const refreshBuildingsForView = () => {
      const z = map.getZoom();
      setMapZoom(z);

      if (fetchTimer) clearTimeout(fetchTimer);
      if (buildingsAbortRef.current) {
        buildingsAbortRef.current.abort();
        buildingsAbortRef.current = null;
      }

      if (z < 16) {
        visibleBuildingsRef.current = [];
        setVisibleBuildings([]);
        setLoadingBuildings(false);
        return;
      }

      fetchTimer = setTimeout(async () => {
        const bounds = map.getBounds();
        const controller = new AbortController();
        buildingsAbortRef.current = controller;
        setLoadingBuildings(true);
        try {
          const list = await fetchBuildingsInBounds(
            bounds.getSouth(),
            bounds.getWest(),
            bounds.getNorth(),
            bounds.getEast(),
            controller.signal
          );
          if (!controller.signal.aborted) {
            visibleBuildingsRef.current = list;
            setVisibleBuildings(list);
          }
        } finally {
          if (!controller.signal.aborted) {
            setLoadingBuildings(false);
          }
        }
      }, 320);
    };

    map.on('moveend zoomend', refreshBuildingsForView);

    map.on('click', (e: L.LeafletMouseEvent) => {
      const wrappedLon = ((((e.latlng.lng + 180) % 360) + 360) % 360) - 180;
      scoutCoordinatesRef.current(e.latlng.lat, wrappedLon);
    });

    // Ensure proper layout calculation & kick off initial building scan
    const resizeTimer = setTimeout(() => {
      map.invalidateSize();
      refreshBuildingsForView();
    }, 100);

    return () => {
      clearTimeout(resizeTimer);
      if (fetchTimer) clearTimeout(fetchTimer);
      if (buildingsAbortRef.current) {
        buildingsAbortRef.current.abort();
        buildingsAbortRef.current = null;
      }
      candidateMarkerRef.current = null;
      buildingsLayerRef.current = null;
      selectedBuildingLayerRef.current = null;
      ownedMarkersRef.current = null;
      tileLayerRef.current = null;
      visibleBuildingsRef.current = [];
      setVisibleBuildings([]);
      map.remove();
      mapRef.current = null;
    };
  }, [isOpen]);

  // Swap tile layer (Satellite vs Street)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
      tileLayerRef.current = null;
    }

    const tileUrl =
      mapStyle === 'satellite'
        ? 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
        : 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
    const attribution =
      mapStyle === 'satellite'
        ? 'Tiles &copy; Esri World Imagery'
        : '&copy; OpenStreetMap contributors';

    tileLayerRef.current = L.tileLayer(tileUrl, {
      attribution,
      maxNativeZoom: 18,
      maxZoom: 19
    }).addTo(map);
  }, [isOpen, mapStyle]);

  // Render interactive Overpass building polygons when zoomed in
  useEffect(() => {
    const layer = buildingsLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    for (const b of visibleBuildings) {
      if (candidate?.building?.id === b.id) continue;
      const poly = L.polygon(b.polygon, {
        color: '#38bdf8',
        weight: 1.5,
        fillColor: '#38bdf8',
        fillOpacity: 0.14
      });

      const labelParts = [
        b.addressLabel || b.name || (b.buildingType !== 'yes' ? b.buildingType.replace(/_/g, ' ') : 'Building'),
        `${b.footprintLengthFt}′ × ${b.footprintWidthFt}′`
      ];
      poly.bindTooltip(labelParts.join(' · '), {
        direction: 'top',
        sticky: false,
        opacity: 0.92
      });

      poly.on('mouseover', () => {
        poly.setStyle({ weight: 2.5, fillOpacity: 0.32, color: '#7dd3fc' });
      });
      poly.on('mouseout', () => {
        poly.setStyle({ weight: 1.5, fillOpacity: 0.14, color: '#38bdf8' });
      });
      poly.on('click', (e: L.LeafletMouseEvent) => {
        L.DomEvent.stopPropagation(e);
        scoutCoordinatesRef.current(b.centerLat, b.centerLon, undefined, undefined, b);
      });

      poly.addTo(layer);
    }
  }, [isOpen, visibleBuildings, candidate?.building?.id]);

  // Render owned property markers whenever properties or activePropertyId updates
  useEffect(() => {
    const layer = ownedMarkersRef.current;
    if (!layer) return;
    layer.clearLayers();

    for (const prop of properties) {
      const isActive = prop.id === activeProperty?.id;
      const marker = L.marker([prop.outdoorLocation.lat, prop.outdoorLocation.lon], {
        icon: createPinIcon(isActive ? 'active' : 'owned', prop.name),
        zIndexOffset: isActive ? 700 : 500
      });
      marker.on('click', () => {
        onSelectProperty(prop.id);
        mapRef.current?.flyTo([prop.outdoorLocation.lat, prop.outdoorLocation.lon], Math.max(mapRef.current.getZoom(), 16), {
          duration: 0.7
        });
      });
      marker.addTo(layer);
    }
  }, [isOpen, properties, activeProperty?.id, onSelectProperty]);

  if (!isOpen) return null;

  const handleSearch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!searchQuery.trim()) return;
    setSearching(true);
    try {
      const results = await searchWorldPlaces(searchQuery);
      setSearchResults(results);
      if (results.length === 1) {
        await scoutCoordinates(results[0].lat, results[0].lon, results[0], 17);
        setSearchResults([]);
      }
    } finally {
      setSearching(false);
    }
  };

  const handleAcquireCandidate = async () => {
    if (!candidate || acquiring) return;
    setAcquiring(true);
    try {
      const newLoc: OutdoorLocation = {
        zipCode: candidate.place.zipCode,
        cityName: candidate.place.cityName,
        state: candidate.place.state,
        country: candidate.place.country,
        lat: candidate.place.lat,
        lon: candidate.place.lon,
        isLiveWeather: candidate.isLiveWeather,
        lastFetchedTime: Date.now(),
        customCo2Ppm: co2Input,
        statusText: candidate.isLiveWeather ? 'Open-Meteo Hourly (Cached)' : 'Seasonal Physics (Cached)'
      };
      const buildingOverride: BuildingFootprintOverride | undefined = candidate.building
        ? {
            footprintLengthFt: candidate.building.footprintLengthFt,
            footprintWidthFt: candidate.building.footprintWidthFt,
            stories: candidate.building.stories
          }
        : undefined;
      await onAcquireProperty({
        location: newLoc,
        outside: candidate.outside,
        customName: customHouseName.trim(),
        addressLabel: candidate.place.displayName,
        buildingOverride
      });
      onClose();
    } finally {
      setAcquiring(false);
    }
  };

  const handleMoveCurrentWeatherHere = async () => {
    if (!candidate || acquiring) return;
    setAcquiring(true);
    try {
      const newLoc: OutdoorLocation = {
        zipCode: candidate.place.zipCode,
        cityName: candidate.place.cityName,
        state: candidate.place.state,
        country: candidate.place.country,
        lat: candidate.place.lat,
        lon: candidate.place.lon,
        isLiveWeather: candidate.isLiveWeather,
        lastFetchedTime: Date.now(),
        customCo2Ppm: co2Input,
        statusText: candidate.isLiveWeather ? 'Open-Meteo Hourly (Cached)' : 'Seasonal Physics (Cached)'
      };
      await onUpdateLocationOnly(newLoc);
      onClose();
    } finally {
      setAcquiring(false);
    }
  };

  const candidateBuildingOverride: BuildingFootprintOverride | undefined = candidate?.building
    ? {
        footprintLengthFt: candidate.building.footprintLengthFt,
        footprintWidthFt: candidate.building.footprintWidthFt,
        stories: candidate.building.stories
      }
    : undefined;

  const candidatePreview = candidate
    ? previewHouseBlueprint(
        candidate.place.lat,
        candidate.place.lon,
        `${candidate.place.cityName} ${candidate.place.state || ''} ${candidate.place.country}`,
        candidate.outside,
        candidateBuildingOverride
      )
    : null;

  const fmtTemp = (f: number, c: number) =>
    tempUnit === 'F' ? `${f.toFixed(1)}°F` : `${c.toFixed(1)}°C`;

  return (
    <div
      className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-2 sm:p-4"
      onClick={onClose}
    >
      <div
        className="bg-zinc-950 border border-zinc-800 rounded-2xl w-full max-w-6xl h-[90vh] max-h-[820px] flex flex-col overflow-hidden shadow-2xl text-zinc-100"
        onClick={e => e.stopPropagation()}
      >
        {/* Top Modal Header */}
        <div className="px-4 sm:px-5 py-3 bg-zinc-900/90 border-b border-zinc-800 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400">
              <Globe className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm sm:text-base font-bold text-zinc-100">
                  World Property Map &amp; Real-World Locations
                </h2>
                <span className="text-xs font-mono text-zinc-400 tabular-nums">
                  · {properties.length} Owned {properties.length === 1 ? 'House' : 'Houses'}
                </span>
              </div>
              <p className="text-xs text-zinc-400">
                Click anywhere on Earth to scout a plot, auto-generate a house shell &amp; yard, or switch between owned houses.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Layer Switcher */}
            <div className="flex items-center bg-zinc-950 border border-zinc-800 rounded-xl p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setMapStyle('satellite')}
                className={`px-2.5 py-1 rounded-lg font-medium whitespace-nowrap transition-colors ${
                  mapStyle === 'satellite'
                    ? 'bg-emerald-600 text-zinc-950 font-semibold'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                Satellite
              </button>
              <button
                type="button"
                onClick={() => setMapStyle('street')}
                className={`px-2.5 py-1 rounded-lg font-medium whitespace-nowrap transition-colors ${
                  mapStyle === 'street'
                    ? 'bg-emerald-600 text-zinc-950 font-semibold'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                Street Map
              </button>
            </div>

            <button
              type="button"
              onClick={() => mapRef.current?.setView([25, -20], 2, { animate: true })}
              className="px-2.5 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-300 whitespace-nowrap flex items-center gap-1.5 transition-colors"
              title="Zoom out to full world view"
            >
              <Navigation className="w-3.5 h-3.5 text-sky-400" />
              <span className="hidden sm:inline">World View</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-xl text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition-colors"
              aria-label="Close World Map"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Main Body: Map Left, Inspector/Portfolio Right */}
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12">
          {/* Map Column */}
          <div className="lg:col-span-7 xl:col-span-8 relative flex flex-col min-h-[320px] border-b lg:border-b-0 lg:border-r border-zinc-800">
            {/* Search Overlay Bar */}
            <div className="absolute top-3 left-3 right-3 z-[450] flex flex-col gap-1.5 pointer-events-none">
              <form
                onSubmit={handleSearch}
                className="flex gap-2 pointer-events-auto max-w-xl"
              >
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={e => setSearchQuery(e.target.value)}
                    placeholder="Search any city, street, ZIP, or lat/lon..."
                    className="w-full bg-zinc-950/92 backdrop-blur border border-zinc-700 focus:border-emerald-500 rounded-xl pl-9 pr-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 shadow-lg focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={searching}
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-zinc-950 text-xs font-bold whitespace-nowrap shadow-lg transition-colors flex items-center gap-1.5"
                >
                  {searching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                  <span>Find</span>
                </button>
              </form>

              {/* Search Dropdown Results */}
              {searchResults.length > 0 && (
                <div className="pointer-events-auto max-w-xl bg-zinc-950/95 backdrop-blur border border-zinc-700 rounded-xl shadow-2xl overflow-hidden divide-y divide-zinc-800/80">
                  {searchResults.map((place, idx) => (
                    <button
                      key={`${place.lat}-${place.lon}-${idx}`}
                      type="button"
                      onClick={() => {
                        setSearchResults([]);
                        scoutCoordinates(place.lat, place.lon, place, 17);
                      }}
                      className="w-full px-3.5 py-2 text-left hover:bg-zinc-900 transition-colors flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-zinc-100 truncate">{place.displayName}</div>
                        <div className="text-[10px] font-mono text-zinc-400 tabular-nums">
                          {place.lat.toFixed(4)}, {place.lon.toFixed(4)}
                        </div>
                      </div>
                      <span className="text-[11px] font-medium text-emerald-400 shrink-0">Scout Plot →</span>
                    </button>
                  ))}
                </div>
              )}

              {/* Quick Global Destinations */}
              <div className="pointer-events-auto flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                {WORLD_PRESET_LOCATIONS.map(preset => (
                  <button
                    key={preset.displayName}
                    type="button"
                    onClick={() => scoutCoordinates(preset.lat, preset.lon, preset, 16, undefined, true)}
                    className="px-2.5 py-1 rounded-lg bg-zinc-950/88 hover:bg-zinc-900 border border-zinc-800 hover:border-emerald-500/60 text-[11px] text-zinc-300 hover:text-emerald-300 whitespace-nowrap shadow transition-colors"
                  >
                    {preset.cityName}{preset.state && preset.country === 'US' ? `, ${preset.state}` : `, ${preset.country}`}
                  </button>
                ))}
              </div>
            </div>

            {/* Leaflet Map Mount */}
            <div ref={mapContainerRef} className="w-full h-full bg-zinc-900" />

            {/* Map Legend & Overpass Building Footprint Status Footer */}
            <div className="absolute bottom-3 left-3 z-[450] bg-zinc-950/92 backdrop-blur border border-zinc-800 rounded-xl px-3 py-1.5 text-[11px] text-zinc-300 flex flex-wrap items-center gap-x-3 gap-y-1 shadow-lg max-w-[calc(100%-64px)]">
              <span className="flex items-center gap-1.5 pointer-events-none">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 border border-white inline-block" />
                <span>Active</span>
              </span>
              <span className="flex items-center gap-1.5 pointer-events-none">
                <span className="w-2.5 h-2.5 rounded-full bg-sky-500 border border-white inline-block" />
                <span>Owned</span>
              </span>
              <span className="flex items-center gap-1.5 pointer-events-none">
                <span className="w-2.5 h-2.5 rounded-sm bg-sky-400/35 border border-sky-400 inline-block" />
                <span>Clickable House</span>
              </span>
              <span className="text-zinc-600 pointer-events-none">·</span>
              {mapZoom < 16 ? (
                <button
                  type="button"
                  onClick={() => {
                    const c = mapRef.current?.getCenter();
                    if (c) mapRef.current?.flyTo([c.lat, c.lng], 17, { duration: 0.7 });
                  }}
                  className="text-sky-400 hover:text-sky-300 font-medium underline underline-offset-2"
                >
                  Zoom in to highlight clickable houses
                </button>
              ) : loadingBuildings ? (
                <span className="text-zinc-400 flex items-center gap-1 pointer-events-none">
                  <Loader2 className="w-3 h-3 animate-spin text-sky-400" />
                  <span>Loading building footprints...</span>
                </span>
              ) : (
                <span className="text-zinc-400 font-mono tabular-nums pointer-events-none">
                  {visibleBuildings.length > 0
                    ? `${visibleBuildings.length} clickable houses in view`
                    : 'Click any roof or plot on map'}
                </span>
              )}
            </div>
          </div>

          {/* Right Column: Scout Plot & Owned Portfolio */}
          <div className="lg:col-span-5 xl:col-span-4 flex flex-col min-h-0 bg-zinc-900/50">
            {/* Column Switcher */}
            <div className="grid grid-cols-2 border-b border-zinc-800 shrink-0">
              <button
                type="button"
                onClick={() => setSidebarTab('scout')}
                className={`py-2.5 px-3 text-xs font-semibold border-b-2 transition-colors flex items-center justify-center gap-1.5 ${
                  sidebarTab === 'scout'
                    ? 'border-emerald-500 text-emerald-300 bg-zinc-900/80'
                    : 'border-transparent text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <MapPin className="w-3.5 h-3.5" />
                <span>Scout &amp; Buy Plot</span>
              </button>
              <button
                type="button"
                onClick={() => setSidebarTab('portfolio')}
                className={`py-2.5 px-3 text-xs font-semibold border-b-2 transition-colors flex items-center justify-center gap-1.5 ${
                  sidebarTab === 'portfolio'
                    ? 'border-emerald-500 text-emerald-300 bg-zinc-900/80'
                    : 'border-transparent text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Home className="w-3.5 h-3.5" />
                <span>Owned Houses ({properties.length})</span>
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {sidebarTab === 'scout' ? (
                <>
                  {loadingPlot ? (
                    <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-6 flex flex-col items-center justify-center gap-2 text-center">
                      <Loader2 className="w-6 h-6 text-emerald-400 animate-spin" />
                      <p className="text-xs text-zinc-300 font-medium">Surveying parcel &amp; fetching regional weather...</p>
                    </div>
                  ) : candidate && candidatePreview ? (
                    <div className="space-y-3.5">
                      {/* Parcel Location Card */}
                      <div className="bg-zinc-950 border border-amber-500/40 rounded-xl p-3.5 space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <span className="text-[10px] font-mono uppercase tracking-wider text-amber-400 font-semibold block">
                              {candidate.building
                                ? `Matched Building Footprint · ${candidate.building.footprintLengthFt}′ × ${candidate.building.footprintWidthFt}′ (${candidate.building.areaSqFt.toLocaleString()} sq ft)`
                                : 'Exact Clicked Plot'}
                            </span>
                            <h3 className="text-sm font-bold text-zinc-100 mt-0.5 break-words">
                              {candidate.place.displayName}
                            </h3>
                          </div>
                          <span className="text-[11px] font-mono text-zinc-400 tabular-nums shrink-0">
                            {candidate.place.lat.toFixed(4)}, {candidate.place.lon.toFixed(4)}
                          </span>
                        </div>

                        {/* Ambient Climate Preview */}
                        <div className="grid grid-cols-3 gap-2 pt-1">
                          <div className="bg-zinc-900/90 border border-zinc-800 rounded-lg px-2.5 py-1.5">
                            <div className="text-[10px] text-zinc-400 flex items-center gap-1">
                              <Thermometer className="w-3 h-3 text-amber-400" />
                              <span>Outside</span>
                            </div>
                            <div className="text-xs font-mono font-bold text-zinc-100 tabular-nums mt-0.5">
                              {fmtTemp(candidate.outside.tempF, candidate.outside.tempC)}
                            </div>
                          </div>
                          <div className="bg-zinc-900/90 border border-zinc-800 rounded-lg px-2.5 py-1.5">
                            <div className="text-[10px] text-zinc-400 flex items-center gap-1">
                              <Droplets className="w-3 h-3 text-cyan-400" />
                              <span>Humidity</span>
                            </div>
                            <div className="text-xs font-mono font-bold text-zinc-100 tabular-nums mt-0.5">
                              {candidate.outside.rh}%
                            </div>
                          </div>
                          <div className="bg-zinc-900/90 border border-zinc-800 rounded-lg px-2.5 py-1.5">
                            <div className="text-[10px] text-zinc-400 flex items-center gap-1">
                              <Wind className="w-3 h-3 text-sky-400" />
                              <span>Wind</span>
                            </div>
                            <div className="text-xs font-mono font-bold text-zinc-100 tabular-nums mt-0.5">
                              {Math.round(candidate.outside.windMph)} mph
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Auto-Generated Structure Blueprint */}
                      <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-3.5 space-y-3">
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] font-mono uppercase tracking-wider text-emerald-400 font-semibold">
                            Auto-Generated Structure &amp; Grounds
                          </span>
                          <span className="text-[11px] font-mono text-zinc-400">Free Claim</span>
                        </div>

                        <div className="grid grid-cols-2 gap-2 text-xs">
                          <div className="bg-zinc-900/70 border border-zinc-800/80 rounded-lg p-2.5">
                            <div className="text-[10px] text-zinc-400 flex items-center gap-1">
                              <Building2 className="w-3 h-3 text-emerald-400" />
                              <span>House Shell</span>
                            </div>
                            <div className="font-semibold text-zinc-100 mt-0.5">{candidatePreview.styleLabel}</div>
                            <div className="text-[11px] font-mono text-zinc-400 tabular-nums mt-0.5">
                              {candidatePreview.shell.footprintLengthFt}′ × {candidatePreview.shell.footprintWidthFt}′ · {candidatePreview.shell.stories} {candidatePreview.shell.stories === 1 ? 'Story' : 'Stories'}
                            </div>
                          </div>

                          <div className="bg-zinc-900/70 border border-zinc-800/80 rounded-lg p-2.5">
                            <div className="text-[10px] text-zinc-400 flex items-center gap-1">
                              <Trees className="w-3 h-3 text-emerald-400" />
                              <span>Generated Outside</span>
                            </div>
                            <div className="font-semibold text-zinc-100 mt-0.5">{candidatePreview.biomeLabel}</div>
                            <div className="text-[11px] text-zinc-400 truncate mt-0.5">{candidatePreview.yardName}</div>
                          </div>
                        </div>

                        <div className="text-[11px] text-zinc-400 leading-relaxed">
                          Includes an empty walkable main shell interior ({candidatePreview.totalShellSqFt.toLocaleString()} sq ft total capacity) where you can carve grow rooms, plus an auto-generated outside yard connected to the exterior door.
                        </div>

                        {/* Property Name Input */}
                        <div>
                          <label className="text-[11px] font-semibold text-zinc-300 block mb-1">
                            Property Name
                          </label>
                          <input
                            type="text"
                            value={customHouseName}
                            onChange={e => setCustomHouseName(e.target.value)}
                            className="w-full bg-zinc-900 border border-zinc-700 focus:border-emerald-500 rounded-lg px-3 py-1.5 text-xs text-zinc-100 focus:outline-none"
                            placeholder="e.g. Sedona Adobe Compound"
                          />
                        </div>

                        <div className="space-y-2 pt-1">
                          <button
                            type="button"
                            onClick={handleAcquireCandidate}
                            disabled={acquiring}
                            className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-zinc-950 text-xs font-bold shadow-lg transition-colors flex items-center justify-center gap-2"
                          >
                            {acquiring ? <Loader2 className="w-4 h-4 animate-spin" /> : <Home className="w-4 h-4" />}
                            <span>Buy &amp; Generate This House (Free)</span>
                          </button>

                          <button
                            type="button"
                            onClick={handleMoveCurrentWeatherHere}
                            disabled={acquiring}
                            className="w-full py-1.5 px-3 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-300 text-[11px] font-medium transition-colors"
                          >
                            Or move current house ({activeProperty?.name}) climate here
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-4 space-y-2.5">
                      <div className="flex items-center gap-2 text-emerald-400 text-xs font-semibold">
                        <MapPin className="w-4 h-4" />
                        <span>Click any spot on the map to preview &amp; buy</span>
                      </div>
                      <p className="text-xs text-zinc-400 leading-relaxed">
                        Every house you acquire gets a real-world climate feed from Open-Meteo, a procedurally generated architectural shell you can build rooms inside, and a biome-matched yard outside.
                      </p>
                      {activeProperty && (
                        <div className="pt-2 border-t border-zinc-800/80 text-xs space-y-1">
                          <div className="text-[10px] font-mono uppercase text-zinc-500">Currently Inside</div>
                          <div className="font-semibold text-zinc-100">{activeProperty.name}</div>
                          <div className="text-zinc-400 font-mono text-[11px] tabular-nums">
                            {activeProperty.outdoorLocation.cityName}
                            {activeProperty.outdoorLocation.state ? `, ${activeProperty.outdoorLocation.state}` : ''} · {HOUSE_STYLE_LABELS[activeProperty.shell.style]} · {BIOME_LABELS[activeProperty.shell.biome]}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Quick Portfolio Summary when on Scout tab */}
                  {properties.length > 0 && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider font-mono">
                          Your Properties ({properties.length})
                        </span>
                        <button
                          type="button"
                          onClick={() => setSidebarTab('portfolio')}
                          className="text-[11px] text-emerald-400 hover:text-emerald-300 font-medium"
                        >
                          Manage All →
                        </button>
                      </div>
                      <div className="space-y-1.5">
                        {properties.map(prop => {
                          const isActive = prop.id === activeProperty?.id;
                          const isEditing = editingPropId === prop.id;
                          return (
                            <div
                              key={prop.id}
                              className={`w-full px-3 py-2 rounded-xl border transition-colors flex items-center justify-between gap-2 ${
                                isActive
                                  ? 'bg-emerald-950/50 border-emerald-500/70 text-emerald-200'
                                  : 'bg-zinc-950 border-zinc-800 hover:border-zinc-700 text-zinc-300'
                              }`}
                            >
                              {isEditing ? (
                                <div className="flex items-center gap-1.5 flex-1 min-w-0">
                                  <input
                                    type="text"
                                    autoFocus
                                    value={editingPropName}
                                    onChange={e => setEditingPropName(e.target.value)}
                                    onKeyDown={e => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        commitRenameProp();
                                      } else if (e.key === 'Escape') {
                                        e.preventDefault();
                                        cancelRenameProp();
                                      }
                                    }}
                                    className="flex-1 min-w-0 bg-zinc-900 border border-emerald-500/80 rounded-lg px-2 py-1 text-xs font-medium text-zinc-100 focus:outline-none"
                                    placeholder="House name"
                                    maxLength={60}
                                  />
                                  <button
                                    type="button"
                                    onClick={commitRenameProp}
                                    className="p-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-zinc-950 shrink-0"
                                    title="Save Name"
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={cancelRenameProp}
                                    className="p-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 shrink-0"
                                    title="Cancel"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      onSelectProperty(prop.id);
                                      mapRef.current?.flyTo([prop.outdoorLocation.lat, prop.outdoorLocation.lon], 16, { duration: 0.7 });
                                    }}
                                    className="min-w-0 flex-1 text-left"
                                  >
                                    <div className="text-xs font-semibold truncate">{prop.name}</div>
                                    <div className="text-[10px] text-zinc-400 truncate">
                                      {prop.outdoorLocation.cityName} · {prop.rooms.length} {prop.rooms.length === 1 ? 'room' : 'rooms'}
                                    </div>
                                  </button>
                                  <span className="text-[11px] font-mono text-amber-300 tabular-nums shrink-0">
                                    {fmtTemp(prop.outside.tempF, prop.outside.tempC)}
                                  </span>
                                  {onRenameProperty && confirmDeleteId !== prop.id && (
                                    <button
                                      type="button"
                                      onClick={() => startRenameProp(prop)}
                                      className="p-1 rounded-lg text-zinc-500 hover:text-emerald-300 hover:bg-emerald-950/50 transition-colors shrink-0"
                                      title={`Rename ${prop.name}`}
                                    >
                                      <Pencil className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                  {onDeleteProperty && (
                                    confirmDeleteId === prop.id ? (
                                      <div className="flex items-center gap-1 shrink-0">
                                        <button
                                          type="button"
                                          onClick={() => {
                                            onDeleteProperty(prop.id);
                                            setConfirmDeleteId(null);
                                          }}
                                          className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-white text-[10px] font-bold"
                                        >
                                          Delete
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setConfirmDeleteId(null)}
                                          className="px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300 text-[10px]"
                                        >
                                          No
                                        </button>
                                      </div>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setEditingPropId(null);
                                          setConfirmDeleteId(prop.id);
                                        }}
                                        className="p-1 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-950/50 transition-colors shrink-0"
                                        title={`Delete ${prop.name}`}
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    )
                                  )}
                                </>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </>
              ) : (
                /* Portfolio Tab */
                <div className="space-y-2.5">
                  {properties.map(prop => {
                    const isActive = prop.id === activeProperty?.id;
                    const metrics = getHouseShellMetrics(prop);
                    const isEditing = editingPropId === prop.id;
                    return (
                      <div
                        key={prop.id}
                        className={`rounded-xl border p-3.5 space-y-2.5 transition-colors ${
                          isActive
                            ? 'bg-emerald-950/40 border-emerald-500/80'
                            : 'bg-zinc-950 border-zinc-800'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            {isEditing ? (
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="text"
                                  autoFocus
                                  value={editingPropName}
                                  onChange={e => setEditingPropName(e.target.value)}
                                  onKeyDown={e => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      commitRenameProp();
                                    } else if (e.key === 'Escape') {
                                      e.preventDefault();
                                      cancelRenameProp();
                                    }
                                  }}
                                  className="flex-1 min-w-0 bg-zinc-900 border border-emerald-500/80 rounded-lg px-2 py-1 text-xs font-medium text-zinc-100 focus:outline-none"
                                  placeholder="House name"
                                  maxLength={60}
                                />
                                <button
                                  type="button"
                                  onClick={commitRenameProp}
                                  className="p-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-zinc-950 shrink-0"
                                  title="Save Name"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={cancelRenameProp}
                                  className="p-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 shrink-0"
                                  title="Cancel"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <div className="flex items-center gap-1.5">
                                <h4 className="text-xs font-bold text-zinc-100 truncate">{prop.name}</h4>
                                {isActive && (
                                  <span className="text-[10px] font-mono text-emerald-400 shrink-0">· Active</span>
                                )}
                                {onRenameProperty && (
                                  <button
                                    type="button"
                                    onClick={() => startRenameProp(prop)}
                                    className="p-0.5 rounded text-zinc-500 hover:text-emerald-300 hover:bg-emerald-950/60 transition-colors shrink-0"
                                    title={`Rename ${prop.name}`}
                                  >
                                    <Pencil className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                            )}
                            <div className="text-[11px] text-zinc-400 truncate mt-0.5">
                              {prop.addressLabel || `${prop.outdoorLocation.cityName}, ${prop.outdoorLocation.country}`}
                            </div>
                          </div>
                          <span className="text-xs font-mono font-bold text-amber-300 tabular-nums shrink-0">
                            {fmtTemp(prop.outside.tempF, prop.outside.tempC)}
                          </span>
                        </div>

                        <div className="text-[11px] text-zinc-400 font-mono tabular-nums flex flex-wrap gap-x-2 gap-y-0.5">
                          <span>{HOUSE_STYLE_LABELS[prop.shell.style]}</span>
                          <span>·</span>
                          <span>{prop.shell.footprintLengthFt}′×{prop.shell.footprintWidthFt}′</span>
                          <span>·</span>
                          <span>{metrics.indoorRoomCount} indoor / {metrics.outdoorRoomCount} yard</span>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-1">
                          <div className="flex items-center gap-1.5">
                            {!isActive && (
                              <button
                                type="button"
                                onClick={() => {
                                  onSelectProperty(prop.id);
                                  onClose();
                                }}
                                className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-zinc-950 text-[11px] font-bold flex items-center gap-1 transition-colors"
                              >
                                <span>Enter House</span>
                                <ArrowRight className="w-3 h-3" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => mapRef.current?.flyTo([prop.outdoorLocation.lat, prop.outdoorLocation.lon], 16, { duration: 0.8 })}
                              className="px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-300 text-[11px] font-medium transition-colors"
                            >
                              Show on Map
                            </button>
                          </div>

                          {onDeleteProperty && (
                            confirmDeleteId === prop.id ? (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    onDeleteProperty(prop.id);
                                    setConfirmDeleteId(null);
                                  }}
                                  className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[10px] font-bold"
                                >
                                  Confirm Delete
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="px-2 py-1 rounded-lg bg-zinc-800 text-zinc-300 text-[10px]"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(prop.id)}
                                className="flex items-center gap-1 px-2 py-1 rounded-lg text-rose-300/90 hover:text-rose-200 bg-rose-950/40 hover:bg-rose-900/60 border border-rose-900/50 text-[11px] font-medium transition-colors"
                                title="Delete Property"
                              >
                                <Trash2 className="w-3 h-3" />
                                <span>Delete</span>
                              </button>
                            )
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Ambient CO2 Calibration Footer */}
            <div className="px-4 py-3 border-t border-zinc-800 bg-zinc-950/90 shrink-0 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-zinc-400 font-medium">Ambient Baseline CO₂</span>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={380}
                    max={750}
                    step={5}
                    value={co2Input}
                    onChange={e => {
                      const val = parseInt(e.target.value, 10) || 420;
                      setCo2Input(val);
                      onUpdateOutdoorCo2?.(val);
                    }}
                    className="w-16 bg-zinc-900 border border-zinc-700 rounded px-2 py-0.5 text-right text-xs font-mono font-bold text-emerald-400 tabular-nums focus:outline-none focus:border-emerald-500"
                  />
                  <span className="text-[11px] font-mono text-zinc-500">PPM</span>
                </div>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {CO2_PRESETS.map(p => (
                  <button
                    key={p.ppm}
                    type="button"
                    onClick={() => {
                      setCo2Input(p.ppm);
                      onUpdateOutdoorCo2?.(p.ppm);
                    }}
                    className={`py-1 px-1.5 rounded-lg border text-[10px] font-mono transition-colors ${
                      co2Input === p.ppm
                        ? 'bg-emerald-950/70 border-emerald-500/70 text-emerald-300 font-bold'
                        : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:border-zinc-700'
                    }`}
                  >
                    {p.ppm} · {p.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
