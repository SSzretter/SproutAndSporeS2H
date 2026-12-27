# 3D game scene notes (src/components/game3d)

Built with three.js via `@react-three/fiber` + `@react-three/drei`. `GameWorld.tsx` (in `components/game/`) owns all state changes. `GameScene` only wires R3F pointer events to callbacks.

**Coordinates:** one world unit = 1 ft.
- Room floor `x → X`, `y → Z`, elevation `z → Y`; the room's back-left corner is at the origin.
- All conversions go through `coords.ts` (`tentWorldOrigin`, `itemWorldPosition`, `isCeilingMounted`).

**Models** are procedural primitives built from the real data, so true scale needs no extra mapping:
- `PlantModel` from `containerDimensions`, `heightInches` / `canopyWidthInches` and stage (a germinating seed is under the soil: no plant is drawn until the seedling stage);
- `MushroomModel`, `EquipmentModel`, `CharacterModels`;
- `PlanterModels` for seed trays, beds and empty pots (`PotModel` in `PlantModel` draws the pot itself; plants in a bed draw none);
- `EnvironmentModels` for the room, tents and doorways;
- `HoseModel` for mist hoses and CO2 tubing, plus `ExhaustDuctModel`, a foil duct from a fan whose `exhaustTo` is `outdoors` to the nearest wall.

Each piece of equipment gets a status LED from `getEquipmentActivity`.

**Textured models** (`AssetModels.tsx`): some gear and room fixtures use Poly Haven CC0 GLBs from `public/models/equipment/` (credits there). Each one is fitted to the item's real size in feet.
- **What uses them:**
  - the nutrient reservoir (a tote);
  - the inline exhaust fan (duct fan housing plus collars);
  - grow lights by name: `growLightStyle` picks fluorescent strips for T5/T8/fluorescent, a pendant lamp for HPS/CMH/MH, else the procedural LED panel;
  - the breaker panel and caged work light props (`IndoorFixtureModels.tsx`);
  - a roll-up shutter for the outside door of a garage, workshop or shed.
- **Fallback:** wrap every use in `<AssetSlot fallback={…}>`. The procedural model shows while the model loads and if it fails to.
- **Materials:** pass `glow` or `metalness` to `Part` for per-instance materials; bare metal reads as black in dark rooms.
- **Assets:** `npm run build:equipment` rebuilds the GLBs from the 1K glTF downloads in git-ignored `assets-src/polyhaven/`. Like the character build it's Windows-only, and its shared helpers are in `scripts/gltf-tools.mjs`.
- **Still procedural:** no free model fits the rest. The pedestal fan and tower humidifier are detailed code-built models in `ApplianceModels.tsx`:
  - the fan has a merged wire guard, cupped blades and an oscillating head;
  - the humidifier has a control panel, a clear tank showing the water level, and mist sprites;
  - the tower heater, dehumidifier and portable AC, plus LED fixtures (a "bar" light or a quantum board with a diode-grid texture), are code-built too;
  - fans face the middle of their tent or room via `faceYaw`, because items store no rotation. Boxy units snap to the nearest quarter turn (`quarterTurn`), swapping length and width so they keep their footprint.
- **Simple boxes:** interior doors.

**Room surfaces** (`surfaceTextures.ts`): walls, floor and ceiling use Poly Haven CC0 PBR textures from `public/textures/` (credits there; `npm run build:textures` rebuilds them from git-ignored `assets-src/polyhaven-tex/`, Windows-only).
- `roomSurfaces(room)` picks the set: basements, garages, workshops and similar (by name) get painted block walls on concrete; other indoor rooms get plaster over laminate; every indoor room gets a ceiling. Greenhouses get only a gravel floor; outdoor gardens stay plain.
- `makeSurfaceMaps(kind, w, h)` clones the cached textures per surface so each repeats at true real-world scale; `useSurfaceMaps` frees the clones on change or unmount.
- The ceiling faces down only, so the overview camera looks straight through it. It never takes clicks.

**Outdoor gardens** (`OutdoorModels.tsx`, `GardenSurroundings`): a lawn floor plus a rougher lawn reaching 40 ft past the wooden fence (`GardenFence`, with gaps at doors).
- **Ground:** soil patches under every crop, and a wood-chip path from the exterior door until it meets a bed or tent.
- **Scatter:** grass tufts and sprigs, dandelions, ferns along the fence and shrubs in its corners. Each kind is one `InstancedMesh` per model variant, seeded by the room id. Nothing goes on beds, the path, tents, gear or door thresholds.
- **Props:** planter boxes on the wall opposite the door, a sprinkler, a hose reel on a post by the door with a watering can, and a boulder and stump outside the fence.
- **Models:** Poly Haven CC0 GLBs in `public/models/outdoor/` (`npm run build:outdoor`; foliage alpha maps are folded into PNG colour maps and drawn alpha-tested). The shared builder is `scripts/gltf-build.mjs`.
- **Trees:** procedural (trunk plus lumpy icosphere crowns), because Poly Haven's trees are 100+ MB downloads.
- Everything is decoration: no clicks, no shadows. The layout re-plans only when crops, tents, gear or doors move (`layoutKey`), not every sim tick.

**Interaction rules:**
- Clicks after a camera drag are ignored (`e.delta`).
- Tents are clickable everywhere but defer to their own items under the pointer (`pointerHitsTentItem`), never to things behind the tent. From indoors, yard props behind the house walls take no clicks or hover (`behindHouseWall`).
- Ceiling-mounted gear is clickable only through a small hit box on top, so it never blocks the canopy.
- Hoses and ducts never take pointer events (`raycast={() => null}`).
- Walls facing the camera fade out (`FadingWall`).

**Labels:** world-anchored text (tent and door names, ✂ ready badges, action popups) goes through `ScreenLabels.tsx`: plain DOM in the app's React tree, projected to screen each frame.
- **Don't use drei `<Html>`.** It mounts a separate React root per label, and React 19 throws when they unmount with the canvas.
- `LabelProjector` nudges overlapping labels upward each frame so neighbouring badges stay readable.
- Crops with problems get an issue badge (red critical / amber warning) from `getCropIssues`. Their hover tooltip shows the full list.
- Tent labels can carry live `stats` (temp / RH / VPD coloured by `getVpdZone` / CO2). The game header's Tent Stats button toggles them, remembered in `localStorage` key `sprout_spore_show_tent_stats`.

**Player and camera:** the cultivator (`PlayerState`, in room feet) handles camera-relative WASD via `cameraYawRef`, tent collision and walk-through doorways. Left click is for interaction and selection only (no click-to-walk).
- **Exterior door:** a door linking an indoor room with a garden or greenhouse is that room's exterior door (`Doorway.isExterior`, drawn as the white outside door). Only rooms with no such link get a separate outside door (`OUTSIDE_DOOR_ID`). `resolveOutsideDestination` (`roomDoorways.ts`) sends it to the first garden (else greenhouse), and from there back to the indoor room last walked out of. The cultivator arrives at the destination's exterior door. With no garden, it opens Add Room on its own wall, so the new garden's door replaces it.

The camera is `FollowCamera` (`FollowCamera.tsx`, tuning in `FOLLOW_CAM`), an over-the-shoulder rig. `CameraRig` hosts it, plus middle-drag / wheel moving of the selected object.
- **Input:** drag with the left or right button to look; the wheel sets distance, Shift + wheel the aim height; R re-centres. Inputs set targets and the camera eases toward them. Following is deliberately soft (`followRate`), not locked.
- **Pan:** middle-drag (when nothing is selected; with a selection it moves the object) or Ctrl + drag slides the aim point, leashed to `panLeash` ft. It drifts back while the cultivator walks.
- **Focus (F):** orbits the hovered, else selected, item or tent (`CameraFocus`, built by `focusFor` in `GameScene`). It has its own zoom range (`focusDistMin`/`Max`), and while focused the wheel zooms even with a selection. F again, Esc, R or walking ends it and restores the earlier framing. `GameWorld` shows a "Viewing" pill via `onCameraFocusChange`.
- **Collision:** it stays inside the room and out of tent boxes. It pulls in at a bounded speed, eases back out, tilts up when there's no room behind, and lowers its aim when close so the feet stay in frame.
- **Smart heading:** when cramped and not being steered, it swings to the nearest clear heading. It never does this while the player walks with WASD, so the walk doesn't bend.
- **Overview:** zoomed past `roomClipMax`, it rises to an overview that may leave the room.
- **Fading:** `OcclusionFader` fades item groups (`ITEM_USER_DATA`) and tent shells (`TENT_USER_DATA`) that block rays to the cultivator, or to the focused object while focused. It swaps in transparent material copies and restores the originals afterwards.

**People** (`QuaterniusCharacter.tsx`): the player and NPCs are rigged, animated Quaternius CC0 models from `public/models/characters/` (credits there).
- **Assets:** `npm run build:characters` rebuilds the three GLBs from the raw packs in the git-ignored `assets-src/quaternius/x/`. It's Windows-only (it resizes textures with PowerShell), and you rarely need it: the built GLBs are committed.
- **One skeleton:** both bodies, the hairstyles and the animation clips share one 65-bone rig, so clips play without retargeting. The pelvis track is scaled per body (`clipsForBody`).
- **Clothes are a shader, not meshes:** `makeClothMaterial` paints shirt, trousers and shoes by bind-pose height and arm distance, and pushes them out slightly along the normal. Skin colour is a tint relative to the texture's average.
- **Looks:** `lookForId` derives body, skin, hair colour and style from the person's id. Role colours come from `ROLE_METADATA`.
- **Animation:** `clipForNpc` maps an NPC's `currentAction` text to a clip. NPCs off shift or on a break (`dutyStatus`) aren't drawn.
- **NPC movement** (`NpcAgent.tsx`): visual only, the saved position (and so which air they breathe into) never changes. A new task (`currentActionTargetId`) makes them walk (A* on a 0.5 ft grid round tents and floor items) to a spot beside the target (outside the tent wall nearest it, for crops in another tent) and play the job's clip for at least 4 s. With no task they do inspection rounds over the crops (equipment for equipment-only jobs), and residents or paused workers stay at their spot. A canvas-sprite bubble over the head says what they're doing. `npcFacingYaw` gives the starting heading. The player idles when `walkFrame` stops advancing, otherwise walks; holding Shift (`PlayerState.running`) jogs at a higher speed.
- **Relaxed pose:** the pack's idle has fists and raised arms, so after `mixer.update` `applyRelax` opens the fingers toward bind pose and lowers the clavicles, upper arms and thighs, weighted by the idle/walk/jog clips' effective weights (`RELAX`).
- **Gear:** hats and belts attach through `useBoneAnchor` (feet, character-aligned, following the bone). Held tools follow the right hand's position but stay upright.
- **Self-hosted & cached:** GLBs and textures live under `public/models/` and `public/textures/` (loaded via `BASE_URL`, never external URLs) and are cached locally by `public/sw.js` (`ss-assets-v1`). The old procedural `Figure` fallback has been removed; `QuaterniusCharacter` renders `null` while loading or on error.

`PlantSprites.ts` 2D drawings remain only for `PlantVisualizerModal`.

**Lighting and shadows** (`SceneFx.tsx`, wired in `SceneLighting`):
- **Only real sources light an indoor room** (`SceneLighting`): room light props, grow lights, windows and open outside doors. `indoorLight` (lamp output over floor area) scales every fill indoors: hemisphere, ambient, environment and `KeyLight`. Never add a constant indoor fill beyond the faint floor that keeps a dark room navigable.
- **Lamps ignore walls** (point and spot lights here cast no shadows), so an indoor room lights only the props on the viewer's side (`isPropInsideRoom`). Outside light enters through `OpeningLight`: one per window prop on an outside wall, and per exterior door while it is open.
- `SceneEnvironment` is image-based lighting from a procedural drei `<Environment>` (Lightformers, rendered locally, no HDRI download). It re-bakes only when the daylight level changes.
- `KeyLight` (directional) and one `GrowLightSpot` per grow light (max 4) cast shadows. The Canvas uses `shadows="percentage"`: three r186 removed PCFSoftShadowMap.
- `ShadowManager` renders shadow maps on demand (`autoUpdate = false`). Every 100 ms it scans the scene to flag casters under an `isItem` or `castsShadow` (`CASTS_SHADOW_USER_DATA`) ancestor, and each frame it checks those cached casters' matrices so moving characters get smooth shadows while idle scenes stay free. Wrap new non-item models in a `CASTS_SHADOW_USER_DATA` group if they should cast.
- `ContactShadowDecal` is one baked canvas texture on the floor (soft blobs under floor items and tents, wall-base darkening). It re-bakes when the layout changes.

**Room fixtures are items:** ceiling lights, work lights, breaker panels and windows are `PropItem`s (`PROP_CATALOG` in `utils/outdoorProps.ts`, models in `IndoorFixtureModels.tsx`). `GameWorld` seeds them once per indoor room (`generateDefaultIndoorFixtures`, flag `indoorFixturesInitialized`), so deleted ones stay gone. Don't hard-draw decor in `RoomModel`; add a prop type. `mountStyle: 'ceiling'` props snap under the ceiling (`snapPropToCeiling`), `'wall'` props to a wall; neither blocks placing or NPC paths. Room lights are on or off, never dusk-to-dawn.

**Build mode** (`GameWorld.tsx`, key 6; Escape leaves it):
- Doors need a wall: a click within `DOOR_WALL_SNAP_FT` of a room or greenhouse perimeter wall, or on an interior wall. Outdoor gardens take none.
- Stairs only go in indoor rooms. Placing one builds the floor it leads to (`connectStairs` in `houseGenerator.ts`): one open floor with the same footprint as the room the stairs are in, outside walls only, plus a linked return stair at the same spot. It reuses a floor already joined by stairs or with a matching footprint, never another building on that level. Stairs with no floor yet (older saves, dashboard) build it on first use. Removing stairs removes both ends and keeps the floor. Floors off the ground skip yard prop seeding.
- A tent or item added from the 3D view isn't created until a spot is clicked: `App` holds it as `pendingPlacement`, and `MousePlacer` (`GameScene.tsx`) draws a ghost under the pointer, red where `getTentPlacementIssue` / `getItemPlacementIssue` (`spatial.ts`) find something in the way. Items stay in the tent or room chosen in the dialog and keep their usual height (lights hang). Q turns a tent, Esc or right-click cancels, and Auto-place falls back to `placeItemInFreeSpace`. Q also turns shelves, trays and beds. Plants (they go into a container) and attached heat mats (`canPlaceByHand`) skip this, and the dashboard still auto-places.
- With the build tool, clicking a tray, bed or empty pot opens the plant form for it. Clicks and hover pass through a wire shelf to what stands on it.
- Wire shelves: placing and middle-dragging go through `resolveAim` (`shelfPlacement.ts`), which puts things on the shelf the pointer ray meets, else the floor. F (or the banner button) while placing skips the shelves: straight to the floor or tent bottom. With something on a shelf selected, the wheel steps between levels it fits and the floor under a raised unit (Shift + wheel is the free height).
- The house exterior (`HouseShellExterior`) is only a perimeter foundation band and a fading roof around the room's own walls: no separate siding and no slab over the floor.
- Held movement keys live in `keysPressedRef` (the key effect re-runs every sim tick). The step function (`moveStepRef`) runs from `PlayerAvatar`'s frame callback, once per rendered frame, scaled by real elapsed time: walk ~4.3 ft/s, Shift run ~13 ft/s.

**Character performance:** skinned meshes never raycast (`m.raycast = () => {}` in `QuaterniusCharacter`): three re-skins every vertex on the CPU per ray, and the occlusion scan plus hover made that a ~100 ms stall every few frames. An invisible box is the click / occlusion target. Each frame the character lifts so its lowest sole vertex rests on the floor (foot grounding).
