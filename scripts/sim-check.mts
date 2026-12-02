// Headless physics check: runs the default simulation state through simulateEnvironmentTick
// and prints room / tent climate and what each piece of equipment is doing.
// Usage: npm run sim -- [hours=12] [outdoorTempF=60] [outdoorRh=50] [--npc=room|tent] [--activity=resting|normal|active|exercising]
//   --npc adds one worker (Caretaker, auto-work off) to the first room or its first tent, to check occupant CO2 / heat / moisture.
(globalThis as any).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };

const { createDefaultSimulationState } = await import('../src/utils/storage.ts');
const { simulateEnvironmentTick } = await import('../src/utils/physics.ts');
const { getEquipmentActivity } = await import('../src/utils/equipmentStatus.ts');
const { PERSON_ACTIVITY_SPECS } = await import('../src/utils/npcWorker.ts');

const args = process.argv.slice(2);
const flag = (name: string) => args.find(a => a.startsWith(`--${name}=`))?.split('=')[1];
const [hours = 12, outdoorTempF = 60, outdoorRh = 50] = args.filter(a => !a.startsWith('--')).map(Number);
const state = createDefaultSimulationState();
const outside = { ...state.outside, tempF: outdoorTempF, tempC: ((outdoorTempF - 32) * 5) / 9, rh: outdoorRh };

const fmt = (c: { tempF: number; rh: number; co2Ppm?: number }) =>
  `${c.tempF.toFixed(1)}°F  ${c.rh.toFixed(1)}% RH  ${Math.round(c.co2Ppm ?? 0)} ppm`;

let rooms = structuredClone(state.rooms ?? [state.room]);
const npcWhere = flag('npc');
if (npcWhere) {
  const activity = (flag('activity') || 'normal') as keyof typeof PERSON_ACTIVITY_SPECS;
  const spec = PERSON_ACTIVITY_SPECS[activity];
  const person = {
    id: 'sim-npc', name: 'Sim NPC', category: 'person', role: 'caretaker', activity,
    co2RateLitersPerHour: spec.co2, heatOutputWatts: spec.watts, moistureLitersPerDay: spec.moisture,
    dimensions: { length: 1.5, width: 1, height: 5.6 }, position: { x: 1, y: 1, z: 0 },
    workerSettings: { autoWork: false },
  };
  const tent = rooms[0].tents[0];
  if (npcWhere === 'tent' && tent) tent.items.push(person as any);
  else rooms[0].items.push(person as any);
  console.log(`NPC (${activity}: ${spec.co2} L/h CO2, ${spec.watts} W, ${spec.moisture} L/day) in ${npcWhere === 'tent' && tent ? tent.name : rooms[0].name}`);
}
let simTime = state.simTime;
const events: string[] = [];
for (let m = 0; m < hours * 60; m++) {
  simTime += 60_000;
  rooms = rooms.map(room => {
    const result = simulateEnvironmentTick(room, outside, simTime, 1);
    for (const e of result.events) events.push(`${new Date(simTime).toLocaleString()}  ${e.title}: ${e.message}`);
    return result.room;
  });
}

const hour = new Date(simTime).getHours();
console.log(`After ${hours} h, outdoors ${outdoorTempF}°F / ${outdoorRh}% RH (ends ${new Date(simTime).toLocaleString()})`);
for (const room of rooms) {
  console.log(`\n${room.name}: ${fmt(room.climate)}`);
  if (room.energy) {
    const e = room.energy;
    const parts = Object.entries(e.byCategoryKWh).map(([k, v]) => `${k} ${(v ?? 0).toFixed(2)}`).join(', ');
    console.log(`  energy: ${Math.round(e.currentWatts)} W now, ${e.todayKWh.toFixed(2)} kWh today, ${e.yesterdayKWh.toFixed(2)} yesterday, ${e.totalKWh.toFixed(2)} total (${parts})`);
  }
  const show = (items: typeof room.items, indent: string) => {
    for (const item of items) {
      const a = getEquipmentActivity(item, hour);
      if (a) console.log(`${indent}${a.activity.padEnd(7)} ${item.name} — ${a.label}`);
    }
  };
  show(room.items, '  ');
  for (const tent of room.tents) {
    console.log(`  [${tent.name}] ${fmt(tent.climate)}`);
    show(tent.items, '    ');
  }
}
if (events.length) console.log(`\nEvents (${events.length}, last 10):\n${events.slice(-10).join('\n')}`);
