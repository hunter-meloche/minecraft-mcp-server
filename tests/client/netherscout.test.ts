import fs from 'node:fs';
import path from 'node:path';
import test from 'ava';
import type { GoalContext } from '../../src/client/brain/goals.js';
import type { Pos, WorldMemory } from '../../src/client/brain/memory.js';
import {
  CORRIDOR, LEG_LEAST, SCOUT_AGAIN_MS, SCOUT_BEHIND, SCOUT_DIG_TRIP, SCOUT_FACE_AGAIN_MS, SCOUT_REACH, WAY_EVERY, aheadBox, bearingOf, faceOf, frameOf, furthest, hutFault,
  bareWalls, hutFromGround, hutWalls, lakesBy, offLine, openFace, outAlong, scoutBearing, closedWhy, scoutGround, scoutMouth, scoutOpen, scoutReady, scoutRun, scoutStepFault, scoutStepOf,
  scoutSteps, scoutTunnelCells, scoutTunnelOpen, scoutTunnelsFor, stepToken, tunnelChoices, waypoints, type ScoutStep
} from '../../src/client/brain/netherscout.js';
import { fortressReady, fortressWay } from '../../src/client/brain/netherfortress.js';
import { HUT_GAP } from '../../src/client/brain/netherquartz.js';
import { DEBRIS } from '../../src/client/brain/netherdebris.js';
import { clock as clockOf } from '../../src/client/brain/idlelog.js';
import { BARTER_WAITS, KNOCK_GAP, LAVA_GAP, overDrop } from '../../src/client/brain/netherbarter.js';
import { FROM_BUILDS, SETUP_WAITS, boxGap, boxOf, feetCell, footing, hutOf, walkFrom, zoneBox, type Box, type Grid, type NetherZone } from '../../src/client/brain/nethersetup.js';
import {
  BEARINGS, NETHER, OVERWORLD, SITES, WAYPOINTS, netherLine, netherOf, noteSites, peekNether, portalCells, type Bearing, type PortalShape, type ScoutLeg, type SetupSpot
} from '../../src/client/brain/nether.js';
import { LADDER, NETHER_KIT_MS, NETHER_WORK } from '../../src/client/brain/worktasks.js';
import { workGoals } from '../../src/client/brain/work.js';
import { T0, liveWorld, lookAt } from '../helpers/homestead.js';
import { KIT, ROOM_ZONE, game, gridOf, k, netherGround, setupWorld, type Mob } from '../helpers/netherworld.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
SETUP_WAITS.pollMs = 0;
SETUP_WAITS.loadMs = 0;
BARTER_WAITS.pollMs = 0;

/** Its own Nether-side portal where the setup trip builds it in the test Nether (dug into the cliff west of x -77, along z, its door east at z 267). */
const OWN: PortalShape = { x: -79, y: 70, z: 266, axis: 'z', width: 2, height: 3 };
const OWN_BOX = boxOf(portalCells(OWN));
const ORES = '-547,63,2180';
const at = (x: number, y: number, z: number): Pos => ({ x, y, z });
const cellBox = (p: Pos): Box => ({ x1: p.x, y1: p.y, z1: p.z, x2: p.x, y2: p.y, z2: p.z });

/** The nether rung's goal on the real ladder, its clock at `now`. */
const rung = (now = T0) => workGoals(() => undefined, LADDER, () => now).find(g => g.name === 'work: nether')!;

type Game = ReturnType<typeof game>;
type Blocks = [Pos, string][];

/**
 * The setup trip run through (its hut built, its portal lit, linked), then stage 2 as four clean trips open it, on
 * game day 7, the quartz at its target and no gold over the barter's reserve (so the rung's turn is the scouting's);
 * and a game of the world as it left it, two hours on, with `blocks` put in the Nether and `opts`.
 */
async function afterSetup(blocks: Blocks = [], opts: Parameters<typeof game>[1] = {}) {
  const w = setupWorld();
  const first = game(w);
  await rung().run(first.ctx);
  Object.assign(netherOf(w), { stage: 2, stageTrips: 4, cleanTrips: 4 });
  w.idle = { today: { day: 7 } as never, days: [] };
  w.chestItems![ORES].quartz = 64;
  const later = T0 + 2 * HOUR;
  const changed = [...first.changed, ...blocks.map(([p, to]) => ({ dim: NETHER as typeof NETHER, at: p, to, how: 'test' }))];
  const f = game(w, { items: first.inv, after: { changed, lit: first.lit }, now: later, ...opts });
  return { w, first, later, f };
}

/** Legs walked an hour ago along `bearings` (the next is then the first of the others). */
const walkedLegs = (w: WorldMemory, bearings: Bearing[], when: number) => {
  netherOf(w).legs = bearings.map((bearing, i) => ({ bearing, at: when - HOUR + i, reach: SCOUT_REACH, end: "the leg's 96 walked", way: [] }));
};

const netherWalks = (f: Game) => f.walks.filter(x => x.dim === NETHER);
/** The trip's own changes down there (the setup's hut excepted). */
const changedHere = (f: Game, first: Game) => f.changed.filter(c => c.dim === NETHER && !first.changed.some(o => k(o.at) === k(c.at)));

/**
 * Two lava lakes in the floor by the way north (12 and 9 cells), a natural fortress well off to the east of it (its 16
 * clear of the way), and a crimson forest from z 220 on north.
 */
const LAKES: Blocks = [];
for (let x = -72; x <= -70; x++) for (let z = 230; z <= 233; z++) LAKES.push([at(x, 69, z), 'lava']);
for (let x = -70; x <= -68; x++) for (let z = 190; z <= 192; z++) LAKES.push([at(x, 69, z), 'lava']);
const FORT: NetherZone = { x1: -50, y1: 66, z1: 200, x2: -36, y2: 80, z2: 215, markers: 60, surface: true, sample: 'nether_bricks', natural: 'fortress' };
const CRIMSON = (p: Pos) => (p.z < 220 ? 'minecraft:crimson_forest' : 'minecraft:nether_wastes');

/** Every walk down there careful, within the leg's corridor along its bearing, 16 from every zone, no lava within 2. */
function walkedKindly(t: { true: (v: boolean, m?: string) => void }, f: Game, bearing: Bearing, zones: NetherZone[]) {
  const fr = frameOf(OWN_BOX, bearing);
  for (const x of netherWalks(f)) {
    t.true(x.careful, k(x.to));
    t.true(offLine(fr, x.to) <= CORRIDOR && outAlong(fr, x.to) <= SCOUT_REACH && outAlong(fr, x.to) >= -SCOUT_BEHIND, `${k(x.to)} off the leg`);
    for (const z of zones) t.true(boxGap(zoneBox(z), cellBox(x.to)) >= FROM_BUILDS, `${k(x.to)} by a zone`);
    for (let dx = -LAVA_GAP; dx <= LAVA_GAP; dx++) for (let dz = -LAVA_GAP; dz <= LAVA_GAP; dz++) for (let dy = -1; dy <= 1; dy++) {
      t.true(!/^lava/.test(f.get(NETHER, { x: x.to.x + dx, y: x.to.y + dy, z: x.to.z + dz })), `${k(x.to)} by lava`);
    }
  }
}

// ------------------------------------------------------------------------------------------------ a leg end to end

test.serial('a scouting leg: through to its own hut, out on foot along the bearing least known (the north, none walked yet) to 96, what it passed kept as sites with the leg, the way it took as waypoints, back the same way and through its own portal; said as `nether: scouted 96 to the north: ...`; a clean trip', async (t) => {
  const zones = [ROOM_ZONE, FORT];
  const { w, first, later, f } = await afterSetup(LAKES, { zones, biome: CRIMSON });
  t.is(rung(later).wants(lookAt(f.inv, 1000, { now: later }), w), 'scout: in the nether');
  const text = await rung(later).run(f.ctx);
  t.is(text, "[scout] scouted 96 to the north: a fortress at nether (-43, 73, 207) (natural), 2 lava lakes, a crimson forest from 49 out; the leg's 96 walked; back at overworld (-562, 65, 2191); back home");
  t.deepEqual(f.said.filter(l => /^(nether|scout): /.test(l)), [
    'nether: through the portal at overworld (-562, 63, 2191) -> nether (-79, 70, 267)',
    'scout: a leg to the north from its portal at nether (-79, 70, 266): never scouted, no site known that way',
    'nether: scouted 96 to the north: a fortress at nether (-43, 73, 207) (natural), 2 lava lakes, a crimson forest from 49 out'
  ]);
  // nothing dug or placed down there; every walk careful, along the north's corridor, 16 from the zones, 2 from lava
  t.deepEqual(changedHere(f, first), []);
  walkedKindly(t, f, 'north', zones);
  // the leg kept: the way it took, from its hut's front room on, a waypoint every 8 cells walked, the last at 96 out
  const n = peekNether(w);
  t.is(n.legs?.length, 1);
  const leg = n.legs![0];
  t.like(leg, { bearing: 'north', at: later, reach: 96, end: "the leg's 96 walked" });
  t.deepEqual(leg.way[0], at(-77, 70, 267));
  t.deepEqual(leg.way[leg.way.length - 1], at(-76, 70, 171));
  t.true(leg.way.length <= WAYPOINTS);
  for (let i = 1; i < leg.way.length; i++) {
    const a = leg.way[i - 1], b = leg.way[i];
    t.true(Math.abs(a.x - b.x) + Math.abs(a.z - b.z) <= WAY_EVERY, `${k(a)} -> ${k(b)}`);
  }
  // the sites, each with the leg that found it (the pool behind its hut is the look's, inside its 24)
  t.deepEqual(n.sites.map(s => `${s.kind} ${k(s)} ${s.leg}`), [
    'fortress -43,73,207 north', 'lava -72,69,230 north', 'lava -70,69,190 north', 'crimson_forest -76,70,218 north'
  ]);
  // back the way it came: from the furthest, south along the cells it walked out (x -76, then its hut's door), to its
  // hut's front room
  const walks = netherWalks(f).map(x => x.to);
  const turn = walks.findIndex(p => k(p) === k(at(-76, 70, 171)));
  t.true(turn > 0);
  const back = walks.slice(turn + 1);
  t.deepEqual(back.at(-1), at(-77, 70, 267));
  for (let i = 1; i < back.length; i++) t.true(back[i].z > back[i - 1].z && back[i].x >= -77 && back[i].x <= -75, `${k(back[i - 1])} -> ${k(back[i])}`);
  // a clean trip: the leg was its work
  t.like(peekNether(w), { stageTrips: 5, lastTrip: { end: 'clean' } });
  t.is(f.state.dim, OVERWORLD);
  t.is(w.work?.last?.gain, 1);
  t.regex(netherLine(w, later), /; 4 site\(s\) known; 1\/8 bearings scouted; last trip/);
});

test.serial('the leg keeps 16 from anyone\'s build on the way: the east goes round the south of the community\'s room by its 16 and on to 96', async (t) => {
  const { w, later, f } = await afterSetup();
  walkedLegs(w, ['north', 'north-east'], later);
  const text = await rung(later).run(f.ctx);
  t.is(text, "[scout] scouted 96 to the east: nothing of note; the leg's 96 walked; back at overworld (-562, 65, 2191); back home");
  walkedKindly(t, f, 'east', [ROOM_ZONE]);
  // (some of the way 16 from the room's box: as near as the rule lets it)
  t.true(netherWalks(f).some(x => boxGap(zoneBox(ROOM_ZONE), cellBox(x.to)) === FROM_BUILDS));
  t.like(peekNether(w).legs?.[0], { bearing: 'east', reach: 96 });
});

test.serial('a zone come in on the way (the bridge\'s scan follows the bot) is kept from at once: the walk is planned again, the leg ends where its 16 closes the way, and the build is a site of the leg', async (t) => {
  // someone's build across the way north, which the scan shows once the bot is past z 245
  const theirs: NetherZone = { x1: -95, y1: 66, z1: 196, x2: -55, y2: 80, z2: 206, markers: 40, surface: true, sample: 'stone_bricks' };
  const { w, later, f } = await afterSetup();
  const call = f.ctx.call;
  (f.ctx as { call: GoalContext['call'] }).call = (async (m: string, p?: Record<string, unknown>) => {
    if (m === 'foreign.zones' && f.state.dim === NETHER) return { dimension: NETHER, zones: f.state.pos.z < 245 ? [{ ...ROOM_ZONE }, { ...theirs }] : [{ ...ROOM_ZONE }] };
    return call(m, p);
  }) as GoalContext['call'];
  const r = await scoutRun(f.ctx, HOUR, () => later);
  t.is(r.text, 'scouted 45 to the north: 1 build of others (the nearest at nether (-75, 73, 201)); the way on closed 45 out (the steps on refused: 10 within 16 of a build (nether (-75, 73, 201))); no tunnel on: no step on into the rock from the ground it reached (30 open ground ahead); back at overworld (-562, 65, 2191)');
  t.like(r, { gain: 1, worked: true, cameBack: true });
  walkedKindly(t, f, 'north', [ROOM_ZONE, theirs]);
  t.like(peekNether(w).sites[0], { kind: 'build', x: -75, y: 73, z: 201, leg: 'north' });
});

// ------------------------------------------------------------------------------------------------ turning back

test.serial('it turns back at half the trip\'s time: half of what was left as it set foot out, at the first look past it, and walks back the way it came', async (t) => {
  // (ten seconds a look at the clock: 4 minutes for the trip, all of it left on arriving down there)
  let clock = T0 + 2 * HOUR;
  const { w, f } = await afterSetup([], { onLook: () => { clock += 10_000; } });
  const set = clock;
  const r = await scoutRun(f.ctx, 4 * MINUTE, () => clock);
  t.is(r.text, 'scouted 45 to the north: nothing of note; turned back at half its time, 45 out; back at overworld (-562, 65, 2191)');
  t.like(r, { gain: 1, worked: true, cameBack: true });
  // twelve looks of ten seconds: the second half of the 4 minutes is the way back's
  t.is(clock - set, 2 * MINUTE);
  t.like(peekNether(w).legs?.[0], { bearing: 'north', reach: 45, end: 'turned back at half its time, 45 out' });
  t.deepEqual(netherWalks(f).at(-1)?.to, at(-77, 70, 267));
});

test.serial('a walk on the way back that does not arrive (a mob in the way) is tried once more from the cell of the way nearest where it stands; home through its own portal', async (t) => {
  let clock = T0 + 2 * HOUR;
  const { f } = await afterSetup([], { onLook: () => { clock += 10_000; } });
  const call = f.ctx.call;
  let turned = false, failed = 0;
  (f.ctx as { call: GoalContext['call'] }).call = (async (m: string, p?: Record<string, unknown>) => {
    // (the first walk south once it has turned back: not arrived, the bot where it was)
    if (m === 'goto' && f.state.dim === NETHER && turned && failed === 0 && Number(p?.z) > f.state.pos.z) { failed++; return { arrived: false }; }
    if (m === 'goto' && f.state.dim === NETHER && clock - (T0 + 2 * HOUR) >= 2 * MINUTE) turned = true;
    return call(m, p);
  }) as GoalContext['call'];
  const r = await scoutRun(f.ctx, 4 * MINUTE, () => clock);
  t.is(failed, 1);
  t.is(r.text, 'scouted 45 to the north: nothing of note; turned back at half its time, 45 out; back at overworld (-562, 65, 2191)');
  t.like(r, { worked: true, cameBack: true });
  t.deepEqual(netherWalks(f).at(-1)?.to, at(-77, 70, 267));
});

test.serial('a ghast in sight at its hut sends it back before the leg: no leg walked, the bearing left as it was (the next trip tries it again), the trip turned back (its trip of the day given back, the mark as for a danger)', async (t) => {
  const near: Mob = { id: 31, name: 'ghast', position: { x: -72.5, y: 74, z: 262.5 } };
  const { w, later, f } = await afterSetup([], { mobs: [near] });
  const text = await rung(later).run(f.ctx);
  t.is(text, '[scout] no leg walked to the north; a ghast in sight (5 off); back at overworld (-562, 65, 2191); back home');
  const n = peekNether(w);
  t.is(n.legs, undefined);
  t.deepEqual(n.sites, []);
  t.like(n, { stageTrips: 4, lastTrip: { end: 'turned back' } });
  t.is(n.tripsToday, undefined);
  t.like(w.work!.dry['nether:scout'], { n: 1, at: later });
  t.like(scoutBearing(w, later), { bearing: 'north' });
});

test.serial('a hoglin come near once the leg is past 24 out: back at once, and the leg is kept as walked (its work done), the danger its end', async (t) => {
  const { w, later, f } = await afterSetup();
  const call = f.ctx.call;
  let came = false;
  (f.ctx as { call: GoalContext['call'] }).call = (async (m: string, p?: Record<string, unknown>) => {
    const r = await call(m, p);
    if (m === 'goto' && f.state.dim === NETHER && !came && f.state.pos.z < 230) { came = true; f.mobs.push({ id: 30, name: 'hoglin', position: { x: f.state.pos.x + 6, y: 70, z: f.state.pos.z } }); }
    return r;
  }) as GoalContext['call'];
  const r = await scoutRun(f.ctx, HOUR, () => later);
  t.is(r.text, 'scouted 41 to the north: nothing of note; a hoglin near (6 off); back at overworld (-562, 65, 2191)');
  t.like(r, { gain: 1, worked: true, cameBack: true });
  t.false('mark' in r);
  const leg = peekNether(w).legs?.[0];
  t.like(leg, { bearing: 'north', reach: 41, end: 'a hoglin near (6 off)' });
  t.true(leg!.reach >= LEG_LEAST);
});

test.serial('a bearing whose ground goes no further (the south: the cliff west, the community\'s room\'s 16 across the way, its tunnel out of its hut shut by the same 16): the leg is kept, so the next trip takes the next bearing; no leg walked, the trip turned back, the bearing marked dry as an empty place is', async (t) => {
  const { w, later, f } = await afterSetup();
  walkedLegs(w, ['north', 'north-east', 'east', 'south-east'], later);
  const text = await rung(later).run(f.ctx);
  t.is(text, "[scout] no leg walked to the south; its tunnel to the south shut 6 out: within 16 of someone's build or a natural structure; back at overworld (-562, 65, 2191); back home");
  const n = peekNether(w);
  t.like(n.legs?.[0], { bearing: 'south', reach: 6, end: "its tunnel to the south shut 6 out: within 16 of someone's build or a natural structure" });
  // (out of its hut through its south wall, the cliff's: Dec 4's way on where the walk reaches no ground off its hut's
  // that will do, shut by the room's 16 as the walk was)
  t.like(scoutTunnelsFor(w)[0], { bearing: 'south', start: at(-78, 70, 267), way: 'sssss', shut: "within 16 of someone's build or a natural structure" });
  t.deepEqual(n.legs![0].way, [at(-77, 70, 267), at(-78, 70, 272)]);
  t.like(n, { stageTrips: 4, lastTrip: { end: 'turned back' } });
  t.is(n.tripsToday, undefined);
  t.like(w.work!.dry['nether:scout'], { n: 1, at: later });
  t.like(scoutBearing(w, later), { bearing: 'south-west' });
});

test.serial('a leg turned back at half its time before 24 out: no leg walked, the bearing left as it was (the next trip tries it again), the mark as for a danger, the trip turned back', async (t) => {
  // (30 s a look at the clock: 4 minutes for the trip, half of it gone 13 out)
  let clock = T0 + 2 * HOUR;
  const { w, f } = await afterSetup([], { onLook: () => { clock += 30_000; } });
  const set = clock;
  const r = await scoutRun(f.ctx, 4 * MINUTE, () => clock);
  t.is(r.text, 'no leg walked to the north; turned back at half its time, 13 out; back at overworld (-562, 65, 2191)');
  t.like(r, { gain: 0, mark: 'same', cameBack: true });
  t.false('worked' in r);
  t.is(clock - set, 2 * MINUTE);
  t.is(peekNether(w).legs, undefined);
  t.like(scoutBearing(w, clock), { bearing: 'north', why: 'never scouted, no site known that way' });
});

// ------------------------------------------------------------------------------------------------ the ghast and drops' edges

/** Every walk down there that ends within KNOCK_GAP of a drop's edge, on the ground as the game has it. */
const knockEdges = (f: Game, from = 0) => {
  const g = gridOf(p => f.get(NETHER, p), { x1: -100, y1: 55, z1: 160, x2: -50, y2: 95, z2: 280 });
  return netherWalks(f).slice(from).map(x => x.to).filter(p => overDrop(g, p, KNOCK_GAP)).map(k);
};
/** A trench 6 deep at x -74 beside the way north (z 236..252): the way by the cliff (x -76) is 2 from its edge; east of it the floor goes on. */
const TRENCH: Blocks = [];
for (let z = 236; z <= 252; z++) for (let y = 64; y <= 69; y++) TRENCH.push([at(-74, y, z), 'air']);

test.serial('P3b: the leg walks 2 from every drop\'s edge wherever the ground lets it (its way back is the same cells, walked blind): a trench beside the way north, a ghast come in sight past it sends the bot back, and no walk out or back ends at the edge', async (t) => {
  const ghast: Mob = { id: 31, name: 'ghast', position: { x: -70.5, y: 78, z: 222.5 } };
  let g: Game | undefined;
  let came = false;
  const { w, later, f } = await afterSetup(TRENCH, { onLook: () => { if (g && !came && g.state.dim === NETHER && g.state.pos.z <= 234) { g.mobs.push({ ...ghast }); came = true; } } });
  g = f;
  const r = await scoutRun(f.ctx, HOUR, () => later);
  t.true(came);
  t.is(r.text, 'scouted 34 to the north: nothing of note; a ghast in sight (14 off); back at overworld (-562, 65, 2191)');
  t.like(r, { gain: 1, worked: true, cameBack: true });
  t.deepEqual(knockEdges(f), []);
  // (round the trench by the east, and back the same way to its hut's front room)
  t.true(netherWalks(f).some(x => x.to.x > -74 && x.to.z >= 236 && x.to.z <= 252));
  t.deepEqual(netherWalks(f).at(-1)?.to, at(-77, 70, 267));
  t.like(peekNether(w).legs?.[0], { bearing: 'north', reach: 34, end: 'a ghast in sight (14 off)' });
  // with no ghast it keeps off the edge all the same: the way it walks is the one a later trip follows
  const calm = await afterSetup(TRENCH);
  const r2 = await scoutRun(calm.f.ctx, HOUR, () => calm.later);
  t.is(r2.text, "scouted 96 to the north: nothing of note; the leg's 96 walked; back at overworld (-562, 65, 2191)");
  t.deepEqual(knockEdges(calm.f), []);
});

/** A chasm 6 deep across the floor east of x -75 for z 250..255: the only way north a ledge at x -76 by the cliff, 2 from its edge. */
const LEDGE: Blocks = [];
for (let x = -74; x <= -40; x++) for (let z = 250; z <= 255; z++) for (let y = 64; y <= 69; y++) LEDGE.push([at(x, y, z), 'air']);

test.serial('P3b: a ghast watched (24 off) with the way on only by a drop\'s edge: back as from a danger, the bearing not written (the ghast closed it, not the ground), the mark as for a danger, the trip turned back; with none about the leg goes on along the ledge', async (t) => {
  const ghast: Mob = { id: 31, name: 'ghast', position: { x: -55.5, y: 82, z: 252.5 } };
  const { w, later, f } = await afterSetup(LEDGE, { mobs: [ghast] });
  // (an old dry mark long run out: the run's own leaves it at its count)
  w.work!.dry['nether:scout'] = { n: 2, at: later - 3 * HOUR };
  const text = await rung(later).run(f.ctx);
  t.is(text, "[scout] no leg walked to the north; a ghast about (24 off): the way on only by a drop's edge, 9 out; back at overworld (-562, 65, 2191); back home");
  const n = peekNether(w);
  t.is(n.legs, undefined);
  t.like(n, { stageTrips: 4, lastTrip: { end: 'turned back' } });
  t.is(n.tripsToday, undefined);
  t.deepEqual(w.work!.dry['nether:scout'], { n: 2, at: later });
  t.like(scoutBearing(w, later), { bearing: 'north' });
  t.deepEqual(knockEdges(f), []);
  const calm = await afterSetup(LEDGE);
  const r = await scoutRun(calm.f.ctx, HOUR, () => calm.later);
  t.is(r.text, "scouted 96 to the north: nothing of note; the leg's 96 walked; back at overworld (-562, 65, 2191)");
  t.true(knockEdges(calm.f).length > 0, 'the ledge walked: no other way on');
});

test.serial('P3b: a ghast come about (watched, 23 off) once it has set foot on the ledge: not a leg more along it; back as from a danger, the bearing not written', async (t) => {
  const { w, later, f } = await afterSetup(LEDGE);
  const call = f.ctx.call;
  let came = -1;
  (f.ctx as { call: GoalContext['call'] }).call = (async (m: string, p?: Record<string, unknown>) => {
    const r = await call(m, p);
    // (the walk's first leg onto the ledge, planned with none about)
    if (m === 'goto' && f.state.dim === NETHER && came < 0 && k(p as unknown as Pos) === k(at(-76, 70, 254))) { came = netherWalks(f).length; f.mobs.push({ id: 31, name: 'ghast', position: { x: -55.5, y: 82, z: 252.5 } }); }
    return r;
  }) as GoalContext['call'];
  const r = await scoutRun(f.ctx, HOUR, () => later);
  t.true(came > 0);
  t.is(r.text, "no leg walked to the north; a ghast about (23 off): the way on only by a drop's edge, 13 out; back at overworld (-562, 65, 2191)");
  t.like(r, { gain: 0, mark: 'same', cameBack: true });
  t.deepEqual(knockEdges(f, came), [], 'back off the ledge at once');
  t.is(peekNether(w).legs, undefined);
});

// ------------------------------------------------------------------------------------------------ the bearing, pure

test('the bearing: the eight in turn, the least known first: none walked before one walked, the fewest sites known that way, the compass order; then the longest ago, a day after its leg; every one walked within the day: none until the next is due; it writes nothing', (t) => {
  const w = setupWorld();
  const n = netherOf(w);
  Object.assign(n, { portal: { x: OWN.x, y: OWN.y, z: OWN.z }, linked: true, stage: 2 });
  t.deepEqual(scoutBearing(w, T0), { bearing: 'north', why: 'never scouted, no site known that way' });
  // a build and a lava lake known north of its portal, the hut's exit too (no knowledge of what is out there): the north-east first
  n.sites = [{ kind: 'build', x: -79, y: 70, z: 230 }, { kind: 'lava', x: -82, y: 69, z: 240 }, { kind: 'exit', x: -73, y: 70, z: 260 }];
  t.deepEqual(scoutBearing(w, T0), { bearing: 'north-east', why: 'never scouted, no site known that way' });
  walkedLegs(w, ['north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'], T0);
  t.deepEqual(scoutBearing(w, T0), { bearing: 'north', why: 'never scouted, 2 sites known that way' });
  walkedLegs(w, BEARINGS.map(b => b.name), T0);
  const before = JSON.stringify(w);
  t.deepEqual(scoutBearing(w, T0), { decline: { cause: 'unneeded', text: 'every bearing scouted in the last 24 h (the next, the north, at 15:40)', until: T0 - HOUR + SCOUT_AGAIN_MS } });
  t.like(scoutBearing(w, T0 - HOUR + DAY), { bearing: 'north', why: 'last scouted 24 h ago, 96 out' });
  // (in turn: the oldest first)
  t.like(scoutBearing(w, T0 + DAY), { bearing: 'north' });
  t.is(JSON.stringify(w), before, 'a look only');
  netherOf(w).legs![0].at = T0;
  t.like(scoutBearing(w, T0 + DAY), { bearing: 'north-east' });
  // which way a place lies
  t.is(bearingOf({ x: 0, z: 0 }, { x: 10, z: -9 }), 'north-east');
  t.is(bearingOf({ x: 0, z: 0 }, { x: -3, z: 20 }), 'south');
  t.is(bearingOf({ x: 0, z: 0 }, { x: 0.4, z: 0.3 }), undefined);
});

test('the scouting\'s gate: nothing before stage 2 or with the switch off; at stage 2 the rung\'s work beside the barter and the quartz, ready while a bearing is due and the kit is whole, held with the barter for the day; its gates write nothing', (t) => {
  t.deepEqual(NETHER_WORK.map(v => `${v.id} ${v.stage}`), ['setup 0', 'look 0', 'barter 1', 'quartz 1', 'scout 2', 'debris 2', 'fortress 3', 'tunnel 3', 'bastion 3']);
  const w = setupWorld();
  const n = netherOf(w);
  Object.assign(n, { portal: { x: OWN.x, y: OWN.y, z: OWN.z }, linked: true, stage: 1, stageTrips: 2, cleanTrips: 3 });
  w.chestItems![ORES].quartz = 64;
  const s = lookAt(KIT, 1000);
  t.false(scoutOpen(w), 'stage 1');
  t.false(String(rung().wants(s, w)).startsWith('scout'));
  n.stage = 2;
  t.true(scoutOpen(w));
  // (a fresh look: the rung's answer is the look's own)
  t.is(rung().wants(lookAt(KIT, 1000), w), 'scout: in the nether');
  for (const off of [{ linked: false }, { portal: undefined }]) {
    const x = structuredClone(w);
    Object.assign(netherOf(x), off);
    t.false(scoutOpen(x));
  }
  const switchedOff = structuredClone(w);
  netherOf(switchedOff).trips = false;
  t.is(rung().wants(s, switchedOff), null);
  t.is(scoutReady(s, w), null);
  t.like(scoutReady(lookAt(KIT, 1000, { health: 14 }), w), { cause: 'health', text: 'health 14, food 20 (the scouting needs 16 and 10)' });
  const bare = structuredClone(w);
  delete bare.chestItems!['-547,64,2182'].golden_helmet;
  t.deepEqual(scoutReady(s, bare), { cause: 'kit', text: 'scout: short of a golden helmet (carried or in the chests)' });
  const held = structuredClone(w);
  held.idle = { today: { day: 7 } as never, days: [] };
  netherOf(held).barter = { held: { day: 7, at: T0 - MINUTE, why: 'a piglin turned aggressive at nether (-70, 70, 255)' } };
  t.deepEqual(scoutReady(s, held), { cause: 'hold', text: 'scouting held for the day: a piglin turned aggressive at nether (-70, 70, 255)' });
  const done = structuredClone(w);
  walkedLegs(done, BEARINGS.map(b => b.name), T0);
  t.like(scoutReady(s, done), { cause: 'unneeded' });
  t.like(rung().declines!(lookAt(KIT, 3900), w), { cause: 'late' });
  // the gates write nothing, at any hour
  for (const x of [w, bare, held, done, switchedOff, setupWorld(), liveWorld()]) {
    const before = JSON.stringify(x);
    for (const tod of [0, 1000, 3900, 6000, 12_000]) { const look = lookAt(KIT, tod); scoutOpen(x); scoutReady(look, x); scoutBearing(x, look.now); rung().wants(look, x); rung().declines!(look, x); }
    t.is(JSON.stringify(x), before);
  }
});

test('the scouting does not fetch the kit with too little of the day for its own least after it: late before the kit, and the rung\'s turn goes to a shorter work', (t) => {
  // live Nov 18 14:07: let go with the day's 3 min, it fetched the kit and the Nether set (34 s), found 3 min no
  // longer left and came straight back ("not setting out: the kit took 34 s, too little of the scouting's 8 min is left")
  const w = setupWorld();
  Object.assign(netherOf(w), { portal: { x: OWN.x, y: OWN.y, z: OWN.z }, linked: true, stage: 2, stageTrips: 2, cleanTrips: 3 });
  w.chestItems![ORES].quartz = 64;
  const scout = NETHER_WORK.find(v => v.id === 'scout')!;
  const barter = NETHER_WORK.find(v => v.id === 'barter')!;
  t.is(scout.leastMs() + NETHER_KIT_MS, 4 * MINUTE);
  t.is(barter.leastMs() + NETHER_KIT_MS, 3 * MINUTE);
  t.is(rung().wants(lookAt(KIT, 1000), w), 'scout: in the nether');
  // past the scouting's hour (but inside the day's 3 min) the scouting is not chosen
  // (netherBudgetMs: 3 min at tod 3800, a minute more each 1200 ticks earlier: the scouting's 4 min till tod 2600)
  t.is(rung().wants(lookAt(KIT, 2600), w), 'scout: in the nether');
  for (const tod of [2601, 3000, 3700]) t.false(String(rung().wants(lookAt(KIT, tod), w)).startsWith('scout'), `tod ${tod}`);
  t.like(rung().declines!(lookAt(KIT, 3000), w), { cause: 'late', text: 'nether needs 4 min down there and home by dusk, 3.6 left' });
});

test('with the switch off (the live world) the scouting never wants, at any hour', (t) => {
  for (const tod of [0, 1000, 6000, 12_500]) t.is(rung().wants(lookAt(KIT, tod), liveWorld()), null);
  t.false(scoutOpen(liveWorld()));
});

// ------------------------------------------------------------------------------------------------ the leg's rules, pure

test('the leg\'s ground: within 12 of the bearing\'s line through its portal, 8 behind it to 96 out, 16 from every zone, no lava within 2, at no drop\'s edge; the walk goes to the cell a walk reaches furthest out, then nearest the line', (t) => {
  const f = frameOf(OWN_BOX, 'north');
  t.like(f, { ox: -78.5, oz: 267, ux: 0, uz: -1 });
  t.is(outAlong(f, at(-79, 70, 170)), 96.5);
  t.is(offLine(f, at(-67, 70, 200)), 12);
  const ne = frameOf(OWN_BOX, 'north-east');
  t.true(Math.abs(outAlong(ne, at(-79 + 10, 70, 266 - 10)) - Math.SQRT2 * 10) < 1);
  // the box read ahead: the corridor and the lava rule's cells round it, down 12 and up 12 from the feet
  const box = aheadBox(f, -SCOUT_BEHIND, 32, 70);
  t.deepEqual(box, { x1: -94, y1: 55, z1: 232, x2: -63, y2: 82, z2: 278 });
  const base = netherGround();
  const extra = new Map<string, string>([[k(at(-70, 69, 240)), 'lava'], [k(at(-73, 69, 250)), 'air'], [k(at(-73, 68, 250)), 'air'], [k(at(-73, 67, 250)), 'air'], [k(at(-73, 66, 250)), 'air']]);
  const g = gridOf(p => extra.get(k(p)) ?? base(p), box);
  const may = scoutGround(g, f, [zoneBox(ROOM_ZONE)]);
  t.true(may(at(-75, 70, 245)));
  const open = scoutGround(g, f, []);
  t.true(open(at(-76, 70, 274)));
  t.false(open(at(-76, 70, 275)), 'behind its portal by more than 8');
  t.false(may(at(-66, 70, 240)), 'off the line by more than 12');
  t.false(may(at(-71, 70, 240)), 'by the lava');
  t.false(may(at(-72, 70, 250)), 'at the edge of a drop');
  t.false(may(at(-70, 70, 266)), 'within 16 of the community\'s room');
  // the furthest out a walk reaches over that ground, from its hut's front room
  const reach = walkFrom(g, [footing(g, at(-75.5, 70, 266.5))!], may);
  const next = furthest(f, reach)!;
  t.is(next.at.z, 234);
  t.is(next.at.x, -76);
});

test('a closed way says which rule refused the steps on: a build within 16 (named), ground not read yet; nothing where the walk goes on', (t) => {
  const f = frameOf(OWN_BOX, 'north');
  const box = aheadBox(f, -SCOUT_BEHIND, 32, 70);
  const base = netherGround();
  const start = at(-76, 70, 266);
  // someone's build come up 8 north of its hut's door: every step on is within 16 of it (Nov 22-23's legs closed 0 out
  // and said no more)
  const g = gridOf(base, box);
  const build: Box = { x1: -77, y1: 70, z1: 256, x2: -75, y2: 72, z2: 258 };
  const shut = walkFrom(g, [start], scoutGround(g, f, [build]));
  t.true(furthest(f, shut)!.out < outAlong(f, start) + 2);
  t.regex(closedWhy(g, f, [build], shut), /^\d+ within 16 of a build \(nether \(-76, 71, 257\)\)$/);
  // the chunk north of z 263 not loaded yet (the read has nothing there): unread ground, not lava
  const blind = gridOf(base, box);
  const blocks = blind.blocks as (string | null)[];
  for (let i = 0; i < blocks.length; i++) {
    const z = blind.z + Math.floor(i / blind.width) % blind.length;
    if (z <= 262) blocks[i] = null;
  }
  const short = walkFrom(blind, [start], scoutGround(blind, f, []));
  t.true(furthest(f, short)!.out < outAlong(f, start) + 2);
  t.regex(closedWhy(blind, f, [], short), /by unread ground/);
  t.notRegex(closedWhy(blind, f, [], short), /lava/);
});

test('the way kept: its hut\'s cell first, a waypoint every 8 cells walked, the last; never more than 16 (further apart on a long way); the lakes of a leg\'s reads, one where two reads saw it, those past the look\'s 24 only when asked', (t) => {
  const cells = Array.from({ length: 30 }, (_, i) => at(0, 70, 100 - i));
  t.deepEqual(waypoints(cells).map(p => p.z), [100, 92, 84, 76, 71]);
  t.deepEqual(waypoints([at(1, 2, 3)]), [at(1, 2, 3)]);
  const long = Array.from({ length: 300 }, (_, i) => at(0, 70, 400 - i));
  const w = waypoints(long);
  t.is(w.length, WAYPOINTS);
  t.deepEqual(w[0], at(0, 70, 400));
  t.deepEqual(w.at(-1), at(0, 70, 101));
  const lava = new Set<string>();
  // one lake of 12 (read in two halves), one of 4 (too small for a lake)
  for (let x = 0; x < 3; x++) for (let z = 10; z < 14; z++) lava.add(k(at(x, 69, z)));
  for (let z = 40; z < 44; z++) lava.add(k(at(5, 69, z)));
  const lakes = lakesBy(lava, [at(0, 70, 0), at(0, 70, 20)]);
  t.is(lakes.length, 1);
  t.like(lakes[0], { size: 12, at: at(0, 69, 13) });
  t.is(lakesBy(lava, [at(0, 70, 0)], { portal: cellBox(at(0, 70, 0)), radius: 24 }).length, 0);
  t.is(lakesBy(lava, [at(0, 70, 0)], { portal: cellBox(at(0, 70, -20)), radius: 24 }).length, 1);
});

// ------------------------------------------------------------------------------------------------ the memory

test('brain.json keeps the legs (one a bearing, the newest; their way 16 at most) and the sites\' legs; anything else is let go', (t) => {
  const w = liveWorld();
  const way = Array.from({ length: 20 }, (_, i) => ({ x: -76, y: 70, z: 260 - 4 * i }));
  w.nether = JSON.parse(JSON.stringify({
    trips: true, stage: 2,
    legs: [
      { bearing: 'north', at: T0 - HOUR, reach: 95.6, end: "the leg's 96 walked", way: [...way, { x: 'no' }] },
      { bearing: 'north', at: T0 - 2 * HOUR, reach: 40, end: 'older', way: [] },
      { bearing: 'up', at: T0, reach: 10, end: 'x', way: [] },
      { bearing: 'east', reach: 10 }
    ],
    sites: [{ kind: 'fortress', x: 1, y: 2, z: 3, at: T0, leg: 'north' }, { kind: 'lava', x: 4, y: 5, z: 6, leg: 'sideways' }]
  }));
  const n = netherOf(w);
  t.is(n.legs?.length, 1);
  t.like(n.legs![0], { bearing: 'north', reach: 96, end: "the leg's 96 walked" });
  t.is(n.legs![0].way.length, WAYPOINTS);
  t.deepEqual(n.sites, [{ kind: 'fortress', x: 1, y: 2, z: 3, at: T0, leg: 'north' }, { kind: 'lava', x: 4, y: 5, z: 6 }]);
  const none = liveWorld();
  none.nether = JSON.parse(JSON.stringify({ stage: 2, legs: 'lots' }));
  t.is(netherOf(none).legs, undefined);
});

test(`the sites kept: ${SITES} at most, the newest first; past that the oldest lava lake or biome goes first, a natural fortress or bastion last; a place seen again keeps the leg that found it`, (t) => {
  const w = liveWorld();
  noteSites(w, [{ kind: 'fortress', x: 100, y: 70, z: 100, leg: 'east' }], T0);
  noteSites(w, [{ kind: 'build', x: -100, y: 70, z: 0 }], T0 + 1);
  for (let i = 0; i < SITES; i++) noteSites(w, [{ kind: 'lava', x: 20 * i, y: 69, z: 300 }], T0 + 2 + i);
  const n = peekNether(w);
  t.is(n.sites.length, SITES);
  t.like(n.sites.find(s => s.kind === 'fortress'), { x: 100, leg: 'east' });
  t.truthy(n.sites.find(s => s.kind === 'build'));
  // the first lava lake went, the newest is first
  t.false(n.sites.some(s => s.kind === 'lava' && s.x === 0));
  t.like(n.sites[0], { kind: 'lava', x: 20 * (SITES - 1) });
  // the fortress seen again by the look (no leg of its own): the leg that found it kept
  noteSites(w, [{ kind: 'fortress', x: 102, y: 71, z: 99 }], T0 + 100);
  t.like(peekNether(w).sites[0], { kind: 'fortress', x: 102, leg: 'east', at: T0 + 100 });
  t.is(peekNether(w).sites.filter(s => s.kind === 'fortress').length, 1);
  // the leg kept on a leg's line as a ScoutLeg's
  const leg: ScoutLeg = { bearing: 'east', at: T0, reach: 96, end: 'x', way: [] };
  netherOf(w).legs = [leg];
  t.regex(netherLine(w, T0), /; 1\/8 bearings scouted/);
});

// ------------------------------------------------------------------------------------------------ the tunnels (Dec 3)

/** Every bearing but `bearing` walked an hour before `when` (the next leg is along it). */
const onlyDue = (w: WorldMemory, bearing: Bearing, when: number) => walkedLegs(w, BEARINGS.map(b => b.name as Bearing).filter(b => b !== bearing), when);
/** The same world a trip on: what the trips before dug and placed down there stands. */
const nextTrip = (w: WorldMemory, f: Game, first: Game, now: number, opts: Parameters<typeof game>[1] = {}, before: Game[] = []) =>
  game(w, { items: f.inv, after: { changed: [...first.changed, ...before.flatMap(b => b.changed), ...f.changed], lit: first.lit }, now, ...opts });
/** The cells the trip dug down there. */
const dugCells = (f: Game) => f.changed.filter(c => c.dim === NETHER && /^dug/.test(c.how)).map(c => c.at);
const WEST = frameOf(OWN_BOX, 'west');
/** Where the west's tunnel sets out in the test Nether: the cell of the cliff's foot north of its hut, 5 off the line (off its hut's ground). */
const MOUTH = at(-76, 70, 261);

test.serial('Dec 3 live: a leg whose walk closes 0 out (the west: the cliff its hut is dug into) tunnels on along its bearing, 1x2 through the netherrack from the furthest cell it reached off its hut, within its corridor; the tunnel kept, the leg walked, back along its own tunnel and through its own portal', async (t) => {
  const { w, first, later, f } = await afterSetup();
  onlyDue(w, 'west', later);
  const text = await rung(later).run(f.ctx);
  t.is(text, "[scout] scouted 61 to the west: nothing of note, 64 blocks of tunnel dug on from nether (-76, 70, 261); the trip's 64 blocks of tunnel dug, 61 out; back at overworld (-562, 65, 2191); back home");
  t.true(f.said.includes('scout: the way on closed 0 out; a tunnel on to the west from nether (-76, 70, 261)'));
  // two cells a step, the feet's and the head's, netherrack all (the cliff), each within the leg's corridor and off its
  // hut's ground; nothing placed (no lava came)
  const dug = dugCells(f);
  t.is(dug.length, 2 * SCOUT_DIG_TRIP);
  t.deepEqual(changedHere(f, first).filter(c => !/^dug/.test(c.how)), []);
  for (const c of dug) {
    t.true(c.z === 261 && (c.y === 70 || c.y === 71) && c.x <= -77 && c.x >= -140, k(c));
    t.true(offLine(WEST, c) <= CORRIDOR && boxGap(OWN_BOX, cellBox(c)) > HUT_GAP, k(c));
    t.is(netherGround()(c), 'netherrack');
  }
  // the tunnel kept: its mouth, a step west 64 times, open
  const list = scoutTunnelsFor(w);
  t.is(list.length, 1);
  t.like(list[0], { bearing: 'west', start: MOUTH, way: 'w'.repeat(SCOUT_DIG_TRIP), at: later });
  t.is(list[0].shut, undefined);
  t.deepEqual(faceOf(list[0]), at(-140, 70, 261));
  // the leg walked (its work), the way through the tunnel to its face
  const leg = peekNether(w).legs![0];
  t.like(leg, { bearing: 'west', reach: 61, end: "the trip's 64 blocks of tunnel dug, 61 out" });
  t.deepEqual(leg.way.at(-1), at(-140, 70, 261));
  t.like(peekNether(w), { stageTrips: 5, lastTrip: { end: 'clean' } });
  // every walk careful; back from the face east along its own tunnel to its mouth, then to its hut's front room
  t.true(netherWalks(f).every(x => x.careful));
  const walks = netherWalks(f).map(x => x.to);
  const back = walks.slice(walks.findIndex(p => k(p) === k(at(-140, 70, 261))) + 1);
  const mouth = back.findIndex(p => k(p) === k(MOUTH));
  t.true(mouth > 0);
  for (let i = 1; i <= mouth; i++) t.true(back[i].z === 261 && back[i].x > back[i - 1].x, `${k(back[i - 1])} -> ${k(back[i])}`);
  t.deepEqual(back.at(-1), at(-77, 70, 267));
  t.is(f.state.dim, OVERWORLD);
});

test.serial('Dec 3: lava the dig bares is plugged with cobblestone (its own, kept), that face given up, and the tunnel turns (a block down) and goes on', async (t) => {
  const { w, later, f } = await afterSetup([], { onDig: (p, put) => { if (k(p) === k(at(-90, 70, 261))) put(at(-90, 70, 260), 'lava'); } });
  onlyDue(w, 'west', later);
  const r = await scoutRun(f.ctx, HOUR, () => later);
  t.is(r.text, "scouted 61 to the west: nothing of note, 64 blocks of tunnel dug on from nether (-76, 70, 261) (1 lava cell plugged); the trip's 64 blocks of tunnel dug, 61 out; back at overworld (-562, 65, 2191)");
  t.true(f.did.includes('place cobblestone (-90, 70, 260)'));
  t.is(f.get(NETHER, at(-90, 70, 260)), 'cobblestone');
  t.true(f.said.includes('scout: lava showed by its tunnel at nether (-90, 70, 260): plugged with cobblestone: that face given up, its tunnel to the west turns'));
  const tn = peekNether(w).scoutTunnels!;
  t.deepEqual(tn.plugs, [at(-90, 70, 260)]);
  t.deepEqual(tn.list[0].gaveUp, [at(-90, 70, 261)]);
  // 13 steps west to the face by the lava, then down a block past it (not into the face given up), on west a block lower
  t.is(tn.list[0].way, `${'w'.repeat(13)}W${'w'.repeat(SCOUT_DIG_TRIP - 14)}`);
  t.false(scoutTunnelCells(tn.list[0]).some(c => k(c) === k(at(-90, 70, 261))));
  t.deepEqual(faceOf(tn.list[0]), at(-140, 69, 261));
  // never into the face given up, out or back
  t.false(netherWalks(f).some(x => k(x.to) === k(at(-90, 70, 261))));
});

test.serial('Dec 3: no step of a tunnel within 16 of someone\'s build (the bridge\'s zone) or a portal of others (a bare one the scan makes no zone of): it stops 16 off, shut there for good, no turn round it', async (t) => {
  const theirs: NetherZone = { x1: -120, y1: 66, z1: 250, x2: -110, y2: 80, z2: 272, markers: 30, surface: true, sample: 'stone_bricks' };
  const { w, first, later, f } = await afterSetup([], { zones: [ROOM_ZONE, theirs] });
  onlyDue(w, 'west', later);
  const r = await scoutRun(f.ctx, HOUR, () => later);
  t.is(r.text, "no leg walked to the west; its tunnel to the west shut 15 out: within 16 of someone's build or a natural structure; back at overworld (-562, 65, 2191)");
  const dug = dugCells(f);
  t.is(dug.length, 2 * 18);
  for (const c of dug) t.true(boxGap(zoneBox(theirs), cellBox(c)) >= FROM_BUILDS && c.z === 261, k(c));
  const tn = scoutTunnelsFor(w)[0];
  t.like(tn, { way: 'w'.repeat(18), shut: "within 16 of someone's build or a natural structure" });
  t.deepEqual(faceOf(tn), at(-94, 70, 261));
  // (a closed leg, kept as walked: the next trip takes another bearing, and the shut face is no face to go back to)
  t.like(peekNether(w).legs![0], { bearing: 'west', reach: 15 });
  t.is(openFace(w, 'west'), undefined);
  // a portal of others west of the cliff, no zone of the bridge's by it: the same 16 from its frame
  const p = await afterSetup();
  onlyDue(p.w, 'west', p.later);
  netherOf(p.w).seen = { ...netherOf(p.w).seen, [NETHER]: [{ x: -112, y: 70, z: 261, axis: 'z', width: 2, height: 3 }] };
  const r2 = await scoutRun(p.f.ctx, HOUR, () => p.later);
  t.regex(r2.text, /its tunnel to the west shut \d+ out: within 16 of someone's build or a natural structure/);
  const frame = boxOf(portalCells({ x: -112, y: 70, z: 261, axis: 'z', width: 2, height: 3 }));
  for (const c of dugCells(p.f)) t.true(boxGap(frame, cellBox(c)) >= FROM_BUILDS + 1, k(c));
  t.true(dugCells(p.f).length > 0);
  t.deepEqual(changedHere(f, first).filter(c => !/^dug/.test(c.how)), []);
  // a way shut by what lay ahead costs SCOUT_TUNNELS_EACH tunnels a bearing, no more: with three shut, a day on, the leg
  // walks to the face and digs nothing
  const tn0 = scoutTunnelsFor(w)[0];
  netherOf(w).scoutTunnels!.list.push({ ...tn0, start: at(-76, 70, 271), at: later + 1 }, { ...tn0, start: at(-76, 70, 252), at: later + 2 });
  const day = later + DAY;
  onlyDue(w, 'west', day);
  t.like(scoutBearing(w, day), { bearing: 'west' });
  const g = nextTrip(w, f, first, day, { zones: [ROOM_ZONE, theirs] });
  const r3 = await scoutRun(g.ctx, HOUR, () => day);
  t.is(r3.text, "no leg walked to the west; the way on closed 15 out; its 3 tunnels to the west shut (the last: within 16 of someone's build or a natural structure); back at overworld (-562, 65, 2191)");
  t.deepEqual(dugCells(g), []);
});

test.serial('Dec 3: the tunnel is kept and gone on with: its bearing is the next leg\'s (its face open, an hour on), the leg walks its own tunnel to the face and digs on, past the 96 a walk alone goes to', async (t) => {
  const { w, first, later, f } = await afterSetup();
  onlyDue(w, 'west', later);
  await scoutRun(f.ctx, HOUR, () => later);
  t.deepEqual(faceOf(scoutTunnelsFor(w)[0]), at(-140, 70, 261));
  // (every other bearing walked within the day: the west's open face is due an hour after its leg)
  const next = later + 2 * HOUR;
  t.deepEqual(scoutBearing(w, later + SCOUT_FACE_AGAIN_MS - 1), { decline: { cause: 'unneeded', text: `every bearing scouted in the last 24 h (its tunnels' faces an hour after) (the next, the west, at ${clockOf(later + SCOUT_FACE_AGAIN_MS)})`, until: later + SCOUT_FACE_AGAIN_MS } });
  t.deepEqual(scoutBearing(w, next), { bearing: 'west', why: "its tunnel's face open at nether (-140, 70, 261), 61 out" });
  const g = nextTrip(w, f, first, next);
  const r = await scoutRun(g.ctx, HOUR, () => next);
  t.is(r.text, "scouted 125 to the west: nothing of note, 64 blocks of tunnel dug on from nether (-140, 70, 261); the trip's 64 blocks of tunnel dug, 125 out; back at overworld (-562, 65, 2191)");
  t.true(g.said.includes('scout: on along its tunnel to the west from its face at nether (-140, 70, 261), 61 out'));
  // the same tunnel, on from its face; nothing dug on the way to it (it walked its own tunnel)
  const tn = scoutTunnelsFor(w);
  t.is(tn.length, 1);
  t.like(tn[0], { start: MOUTH, way: 'w'.repeat(2 * SCOUT_DIG_TRIP), at: next });
  t.true(dugCells(g).every(c => c.x < -140), 'dug only past the face');
  const walks = netherWalks(g).map(x => x.to);
  t.true(walks.findIndex(p => k(p) === k(at(-140, 70, 261))) < walks.findIndex(p => p.x < -140));
  t.true(peekNether(w).legs![0].reach > SCOUT_REACH);
  t.like(peekNether(w).legs![0], { bearing: 'west', reach: 125 });
  t.deepEqual(netherWalks(g).at(-1)?.to, at(-77, 70, 267));
});

test.serial('Dec 4 21:20Z / 22:31Z live: a face the walk closes short of on two trips in a row is let go, and a tunnel sets out from where the walk closed (not "not reached: no second tunnel begun" every hour for good)', async (t) => {
  const { w, first, later, f } = await afterSetup();
  onlyDue(w, 'west', later);
  await scoutRun(f.ctx, HOUR, () => later);
  t.deepEqual(faceOf(scoutTunnelsFor(w)[0]), at(-140, 70, 261));
  // (its tunnel shut 10 short of its face: the walk closes at x -129)
  const shutIn = (g: Game) => { for (const y of [70, 71]) g.set(NETHER, at(-130, y, 261), 'netherrack', 'test'); };
  const second = later + 2 * HOUR;
  const g = nextTrip(w, f, first, second);
  shutIn(g);
  const r = await scoutRun(g.ctx, HOUR, () => second);
  t.regex(r.text, /its tunnel's face to the west at nether \(-140, 70, 261\) not reached: no second tunnel begun/);
  t.like(scoutTunnelsFor(w)[0], { missed: 1 });
  t.is(scoutTunnelsFor(w)[0].shut, undefined);
  t.deepEqual(dugCells(g), []);
  // (kept in brain.json)
  t.like(netherOf(JSON.parse(JSON.stringify({ ...w, nether: { ...peekNether(w) } })) as WorldMemory).scoutTunnels!.list[0], { missed: 1 });
  const third = second + 2 * HOUR;
  t.like(scoutBearing(w, third), { bearing: 'west' });
  const h = nextTrip(w, g, first, third, {}, [f]);
  shutIn(h);
  const r3 = await scoutRun(h.ctx, HOUR, () => third);
  t.notRegex(r3.text, /not reached/);
  const old = scoutTunnelsFor(w).find(x => x.start.x === MOUTH.x && x.start.z === MOUTH.z && x.way.length >= SCOUT_DIG_TRIP)!;
  t.regex(old.shut ?? '', /^its face left behind: not reached on 2 trips in a row/);
  t.is(old.missed, undefined);
  t.true(h.said.some(x => /^scout: the way on closed \d+ out.*; a tunnel on to the west from nether /.test(x)), h.said.filter(x => /scout:/.test(x)).join('\n'));
  t.true(dugCells(h).length > 0);
});

/** A pocket in the cliff just past its tunnel's first step west from its mouth (x -78..-81), its floor and roof the netherrack's. */
const POCKET: Blocks = [];
for (let x = -81; x <= -78; x++) for (let z = 260; z <= 262; z++) for (let y = 70; y <= 71; y++) POCKET.push([at(x, y, z), 'air']);

test.serial('Dec 4 17:50Z live: a tunnel that broke out onto ground that led no further (the next walk closed where it began, by lava): no more tunnels that trip, not one after another round its portal', async (t) => {
  const { w, later, f } = await afterSetup(POCKET);
  onlyDue(w, 'west', later);
  // (lava shows under the pocket's far end once the tunnel broke out: the walk on over it closes at once)
  let lava = false;
  (f.ctx as { progress: (x: string) => void }).progress = (x: string) => {
    f.said.push(x);
    if (!lava && /broke out into open ground/.test(x)) { lava = true; f.set(NETHER, at(-81, 69, 261), 'lava', 'test'); }
  };
  const r = await scoutRun(f.ctx, HOUR, () => later);
  t.true(lava, 'broke out');
  const list = scoutTunnelsFor(w);
  t.is(list.length, 1, 'one tunnel only');
  t.regex(list[0].shut ?? '', /^broke out into open ground/);
  t.regex(r.text, /its tunnel to the west broke out onto ground that led no further \(\d+ out\): no more tunnels this trip/);
  t.is(f.said.filter(x => /a tunnel on to the west/.test(x)).length, 1);
});

/** A cave in the cliff west of its hut: open from x -100 to -120 (z 255..268, y 70..74), its floor and roof the netherrack's. */
const CAVE: Blocks = [];
for (let x = -120; x <= -100; x++) for (let z = 255; z <= 268; z++) for (let y = 70; y <= 74; y++) CAVE.push([at(x, y, z), 'air']);

test.serial('Dec 3: a tunnel that breaks out into open ground: the leg walks on over it by its rules (nothing dug there), and where that closes again a new tunnel sets out from the furthest cell it reached', async (t) => {
  const { w, later, f } = await afterSetup(CAVE);
  onlyDue(w, 'west', later);
  const r = await scoutRun(f.ctx, HOUR, () => later);
  t.true(f.said.includes('scout: its tunnel to the west broke out into open ground at nether (-99, 70, 261), 20 out'));
  t.true(f.said.includes('scout: the way on closed 41 out; a tunnel on to the west from nether (-120, 70, 266)'));
  t.is(r.text, "scouted 82 to the west: nothing of note, 64 blocks of tunnel dug on from nether (-76, 70, 261); the trip's 64 blocks of tunnel dug, 82 out; back at overworld (-562, 65, 2191)");
  // over the cave on foot: walks into its far end, nothing dug inside it
  t.true(netherWalks(f).some(x => x.to.x <= -118 && x.to.x >= -120));
  t.false(dugCells(f).some(c => c.x < -99 && c.x > -121));
  const list = scoutTunnelsFor(w);
  t.is(list.length, 2);
  t.like(list[0], { start: MOUTH, way: 'w'.repeat(23), shut: 'broke out into open ground at nether (-99, 70, 261)' });
  t.deepEqual(list[1].start, at(-120, 70, 266));
  t.is(list[1].way, 'w'.repeat(SCOUT_DIG_TRIP - 23));
  t.is(list[1].shut, undefined);
  t.true(peekNether(w).legs![0].reach > 61, 'the cave walked: further than the tunnel alone');
  // back over the cave and through the first tunnel to its hut
  t.deepEqual(netherWalks(f).at(-1)?.to, at(-77, 70, 267));
});

test.serial('Dec 3: a natural fortress the bridge\'s scan shows from the tunnel is noted with the leg (the tunnel stops 16 off it), so the fortress trips have a fortress by a scouted way', async (t) => {
  const fort: NetherZone = { x1: -170, y1: 60, z1: 245, x2: -150, y2: 85, z2: 280, markers: 80, surface: false, sample: 'nether_bricks', natural: 'fortress' };
  const { w, later, f } = await afterSetup();
  onlyDue(w, 'west', later);
  const call = f.ctx.call;
  (f.ctx as { call: GoalContext['call'] }).call = (async (m: string, p?: Record<string, unknown>) => {
    // (the bridge's scan reaches 48 round the bot)
    if (m === 'foreign.zones' && f.state.dim === NETHER) return { dimension: NETHER, zones: f.state.pos.x < -102 ? [{ ...ROOM_ZONE }, { ...fort }] : [{ ...ROOM_ZONE }] };
    return call(m, p);
  }) as GoalContext['call'];
  // (before: no fortress known, and the fortress trips have nowhere to go)
  t.is(fortressWay(w), undefined);
  const r = await scoutRun(f.ctx, HOUR, () => later);
  t.is(r.text, "scouted 55 to the west: a fortress at nether (-160, 72, 262) (natural), 58 blocks of tunnel dug on from nether (-76, 70, 261); its tunnel to the west shut 55 out: within 16 of someone's build or a natural structure; back at overworld (-562, 65, 2191)");
  for (const c of dugCells(f)) t.true(boxGap(zoneBox(fort), cellBox(c)) >= FROM_BUILDS, k(c));
  t.like(peekNether(w).sites[0], { kind: 'fortress', x: -160, y: 72, z: 262, leg: 'west' });
  // the fortress trip's way: the west leg's waypoints, out through the tunnel, the last by the fortress
  const fw = fortressWay(w);
  t.like(fw, { bearing: 'west', site: at(-160, 72, 262) });
  t.deepEqual(fw!.way[fw!.to], at(-134, 70, 261));
  t.true(fw!.way.slice(2).every(p => p.z === 261 && p.y === 70), 'the way out is its tunnel');
  Object.assign(netherOf(w), { stage: 3 });
  t.notRegex(fortressReady(lookAt(f.inv, 1000, { now: later }), w)?.text ?? '', /no natural fortress/);
});

// ------------------------------------------------------------------------------------------------ out of its hut (Dec 4)

/** The spot the setup built its hut at in the test Nether: its portal along z, the room east of it, the door at z 267. */
const SPOT: SetupSpot = { x: OWN.x, y: OWN.y, z: OWN.z, axis: 'z', side: 1, door: 1 };
const HUT = hutOf(SPOT);
const HUT_CELLS = new Set([...HUT.inside, ...HUT.frame, ...HUT.corners, ...HUT.room, ...HUT.door, HUT.sill, ...HUT.shell, ...HUT.under, HUT.outside, at(HUT.outside.x, HUT.outside.y + 1, HUT.outside.z)].map(k));
/**
 * Its hut dug deep into the cliff (Dec 4's): the open ground in front of it netherrack 3 deep (x -76..-74, z 240..295),
 * all but its door and the cell outside it, so a walk from its room reaches its room, its door and that cell alone.
 */
const ALCOVE: Blocks = [];
for (let x = -76; x <= -74; x++) for (let z = 240; z <= 295; z++) for (let y = 70; y <= 89; y++) if (!HUT_CELLS.has(k(at(x, y, z)))) ALCOVE.push([at(x, y, z), 'netherrack']);
/** Where Dec 4's tunnel out of its hut sets out: its room's north-west cell, the opening through its north wall (the cliff's netherrack) beside it. */
const ROOM_NW = at(-78, 70, 266);
const OPENING = [at(-78, 71, 265), at(-78, 70, 265)];

test.serial('Dec 4 live: a walk that reaches only its hut (its room, door and the cell outside, all its hut\'s ground): a tunnel out of its hut through its side wall, level, into the cliff and on along the bearing; its portal, frame, floor, door and sill untouched, one 1x2 opening; back through the opening into its hut and through its portal', async (t) => {
  const { w, first, later, f } = await afterSetup(ALCOVE);
  onlyDue(w, 'north', later);
  const r = await scoutRun(f.ctx, HOUR, () => later);
  t.is(r.text, "scouted 65 to the north: nothing of note, 64 blocks of tunnel dug on from its hut's wall at nether (-78, 70, 265); the trip's 64 blocks of tunnel dug, 65 out; back at overworld (-562, 65, 2191)");
  t.like(r, { gain: 1, worked: true, cameBack: true });
  t.true(f.said.includes("scout: the way on closed 0 out; a tunnel on to the north from its hut's wall at nether (-78, 70, 265)"));
  // its hut: nothing of what is never dug, its shell cut by the first step's two cells alone
  const walls = hutWalls(HUT);
  const dug = dugCells(f);
  t.is(dug.length, 2 * SCOUT_DIG_TRIP);
  t.deepEqual(dug.filter(c => walls.keep.has(k(c))), []);
  t.deepEqual(dug.filter(c => walls.shell.has(k(c))), OPENING);
  t.deepEqual(changedHere(f, first).filter(c => !/^dug/.test(c.how)), []);
  for (const c of [...HUT.inside, ...HUT.frame, ...HUT.door, HUT.sill, ...HUT.under]) t.is(f.get(NETHER, c), first.get(NETHER, c), k(c));
  // on along the bearing (north), level, through the cliff's netherrack, within its corridor
  for (const c of dug) t.true(c.x === -78 && (c.y === 70 || c.y === 71) && c.z <= 265 && offLine(frameOf(OWN_BOX, 'north'), c) <= CORRIDOR, k(c));
  const tn = scoutTunnelsFor(w);
  t.is(tn.length, 1);
  t.like(tn[0], { bearing: 'north', start: ROOM_NW, way: 'n'.repeat(SCOUT_DIG_TRIP), at: later });
  t.is(tn[0].shut, undefined);
  t.deepEqual(faceOf(tn[0]), at(-78, 70, 202));
  // the opening is its tunnel's own (the next trip walks through it)
  t.true(OPENING.every(c => scoutTunnelOpen(tn).has(k(c))));
  t.like(peekNether(w).legs![0], { bearing: 'north', reach: 65 });
  // back: from the face south along its tunnel, through the opening into its room, and through its portal
  const walks = netherWalks(f).map(x => x.to);
  const back = walks.slice(walks.findIndex(p => k(p) === k(at(-78, 70, 202))) + 1);
  const into = back.findIndex(p => k(p) === k(ROOM_NW));
  t.true(into > 0);
  // (walked a leg of 4 cells at a time: the last of its tunnel's before its room is 4 off, the opening between)
  for (let i = 1; i < into; i++) t.true(back[i].x === -78 && back[i].z > back[i - 1].z && back[i].z <= OPENING[1].z, `${k(back[i - 1])} -> ${k(back[i])}`);
  t.deepEqual(back.slice(into - 1, into + 1), [at(-78, 70, 262), ROOM_NW]);
  t.is(f.state.dim, OVERWORLD);
  t.true(netherWalks(f).every(x => x.careful));

  // the next trip on it: through the opening along its tunnel to the face and on, its hut's wall not cut again
  const next = later + 2 * HOUR;
  t.deepEqual(scoutBearing(w, next), { bearing: 'north', why: "its tunnel's face open at nether (-78, 70, 202), 65 out" });
  const g = nextTrip(w, f, first, next);
  const r2 = await scoutRun(g.ctx, HOUR, () => next);
  t.is(r2.text, "scouted 129 to the north: nothing of note, 64 blocks of tunnel dug on from nether (-78, 70, 202); the trip's 64 blocks of tunnel dug, 129 out; back at overworld (-562, 65, 2191)");
  t.true(dugCells(g).every(c => c.x === -78 && c.z < 202), 'dug only past the face');
  t.deepEqual(dugCells(g).filter(c => walls.shell.has(k(c)) || walls.keep.has(k(c))), []);
  const walks2 = netherWalks(g).map(x => x.to);
  t.true(walks2.findIndex(p => k(p) === k(OPENING[1])) < walks2.findIndex(p => k(p) === k(at(-78, 70, 202))));
  t.like(scoutTunnelsFor(w)[0], { start: ROOM_NW, way: 'n'.repeat(2 * SCOUT_DIG_TRIP) });
  t.is(g.state.dim, OVERWORLD);
});

test('Dec 4: its hut read off the ground round its portal (the setup let its spot go): the side its room is open, the door\'s column; its own tunnel\'s opening beside its door no doubt; none where the ground leaves it in doubt', (t) => {
  const { inside, frame, room, door, shell } = HUT;
  const hutGround = (extra: Blocks = []) => {
    const m = new Map<string, string>([...inside.map(p => [k(p), 'nether_portal'] as [string, string]), ...frame.map(p => [k(p), 'obsidian'] as [string, string]),
      ...[...room, ...door].map(p => [k(p), 'air'] as [string, string]), ...shell.map(p => [k(p), 'cobblestone'] as [string, string]), ...extra.map(([p, b]) => [k(p), b] as [string, string])]);
    const base = netherGround();
    return gridOf(p => m.get(k(p)) ?? base(p), { x1: -90, y1: 60, z1: 250, x2: -65, y2: 85, z2: 285 });
  };
  t.deepEqual(hutFromGround(hutGround(), OWN)?.spot, { x: -79, y: 70, z: 266, axis: 'z', side: 1, door: 1 });
  // the spot the setup kept, where it is this portal's
  t.deepEqual(hutFromGround(hutGround(), OWN, { ...SPOT, door: 0 })?.spot, { ...SPOT, door: 0 });
  // the wall beside its door open: which column the door is in, in doubt; its own tunnel's opening there, none
  const beside = [at(-76, 70, 266), at(-76, 71, 266)];
  const opened = hutGround(beside.map(p => [p, 'air']));
  t.is(hutFromGround(opened, OWN), undefined);
  t.deepEqual(hutFromGround(opened, OWN, undefined, new Set(beside.map(k)))?.spot, SPOT);
  // no portal lit there, or not a 2x3 one
  t.is(hutFromGround(hutGround(inside.map(p => [p, 'air'])), OWN), undefined);
  t.is(hutFromGround(hutGround(), { ...OWN, width: 3 }), undefined);
  // the walls: what is never dug, the shell, the mouths
  const walls = hutWalls(HUT);
  t.is(walls.keep.get(k(at(-79, 70, 266))), 'portal');
  t.is(walls.keep.get(k(at(-79, 69, 266))), 'frame', 'the light');
  t.is(walls.keep.get(k(at(-79, 70, 265))), 'frame');
  t.is(walls.keep.get(k(at(-78, 69, 266))), 'floor');
  t.is(walls.keep.get(k(at(-79, 68, 266))), 'floor', 'the ground under the frame');
  t.is(walls.keep.get(k(at(-76, 70, 267))), 'door');
  t.is(walls.keep.get(k(at(-76, 69, 267))), 'sill');
  t.true(walls.shell.has(k(at(-78, 70, 265))) && walls.shell.has(k(at(-76, 70, 266))) && walls.shell.has(k(at(-80, 70, 266))));
  t.false(walls.shell.has(k(at(-78, 69, 266))), 'the floor is kept, not cut');
  t.deepEqual(walls.mouths, [at(-78, 70, 266), at(-78, 70, 267), at(-77, 70, 266), at(-77, 70, 267), at(-75, 70, 267)]);
});

test('Dec 4: a tunnel out of its hut: its first step one level 1x2 opening through its wall; its portal, frame, room, floor, door and sill never; a wall facing lava within 2 refused and the next tried; off its hut\'s ground first where that will do', (t) => {
  const walls = hutWalls(HUT);
  const north = frameOf(OWN_BOX, 'north');
  const ground = (extra: Blocks = []) => {
    const m = new Map<string, string>([...HUT.inside.map(p => [k(p), 'nether_portal'] as [string, string]), ...HUT.frame.map(p => [k(p), 'obsidian'] as [string, string]),
      ...[...HUT.room, ...HUT.door].map(p => [k(p), 'air'] as [string, string]), [k(at(-76, 70, 266)), 'cobblestone'], [k(at(-76, 71, 266)), 'cobblestone'], [k(at(-76, 72, 266)), 'cobblestone'],
      [k(at(-76, 72, 267)), 'cobblestone'], ...extra.map(([p, b]) => [k(p), b] as [string, string])]);
    const base = netherGround();
    return gridOf(p => m.get(k(p)) ?? base(p), { x1: -95, y1: 55, z1: 240, x2: -60, y2: 90, z2: 290 });
  };
  const v = { portal: OWN_BOX, zones: [] as Box[], placed: [] as Pos[], own: new Set<string>() };
  const g = ground();
  const step = (from: Pos, s: ScoutStep, opening = true) => scoutStepFault(g, north, from, s, v, { walls, opening });
  // the opening: through its north wall (the cliff's netherrack), level; through the wall beside its door (its own cobblestone)
  t.is(step(ROOM_NW, { h: 'n', dy: 0 }), null);
  t.is(step(at(-77, 70, 266), { h: 'e', dy: 0 }), null, 'its own cobblestone beside its door');
  // never its portal, its room, its door; the opening level only, and once
  t.is(step(ROOM_NW, { h: 'w', dy: 0 }), "its hut's portal at nether (-79, 71, 266)");
  t.is(step(ROOM_NW, { h: 'e', dy: 0 }), "its hut's room at nether (-77, 71, 266)");
  t.is(step(at(-77, 70, 267), { h: 'e', dy: 0 }), "its hut's door at nether (-76, 71, 267)");
  t.is(step(ROOM_NW, { h: 'n', dy: 1 }), "its hut's room at nether (-78, 72, 266)");
  t.regex(step(ROOM_NW, { h: 'n', dy: -1 }) ?? '', /^its hut's wall at nether \(-78, 71, 265\) \(one opening/);
  t.regex(step(ROOM_NW, { h: 'n', dy: 0 }, false) ?? '', /^its hut's wall at nether \(-78, 71, 265\)/, 'its wall cut once already');
  // (pure: the frame, the floor, the sill by name)
  const hf = (dig: Pos[], to: Pos) => hutFault(walls, { h: 'n', dy: 0 }, { dig, to }, true);
  t.is(hf([at(-79, 71, 265), at(-79, 70, 265)], at(-79, 70, 265)), "its hut's frame at nether (-79, 71, 265)");
  t.is(hf([at(-78, 69, 266)], at(-78, 69, 266)), "its hut's floor at nether (-78, 69, 266)");
  t.is(hf([at(-76, 69, 267)], at(-76, 69, 267)), "its hut's sill at nether (-76, 69, 267)");
  // without its hut's rules the old rule stands: its hut's ground
  t.is(scoutStepFault(g, north, ROOM_NW, { h: 'n', dy: 0 }, v), "its own hut's, or the ground its portal stands on");
  // the mouth: only its hut reached; the north wall first (on along the bearing), from its room's cell nearest the line
  const only = new Map(walls.mouths.map((p, n) => [k(p), { from: null, n }]));
  t.deepEqual(scoutMouth(g, north, only, v, [], walls), { at: ROOM_NW, s: { h: 'n', dy: 0 }, hut: true });
  t.deepEqual(scoutMouth(g, north, only, v), { why: "no ground it reached off its hut's" }, 'its hut not known: as before');
  // ground off its hut's that will do goes first (the west: the cliff's foot north of its hut)
  t.deepEqual(scoutMouth(g, WEST, new Map([...only, [k(MOUTH), { from: null, n: 9 }]]), v, [], walls), { at: MOUTH, s: { h: 'w', dy: 0 } });
  // lava 2 behind its north wall: that wall refused from both its cells; the next, the wall beside its door
  const hot = ground([[at(-78, 70, 263), 'lava'], [at(-77, 70, 263), 'lava']]);
  t.regex(scoutStepFault(hot, north, ROOM_NW, { h: 'n', dy: 0 }, v, { walls, opening: true }) ?? '', /^lava within 2 ahead/);
  t.deepEqual(scoutMouth(hot, north, only, v, [], walls), { at: at(-77, 70, 266), s: { h: 'e', dy: 0 }, hut: true });
  // lava by every wall a level step reaches: none, and why
  const all = ground([[at(-78, 70, 263), 'lava'], [at(-77, 70, 263), 'lava'], [at(-75, 70, 265), 'lava'], [at(-78, 70, 270), 'lava'], [at(-75, 70, 269), 'lava']]);
  t.regex((scoutMouth(all, north, only, v, [], walls) as { why: string }).why, /^no step on into the rock from the ground it reached or through its hut's walls \(\d+ /);
  // a tunnel of the bearing shut by its hut: its hut's mouths by it are none
  t.deepEqual(scoutMouth(g, north, only, v, [ROOM_NW], walls), { why: "no ground it reached off its hut's (its hut by a tunnel of the bearing shut there)" });
});

// ------------------------------------------------------------------------------------------------ the tunnels, pure

test('a scouting tunnel\'s steps: level (feet and head ahead), down (head to the next floor), up (the jump\'s head room, then the two over the next cell); its way as tokens and its cells; the choices along a bearing: on level, up or down, then across (the side nearer its line first, four in a row at most)', (t) => {
  const f = at(0, 70, 0);
  t.deepEqual(scoutStepOf(f, { h: 'w', dy: 0 }), { dig: [at(-1, 71, 0), at(-1, 70, 0)], to: at(-1, 70, 0) });
  t.deepEqual(scoutStepOf(f, { h: 'n', dy: -1 }), { dig: [at(0, 71, -1), at(0, 70, -1), at(0, 69, -1)], to: at(0, 69, -1) });
  t.deepEqual(scoutStepOf(f, { h: 'e', dy: 1 }), { dig: [at(0, 72, 0), at(1, 72, 0), at(1, 71, 0)], to: at(1, 71, 0) });
  t.deepEqual(scoutSteps('wW^nS').map(stepToken), ['w', 'W', '^n', 'S']);
  t.deepEqual(scoutTunnelCells({ start: f, way: 'wW^n' }), [f, at(-1, 70, 0), at(-2, 69, 0), at(-2, 70, -1)]);
  const open = scoutTunnelOpen([{ start: f, way: 'w^n' }]);
  for (const c of [at(0, 70, 0), at(0, 71, 0), at(-1, 70, 0), at(-1, 71, 0), at(-1, 72, 0), at(-1, 72, -1), at(-1, 71, -1)]) t.true(open.has(k(c)), k(c));
  t.is(open.size, 7);
  // the west from its portal: on west, up first (level with where it set out), then across, the south first (its line is z 267)
  const choice = (fr: ReturnType<typeof frameOf>, p: Pos, y: number, way = '') => tunnelChoices(fr, p, y, way).map(stepToken);
  t.deepEqual(choice(WEST, MOUTH, 70), ['w', '^w', 'W', 's', 'n']);
  t.deepEqual(choice(WEST, at(-90, 69, 261), 70), ['w', '^w', 'W', 's', 'n'], 'under where it set out: up first');
  t.deepEqual(choice(WEST, at(-90, 72, 261), 70), ['w', 'W', '^w', 's', 'n'], 'over it: down first');
  t.deepEqual(choice(WEST, MOUTH, 70, 'wwssss'), ['w', '^w', 'W'], 'four across in a row: no more');
  // a diagonal bearing: its two headings, the one keeping nearer its line first, no step across
  t.deepEqual(choice(frameOf(OWN_BOX, 'north-west'), at(-80, 70, 262), 70), ['w', 'n', '^w', 'W', '^n', 'N']);
});

test('a scouting tunnel\'s step rules: rock to dig (open ground is the walk\'s), its bounds (its corridor, 256 out, its heights), no ancient debris, and the debris tunnel\'s (lava within 2, a zone or a portal of others within 16, its hut); a cave beside the way is the ground it breaks out to', (t) => {
  const rockAll = (blocks: Blocks, centre: Pos) => {
    const m = new Map(blocks.map(([p, b]) => [k(p), b]));
    return gridOf(p => m.get(k(p)) ?? 'netherrack', { x1: centre.x - 10, y1: centre.y - 10, z1: centre.z - 10, x2: centre.x + 10, y2: centre.y + 10, z2: centre.z + 10 });
  };
  const f = at(-100, 70, 261);
  const standing: Blocks = [[f, 'air'], [at(-100, 71, 261), 'air']];
  const v = { portal: OWN_BOX, zones: [] as Box[], placed: [] as Pos[], own: new Set([k(f), k(at(-100, 71, 261))]) };
  const fault = (blocks: Blocks, s: ScoutStep = { h: 'w', dy: 0 }, over = {}, from = f) => scoutStepFault(rockAll([...standing, ...blocks], from), WEST, from, s, { ...v, ...over });
  t.is(fault([]), null);
  t.regex(fault([[at(-101, 70, 261), 'air'], [at(-101, 71, 261), 'air']]) ?? '', /^open ground ahead/);
  t.is(fault([[at(-101, 70, 262), 'air'], [at(-101, 71, 262), 'air']]), null, 'a cave beside: the ground it breaks out to');
  t.regex(fault([[at(-103, 71, 261), 'lava']]) ?? '', /^lava within 2 ahead/);
  t.regex(fault([[at(-101, 70, 261), DEBRIS]]) ?? '', /^ancient debris ahead/);
  t.regex(fault([[at(-101, 72, 261), 'gravel']]) ?? '', /it falls/);
  t.regex(fault([], { h: 'w', dy: 0 }, { zones: [{ x1: -130, y1: 60, z1: 250, x2: -115, y2: 80, z2: 270 }] }) ?? '', /^within 16 of someone's build/);
  t.regex(fault([], { h: 'w', dy: 0 }, {}, at(-100, 70, 279)) ?? '', /^past its corridor/);
  t.regex(fault([], { h: 'w', dy: -1 }, {}, at(-100, 36, 261)) ?? '', /^off the heights/);
  t.regex(fault([], { h: 'w', dy: 0 }, {}, at(-335, 70, 266)) ?? '', /^256 out from its portal/);
  t.regex(fault([], { h: 'w', dy: 0 }, {}, at(-80, 70, 270)) ?? '', /its own hut/);
  t.regex(fault([[at(-102, 70, 262), 'cobblestone']], { h: 'w', dy: 0 }, { placed: [at(-102, 70, 262)] }) ?? '', /^someone's cobblestone/);
});

test('the bearing: one whose tunnel\'s face is open goes before the rest walked (an hour after its leg, not a day); a shut one waits its day as any; brain.json keeps the scouting tunnels (3 a bearing, their way\'s tokens, their plugs) and lets the rest go', (t) => {
  const w = setupWorld();
  const n = netherOf(w);
  Object.assign(n, { portal: { x: OWN.x, y: OWN.y, z: OWN.z }, linked: true, stage: 2 });
  walkedLegs(w, BEARINGS.map(b => b.name), T0);
  n.legs!.find(l => l.bearing === 'west')!.at = T0 - 2 * HOUR;
  n.scoutTunnels = { portal: { x: OWN.x, y: OWN.y, z: OWN.z }, list: [{ bearing: 'west', start: MOUTH, way: 'www', at: T0 - HOUR }] };
  const before = JSON.stringify(w);
  t.deepEqual(scoutBearing(w, T0), { bearing: 'west', why: "its tunnel's face open at nether (-79, 70, 261), 96 out" });
  t.is(JSON.stringify(w), before, 'a look only');
  n.scoutTunnels.list[0].shut = 'lava within 2 ahead';
  t.like(scoutBearing(w, T0), { decline: { cause: 'unneeded' } });
  // (from another portal: none of them)
  n.scoutTunnels.portal = { x: 0, y: 70, z: 0 };
  delete n.scoutTunnels.list[0].shut;
  t.like(scoutBearing(w, T0), { decline: { cause: 'unneeded' } });
  const live = liveWorld();
  live.nether = JSON.parse(JSON.stringify({
    stage: 2,
    scoutTunnels: {
      portal: { x: 1, y: 2, z: 3 },
      list: [
        { bearing: 'west', start: { x: 0, y: 70, z: 0 }, way: 'ww^wWn', at: T0, gaveUp: [{ x: 1, y: 2, z: 3 }, { x: 'no' }], failed: { x: 1, y: 1, z: 1 } },
        { bearing: 'west', start: { x: 0, y: 70, z: 1 }, way: 'w', at: T0, shut: 'x' },
        { bearing: 'west', start: { x: 0, y: 70, z: 2 }, way: 'w', at: T0 },
        { bearing: 'west', start: { x: 0, y: 70, z: 3 }, way: 'w', at: T0 },
        { bearing: 'up', start: { x: 0, y: 70, z: 0 }, way: 'w', at: T0 },
        { bearing: 'east', start: { x: 0, y: 70, z: 0 }, way: 'wx', at: T0 },
        { bearing: 'east', way: 'w', at: T0 }
      ],
      plugs: [{ x: 5, y: 6, z: 7 }, 'no']
    }
  }));
  const st = netherOf(live).scoutTunnels!;
  t.deepEqual(st.portal, { x: 1, y: 2, z: 3 });
  t.is(st.list.length, 3);
  t.deepEqual(st.list[0], { bearing: 'west', start: { x: 0, y: 70, z: 0 }, way: 'ww^wWn', at: T0, gaveUp: [{ x: 1, y: 2, z: 3 }], failed: { x: 1, y: 1, z: 1 } });
  t.like(st.list[1], { shut: 'x' });
  t.deepEqual(st.plugs, [{ x: 5, y: 6, z: 7 }]);
  const none = liveWorld();
  none.nether = JSON.parse(JSON.stringify({ stage: 2, scoutTunnels: { list: [] } }));
  t.is(netherOf(none).scoutTunnels, undefined);
});

test('Dec 4 live (06:09Z): its hut blown open (a few cobblestones on the frame), so no hut fits: the bare portal\'s cells are kept and a tunnel sets out west into the cliff from the ground by its portal', (t) => {
  const d = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'tests', 'fixtures', 'nether-hut-2026-12-04.json'), 'utf8')) as Grid;
  const LIVE: PortalShape = { x: -78, y: 91, z: 260, axis: 'x', width: 2, height: 3 };
  const box = boxOf(portalCells(LIVE));
  t.is(hutFromGround(d, LIVE), undefined, 'no hut as the setup builds them');
  const walls = bareWalls(d, LIVE);
  if (!walls) return t.fail('the bare portal not read');
  t.is(walls.keep.get('-78,91,260'), 'portal');
  t.is(walls.keep.get('-79,92,260'), 'frame');
  t.is(walls.keep.get('-78,89,260'), 'floor');
  t.is(walls.keep.get('-78,91,259'), 'arrival');
  t.is(walls.shell.size, 0);
  const v = { portal: box, zones: [] as Box[], placed: [] as Pos[], own: new Set<string>() };
  const west = frameOf(box, 'west');
  const reach = new Map([[k(at(-79, 91, 258)), { from: null, n: 0 }], [k(at(-78, 91, 258)), { from: null, n: 1 }]]);
  // as it was: nothing off its hut's ground, and its hut not known
  t.deepEqual(scoutMouth(d, west, reach, v), { why: "no ground it reached off its hut's" });
  // with the bare portal's rules: a level step west into the cliff
  const m = scoutMouth(d, west, reach, v, [], walls);
  t.like(m, { at: at(-79, 91, 258), s: { h: 'w', dy: 0 }, hut: true });
  // never its portal, frame, the ground under it or where it comes through
  t.regex(scoutStepFault(d, west, at(-78, 91, 258), { h: 's', dy: 0 }, v, { walls, opening: true }) ?? '', /^its hut's (arrival|portal|frame)/);
  // a bare portal not lit in its whole obsidian frame: none
  const unlit = { ...d, blocks: d.blocks.map(b => (b?.startsWith('nether_portal') ? 'air' : b)) };
  t.is(bareWalls(unlit, LIVE), undefined);
});

test.serial('Dec 4 09:01Z live: its hut blown open (the wall beside its door gone), so no hut fits: the first tunnel sets out from by the bare portal without a throw ("Cannot read properties of undefined (reading \'outside\')"), its portal and frame untouched', async (t) => {
  const blown: Blocks = [...ALCOVE, [at(-76, 70, 266), 'air'], [at(-76, 71, 266), 'air']];
  const { w, first, later, f } = await afterSetup(blown);
  onlyDue(w, 'north', later);
  const r = await scoutRun(f.ctx, HOUR, () => later);
  t.notRegex(r.text, /Cannot read properties/);
  t.true(f.said.some(x => /^scout: .*; a tunnel on to the north from by its portal at nether /.test(x)), f.said.filter(x => /scout:/.test(x)).join('\n'));
  for (const c of [...HUT.inside, ...HUT.frame, ...HUT.under]) t.is(f.get(NETHER, c), first.get(NETHER, c), k(c));
  t.is(scoutTunnelsFor(w).length, 1);
  t.is(f.state.dim, OVERWORLD);
});

test('Dec 4 12:59Z live: its own tunnel\'s cells are walked whatever the read round them (unread counts as lava to lavaBy; the read may stop short of a long tunnel), refused only for lava or fire touching them', (t) => {
  const north = frameOf(OWN_BOX, 'north');
  const tunnel = [at(-78, 70, 255), at(-78, 71, 255)];
  const base = netherGround();
  const m = new Map<string, string>(tunnel.map(p => [k(p), 'air'] as [string, string]));
  // (the read's box ends one past the tunnel's west wall: the cells 2 west of it are not read)
  const g = gridOf(p => m.get(k(p)) ?? base(p), { x1: -79, y1: 60, z1: 240, x2: -60, y2: 90, z2: 290 });
  const own = new Set([k(tunnel[0])]);
  t.false(scoutGround(g, north, [], SCOUT_REACH)(tunnel[0]), 'as ground: unread by it, refused');
  t.true(scoutGround(g, north, [], SCOUT_REACH, own)(tunnel[0]), 'its own tunnel: walked');
  const hot = gridOf(p => (k(p) === k(at(-77, 70, 255)) ? 'lava' : m.get(k(p)) ?? base(p)), { x1: -79, y1: 60, z1: 240, x2: -60, y2: 90, z2: 290 });
  t.false(scoutGround(hot, north, [], SCOUT_REACH, own)(tunnel[0]), 'lava touching it: refused');
});

test.serial('Dec 4 11:56Z / 13:01Z live: a step into a cell just dug that the careful walk will not take is steered into, and the tunnel goes on (no "could not step")', async (t) => {
  const { w, later, f } = await afterSetup(ALCOVE);
  onlyDue(w, 'north', later);
  const call = f.ctx.call;
  let refused = 0, steered = 0;
  (f.ctx as { call: GoalContext['call'] }).call = (async (m: string, p?: Record<string, unknown>) => {
    // (the fifth step north along its tunnel: the careful walk does not arrive)
    if (m === 'goto' && f.state.dim === NETHER && refused === 0 && Number(p?.x) === -78 && Number(p?.z) === 260 && Number(p?.y) === 70) { refused++; return { arrived: false }; }
    if (m === 'steer' && f.state.dim === NETHER) { steered++; f.state.pos = { x: Number(p!.x), y: Number(p!.y), z: Number(p!.z) }; return { arrived: true }; }
    return call(m, p);
  }) as GoalContext['call'];
  const r = await scoutRun(f.ctx, HOUR, () => later);
  t.is(refused, 1);
  t.is(steered, 1);
  t.notRegex(r.text, /could not step/);
  t.regex(r.text, /64 blocks of tunnel dug/);
});

test.serial('Dec 4 17:39Z live: a step onto soul sand (14/16 tall: the feet sink below the cell\'s floor) is a step taken: the goto\'s floored height a block low is no "could not step"', async (t) => {
  const { w, later, f } = await afterSetup(ALCOVE);
  onlyDue(w, 'north', later);
  const call = f.ctx.call;
  let sank = 0, steered = 0;
  (f.ctx as { call: GoalContext['call'] }).call = (async (m: string, p?: Record<string, unknown>) => {
    // (the fifth step north along its tunnel: it stands on soul sand, 2/16 into the cell under, and the bridge says not arrived)
    if (m === 'goto' && f.state.dim === NETHER && sank === 0 && Number(p?.x) === -78 && Number(p?.z) === 260 && Number(p?.y) === 70) {
      sank++;
      await call(m, p);
      f.state.pos = { x: -77.5, y: 69.875, z: 260.5 };
      return { arrived: false, at: { x: -78, y: 69, z: 260 } };
    }
    if (m === 'steer' && f.state.dim === NETHER) { steered++; return { arrived: false }; }
    return call(m, p);
  }) as GoalContext['call'];
  const r = await scoutRun(f.ctx, HOUR, () => later);
  t.is(sank, 1);
  t.is(steered, 0, 'arrived: no steer');
  t.notRegex(r.text, /could not step/);
  t.regex(r.text, /64 blocks of tunnel dug/);
  t.deepEqual(feetCell({ x: -77.5, y: 69.875, z: 260.5 }), { x: -78, y: 70, z: 260 });
  t.deepEqual(feetCell({ x: -77.5, y: 70, z: 260.5 }), { x: -78, y: 70, z: 260 }, 'on a full block');
  t.deepEqual(feetCell({ x: -77.5, y: 69.5, z: 260.5 }), { x: -78, y: 69, z: 260 }, 'on a slab: the slab\'s cell');
});
