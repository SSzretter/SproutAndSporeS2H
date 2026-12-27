import React, { useState, useEffect, useRef, useCallback, lazy, Suspense } from 'react';
import { 
  SimulationState, 
  Room, 
  Tent, 
  Item, 
  PlantItem, 
  MushroomItem, 
  EquipmentItem, 
  HarvestRecord, 
  JournalEntry, 
  JournalCategory,
  OutdoorLocation,
  OutsideConditions,
  Dimensions,
  HouseProperty
} from './types/sim';
import { loadSimulation, saveSimulation, resetSimulation, importSimulationJson, getLocalSavedMeta, normalizeSimulationState, createDefaultSimulationState } from './utils/storage';
import { simulateEnvironmentTick } from './utils/physics';
import { simulateNpcRoomTick } from './utils/npcWorker';
import { carryShelfContents } from './utils/shelfPlacement';
import { isStorageShelf } from './utils/shelves';
import { PendingPlacement, canPlaceByHand, syncItemGeometry, placeItemInFreeSpace, syncRoomRacks, placeNewRoomContents, clampItemPosition } from './utils/spatial';
import { migrateEquipmentLinks } from './utils/equipmentLinks';
import { getPlantStageStartSize } from './utils/plantLifecycle';
import { getCachedHourlyWeather, getOutdoorConditionsForSimTime, CachedWeatherPackage } from './utils/weatherService';
import { generateHouseForLocation, getActiveProperty, syncActivePropertyOnState, switchActiveProperty, createFloorLevelRoom, getRoomFloorLevel } from './utils/houseGenerator';
import { HeaderClock } from './components/HeaderClock';
import { ClimateDashboard } from './components/ClimateDashboard';
import { InteractiveFloorplan } from './components/InteractiveFloorplan';
import { ItemInspector } from './components/ItemInspector';
import { AddItemModal } from './components/AddItemModal';
import { HarvestLogModal } from './components/HarvestLogModal';
import { GrowJournal } from './components/GrowJournal';
import { WorldMapModal } from './components/WorldMapModal';
import { AddRoomModal } from './components/AddRoomModal';
import { broadcastSimulationState, subscribeToSimulationSync } from './utils/syncChannel';
import { WallSide } from './types/sim';
import { connectRooms, findFirstFreeWall, getWallDisplayName } from './utils/roomDoorways';
import { User } from '@supabase/supabase-js';
import { getCurrentUser, subscribeToAuthState, setSessionFromUrlOrHash, autoSaveSimulation, getLatestUserSimulation, listUserSimulations, loadUserSimulation, setActiveCloudSaveId } from './services/cloudSimService';
import { supabase } from './lib/supabase';
import { CloudAuthModal } from './components/cloud/CloudAuthModal';
import { CloudSimulationsModal } from './components/cloud/CloudSimulationsModal';

// The 3D game view (three.js) is only downloaded when the game view is opened
const CLOUD_AUTOSAVE_INTERVAL_MS = 5 * 60 * 1000;

const GameWorld = lazy(() => import('./components/game/GameWorld').then(m => ({ default: m.GameWorld })));

export default function App() {
  const [state, setState] = useState<SimulationState>(() => loadSimulation());
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const currentUserRef = useRef<User | null>(null);
  currentUserRef.current = currentUser;
  const [cloudResumeDoneForUser, setCloudResumeDoneForUser] = useState<string | null>(null);
  const lastSyncedCloudJsonRef = useRef<string | null>(null);
  const [isAuthChecking, setIsAuthChecking] = useState<boolean>(true);
  const [authInitialError, setAuthInitialError] = useState<string | null>(null);
  const [isCloudAuthModalOpen, setIsCloudAuthModalOpen] = useState(false);
  const [isCloudSimsModalOpen, setIsCloudSimsModalOpen] = useState(false);
  const [isPreviewBypassed, setIsPreviewBypassed] = useState(() => {
    if (typeof window !== 'undefined') {
      return sessionStorage.getItem('sprout_preview_bypass') === 'true';
    }
    return false;
  });

  const handleBypassPreview = useCallback(() => {
    setIsPreviewBypassed(true);
    setIsCloudAuthModalOpen(false);
    if (typeof window !== 'undefined') {
      sessionStorage.setItem('sprout_preview_bypass', 'true');
    }
    setCloudToast({ message: 'Preview Mode active. Full cultivation controls unlocked!', type: 'info' });
  }, []);

  const [cloudToast, setCloudToast] = useState<{ message: string; type: 'success' | 'warning' | 'info' } | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<number>(Date.now());
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isAddRoomModalOpen, setIsAddRoomModalOpen] = useState(false);
  const [addRoomSourceWall, setAddRoomSourceWall] = useState<WallSide | null>(null);

  const handleOpenAddRoom = useCallback((wall?: WallSide) => {
    setAddRoomSourceWall(wall || null);
    setIsAddRoomModalOpen(true);
  }, []);
  const [addModalTentId, setAddModalTentId] = useState<string | null>(null);
  const [addModalPlanterId, setAddModalPlanterId] = useState<string | null>(null); // Plant straight into this tray, bed or pot
  const [isHarvestModalOpen, setIsHarvestModalOpen] = useState(false);
  const [isLocationModalOpen, setIsLocationModalOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'dashboard' | 'floorplan'>('dashboard');
  const [viewMode, setViewMode] = useState<'dashboard' | 'game'>(() => {
    if (typeof window !== 'undefined') {
      const wantsDashboard =
        window.location.hash === '#dashboard' ||
        new URLSearchParams(window.location.search).get('view') === 'dashboard';
      return wantsDashboard ? 'dashboard' : 'game';
    }
    return 'game';
  });

  // Ref to hold current state for interval tick without stale closures
  const stateRef = useRef(state);
  stateRef.current = state;

  // Cached hourly weather dataset ref (to avoid repeated network requests during ticks)
  const weatherPackageRef = useRef<CachedWeatherPackage | null>(null);

  // Initial load of cached hourly weather for current property/location
  useEffect(() => {
    let isMounted = true;
    const loc = state.outdoorLocation;
    getCachedHourlyWeather(loc.lat, loc.lon, stateRef.current.simTime).then(pkg => {
      if (isMounted) {
        weatherPackageRef.current = pkg;
        const customCo2 = loc.customCo2Ppm ?? stateRef.current.outside?.co2Ppm;
        const currentOutside = getOutdoorConditionsForSimTime(pkg, stateRef.current.simTime, customCo2);
        setState(prev => syncActivePropertyOnState({
          ...prev,
          outside: currentOutside
        }));
      }
    });

    return () => {
      isMounted = false;
    };
  }, [state.activePropertyId, state.outdoorLocation.lat, state.outdoorLocation.lon]);

  // Supabase Auth listener, URL error handler, and session manager
  useEffect(() => {
    // 1. Check if URL has error parameters (e.g. otp_expired, access_denied)
    if (typeof window !== 'undefined') {
      const hash = window.location.hash;
      const search = window.location.search;
      if (hash.includes('error') || search.includes('error')) {
        const rawParams = hash.replace(/^#/, '?') || search;
        const params = new URLSearchParams(rawParams.startsWith('?') ? rawParams : `?${rawParams}`);
        const errorCode = params.get('error_code');
        const errorType = params.get('error');
        const errorDesc = params.get('error_description');

        let friendlyError = 'Authentication error. Please try signing in again.';
        if (errorCode === 'otp_expired' || errorDesc?.toLowerCase().includes('expired')) {
          friendlyError = 'Your email login link has expired or was already used. Please request a new link, or sign in with your email & password.';
        } else if (errorCode === 'access_denied' || errorType === 'access_denied') {
          friendlyError = 'Access was denied. Please sign in with your email & password or request a new link.';
        } else if (errorDesc) {
          friendlyError = decodeURIComponent(errorDesc.replace(/\+/g, ' '));
        }

        setAuthInitialError(friendlyError);
        setCloudToast({ message: friendlyError, type: 'warning' });
        setIsCloudAuthModalOpen(true);
        // Clean error parameters from URL without page reload
        window.history.replaceState({}, document.title, window.location.pathname);
      } else if (hash.includes('access_token') || search.includes('code=')) {
        setCloudToast({ message: 'Authenticating with Supabase Cloud...', type: 'info' });
      }
    }

    // 2. Initial user session check
    getCurrentUser()
      .then(user => {
        setCurrentUser(user);
        setIsAuthChecking(false);
        if (!user) {
          setIsCloudAuthModalOpen(true);
        }
      })
      .catch(() => {
        setIsAuthChecking(false);
        setIsCloudAuthModalOpen(true);
      });

    // Capture initial raw tokens on mount before SDK cleans URL
    const initialRawHash = typeof window !== 'undefined' ? (window.location.hash || window.location.search) : '';

    // 3. Auth state listener
    const unsubscribe = subscribeToAuthState(async (user, session) => {
      setCurrentUser(user);
      setIsAuthChecking(false);
      if (user) {
        setIsCloudAuthModalOpen(false);
        setAuthInitialError(null);
        if (typeof window !== 'undefined') {
          // If this is a popup window (opened by an AI Studio preview or standalone window)
          if (window.opener && window.opener !== window) {
            try {
              window.opener.postMessage({ 
                type: 'OAUTH_AUTH_SUCCESS',
                tokens: session ? {
                  access_token: session.access_token,
                  refresh_token: session.refresh_token,
                } : undefined,
                user: session?.user || user,
                hash: window.location.hash || window.location.search || initialRawHash
              }, '*');
            } catch (e) {
              console.warn('postMessage to opener failed:', e);
            }

            // Close popup once authentication succeeds
            setTimeout(() => {
              try {
                window.close();
              } catch {}
            }, 600);
          }

          const hash = window.location.hash;
          const search = window.location.search;
          if (hash.includes('access_token') || search.includes('code=')) {
            window.history.replaceState({}, document.title, window.location.pathname);
            setCloudToast({ message: `Successfully logged in as ${user.email}!`, type: 'success' });
          }
        }
      } else {
        // Enforce required login when signed out
        setIsCloudAuthModalOpen(true);
      }
    });

    const handleOAuthMessage = async (event: MessageEvent) => {
      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        let signedIn = false;
        let resolvedUser: User | null = null;
        let lastError: string | null = null;

        if (event.data?.tokens?.access_token) {
          try {
            const { data, error } = await supabase.auth.setSession({
              access_token: event.data.tokens.access_token,
              refresh_token: event.data.tokens.refresh_token || '',
            });
            if (!error && data.user) {
              signedIn = true;
              resolvedUser = data.user;
            } else if (error) {
              lastError = error.message;
              console.warn('setSession from message tokens error:', error);
            }
          } catch (e: any) {
            lastError = e?.message || String(e);
            console.warn('setSession from message tokens failed:', e);
          }
        }
        if (!signedIn && event.data?.hash) {
          try {
            const { user, error } = await setSessionFromUrlOrHash(event.data.hash);
            if (user) {
              signedIn = true;
              resolvedUser = user;
            } else if (error) {
              lastError = error.message;
            }
          } catch (e: any) {
            lastError = e?.message || String(e);
          }
        }
        const u = resolvedUser || (await getCurrentUser());
        if (u) {
          setCurrentUser(u);
          setIsAuthChecking(false);
          setAuthInitialError(null);
          setIsCloudAuthModalOpen(false);
          setCloudToast({ message: `Successfully logged in as ${u.email}!`, type: 'success' });
          try {
            (event.source as Window | null)?.postMessage({ type: 'OAUTH_AUTH_ACK' }, '*');
          } catch {}
        } else if (lastError) {
          setAuthInitialError(lastError);
          setCloudToast({ message: lastError, type: 'warning' });
        }
      }
    };
    window.addEventListener('message', handleOAuthMessage);

    return () => {
      unsubscribe();
      window.removeEventListener('message', handleOAuthMessage);
    };
  }, []);

  // Auto-save debounced / on-change to browser localStorage
  useEffect(() => {
    saveSimulation(state, currentUser?.id ?? null);
    setLastSavedAt(Date.now());
  }, [currentUser?.id, state.room, state.rooms, state.activeRoomId, state.properties, state.activePropertyId, state.outside, state.outdoorLocation, state.tempUnit, state.electricityRatePerKWh, state.harvests, state.playerPosition]);

  // Periodic cloud auto-save to the active Supabase save (only after cloud resume finishes)
  useEffect(() => {
    if (!currentUser || cloudResumeDoneForUser !== currentUser.id) return;
    let stopped = false;

    const runAutoSave = async () => {
      if (stopped || !stateRef.current) return;
      const json = JSON.stringify(stateRef.current);
      if (json === lastSyncedCloudJsonRef.current) return;
      const result = await autoSaveSimulation(stateRef.current);
      if (result.error) {
        if (result.isTableMissing) {
          // Setup SQL hasn't been run yet; retrying every interval would only repeat the error
          stopped = true;
          setCloudToast({ message: 'Cloud auto-save is off: the simulations table is missing. Open Cloud Saves for the setup SQL.', type: 'warning' });
          setTimeout(() => setCloudToast(null), 6000);
        }
        return;
      }
      lastSyncedCloudJsonRef.current = json;
    };

    const interval = setInterval(runAutoSave, CLOUD_AUTOSAVE_INTERVAL_MS);
    // Also save when the tab is hidden, so switching to another copy of the app picks up the latest state
    const handleHidden = () => {
      if (document.visibilityState === 'hidden') runAutoSave();
    };
    document.addEventListener('visibilitychange', handleHidden);
    return () => {
      stopped = true;
      clearInterval(interval);
      document.removeEventListener('visibilitychange', handleHidden);
    };
  }, [currentUser?.id, cloudResumeDoneForUser]);

  // Ensure simulation state is immediately saved to localStorage on tab close, reload, or page hide
  useEffect(() => {
    const handleFlush = () => {
      if (stateRef.current) {
        saveSimulation(stateRef.current, currentUserRef.current?.id ?? null);
      }
    };
    window.addEventListener('beforeunload', handleFlush);
    window.addEventListener('pagehide', handleFlush);
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden' && stateRef.current) {
        saveSimulation(stateRef.current, currentUserRef.current?.id ?? null);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.removeEventListener('beforeunload', handleFlush);
      window.removeEventListener('pagehide', handleFlush);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  // Dual-screen cross-window sync & Hash routing (#game vs dashboard)
  useEffect(() => {
    const handleHash = () => {
      const wantsDashboard =
        window.location.hash === '#dashboard' ||
        new URLSearchParams(window.location.search).get('view') === 'dashboard';
      setViewMode(wantsDashboard ? 'dashboard' : 'game');
    };
    window.addEventListener('hashchange', handleHash);

    const unsubscribe = subscribeToSimulationSync((syncedState) => {
      if (syncedState && syncedState.simTime) {
        setState(syncedState);
      }
    });

    return () => {
      window.removeEventListener('hashchange', handleHash);
      unsubscribe();
    };
  }, []);

  // Main Simulation Loop (pauses when not authenticated or speed is 0)
  useEffect(() => {
    if (state.speed === 0 || (!currentUser && !isPreviewBypassed)) return;

    const interval = setInterval(() => {
      const cur = stateRef.current;
      if (cur.speed === 0 || (!currentUser && !isPreviewBypassed)) return;

      const elapsedMinutes = cur.speed;
      const newSimTime = cur.simTime + elapsedMinutes * 60 * 1000;

      // Pull outdoor conditions from cached hourly dataset (zero repeated HTTP requests!)
      const customCo2 = cur.outdoorLocation?.customCo2Ppm ?? cur.outside?.co2Ppm;
      const newOutside = getOutdoorConditionsForSimTime(weatherPackageRef.current, newSimTime, customCo2);

      // Run thermodynamics & biology tick across all facility rooms
      const currentRooms = cur.rooms && cur.rooms.length > 0 ? cur.rooms : [cur.room];
      let activeRoomEvents: any[] = [];
      const updatedRooms = currentRooms.map(rm => {
        const { room: simRoom, events } = simulateEnvironmentTick(
          rm,
          newOutside,
          newSimTime,
          elapsedMinutes
        );
        // Autonomous worker routines & resident behaviors
        const { updatedRoom: npcRoom, journalEvents: npcEvents } = simulateNpcRoomTick(
          simRoom,
          newSimTime,
          elapsedMinutes
        );
        const combinedEvents = [...(events || []), ...npcEvents];
        if (rm.id === (cur.activeRoomId || cur.room.id)) {
          activeRoomEvents = combinedEvents;
        }
        return npcRoom;
      });

      const updatedActiveRoom = updatedRooms.find(r => r.id === (cur.activeRoomId || cur.room.id)) || updatedRooms[0];

      // Append any tick events from active room to journal
      let updatedJournal = cur.journal;
      if (activeRoomEvents.length > 0) {
        const newEntries: JournalEntry[] = activeRoomEvents.map(e => ({
          id: `j-${Date.now()}-${Math.random()}`,
          time: newSimTime,
          type: e.type,
          category: e.category || 'crop',
          tentName: (e as any).tentName,
          title: e.title,
          message: e.message,
          author: (e as any).author
        }));
        updatedJournal = [...updatedJournal, ...newEntries];
      }

      const nextState = syncActivePropertyOnState({
        ...cur,
        simTime: newSimTime,
        outside: newOutside,
        rooms: updatedRooms,
        room: updatedActiveRoom,
        journal: updatedJournal
      });

      setState(nextState);
      broadcastSimulationState(nextState);
    }, 1000);

    return () => clearInterval(interval);
  }, [state.speed]);

  // Speed changer
  const handleSetSpeed = useCallback((speed: number) => {
    setState(prev => {
      const next = { ...prev, speed };
      broadcastSimulationState(next);
      return next;
    });
  }, []);

  // Time jump (e.g., +6h, +24h)
  const handleSkipTime = useCallback((hours: number) => {
    setState(prev => {
      const elapsedMinutes = hours * 60;
      const newSimTime = prev.simTime + elapsedMinutes * 60 * 1000;
      const customCo2 = prev.outdoorLocation?.customCo2Ppm ?? prev.outside?.co2Ppm;
      const newOutside = getOutdoorConditionsForSimTime(weatherPackageRef.current, newSimTime, customCo2);
      
      const currentRooms = prev.rooms && prev.rooms.length > 0 ? prev.rooms : [prev.room];
      const skipEvents: JournalEntry[] = [];

      const updatedRooms = currentRooms.map(rm => {
        const { room: simRoom, events } = simulateEnvironmentTick(
          rm,
          newOutside,
          newSimTime,
          elapsedMinutes
        );
        const { updatedRoom: npcRoom, journalEvents: npcEvents } = simulateNpcRoomTick(
          simRoom,
          newSimTime,
          elapsedMinutes
        );
        const combinedEvents = [...(events || []), ...npcEvents];
        if (combinedEvents && combinedEvents.length > 0) {
          combinedEvents.forEach(e => {
            skipEvents.push({
              id: `j-${Date.now()}-${Math.random()}`,
              time: newSimTime,
              type: e.type,
              category: e.category || 'crop',
              tentName: (e as any).tentName || rm.name,
              title: e.title,
              message: e.message,
              author: (e as any).author
            });
          });
        }
        return npcRoom;
      });
      const updatedActiveRoom = updatedRooms.find(r => r.id === (prev.activeRoomId || prev.room.id)) || updatedRooms[0];

      const nextState = syncActivePropertyOnState({
        ...prev,
        simTime: newSimTime,
        outside: newOutside,
        rooms: updatedRooms,
        room: updatedActiveRoom,
        journal: [
          ...prev.journal,
          {
            id: `j-${Date.now()}`,
            time: newSimTime,
            type: 'action',
            category: 'general',
            title: `Time Jump (+${hours} Hours)`,
            message: `Fast-forwarded cultivation simulation by ${hours} hours.`
          },
          ...skipEvents
        ]
      });
      broadcastSimulationState(nextState);
      return nextState;
    });
  }, []);

  // Update current house outdoor location from World Map
  const handleUpdateOutdoorLocation = useCallback(async (newLocation: OutdoorLocation) => {
    const pkg = await getCachedHourlyWeather(newLocation.lat, newLocation.lon, stateRef.current.simTime, false);
    weatherPackageRef.current = pkg;

    setState(prev => {
      const currentOutside = getOutdoorConditionsForSimTime(pkg, prev.simTime, newLocation.customCo2Ppm ?? prev.outside?.co2Ppm);
      const next = syncActivePropertyOnState({
        ...prev,
        outdoorLocation: newLocation,
        outside: currentOutside,
        journal: [
          ...prev.journal,
          {
            id: `j-${Date.now()}`,
            time: prev.simTime,
            type: 'info',
            title: 'Outdoor Location Updated',
            message: `Bound current house weather to ${newLocation.cityName}${newLocation.state ? `, ${newLocation.state}` : ''} (${newLocation.lat.toFixed(2)}, ${newLocation.lon.toFixed(2)}).`
          }
        ]
      });
      broadcastSimulationState(next);
      return next;
    });
  }, []);

  // Switch active owned property
  const handleSelectProperty = useCallback(async (propertyId: string) => {
    let targetLoc: OutdoorLocation | null = null;
    setState(prev => {
      const switched = switchActiveProperty(prev, propertyId);
      const prop = getActiveProperty(switched);
      targetLoc = switched.outdoorLocation;
      const next: SimulationState = {
        ...switched,
        journal: [
          ...switched.journal,
          {
            id: `j-${Date.now()}`,
            time: switched.simTime,
            type: 'action',
            category: 'general',
            title: `Entered House: ${prop?.name || 'Property'}`,
            message: `Traveled to ${switched.outdoorLocation.cityName}${switched.outdoorLocation.state ? `, ${switched.outdoorLocation.state}` : ''} (${switched.rooms?.length || 1} rooms).`
          }
        ]
      };
      broadcastSimulationState(next);
      return next;
    });
    if (targetLoc) {
      const loc = targetLoc as OutdoorLocation;
      const pkg = await getCachedHourlyWeather(loc.lat, loc.lon, stateRef.current.simTime, false);
      weatherPackageRef.current = pkg;
    }
  }, []);

  // Buy & auto-generate a new house + biome yard on the World Map (free claim)
  const handleAcquireProperty = useCallback(async (params: {
    location: OutdoorLocation;
    outside: OutsideConditions;
    customName?: string;
    addressLabel?: string;
    buildingOverride?: { footprintLengthFt?: number; footprintWidthFt?: number; stories?: 1 | 2 };
  }) => {
    const pkg = await getCachedHourlyWeather(params.location.lat, params.location.lon, stateRef.current.simTime, false);
    weatherPackageRef.current = pkg;
    const syncedOutside = getOutdoorConditionsForSimTime(pkg, stateRef.current.simTime, params.location.customCo2Ppm ?? params.outside.co2Ppm);
    const newProperty = generateHouseForLocation({
      ...params,
      outside: syncedOutside,
      simTime: stateRef.current.simTime
    });

    setState(prev => {
      const synced = syncActivePropertyOnState(prev);
      const existingProps = synced.properties || [];
      const withNew: SimulationState = {
        ...synced,
        properties: [...existingProps, newProperty]
      };
      const entered = switchActiveProperty(withNew, newProperty.id);
      const next: SimulationState = {
        ...entered,
        journal: [
          ...entered.journal,
          {
            id: `j-${Date.now()}`,
            time: entered.simTime,
            type: 'success',
            category: 'general',
            title: `Acquired House: ${newProperty.name}`,
            message: `Generated ${newProperty.shell.footprintLengthFt}′×${newProperty.shell.footprintWidthFt}′ ${newProperty.shell.style} shell and outdoor grounds in ${newProperty.outdoorLocation.cityName}.`
          }
        ]
      };
      broadcastSimulationState(next);
      return next;
    });
    setCloudToast({ message: `Claimed "${newProperty.name}" with auto-generated house shell & yard!`, type: 'success' });
    setTimeout(() => setCloudToast(null), 4500);
  }, []);

  // Sell / delete any owned property (even the last one resets to a clean plot and opens the World Map)
  const handleDeleteProperty = useCallback((propertyId: string) => {
    let deletedLast = false;
    let deletedName = '';
    setState(prev => {
      const synced = syncActivePropertyOnState(prev);
      const props = synced.properties || [];
      const target = props.find(p => p.id === propertyId);
      deletedName = target?.name || 'Property';
      const remaining = props.filter(p => p.id !== propertyId);

      if (remaining.length === 0) {
        deletedLast = true;
        const fresh = createDefaultSimulationState();
        const next: SimulationState = {
          ...fresh,
          simTime: synced.simTime,
          tempUnit: synced.tempUnit,
          electricityRatePerKWh: synced.electricityRatePerKWh,
          harvests: synced.harvests,
          journal: [
            ...synced.journal,
            {
              id: `j-${Date.now()}`,
              time: synced.simTime,
              type: 'warning',
              category: 'general',
              title: 'Property Deleted',
              message: `Deleted "${deletedName}" and cleared plot.`
            }
          ]
        };
        broadcastSimulationState(next);
        return next;
      }

      const nextActiveProp = synced.activePropertyId === propertyId
        ? remaining[0]
        : (remaining.find(p => p.id === synced.activePropertyId) || remaining[0]);

      const switched = switchActiveProperty({ ...synced, properties: remaining }, nextActiveProp.id);
      const next: SimulationState = {
        ...switched,
        journal: [
          ...switched.journal,
          {
            id: `j-${Date.now()}`,
            time: switched.simTime,
            type: 'warning',
            category: 'general',
            title: 'Property Deleted',
            message: `Deleted "${deletedName}" from your portfolio.`
          }
        ]
      };
      broadcastSimulationState(next);
      return next;
    });

    if (deletedLast) {
      setIsLocationModalOpen(true);
      setCloudToast({ message: `Deleted "${deletedName}". Pick a new house on the World Map!`, type: 'info' });
    } else {
      setCloudToast({ message: `Deleted "${deletedName}".`, type: 'info' });
    }
    setTimeout(() => setCloudToast(null), 4000);
  }, []);

  // Rename any owned property
  const handleRenameProperty = useCallback((propertyId: string, newName: string) => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    let renamedFrom = '';
    setState(prev => {
      const synced = syncActivePropertyOnState(prev);
      const props = synced.properties || [];
      const target = props.find(p => p.id === propertyId);
      if (!target || target.name === trimmed) return prev;
      renamedFrom = target.name;
      const nextProperties = props.map(p => (p.id === propertyId ? { ...p, name: trimmed } : p));
      const next: SimulationState = {
        ...synced,
        properties: nextProperties,
        journal: [
          ...synced.journal,
          {
            id: `j-${Date.now()}`,
            time: synced.simTime,
            type: 'info',
            category: 'general',
            title: 'Property Renamed',
            message: `Renamed "${renamedFrom}" to "${trimmed}".`
          }
        ]
      };
      broadcastSimulationState(next);
      return next;
    });
    if (renamedFrom) {
      setCloudToast({ message: `Renamed house to "${trimmed}".`, type: 'success' });
      setTimeout(() => setCloudToast(null), 3500);
    }
  }, []);

  // Temperature unit toggle
  const handleToggleTempUnit = useCallback(() => {
    setState(prev => ({ ...prev, tempUnit: prev.tempUnit === 'F' ? 'C' : 'F' }));
  }, []);

  // Reset simulation to default
  const handleResetSim = useCallback(() => {
    const fresh = resetSimulation();
    setState(fresh);
    weatherPackageRef.current = null;
    getCachedHourlyWeather(fresh.outdoorLocation.lat, fresh.outdoorLocation.lon, fresh.simTime).then(pkg => {
      weatherPackageRef.current = pkg;
    });
  }, []);

  // Export JSON save
  const handleExportJson = useCallback(() => {
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(state, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute('download', `sprout-spore-sim-save-${Date.now()}.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  }, [state]);

  // Import JSON save
  const handleImportJson = useCallback((jsonStr: string) => {
    const loaded = importSimulationJson(jsonStr);
    setState(loaded);
    broadcastSimulationState(loaded);
    if (loaded.outdoorLocation) {
      getCachedHourlyWeather(loaded.outdoorLocation.lat, loaded.outdoorLocation.lon, loaded.simTime).then(pkg => {
        weatherPackageRef.current = pkg;
      });
    }
  }, []);

  // Load Cloud Simulation from Supabase
  const handleLoadCloudSimulation = useCallback((loadedState: SimulationState, saveName: string, userIdOverride?: string | null) => {
    try {
      const loaded = normalizeSimulationState(loadedState);
      const ownerId = userIdOverride !== undefined ? userIdOverride : (currentUserRef.current?.id ?? null);
      saveSimulation(loaded, ownerId);
      lastSyncedCloudJsonRef.current = JSON.stringify(loaded);
      setState(loaded);
      broadcastSimulationState(loaded);
      if (loaded.outdoorLocation) {
        getCachedHourlyWeather(loaded.outdoorLocation.lat, loaded.outdoorLocation.lon, loaded.simTime).then(pkg => {
          weatherPackageRef.current = pkg;
        });
      }
      const roomCount = loaded.rooms?.length || 1;
      setCloudToast({
        message: `Loaded "${saveName}" (${roomCount} ${roomCount === 1 ? 'room' : 'rooms'}) from Supabase Cloud!`,
        type: 'success'
      });
      setTimeout(() => setCloudToast(null), 4000);
    } catch (err: any) {
      setCloudToast({ message: `Failed to load simulation: ${err.message}`, type: 'warning' });
      setTimeout(() => setCloudToast(null), 4000);
    }
  }, []);

  // On sign-in, resume the user's most recently updated cloud save unless THIS same user
  // already has a newer local save in this browser. Unauthenticated default saves never block cloud resume.
  const localMetaOnLoadRef = useRef(getLocalSavedMeta());
  const cloudResumeCheckedForRef = useRef<string | null>(null);
  useEffect(() => {
    if (!currentUser) {
      setCloudResumeDoneForUser(null);
      return;
    }
    if (cloudResumeCheckedForRef.current === currentUser.id) return;
    cloudResumeCheckedForRef.current = currentUser.id;
    const uid = currentUser.id;

    (async () => {
      try {
        const latest = await getLatestUserSimulation();
        if (latest.error) {
          setCloudToast({ message: `Cloud sync notice: ${latest.error}`, type: 'warning' });
          setTimeout(() => setCloudToast(null), 5000);
          return;
        }
        if (!latest.data) return;

        let targetRecord = latest.data;
        const isSeedAutosave =
          targetRecord.name === 'Autosave' &&
          (targetRecord.room_count ?? 1) <= 1 &&
          (targetRecord.data?.rooms?.length ?? 1) <= 1 &&
          (targetRecord.data?.journal?.length ?? 0) <= 3;

        let allSummaries: Awaited<ReturnType<typeof listUserSimulations>> | null = null;
        if (isSeedAutosave || (targetRecord.room_count ?? 1) <= 1) {
          allSummaries = await listUserSimulations();
        }

        // If an accidental 1-room default "Autosave" shadowed a real multi-room facility, rescue onto the multi-room save
        if (isSeedAutosave && allSummaries?.data) {
          const richerSave = allSummaries.data.find(s => (s.room_count ?? 1) > 1);
          if (richerSave) {
            const loadedRicher = await loadUserSimulation(richerSave.id);
            if (loadedRicher.data) {
              targetRecord = loadedRicher.data;
            }
          }
        }

        const localMeta = localMetaOnLoadRef.current;
        const localIsNewerSameUser =
          localMeta.userId === uid &&
          localMeta.savedAt !== null &&
          localMeta.savedAt >= Date.parse(targetRecord.updated_at);

        if (localIsNewerSameUser) {
          setActiveCloudSaveId(uid, targetRecord.id);
          return;
        }

        setActiveCloudSaveId(uid, targetRecord.id);
        handleLoadCloudSimulation(targetRecord.data, targetRecord.name, uid);

        if ((targetRecord.room_count ?? 1) <= 1 && allSummaries?.data) {
          const otherMulti = allSummaries.data.find(s => s.id !== targetRecord.id && (s.room_count ?? 1) > 1);
          if (otherMulti) {
            setTimeout(() => {
              setCloudToast({
                message: `Loaded "${targetRecord.name}" (1 room). You also have "${otherMulti.name}" (${otherMulti.room_count} rooms) in Cloud Saves.`,
                type: 'info'
              });
              setTimeout(() => setCloudToast(null), 6000);
            }, 4200);
          }
        }
      } finally {
        setCloudResumeDoneForUser(uid);
      }
    })();
  }, [currentUser?.id, handleLoadCloudSimulation]);

  const handleCloudNotify = useCallback((message: string, type: 'success' | 'warning' | 'info') => {
    setCloudToast({ message, type });
    setTimeout(() => setCloudToast(null), 4000);
  }, []);

  // Selection handlers
  const handleSelectRoom = useCallback(() => {
    setState(prev => ({
      ...prev,
      selectedType: 'room',
      selectedId: prev.room.id,
      selectedParentTentId: null
    }));
  }, []);

  const handleSelectTent = useCallback((tentId: string) => {
    setState(prev => ({
      ...prev,
      selectedType: 'tent',
      selectedId: tentId,
      selectedParentTentId: null
    }));
  }, []);

  const handleSelectItem = useCallback((itemId: string, parentTentId?: string | null) => {
    setState(prev => ({
      ...prev,
      selectedType: 'item',
      selectedId: itemId,
      selectedParentTentId: parentTentId || null
    }));
  }, []);

  // Update Room
  const handleUpdateRoom = useCallback((updatedRoom: Room) => {
    setState(prev => {
      const activeRId = prev.activeRoomId || prev.room.id;
      const currentRooms = prev.rooms && prev.rooms.length > 0 ? prev.rooms : [prev.room];
      const updatedRooms = currentRooms.map(r => r.id === updatedRoom.id ? updatedRoom : r);
      const updatedActiveRoom = updatedRooms.find(r => r.id === activeRId) || updatedRoom;
      const nextState = syncActivePropertyOnState({
        ...prev,
        room: updatedActiveRoom,
        rooms: updatedRooms
      });
      broadcastSimulationState(nextState);
      return nextState;
    });
  }, []);

  // Update Tent
  const handleUpdateTent = useCallback((updatedTent: Tent) => {
    setState(prev => {
      const activeRId = prev.activeRoomId || prev.room.id;
      const currentRooms = prev.rooms && prev.rooms.length > 0 ? prev.rooms : [prev.room];
      const updatedRooms = currentRooms.map(rm => {
        if (!rm.tents.some(t => t.id === updatedTent.id)) return rm;
        return {
          ...rm,
          tents: rm.tents.map(t => t.id === updatedTent.id ? updatedTent : t)
        };
      });
      const updatedActiveRoom = updatedRooms.find(r => r.id === activeRId) || updatedRooms[0];
      const nextState = syncActivePropertyOnState({
        ...prev,
        room: updatedActiveRoom,
        rooms: updatedRooms
      });
      broadcastSimulationState(nextState);
      return nextState;
    });
  }, []);

  // Update Item (Plant, Mushroom, or Equipment)
  const handleUpdateItem = useCallback((editedItem: Item, parentTentId?: string | null) => {
    const updatedItem = syncItemGeometry(editedItem);
    setState(prev => {
      const activeRId = prev.activeRoomId || prev.room.id;
      const currentRooms = prev.rooms && prev.rooms.length > 0 ? prev.rooms : [prev.room];

      let targetRoomId = activeRId;
      if (parentTentId) {
        const found = currentRooms.find(r => r.tents.some(t => t.id === parentTentId));
        if (found) targetRoomId = found.id;
      } else {
        const found = currentRooms.find(r => r.items.some(i => i.id === updatedItem.id));
        if (found) targetRoomId = found.id;
      }

      // A rack's size follows its shelves, so keep it inside its walls when that changes
      const fitToContainer = (container: Dimensions): Item =>
        isStorageShelf(updatedItem) && updatedItem.position
          ? { ...updatedItem, position: clampItemPosition({ ...updatedItem.position, z: 0 }, updatedItem.dimensions, container) }
          : updatedItem;

      const updatedRooms = currentRooms.map(rm => {
        if (rm.id !== targetRoomId) return rm;

        if (parentTentId) {
          return {
            ...rm,
            tents: rm.tents.map(t => {
              if (t.id === parentTentId) {
                const fitted = fitToContainer(t.dimensions);
                return {
                  ...t,
                  items: t.items.map(i => i.id === fitted.id ? fitted : i)
                };
              }
              return t;
            })
          };
        } else {
          const fitted = fitToContainer(rm.dimensions);
          return {
            ...rm,
            items: rm.items.map(i => i.id === fitted.id ? fitted : i)
          };
        }
      }).map(rm => (rm.id === targetRoomId ? syncRoomRacks(carryShelfContents(currentRooms.find(r => r.id === rm.id)!, rm)) : rm)); // moving / reshelving a rack or shelf carries what's on it

      const updatedActiveRoom = updatedRooms.find(r => r.id === activeRId) || updatedRooms[0];

      const nextState = syncActivePropertyOnState({
        ...prev,
        room: updatedActiveRoom,
        rooms: updatedRooms
      });
      broadcastSimulationState(nextState);
      return nextState;
    });
  }, []);

  // Delete Item
  const handleDeleteItem = useCallback((itemId: string, parentTentId?: string | null) => {
    setState(prev => {
      const activeRId = prev.activeRoomId || prev.room.id;
      const currentRooms = prev.rooms && prev.rooms.length > 0 ? prev.rooms : [prev.room];

      let targetRoomId = activeRId;
      if (parentTentId) {
        const found = currentRooms.find(r => r.tents.some(t => t.id === parentTentId));
        if (found) targetRoomId = found.id;
      } else {
        const found = currentRooms.find(r => r.items.some(i => i.id === itemId));
        if (found) targetRoomId = found.id;
      }

      // Removing a tray or bed also removes the plants in it
      const keep = (i: Item) => i.id !== itemId && !(i.category === 'plant' && i.rackSlot?.rackId === itemId);

      const updatedRooms = currentRooms.map(rm => {
        if (rm.id !== targetRoomId) return rm;

        if (parentTentId) {
          return {
            ...rm,
            tents: rm.tents.map(t => {
              if (t.id === parentTentId) {
                return {
                  ...t,
                  items: t.items.filter(keep)
                };
              }
              return t;
            })
          };
        } else {
          return {
            ...rm,
            items: rm.items.filter(keep)
          };
        }
      }).map(rm => (rm.id === targetRoomId ? syncRoomRacks(migrateEquipmentLinks(carryShelfContents(currentRooms.find(r => r.id === rm.id)!, rm))) : rm)); // set things on a removed shelf down; re-home heat mats that were attached to it

      const updatedActiveRoom = updatedRooms.find(r => r.id === activeRId) || updatedRooms[0];

      const nextState = syncActivePropertyOnState({
        ...prev,
        room: updatedActiveRoom,
        rooms: updatedRooms,
        selectedType: parentTentId ? 'tent' : 'room',
        selectedId: parentTentId || updatedActiveRoom.id,
        selectedParentTentId: null
      });
      broadcastSimulationState(nextState);
      return nextState;
    });
  }, []);

  // Remove several items from one container at once (e.g. clearing a seed tray), keeping the selection
  const handleRemoveItems = useCallback((itemIds: string[], parentTentId?: string | null) => {
    if (itemIds.length === 0) return;
    const remove = new Set(itemIds);
    setState(prev => {
      const activeRId = prev.activeRoomId || prev.room.id;
      const currentRooms = prev.rooms && prev.rooms.length > 0 ? prev.rooms : [prev.room];
      const updatedRooms = currentRooms.map(rm => {
        const holds = parentTentId ? rm.tents.some(t => t.id === parentTentId) : rm.items.some(i => remove.has(i.id));
        if (!holds) return rm;
        const next = parentTentId
          ? { ...rm, tents: rm.tents.map(t => (t.id === parentTentId ? { ...t, items: t.items.filter(i => !remove.has(i.id)) } : t)) }
          : { ...rm, items: rm.items.filter(i => !remove.has(i.id)) };
        return migrateEquipmentLinks(next); // drop links to the removed items
      });
      const updatedActiveRoom = updatedRooms.find(r => r.id === activeRId) || updatedRooms[0];
      const nextState = syncActivePropertyOnState({ ...prev, room: updatedActiveRoom, rooms: updatedRooms });
      broadcastSimulationState(nextState);
      return nextState;
    });
  }, []);

  // Delete Tent
  const handleDeleteTent = useCallback((tentId: string) => {
    setState(prev => {
      const activeRId = prev.activeRoomId || prev.room.id;
      const currentRooms = prev.rooms && prev.rooms.length > 0 ? prev.rooms : [prev.room];

      const updatedRooms = currentRooms.map(rm => {
        if (!rm.tents.some(t => t.id === tentId)) return rm;
        // Unlink any hoses that fed the removed tent
        return migrateEquipmentLinks({
          ...rm,
          tents: rm.tents.filter(t => t.id !== tentId)
        });
      });

      const updatedActiveRoom = updatedRooms.find(r => r.id === activeRId) || updatedRooms[0];

      const nextState = syncActivePropertyOnState({
        ...prev,
        room: updatedActiveRoom,
        rooms: updatedRooms,
        selectedType: 'room',
        selectedId: updatedActiveRoom.id,
        selectedParentTentId: null
      });
      broadcastSimulationState(nextState);
      return nextState;
    });
  }, []);

  // Add Tent
  const handleAddTent = useCallback((newTent: Tent) => {
    setState(prev => {
      const activeRId = prev.activeRoomId || prev.room.id;
      const currentRooms = prev.rooms && prev.rooms.length > 0 ? prev.rooms : [prev.room];

      const updatedRooms = currentRooms.map(r => {
        if (r.id !== activeRId) return r;
        return {
          ...r,
          tents: [...r.tents, newTent]
        };
      });

      const updatedActiveRoom = updatedRooms.find(r => r.id === activeRId) || updatedRooms[0];

      const nextState = syncActivePropertyOnState({
        ...prev,
        room: updatedActiveRoom,
        rooms: updatedRooms,
        selectedType: 'tent',
        selectedId: newTent.id,
        selectedParentTentId: null,
        journal: [
          ...prev.journal,
          {
            id: `j-${Date.now()}`,
            time: prev.simTime,
            type: 'success',
            title: 'Tent Deployed',
            message: `${newTent.name} added to ${updatedActiveRoom.name}.`
          }
        ]
      });
      broadcastSimulationState(nextState);
      return nextState;
    });
  }, []);

  // In the 3D view a new tent or item waits here until the player clicks a spot for it
  const [pendingPlacement, setPendingPlacement] = useState<PendingPlacement | null>(null);
  useEffect(() => {
    if (viewMode !== 'game') setPendingPlacement(null);
  }, [viewMode]);

  // Add Items (Plant, Mushroom, Equipment, Person, or Pet), several at once when sowing trays or adding a batch.
  // `exact`: their spots were already picked, so keep their positions. An item with the id of one that's there takes
  // its place: that's how a pot becomes a potted plant.
  const handleAddItems = useCallback((addedItems: Item[], tentId?: string | null, exact = false) => {
    if (addedItems.length === 0) return;
    const sizedItems = addedItems.map(syncItemGeometry);
    setState(prev => {
      const activeRId = prev.activeRoomId || prev.room.id;
      const currentRooms = prev.rooms && prev.rooms.length > 0 ? prev.rooms : [prev.room];

      // Identify which room contains the target tent, or default to the active room
      let targetRoomId = activeRId;
      if (tentId) {
        const foundRoom = currentRooms.find(r => r.tents.some(t => t.id === tentId));
        if (foundRoom) {
          targetRoomId = foundRoom.id;
        }
      }

      // Put the new item in open space instead of on top of what's already there
      const targetRoom = currentRooms.find(r => r.id === targetRoomId) || currentRooms[0];
      const targetTent = tentId ? targetRoom.tents.find(t => t.id === tentId) : undefined;
      const newItems = exact ? sizedItems : sizedItems.map(item => placeItemInFreeSpace(item, targetRoom, targetTent));
      const newItem = newItems[0];
      const newIds = new Set(newItems.map(i => i.id));

      let destinationName = 'room';

      const updatedRooms = currentRooms.map(r => {
        if (r.id !== targetRoomId) return r;

        if (tentId) {
          return {
            ...r,
            tents: r.tents.map(t => {
              if (t.id === tentId) {
                destinationName = t.name;
                return {
                  ...t,
                  items: [...t.items.filter(i => !newIds.has(i.id)), ...newItems]
                };
              }
              return t;
            })
          };
        } else {
          destinationName = r.name;
          return {
            ...r,
            items: [...r.items.filter(i => !newIds.has(i.id)), ...newItems]
          };
        }
      }).map(r => (r.id === targetRoomId ? syncRoomRacks(carryShelfContents(targetRoom, r)) : r)); // seat sown plants in their cells; set things onto a new shelf

      const updatedActiveRoom = updatedRooms.find(r => r.id === activeRId) || updatedRooms[0];

      const nextState = syncActivePropertyOnState({
        ...prev,
        room: updatedActiveRoom,
        rooms: updatedRooms,
        selectedType: 'item',
        selectedId: newItem.id,
        selectedParentTentId: tentId || null,
        journal: [
          ...prev.journal,
          {
            id: `j-${Date.now()}`,
            time: prev.simTime,
            type: 'info',
            title: newItems.length > 1 && newItem.category !== 'plant' ? `Added ${newItems.length} × ${newItem.name}` : newItems.length > 1 ? `Sowed ${newItems.length} × ${newItem.name.replace(/ \(.*\)$/, '')}` : `Item Added: ${newItem.name}`,
            message: newItems.length > 1
              ? `${newItems.length} ${newItem.category === 'plant' ? 'plants' : 'items'} added in ${destinationName}.`
              : `${newItem.name} introduced into ${destinationName}.`
          }
        ]
      });
      broadcastSimulationState(nextState);
      return nextState;
    });
  }, []);

  const handleAddItem = useCallback((addedItem: Item, tentId?: string | null) => handleAddItems([addedItem], tentId), [handleAddItems]);

  /** 3D view: hold a new item for the mouse, unless what it belongs to already decides its spot. */
  const handlePickItem = useCallback((item: Item, tentId?: string | null) => {
    if (canPlaceByHand(item)) setPendingPlacement({ kind: 'item', item: syncItemGeometry(item), tentId: tentId || null });
    else handleAddItem(item, tentId);
  }, [handleAddItem]);

  // Add Room (only attaches a doorway if an explicit source wall was requested)
  const handleAddRoom = useCallback((addedRoom: Room) => {
    // Starter tents and gear come without positions: lay them out (lights up top, not on the floor)
    const rawNewRoom: Room = placeNewRoomContents({
      ...addedRoom,
      doors: addedRoom.doors || {},
      placedDoors: addedRoom.placedDoors || [],
      interiorWalls: addedRoom.interiorWalls || [],
      stairs: addedRoom.stairs || [],
      items: addedRoom.items.map(syncItemGeometry),
      tents: addedRoom.tents.map(t => ({ ...t, items: t.items.map(syncItemGeometry) }))
    });
    setState(prev => {
      const currentRooms = prev.rooms && prev.rooms.length > 0 ? prev.rooms : [prev.room];
      const activeR = currentRooms.find(r => r.id === (prev.activeRoomId || prev.room.id)) || currentRooms[0];
      
      let updatedRooms: Room[];
      let finalTarget = rawNewRoom;
      let logMsg = `Added "${rawNewRoom.name}" to your property.`;

      if (addRoomSourceWall) {
        const { updatedSource, updatedTarget } = connectRooms(activeR, rawNewRoom, addRoomSourceWall);
        finalTarget = updatedTarget;
        updatedRooms = currentRooms.map(r => r.id === updatedSource.id ? updatedSource : r).concat([updatedTarget]);
        logMsg = `Connected ${updatedTarget.name} through the ${getWallDisplayName(addRoomSourceWall)} of ${updatedSource.name}.`;
      } else {
        updatedRooms = [...currentRooms, rawNewRoom];
      }

      const nextState = syncActivePropertyOnState({
        ...prev,
        rooms: updatedRooms,
        activeRoomId: finalTarget.id,
        room: finalTarget,
        selectedType: 'room',
        selectedId: finalTarget.id,
        selectedParentTentId: null,
        journal: [
          ...prev.journal,
          {
            id: `j-${Date.now()}`,
            time: prev.simTime,
            type: 'action',
            category: 'general',
            title: `Room Added: ${finalTarget.name}`,
            message: logMsg
          }
        ]
      });
      broadcastSimulationState(nextState);
      return nextState;
    });
    setIsAddRoomModalOpen(false);
    setAddRoomSourceWall(null);
  }, [addRoomSourceWall]);

  // Delete Room
  const handleDeleteRoom = useCallback((roomId: string) => {
    setState(prev => {
      const currentRooms = prev.rooms && prev.rooms.length > 0 ? prev.rooms : [prev.room];
      if (currentRooms.length <= 1) return prev;

      const deletedRoom = currentRooms.find(r => r.id === roomId);
      const remainingRooms = currentRooms.filter(r => r.id !== roomId);
      const nextActiveRoom = prev.activeRoomId === roomId ? remainingRooms[0] : (currentRooms.find(r => r.id === prev.activeRoomId) || remainingRooms[0]);

      const nextState = syncActivePropertyOnState({
        ...prev,
        rooms: remainingRooms,
        activeRoomId: nextActiveRoom.id,
        room: nextActiveRoom,
        selectedType: 'room',
        selectedId: nextActiveRoom.id,
        selectedParentTentId: null,
        journal: [
          ...prev.journal,
          {
            id: `j-${Date.now()}`,
            time: prev.simTime,
            type: 'warning',
            title: 'Room Decommissioned',
            message: `Removed room "${deletedRoom?.name || roomId}" from facility.`
          }
        ]
      });
      broadcastSimulationState(nextState);
      return nextState;
    });
  }, []);

  // Select Active Room
  const handleSelectActiveRoom = useCallback((roomId: string) => {
    setState(prev => {
      const currentRooms = prev.rooms && prev.rooms.length > 0 ? prev.rooms : [prev.room];
      const targetRoom = currentRooms.find(r => r.id === roomId);
      if (!targetRoom) return prev;
      const nextState = syncActivePropertyOnState({
        ...prev,
        activeRoomId: roomId,
        room: targetRoom,
        selectedType: 'room',
        selectedId: roomId,
        selectedParentTentId: null
      });
      broadcastSimulationState(nextState);
      return nextState;
    });
  }, []);

  // Update Outdoor Ambient Baseline CO2
  const handleUpdateOutdoorCo2 = useCallback((co2Ppm: number) => {
    setState(prev => {
      const updatedOutside: OutsideConditions = {
        ...prev.outside,
        co2Ppm
      };
      const updatedLocation: OutdoorLocation = {
        ...prev.outdoorLocation,
        customCo2Ppm: co2Ppm
      };
      const nextState = syncActivePropertyOnState({
        ...prev,
        outside: updatedOutside,
        outdoorLocation: updatedLocation,
        journal: [
          ...prev.journal,
          {
            id: `j-${Date.now()}`,
            time: prev.simTime,
            type: 'action',
            title: 'Outdoor Ambient CO₂ Calibrated',
            message: `Adjusted atmospheric background baseline to ${co2Ppm} PPM.`
          }
        ]
      });
      broadcastSimulationState(nextState);
      return nextState;
    });
  }, []);

  // Electricity price used for the energy meter's cost estimates
  const handleUpdateElectricityRate = useCallback((ratePerKWh: number) => {
    setState(prev => {
      const nextState: SimulationState = { ...prev, electricityRatePerKWh: ratePerKWh };
      broadcastSimulationState(nextState);
      return nextState;
    });
  }, []);

  // Harvest Plant
  const handleHarvestPlant = useCallback((plant: PlantItem, tentId?: string) => {
    const activeR = (state.rooms && state.rooms.find(r => r.id === (state.activeRoomId || state.room.id))) || state.room;
    const yieldG = Math.max(10, Math.round(plant.yieldPotentialGrams));
    const simDate = new Date(state.simTime);
    const dateStr = simDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    const timeStr = simDate.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
    const quality = plant.health > 90 ? 'Legendary' : plant.health > 75 ? 'Excellent' : 'Good';
    const originTent = tentId ? activeR.tents.find(t => t.id === tentId) : null;
    const estimatedValue = Math.round(yieldG * (quality === 'Legendary' ? 12 : quality === 'Excellent' ? 9 : 6));

    const potencyNote = plant.species === 'Hops' 
      ? `${plant.alphaAcidsPct || 8.5}% Alpha Acids` 
      : plant.species === 'Chili Pepper' 
        ? `${(plant.scovilleHeatUnits || 45000).toLocaleString()} SHU` 
        : `${plant.health > 85 ? '26%' : plant.health > 70 ? '22%' : '18%'} Cannabinoids`;

    const record: HarvestRecord = {
      id: `harv-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      name: plant.name,
      species: plant.species,
      strainName: plant.strainName,
      type: 'plant',
      yieldGrams: yieldG,
      dateStr,
      timeStr,
      timestamp: state.simTime,
      quality,
      health: plant.health,
      containerType: plant.containerType || plant.systemType,
      growingMedium: plant.growingMedium,
      originRoomName: activeR.name,
      originTentName: originTent ? originTent.name : 'Room Floor / Garden',
      cureStatus: 'Fresh Cut',
      estimatedValue,
      potencyNote,
      notes: plant.notes
    };

    const reseededPlant: PlantItem = {
      ...plant,
      stage: 'seedling',
      stageProgress: 0,
      ageDays: 1,
      health: 98,
      soilMoisture: 70,
      heightInches: getPlantStageStartSize(plant.species, 'seedling', plant.propagationType).heightInches,
      canopyWidthInches: getPlantStageStartSize(plant.species, 'seedling', plant.propagationType).canopyWidthInches,
      yieldPotentialGrams: Math.round(plant.yieldPotentialGrams * 1.1)
    };

    handleUpdateItem(reseededPlant, tentId);

    setState(prev => {
      const nextState: SimulationState = {
        ...prev,
        harvests: [record, ...prev.harvests],
        journal: [
          ...prev.journal,
          {
            id: `j-${Date.now()}`,
            time: prev.simTime,
            type: 'success',
            title: `Harvest Complete!`,
            message: `Harvested ${yieldG}g (${(yieldG / 28.3495).toFixed(1)} oz) of ${plant.name} (${record.quality} quality). Added to inventory & replanted new seedling!`
          }
        ]
      };
      broadcastSimulationState(nextState);
      return nextState;
    });
  }, [state.simTime, state.room, state.rooms, state.activeRoomId, handleUpdateItem]);

  // Harvest Mushroom Flush
  const handleHarvestMushroom = useCallback((shroom: MushroomItem, tentId?: string) => {
    const activeR = (state.rooms && state.rooms.find(r => r.id === (state.activeRoomId || state.room.id))) || state.room;
    const yieldG = Math.max(15, Math.round(shroom.yieldPotentialGrams));
    const simDate = new Date(state.simTime);
    const dateStr = simDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    const timeStr = simDate.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
    const quality = shroom.health > 88 ? 'Legendary' : 'Excellent';
    const originTent = tentId ? activeR.tents.find(t => t.id === tentId) : null;
    const estimatedValue = Math.round(yieldG * (quality === 'Legendary' ? 12 : 9));

    const record: HarvestRecord = {
      id: `harv-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      name: shroom.name,
      species: shroom.species,
      strainName: shroom.strainName,
      type: 'mushroom',
      yieldGrams: yieldG,
      dateStr,
      timeStr,
      timestamp: state.simTime,
      quality,
      health: shroom.health,
      containerType: shroom.containerType,
      originRoomName: activeR.name,
      originTentName: originTent ? originTent.name : 'Room Floor / Garden',
      cureStatus: 'Fresh Cut',
      estimatedValue,
      potencyNote: `${shroom.health > 85 ? 'High' : 'Optimal'} Beta-Glucans`,
      notes: shroom.notes
    };

    const nextFlushShroom: MushroomItem = {
      ...shroom,
      stage: 'pinning',
      stageProgress: 5,
      flushCount: shroom.flushCount + 1,
      health: 95,
      substrateMoisture: Math.max(45, shroom.substrateMoisture - 20),
      yieldPotentialGrams: Math.round(shroom.yieldPotentialGrams * 0.85)
    };

    handleUpdateItem(nextFlushShroom, tentId);

    setState(prev => {
      const nextState: SimulationState = {
        ...prev,
        harvests: [record, ...prev.harvests],
        journal: [
          ...prev.journal,
          {
            id: `j-${Date.now()}`,
            time: prev.simTime,
            type: 'success',
            title: `Mushroom Flush Harvested!`,
            message: `Gathered ${yieldG}g of ${shroom.name} caps. Added to inventory & hydrated for flush #${nextFlushShroom.flushCount}!`
          }
        ]
      };
      broadcastSimulationState(nextState);
      return nextState;
    });
  }, [state.simTime, state.room, state.rooms, state.activeRoomId, handleUpdateItem]);

  // Add batches of harvests from NPC worker inventories into master facility storage
  const handleAddHarvestsToFacility = useCallback((harvests: HarvestRecord[]) => {
    setState(prev => {
      const nextState: SimulationState = {
        ...prev,
        harvests: [...harvests, ...prev.harvests]
      };
      broadcastSimulationState(nextState);
      return nextState;
    });
  }, []);

  // Add custom or care journal entry
  const handleAddJournalEntry = useCallback((entry: { title: string; message: string; type: JournalEntry['type']; category?: JournalCategory }) => {
    setState(prev => {
      const nextState: SimulationState = {
        ...prev,
        journal: [
          ...prev.journal,
          {
            id: `j-${Date.now()}-${Math.random()}`,
            time: prev.simTime,
            type: entry.type,
            category: entry.category || 'general',
            title: entry.title,
            message: entry.message,
            author: 'Cultivator'
          }
        ]
      };
      broadcastSimulationState(nextState);
      return nextState;
    });
  }, []);

  // Clear all journal entries
  const handleClearJournal = useCallback(() => {
    setState(prev => {
      const nextState: SimulationState = {
        ...prev,
        journal: []
      };
      broadcastSimulationState(nextState);
      return nextState;
    });
  }, []);

  if (isAuthChecking) {
    return (
      <div className="min-h-screen bg-zinc-950 flex flex-col items-center justify-center p-4 text-zinc-100 font-sans">
        <div className="flex flex-col items-center gap-4 animate-in fade-in zoom-in-95 duration-200">
          <div className="w-14 h-14 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
            <div className="w-6 h-6 border-2 border-emerald-500/30 border-t-emerald-400 rounded-full animate-spin" />
          </div>
          <div className="text-center">
            <h1 className="text-base font-bold tracking-tight text-zinc-100">Sprout &amp; Spore S2H</h1>
            <p className="text-xs text-zinc-400 mt-1">Verifying facility credentials...</p>
          </div>
        </div>
      </div>
    );
  }

  const activeRoom = (state.rooms && state.rooms.find(r => r.id === (state.activeRoomId || state.room.id))) || state.room;
  const activeProperty = getActiveProperty(state);
  const ownedProperties = state.properties || (activeProperty ? [activeProperty] : []);

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 font-sans selection:bg-emerald-500/30 selection:text-emerald-200">
      {viewMode === 'game' ? (
        <Suspense fallback={<div className="h-screen flex items-center justify-center text-sm text-zinc-400">Loading 3D grow world…</div>}>
          <GameWorld
            state={state}
            onUpdateState={(updater) => setState(prev => {
              const next = syncActivePropertyOnState(updater(prev));
              broadcastSimulationState(next);
              return next;
            })}
            onOpenAddItem={(tentId, planterId) => {
              setAddModalTentId(tentId || null);
              setAddModalPlanterId(planterId || null);
              setIsAddModalOpen(true);
            }}
            pendingPlacement={pendingPlacement}
            onPlacePending={(placement, exact) => {
              setPendingPlacement(null);
              if (placement.kind === 'tent') handleAddTent(placement.tent);
              else handleAddItems([placement.item], placement.tentId, exact);
            }}
            onCancelPending={() => setPendingPlacement(null)}
            onOpenAddRoom={handleOpenAddRoom}
            onOpenHarvestModal={() => setIsHarvestModalOpen(true)}
            onOpenWorldMap={() => setIsLocationModalOpen(true)}
            onSelectProperty={handleSelectProperty}
            onRenameProperty={handleRenameProperty}
            onOpenCloudSimulations={() => {
              if (currentUser) {
                setIsCloudSimsModalOpen(true);
              } else {
                setIsCloudAuthModalOpen(true);
              }
            }}
            onSwitchToDashboard={() => {
              window.location.hash = '#dashboard';
              setViewMode('dashboard');
            }}
            onUpdateRoom={handleUpdateRoom}
            onUpdateTent={handleUpdateTent}
            onUpdateItem={handleUpdateItem}
            onDeleteTent={handleDeleteTent}
            onDeleteItem={handleDeleteItem}
            onRemoveItems={handleRemoveItems}
            onDeleteRoom={handleDeleteRoom}
            onHarvestPlant={handleHarvestPlant}
            onHarvestMushroom={handleHarvestMushroom}
            onLogJournalEntry={handleAddJournalEntry}
          />
        </Suspense>
      ) : (
        <>
          {/* 24-Hour Game Clock & Top Bar */}
          <HeaderClock
            state={state}
            onSetSpeed={handleSetSpeed}
            onSkipTime={handleSkipTime}
            onToggleTempUnit={handleToggleTempUnit}
            onResetSim={handleResetSim}
            onOpenHarvests={() => setIsHarvestModalOpen(true)}
            onExportJson={handleExportJson}
            onImportJson={handleImportJson}
            lastSavedAt={lastSavedAt}
            currentUser={currentUser}
            onOpenCloudSimulations={() => {
              if (currentUser) {
                setIsCloudSimsModalOpen(true);
              } else {
                setIsCloudAuthModalOpen(true);
              }
            }}
            onSwitchToGame={() => {
              window.location.hash = '#game';
              setViewMode('game');
            }}
            onPopOutGame={() => {
              const width = 1280;
              const height = 800;
              const left = window.screen.availWidth ? window.screen.availWidth : 0;
              window.open(
                window.location.origin + window.location.pathname + '#game',
                'SproutSporeGameWindow',
                `width=${width},height=${height},left=${left},top=100,resizable=yes,scrollbars=yes`
              );
            }}
          />

          {/* Main Workspace Body */}
          <main className="max-w-7xl mx-auto px-4 py-6 space-y-6">
            {/* Environmental Climate Matrix Dashboard */}
            <ClimateDashboard
              outside={state.outside}
              outdoorLocation={state.outdoorLocation}
              room={activeRoom}
              rooms={state.rooms || [state.room]}
              activeRoomId={state.activeRoomId || state.room.id}
              properties={ownedProperties}
              activePropertyId={activeProperty?.id}
              activeProperty={activeProperty}
              selectedId={state.selectedId}
              selectedType={state.selectedType}
              tempUnit={state.tempUnit}
              onSelectRoom={handleSelectRoom}
              onSelectTent={handleSelectTent}
              onSelectActiveRoom={handleSelectActiveRoom}
              onSelectProperty={handleSelectProperty}
              onRenameProperty={handleRenameProperty}
              onDeleteProperty={handleDeleteProperty}
              onOpenAddRoom={handleOpenAddRoom}
              onDeleteRoom={handleDeleteRoom}
              onOpenAddTent={() => {
                setAddModalTentId(null);
                setAddModalPlanterId(null);
                setIsAddModalOpen(true);
              }}
              onOpenLocationModal={() => setIsLocationModalOpen(true)}
              onDeleteTent={handleDeleteTent}
              onUpdateOutdoorCo2={handleUpdateOutdoorCo2}
              electricityRatePerKWh={state.electricityRatePerKWh}
              onUpdateElectricityRate={handleUpdateElectricityRate}
            />

            {/* View Switcher Tabs: Climate Overview vs 2D Layout Plan */}
            <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setActiveTab('dashboard')}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                    activeTab === 'dashboard'
                      ? 'bg-zinc-800 text-emerald-400 border border-zinc-700 shadow-sm'
                      : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900'
                  }`}
                >
                  Inspection &amp; Items Manager
                </button>
                <button
                  onClick={() => setActiveTab('floorplan')}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                    activeTab === 'floorplan'
                      ? 'bg-zinc-800 text-emerald-400 border border-zinc-700 shadow-sm'
                      : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900'
                  }`}
                >
                  Interactive Spatial Floorplan
                </button>
              </div>

              <span className="text-xs text-zinc-400 hidden sm:inline">
                Active Target: <strong className="text-zinc-200 uppercase font-mono">{state.selectedType || 'None'}</strong>
              </span>
            </div>

            {/* Spatial Floorplan View */}
            {activeTab === 'floorplan' && (
              <InteractiveFloorplan
                room={activeRoom}
                rooms={state.rooms || [state.room]}
                activeRoomId={state.activeRoomId || state.room.id}
                houseProperty={activeProperty}
                selectedId={state.selectedId}
                selectedType={state.selectedType}
                onSelectRoom={handleSelectRoom}
                onSelectTent={handleSelectTent}
                onSelectItem={handleSelectItem}
                onSelectActiveRoom={handleSelectActiveRoom}
                onUpdateRoom={handleUpdateRoom}
                onCreateFloorLevel={(targetLevel) => {
                  const currentRooms = state.rooms && state.rooms.length > 0 ? state.rooms : [state.room];
                  const existing = currentRooms.find(
                    r => r.environmentType !== 'outdoor_garden' && r.environmentType !== 'greenhouse' && getRoomFloorLevel(r) === targetLevel
                  );
                  if (existing) {
                    handleSelectActiveRoom(existing.id);
                    return;
                  }
                  const newLevelRoom = createFloorLevelRoom({
                    shell: activeProperty?.shell,
                    referenceRoom: activeRoom,
                    targetLevel,
                    outside: state.outside,
                    outdoorCo2Ppm: state.outside.co2Ppm,
                    rooms: currentRooms
                  });
                  handleAddRoom(newLevelRoom);
                }}
                onOpenAddRoom={handleOpenAddRoom}
                onDeleteTent={handleDeleteTent}
                onDeleteItem={handleDeleteItem}
              />
            )}

            {/* Item & Room Inspector Panel */}
            <ItemInspector
              room={activeRoom}
              rooms={state.rooms || [state.room]}
              outdoorCo2Ppm={state.outside.co2Ppm || state.outdoorLocation.customCo2Ppm || 420}
              selectedType={state.selectedType}
              selectedId={state.selectedId}
              selectedParentTentId={state.selectedParentTentId}
              tempUnit={state.tempUnit}
              onSelectRoom={handleSelectRoom}
              onSelectTent={handleSelectTent}
              onSelectItem={handleSelectItem}
              onUpdateRoom={handleUpdateRoom}
              onUpdateTent={handleUpdateTent}
              onUpdateItem={handleUpdateItem}
              onDeleteItem={handleDeleteItem}
              onRemoveItems={handleRemoveItems}
              onDeleteTent={handleDeleteTent}
              onDeleteRoom={handleDeleteRoom}
              onOpenAddRoom={handleOpenAddRoom}
              onOpenLocationModal={() => setIsLocationModalOpen(true)}
              onOpenAddItem={(tentId, planterId) => {
                setAddModalTentId(tentId || null);
                setAddModalPlanterId(planterId || null);
                setIsAddModalOpen(true);
              }}
              onHarvestPlant={handleHarvestPlant}
              onHarvestMushroom={handleHarvestMushroom}
              onAddHarvestsToFacility={handleAddHarvestsToFacility}
              simTime={state.simTime}
              onLogJournalEntry={handleAddJournalEntry}
            />

            {/* Cultivation Journal Drawer */}
            <GrowJournal 
              entries={state.journal} 
              simTime={state.simTime}
              onAddEntry={handleAddJournalEntry}
              onClearEntries={handleClearJournal}
            />
          </main>
        </>
      )}

      {/* Add Item / Tent Modal */}
      <AddItemModal
        room={activeRoom}
        targetTentId={addModalTentId}
        targetPlanterId={addModalPlanterId}
        isOpen={isAddModalOpen}
        simTime={state.simTime}
        onClose={() => setIsAddModalOpen(false)}
        onAddTent={viewMode === 'game' ? tent => setPendingPlacement({ kind: 'tent', tent }) : handleAddTent}
        onAddItem={viewMode === 'game' ? handlePickItem : handleAddItem}
        onAddItems={(items, tentId) => handleAddItems(items, tentId, true)}
      />

      {/* Add Room Modal */}
      <AddRoomModal
        isOpen={isAddRoomModalOpen}
        onClose={() => {
          setIsAddRoomModalOpen(false);
          setAddRoomSourceWall(null);
        }}
        onAddRoom={handleAddRoom}
        outdoorCo2Ppm={state.outside.co2Ppm || state.outdoorLocation.customCo2Ppm || 420}
        outsideClimate={state.outside}
        sourceWall={addRoomSourceWall}
        sourceRoomName={activeRoom.name}
        houseProperty={activeProperty}
      />

      {/* World Property Map & Real-World Locations Modal */}
      <WorldMapModal
        isOpen={isLocationModalOpen}
        onClose={() => setIsLocationModalOpen(false)}
        properties={ownedProperties}
        activePropertyId={activeProperty?.id || ''}
        simTime={state.simTime}
        tempUnit={state.tempUnit}
        outdoorCo2Ppm={state.outside.co2Ppm || state.outdoorLocation.customCo2Ppm || 420}
        onSelectProperty={handleSelectProperty}
        onAcquireProperty={handleAcquireProperty}
        onRenameProperty={handleRenameProperty}
        onDeleteProperty={handleDeleteProperty}
        onUpdateLocationOnly={handleUpdateOutdoorLocation}
        onUpdateOutdoorCo2={handleUpdateOutdoorCo2}
      />

      {/* Harvest Log Vault Modal */}
      <HarvestLogModal
        harvests={state.harvests}
        isOpen={isHarvestModalOpen}
        onClose={() => setIsHarvestModalOpen(false)}
        onUpdateHarvestRecord={(updatedRecord) => {
          setState(prev => {
            const nextState: SimulationState = {
              ...prev,
              harvests: prev.harvests.map(h => h.id === updatedRecord.id ? updatedRecord : h)
            };
            broadcastSimulationState(nextState);
            return nextState;
          });
        }}
        onDeleteHarvestRecord={(recordId) => {
          setState(prev => {
            const nextState: SimulationState = {
              ...prev,
              harvests: prev.harvests.filter(h => h.id !== recordId)
            };
            broadcastSimulationState(nextState);
            return nextState;
          });
        }}
      />

      {/* Cloud Authentication Modal */}
      <CloudAuthModal
        isOpen={isCloudAuthModalOpen || (!currentUser && !isPreviewBypassed)}
        isRequired={!currentUser && !isPreviewBypassed}
        initialError={authInitialError}
        onClose={() => {
          setIsCloudAuthModalOpen(false);
        }}
        onBypassPreview={handleBypassPreview}
        onSuccess={() => {
          setIsPreviewBypassed(true);
          setIsCloudAuthModalOpen(false);
          setAuthInitialError(null);
          setIsCloudSimsModalOpen(true);
          handleCloudNotify('Signed in to Supabase!', 'success');
        }}
      />

      {/* Cloud Simulations Manager Modal */}
      <CloudSimulationsModal
        isOpen={isCloudSimsModalOpen}
        onClose={() => setIsCloudSimsModalOpen(false)}
        currentUser={currentUser}
        onOpenAuth={() => {
          setIsCloudSimsModalOpen(false);
          setIsCloudAuthModalOpen(true);
        }}
        currentSimState={state}
        onLoadSimulation={handleLoadCloudSimulation}
        onNotify={handleCloudNotify}
      />

      {/* Floating Cloud Notification Toast */}
      {cloudToast && (
        <div className="fixed bottom-6 right-6 z-60 flex items-center gap-2.5 px-4 py-3 rounded-xl bg-zinc-900 border border-zinc-700 shadow-2xl text-xs text-zinc-100 animate-in fade-in slide-in-from-bottom-2">
          {cloudToast.type === 'success' ? (
            <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
          ) : cloudToast.type === 'warning' ? (
            <span className="w-2 h-2 rounded-full bg-amber-400 shrink-0" />
          ) : (
            <span className="w-2 h-2 rounded-full bg-cyan-400 shrink-0" />
          )}
          <span>{cloudToast.message}</span>
        </div>
      )}

    </div>
  );
}
