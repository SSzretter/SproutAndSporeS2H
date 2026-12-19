import { Room, WallSide, PlacedDoor } from '../types/sim';

export interface Doorway {
  id?: string;
  roomId: string; // target room id or OUTSIDE_DOOR_ID
  label: string;
  side: WallSide;
  offsetFt?: number; // distance along wall in feet (defaults to wall midpoint)
  isReturn?: boolean;
  /** Leads between indoors and outdoors: an outside-wall door, or a linked door to/from a garden or greenhouse. */
  isExterior?: boolean;
}

export const ALL_WALL_SIDES: WallSide[] = ['left', 'right', 'back', 'front'];
export const OUTSIDE_DOOR_ID = 'OUTSIDE';

export function getOppositeWall(side: WallSide): WallSide {
  switch (side) {
    case 'left':
      return 'right';
    case 'right':
      return 'left';
    case 'back':
      return 'front';
    case 'front':
      return 'back';
  }
}

export function getWallDisplayName(side: WallSide): string {
  switch (side) {
    case 'left':
      return 'Left (West) Wall';
    case 'right':
      return 'Right (East) Wall';
    case 'back':
      return 'Back (North) Wall';
    case 'front':
      return 'Front (South) Wall';
  }
}

/** Length of a wall in feet for positioning doors along it. */
export function getWallLengthFt(room: Room, side: WallSide): number {
  return side === 'left' || side === 'right' ? room.dimensions.width : room.dimensions.length;
}

/** Clamps a door offset safely away from corners so the 3 ft frame always fits on the wall. */
export function clampDoorOffsetFt(room: Room, side: WallSide, offsetFt: number): number {
  const wallLen = getWallLengthFt(room, side);
  const halfFrame = Math.min(2.0, wallLen * 0.25);
  return Math.max(halfFrame, Math.min(wallLen - halfFrame, Math.round(offsetFt * 2) / 2));
}

/** Floor coordinates [x, y] where a doorway sits on the room perimeter. */
export function getDoorFloorCoords(door: Pick<Doorway, 'side' | 'offsetFt'>, room: Room): { x: number; y: number } {
  const { length: L, width: W } = room.dimensions;
  const wallLen = getWallLengthFt(room, door.side);
  const off = door.offsetFt ?? wallLen / 2;

  switch (door.side) {
    case 'left':
      return { x: 0, y: off };
    case 'right':
      return { x: L, y: off };
    case 'back':
      return { x: off, y: 0 };
    case 'front':
      return { x: off, y: W };
  }
}

/**
 * Strips dangling links to deleted rooms while preserving only explicit user-placed/saved doors.
 * Automatic hub/portal doors are intentionally no longer generated.
 */
export function ensureRoomDoorLinks(allRooms: Room[]): Room[] {
  const validIds = new Set(allRooms.map(r => r.id));
  return allRooms.map(rm => {
    const cleanedPlaced = (rm.placedDoors || []).filter(pd => {
      if (pd.targetType === 'outside') return true;
      return !!pd.targetRoomId && validIds.has(pd.targetRoomId) && pd.targetRoomId !== rm.id;
    });
    const nextDoors: Partial<Record<WallSide, string>> = {};
    if (rm.doors) {
      for (const side of ALL_WALL_SIDES) {
        const targetId = rm.doors[side];
        if (targetId && (targetId === OUTSIDE_DOOR_ID || (validIds.has(targetId) && targetId !== rm.id))) {
          nextDoors[side] = targetId;
        }
      }
    }
    return {
      ...rm,
      doors: nextDoors,
      placedDoors: cleanedPlaced
    };
  });
}

function isOutdoorRoom(room: Room) {
  return room.environmentType === 'outdoor_garden' || room.environmentType === 'greenhouse';
}

/** Default human-friendly label for an exterior door based on which wall it sits on. */
export function getDefaultOutsideDoorLabel(side: WallSide): string {
  switch (side) {
    case 'front':
      return 'Front Door';
    case 'back':
      return 'Back Door';
    case 'left':
    case 'right':
      return 'Side Door';
  }
}

/**
 * Resolves only the explicit doors placed on a room (either via `room.placedDoors` or explicit `room.doors` links).
 * No automatic green Add Room portals or automatic exterior doors are injected.
 */
export function resolveRoomDoorways(currentRoom: Room, allRooms: Room[]): Doorway[] {
  const active = allRooms.find(r => r.id === currentRoom.id) || currentRoom;
  const result: Doorway[] = [];

  // 1. User-placed explicit doors (support exact offsets along walls)
  for (const pd of active.placedDoors || []) {
    if (pd.targetType === 'outside') {
      result.push({
        id: pd.id,
        roomId: OUTSIDE_DOOR_ID,
        label: pd.label || getDefaultOutsideDoorLabel(pd.wall),
        side: pd.wall,
        offsetFt: clampDoorOffsetFt(active, pd.wall, pd.offsetFt),
        isReturn: false,
        isExterior: true
      });
    } else if (pd.targetRoomId) {
      const targetRoom = allRooms.find(r => r.id === pd.targetRoomId && r.id !== active.id);
      if (targetRoom) {
        const crosses = isOutdoorRoom(targetRoom) !== isOutdoorRoom(active);
        result.push({
          id: pd.id,
          roomId: targetRoom.id,
          label: pd.label || (crosses ? `${isOutdoorRoom(targetRoom) ? '🌳' : '🏠'} ${targetRoom.name}` : targetRoom.name),
          side: pd.wall,
          offsetFt: clampDoorOffsetFt(active, pd.wall, pd.offsetFt),
          isReturn: true,
          isExterior: crosses
        });
      }
    }
  }

  // 2. Legacy explicit `doors` wall links (for rooms connected via Add Room / saved data)
  const doors = active.doors || {};
  for (const side of ALL_WALL_SIDES) {
    const linkedId = doors[side];
    if (!linkedId) continue;

    // Avoid duplicating a wall already added via placedDoors to the same target
    if (linkedId === OUTSIDE_DOOR_ID) {
      if (!result.some(d => d.side === side && d.roomId === OUTSIDE_DOOR_ID)) {
        result.push({
          id: `legacy-out-${side}`,
          roomId: OUTSIDE_DOOR_ID,
          label: getDefaultOutsideDoorLabel(side),
          side,
          offsetFt: getWallLengthFt(active, side) / 2,
          isReturn: false,
          isExterior: true
        });
      }
      continue;
    }

    const targetRoom = allRooms.find(r => r.id === linkedId && r.id !== active.id);
    if (targetRoom && !result.some(d => d.side === side && d.roomId === targetRoom.id)) {
      const crosses = isOutdoorRoom(targetRoom) !== isOutdoorRoom(active);
      result.push({
        id: `legacy-${side}-${targetRoom.id}`,
        roomId: targetRoom.id,
        label: crosses ? `${isOutdoorRoom(targetRoom) ? '🌳' : '🏠'} ${targetRoom.name}` : targetRoom.name,
        side,
        offsetFt: getWallLengthFt(active, side) / 2,
        isReturn: true,
        isExterior: crosses
      });
    }
  }

  return result;
}

/**
 * Adds a placed door to a room (without disturbing other doors on the same or other walls).
 */
export function addPlacedDoorToRoom(
  room: Room,
  params: {
    wall: WallSide;
    offsetFt?: number;
    targetType: 'outside' | 'room';
    targetRoomId?: string;
    label?: string;
  }
): Room {
  const wallLen = getWallLengthFt(room, params.wall);
  const safeOffset = clampDoorOffsetFt(room, params.wall, params.offsetFt ?? wallLen / 2);
  const newDoor: PlacedDoor = {
    id: `door-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    wall: params.wall,
    offsetFt: safeOffset,
    targetType: params.targetType,
    targetRoomId: params.targetRoomId,
    label: params.label
  };

  const existing = (room.placedDoors || []).filter(
    // Replace if clicking nearly on top of an existing door on the same wall
    d => !(d.wall === params.wall && Math.abs(d.offsetFt - safeOffset) < 2.2)
  );

  return {
    ...room,
    placedDoors: [...existing, newDoor]
  };
}

export function removeDoorFromRoom(room: Room, doorId: string, side?: WallSide): Room {
  const nextPlaced = (room.placedDoors || []).filter(d => d.id !== doorId);
  const nextDoors = { ...(room.doors || {}) };
  if (side && doorId.startsWith('legacy-')) {
    delete nextDoors[side];
  }
  return {
    ...room,
    placedDoors: nextPlaced,
    doors: nextDoors
  };
}

/**
 * Updates an existing door's wall, offset, label, or target destination.
 * If editing a legacy door link, promotes it into `placedDoors` and removes the legacy entry.
 */
export function updateDoorInRoom(
  room: Room,
  doorId: string,
  patch: Partial<Pick<PlacedDoor, 'wall' | 'offsetFt' | 'targetType' | 'targetRoomId' | 'label'>>,
  legacySide?: WallSide
): { updatedRoom: Room; newDoorId: string } {
  const existingPlaced = room.placedDoors || [];
  const match = existingPlaced.find(d => d.id === doorId);
  if (match) {
    const wall = patch.wall ?? match.wall;
    const rawOffset = patch.offsetFt ?? match.offsetFt;
    const offsetFt = clampDoorOffsetFt(room, wall, rawOffset);
    const updated: PlacedDoor = {
      ...match,
      ...patch,
      wall,
      offsetFt,
      targetRoomId: (patch.targetType ?? match.targetType) === 'outside' ? undefined : (patch.targetRoomId ?? match.targetRoomId)
    };
    return {
      updatedRoom: {
        ...room,
        placedDoors: existingPlaced.map(d => (d.id === doorId ? updated : d))
      },
      newDoorId: doorId
    };
  }

  // Promote a legacy wall link into an explicit PlacedDoor
  const nextDoors = { ...(room.doors || {}) };
  const prevTargetId = legacySide ? nextDoors[legacySide] : undefined;
  if (legacySide && doorId.startsWith('legacy-')) {
    delete nextDoors[legacySide];
  }
  const wall = patch.wall ?? legacySide ?? 'left';
  const rawOffset = patch.offsetFt ?? getWallLengthFt(room, wall) / 2;
  const targetType = patch.targetType ?? (prevTargetId && prevTargetId !== OUTSIDE_DOOR_ID ? 'room' : 'outside');
  const promoted: PlacedDoor = {
    id: `door-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    wall,
    offsetFt: clampDoorOffsetFt(room, wall, rawOffset),
    targetType,
    targetRoomId: targetType === 'outside' ? undefined : (patch.targetRoomId ?? prevTargetId),
    label: patch.label
  };
  return {
    updatedRoom: {
      ...room,
      doors: nextDoors,
      placedDoors: [...existingPlaced, promoted]
    },
    newDoorId: promoted.id
  };
}

/**
 * Connects two rooms through a specified wall on the source room,
 * and the opposite wall on the target room.
 */
export function connectRooms(
  sourceRoom: Room,
  targetRoom: Room,
  sourceWall: WallSide,
  sourceOffsetFt?: number
): { updatedSource: Room; updatedTarget: Room } {
  const oppWall = getOppositeWall(sourceWall);

  const updatedSource = addPlacedDoorToRoom(
    {
      ...sourceRoom,
      doors: {
        ...(sourceRoom.doors || {}),
        [sourceWall]: targetRoom.id
      }
    },
    {
      wall: sourceWall,
      offsetFt: sourceOffsetFt,
      targetType: 'room',
      targetRoomId: targetRoom.id
    }
  );

  const updatedTarget = addPlacedDoorToRoom(
    {
      ...targetRoom,
      doors: {
        ...(targetRoom.doors || {}),
        [oppWall]: sourceRoom.id
      }
    },
    {
      wall: oppWall,
      targetType: 'room',
      targetRoomId: sourceRoom.id
    }
  );

  return { updatedSource, updatedTarget };
}

/**
 * Finds the first wall side in a room that has no door placed yet.
 */
export function findFirstFreeWall(room: Room, allRooms: Room[]): WallSide | null {
  const doorways = resolveRoomDoorways(room, allRooms);
  const used = new Set(doorways.map(d => d.side));
  return ALL_WALL_SIDES.find(s => !used.has(s)) || null;
}

/**
 * Calculates player spawn position & facing direction when entering a room from a door wall.
 */
export function getDoorSpawnPoint(room: Room, enteredFromWall: WallSide, offsetFt?: number): { x: number; y: number; facing: number } {
  const { length: L, width: W } = room.dimensions;
  const wallLen = getWallLengthFt(room, enteredFromWall);
  const off = clampDoorOffsetFt(room, enteredFromWall, offsetFt ?? wallLen / 2);
  const margin = 2.0;

  switch (enteredFromWall) {
    case 'left':
      return { x: margin, y: off, facing: Math.PI / 2 };
    case 'right':
      return { x: Math.max(margin, L - margin), y: off, facing: -Math.PI / 2 };
    case 'back':
      return { x: off, y: margin, facing: 0 };
    case 'front':
      return { x: off, y: Math.max(margin, W - margin), facing: Math.PI };
  }
}

/** The wall holding a room's exterior door (its own, or a linked door to/from outdoors), or null if it has none. */
export function getOutsideDoorSide(room: Room, allRooms: Room[]): WallSide | null {
  return resolveRoomDoorways(room, allRooms).find(d => d.isExterior)?.side ?? null;
}

/**
 * Where a room's exterior door leads. From an indoor room: the first outdoor garden, else the first greenhouse.
 * From a garden or greenhouse: back inside, to `preferredIndoorId` (the room the cultivator came from) if it
 * still exists, else the first indoor room. Null when there is no garden room created yet.
 */
export function resolveOutsideDestination(current: Room, allRooms: Room[], preferredIndoorId?: string): Room | null {
  const others = allRooms.filter(r => r.id !== current.id);
  if (!isOutdoorRoom(current)) {
    return others.find(r => r.environmentType === 'outdoor_garden') || others.find(r => r.environmentType === 'greenhouse') || null;
  }
  const indoor = others.filter(r => !isOutdoorRoom(r));
  return indoor.find(r => r.id === preferredIndoorId) || indoor[0] || null;
}
