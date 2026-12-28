# Simulation model notes (src/utils)

Loaded when working in `src/utils/`. The root `CLAUDE.md` covers the state tree, persistence and sync.

**physics.ts** holds the core model:
- SVP/VPD math.
- Room climate (indoor vs `outdoor_garden` vs `greenhouse`) and per-tent climate.
- `arbitrateEnclosureEquipment`: the central controller. It resolves conflicting equipment by `controllerPriority` and produces `activeInterlocks`.
  - Controls have dead bands keyed off the unit's previous `effectiveSetting`, so a 1-minute tick in a small tent doesn't flick them on and off: exhaust triggers (`exhaustFanDemand`: keeps running to 1°F / 3% RH / 75 ppm under the trigger), the CO2 solenoid (`co2SolenoidCallsForGas`: opens 50 ppm below target, closes at target), dehumidifiers (`dehumidistatCallsForDrying`).
  - Under `balanced_auto`, a fan venting heat or humidity pauses the CO2 solenoid (no gas pumped straight out the exhaust); `co2_enrichment` keeps the gas and suspends the fan below 84°F.
- Per-crop growth.

Plant stage requirements, durations, stage transitions and cultivar profiles (hops, peppers) live in `plantLifecycle.ts`. Plant height and canopy are not incremented directly. Each tick eases them toward `getPlantTargetSize`, which interpolates the per-species `STAGE_END_SIZES` by `stageProgress` and scales by `getContainerSizeFactor` (pot volume). They never shrink. Tune sizes in that table.

**Indoor room heat balance** (`roomThermal.ts`): there is no hidden HVAC. A room's temperature is a BTU balance integrated in substeps of at most 5 minutes.
- **Losses** go through the envelope by `foundationType`:
  - to the outdoors, including ACH air leakage;
  - to the ground at 55°F;
  - to the rest of the house at the room's visible `adjacentSpaceTempF`.
- **Gains** come from every item in the room and its tents (`getItemHeatWatts`): electrical watts, plus a dehumidifier's condensation heat, minus a humidifier's evaporative cooling.
- **Thermostat equipment** only counts when placed in the room:
  - heaters;
  - `portable_ac`: BTU rating, dries the air, vents its own heat outside;
  - `hvac_register`: the house central system's supply at a CFM, 55°F cool / 110°F heat, with a mode and set-point.

Moisture is tracked as absolute humidity, so RH moves with temperature.

**Tent temperature** (tent loop in `physics.ts`) is its own heat balance, solved exactly each step.
- **Gains:** `getItemHeatWatts` of everything inside the tent: lights, heaters, a dehumidifier's condensation heat, minus a humidifier's evaporative cooling.
- **Losses** to the room:
  - the shell (walls, roof, floor) at the tent's U-value;
  - exchanged air at `1.08 × CFM`, where CFM is the fan's rated CFM × output × 0.7 for filter/duct losses, plus passive leakage.
- **Construction:** the U-value and leakage come from `getTentEnvelope` (`tentEnvelope.ts`), which reads `mylarRating` and the brand:
  - reflective liner vs bare fabric;
  - a small denier effect;
  - seal quality: premium brands or 2000D leak 1.5 ACH, budget 210D leaks 4.5 ACH;
  - insulated thermal tents at U 0.4.

  The dashboard tent panel lets you change the fabric.
- **Equilibrium:** the tent settles at room + gains / losses, with a time constant of a few minutes. For example, 375 W in an 8×4 tent gives about +5°F.
- **Not the same exchange as moisture/CO2:** those still use the older `airExchangeFraction`.

Tent exhaust carries its vapour and CO2 into the room. Mushrooms respire CO2 by mass (`getMushroomCo2Lph`), and the tent settles at a level above the room set by production over airflow.

Room temperature, RH and CO2 are stored unrounded, because per-minute changes are tiny; displays round RH with `toFixed(1)`. `migrateRoomClimateControl` converts the old `hvacMode` into a visible register once. A/Cs and registers are room-only; the Add form enforces it.

**Spatial model** (`spatial.ts`):
- **Positions** are in feet (`Position3D`), relative to the parent room or tent. For items, `(x, y)` is the footprint center and `z` the base elevation. Tents use their back-left corner.
- **Dimensions:** every item has `dimensions` (L x W x H ft). Plants and mushrooms also carry `containerDimensions` (pot / bed / monotub), and their `dimensions` is derived from it:
  - plants: pot plus `heightInches` / `canopyWidthInches`;
  - mushrooms: container plus the stage's fruit height.
- **Don't hand-set crop `dimensions`.** `syncItemGeometry` recomputes it in the crop tick, in the `App` add/update handlers, and in the `loadSimulation` migration.
- **Placement:**
  - Use `getDefaultSpatialPosition` / `clampItemPosition` rather than raw math, so things stay inside walls.
  - `App.handleAddItem` runs every new item through `placeItemInFreeSpace`. That moves it to the nearest spot that doesn't overlap existing items (or tents, on a room floor), keeping its elevation. If the container is full, it takes the least-overlapping spot.

**Equipment connections** (`equipmentLinks.ts`):
- **Hoses:** a humidifier or CO2 controller in `room.items` can feed a tent through a hose or tubing (`ductedToTentId`). Physics then arbitrates it with that tent's equipment while it follows room air.
- **Heat mats** carry `attachedToId`, which is one of:
  - their tent's id: under the floor tray, warming every pot or container in the tent at reduced strength;
  - an item in the same container: under a plant pot or mushroom container, warming its root zone or substrate;
  - a seed tray: warming every cell in it at full strength. Sown plants can't take a mat of their own. A loose or tent-floor mat counts as the trays' floor mat (those near the floor most);
  - a humidifier it is wrapped around: heating its reservoir by water volume and mat wattage.

  Attached mats have no position of their own (`getAttachedPosition`).
- **Reservoirs and buckets:**
  - Humidifier water always follows the surrounding air plus any wrapped mat. There is no built-in reservoir heater or chiller.
  - Humidifiers hold `reservoirLevelL`; dehumidifiers hold a collection bucket (`bucketLevelL`).
  - Their capacities (`reservoirCapacityL`, `bucketCapacityL`) are explicit properties and never exceed what fits in the unit's body (`getMaxReservoirLiters` / `getMaxBucketCapacityL`).
- **Water use and collection** follow a moisture balance, not run time:
  - In a tent: humidifiers supply the vapour the air gained plus what the air exchange carried through (`absoluteHumidityGm3`); dehumidifiers collect what they condensed (see below). Both are split across running units by `shareEnclosureWater`.
  - On a room floor: each unit moves real grams of vapour and stops at its target.
- **Rated output is only a ceiling:**
  - humidifiers: about 0.011 L/h per watt;
  - dehumidifiers: their pints/day rating (DOE 2019, 65°F / 60% RH), derated for cooler or drier air (about 1.8 L/kWh from wattage when the name has no rating).
  - In a tent, a dehumidifier condenses out at most that capacity each tick, after the tent's air exchange; a unit too small for the load can't hold target. A dead band (`dehumidistatCallsForDrying`: on above target + 1.5%, off 2% below) keeps it running at part duty instead of cycling every minute.

  Tent exhaust carries its vapour into the room, and that is what a room dehumidifier ends up collecting.
- **Empty or full:** an empty tank or full bucket stops the unit with a journal alert until it is refilled or emptied (inspector or the in-game Water Can), unless `drainHoseConnected`.
- **Per-tick status:** every unit's live `waterFlowLph`, `effectiveSetting` and `interlockStatus` are written each tick, room units included. Room RH is stored unrounded so per-minute vapour flows aren't rounded away.
- **Sim clock:** at 1x speed, one sim minute passes per real second (60x real time).
- **Cleanup:** `migrateEquipmentLinks` removes dangling links. It runs on load and after deleting tents or items.
- **Fans:** inline fan duct sizes and their CFM / watts / dimensions live in `equipmentCatalog.ts`. Tent air exchange scales with fan CFM against tent volume.
- **Exhaust destination:** exhaust fans carry `exhaustTo` (`room` by default, or `outdoors`).
  - An outdoor duct sends that fan's share of tent air (heat, vapour, CO2) out of the building instead of into the room.
  - The room draws the same CFM back in from outdoors as make-up air (`getOutdoorVentedCfm` / `getOutdoorFanShare`, `extraOutdoorUa` in `stepRoomTemperature`).
- **Activity:** `getEquipmentActivity` (`equipmentStatus.ts`) classifies any unit as running / idle / blocked / off from its live tick state.
- **Slow temperatures:** `reservoirTempF`, `rootTempF` and `substrateTempF` are stored unrounded, because per-tick changes are smaller than 0.1°.

**Crop issues** (`cropIssues.ts`): `getCropIssues` judges plants with the same `evaluatePlantStageSuitability` the inspector shows.
- The air a plant is in comes from `getPlantAir` (`planters.ts`: a tray's dome, mats and shade, else the tent or room). The tick, the inspector and the badges all use it; never judge a plant by the enclosure's climate directly.
- Light level is judged only while the lights are on.
- The photoperiod comes from the container's grow-light schedule (`getPhotoperiodHours`).
- `issueBadgeText` gives the short badge text.

**Outdoor weather** (`weatherService.ts`):
- Looks up the ZIP via `api.zippopotam.us` and gets hourly data from Open-Meteo.
- Caches both in `localStorage` (`sprout_spore_weather_cache_v3_*`, `sprout_spore_geo_v3_*`) and holds them in `weatherPackageRef`, so ticks never hit the network.
- Falls back to regional climatology normals when offline.

**Catalogs:** tent models are in `tentCatalog.ts`; equipment and crop presets are mostly inline in `AddItemModal.tsx` / `AddRoomModal.tsx`.

**Growth breakdown** (`evaluatePlantStageSuitability`): every condition goes through `flag` (a problem) or `adjust` (a bonus or expected tweak) with its multiplier. The rate is their product. `factors` comes back worst first, and `limitingFactor` is the worst problem, not the first one checked. Add new conditions through those helpers, never with a bare `scoreMultiplier *=`.

**Transpiration and moisture buffering:** `getEnclosureTranspirationLph` (plants, from the container's last climate) adds vapour to tent or room air and cools it by `LATENT_WATTS_PER_LITRE_HOUR`. Indoor rooms convert grams of vapour to RH against `roomVolM3 × ROOM_MOISTURE_BUFFER` (10: walls and furnishings; measured effective moisture capacitance of homes is 10-20x the air's), and that includes infiltration and register exchange. Tents don't buffer.

**People (NPCs)** (`npcWorker.ts`, `npcSchedule.ts`):
- Metabolic output per activity is `PERSON_ACTIVITY_SPECS` (Persily CO₂, ASHRAE heat/moisture). Only the sensible part of body heat warms the air (`getItemHeatWatts`); the latent part is the moisture added as vapour. In a tent, breath CO₂ settles at output over the real airflow (`exchangeCfm`).
- A role only sets starting jobs (`ROLE_DEFAULT_JOBS`); `getNpcJobs` applies the per-person switches.
- Shifts and breaks (`getNpcSchedule`, default 08:00–16:00 daily with three breaks; residents always on site). Away means out of the grow space: no work, and physics scales each person's CO₂, heat and moisture by `getNpcPresenceFraction` over the step, so time skips stay right. The NPC tick stores `dutyStatus` for the 3D view and floorplan.

**Energy** (`energy.ts`): `stepRoomEnergy` runs at the end of each tick on the post-tick items and fills `room.energy` (today, yesterday, total, by category). Wall draw comes from `getItemElectricWatts`, which is separate from `getItemHeatWatts`: a chiller's heat isn't its electricity, and registers are metered at 0. Cost uses `state.electricityRatePerKWh`.

**Light on plants** (`plantLight.ts`): plants in a tent get only that tent's grow lights (from watts over floor area). Plants on a room or garden floor each get their own reading from `createRoomPlantLight(room, simTime)`: sun outdoors, plus every grow light and lamp prop with a clear straight line to the canopy. Tents, interior walls (doors count as shut) and a house's outside walls block it; window daylight isn't counted. It also gives each plant's photoperiod (hours above `PLANT_DAY_PPFD`), so lamps at ceiling height don't break the night but lowered ones do. Use it, not `room.climate.lightPPFD` (a floor average for display), for anything about a room plant's light.

**Wire shelves** (`shelves.ts`, `shelfPlacement.ts`): one `storage_shelf` equipment type covers racks in a room and shelves inside a tent. Keep it simple: footprint, post height (`dimensions.height`), `shelfHeightsIn`, `shelfCasters` (off by default; on lifts the bottom shelf to 6", off lets it sit at 1"). All edits go through `editShelf`, which respaces shelves; `getShelfChangeIssue` says why one can't be made. No brand names in shelf or gear options.
- `migrateShelf` (in `syncItemGeometry`) converts older saves' `grow_rack` and wheeled `storage_shelf` units.
- A shelf on the floor blocks nothing: things standing where one is placed are lifted onto it (`settleOnFloorShelves`).
- Nothing links to a shelf: an item or tent is on one when its base is at a shelf surface inside the footprint (`getShelfUnder`, `getShelfContents`). Grow lights hang under the shelf above.
- Every handler that edits or removes an item runs `carryShelfContents(prevRoom, nextRoom)`, before `syncRoomRacks`, so contents follow the unit or go to the floor.
- Overlap checks see a unit as thin plates (`getSolidSpans`), so things fit between shelves; auto-placing on a room floor still avoids its whole box (in a tent only the plates).
- The bottom of a tent must always be usable, whatever shelves are in it: `findFloorSpot` finds a place there, on a floor-level shelf or under a raised one.

**Containers** (`planters.ts`, `planting.ts`): plants grow only in containers, which are equipment items.
- `seed_tray` (`trayInsert`, `dome`, `mistedAt`) and `raised_bed` (one spot per sq ft; `containerType` `in_ground_earth` makes it a dug plot) hold many plants. Each is a `PlantItem` with `rackSlot: { rackId, cell }`; `syncRackedPlants` derives its position, container and root volume (a bed's soil is shared by its plants).
- `plant_pot` is an empty pot or bucket. Planting replaces it with a `PlantItem` of the same id and place, so mats and feed lines stay; `getEmptyPot` is the way back (harvest, "keep the pot").
- What a plant is grown in and how (`systemType`, nutrients) follows from the container and its `growingMedium` (`startInContainer`). Don't ask for it in the plant form.
- `placePlanters` arranges several on a shelf or floor. `getTrayMicroclimate` gives a tray's own air (dome, mats, shade from trays above).
- `trayMigration.ts` splits trays that older saves kept inside a shelf (`rackTiers`) into items. It must run before `migrateEquipmentLinks`.
- `clearHarvestedPlants` runs at the end of each tick: a worker's harvest frees the pot or cell.

**Lamps use power:** `getLampWatts` (catalog `lightWatts` × brightness) feeds the room's energy meter as lighting, yard lamps included, and heats the room when the lamp is inside it.

**Randomness:** anything in the tick that can change the simulation uses `tickRandom(simTime, id, purpose)` or `createRng(hashString(id))` from `rng.ts`, never `Math.random`, so `npm run sim` stays reproducible.

**Checking a physics change:** run `npm run sim` (see `scripts/sim-check.mts`) instead of writing a throwaway script.

**Houses from the World Map** (`overpassBuildings.ts`, `houseGenerator.ts`): a picked OSM building sets the house footprint. A near-rectangular outline uses its oriented box; an L/T/U shape or garage wing uses its main body (largest inscribed rectangle) when that holds 75%+ of the floor, else the box scaled to the real floor area. `generateHouseForLocation` makes one open room the size of that footprint: no interior walls or doors. In 3D the house siding hugs the room being shown (`computeShellBounds`), never the full footprint around a smaller room.
