import test from 'ava';
import sinon from 'sinon';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
// (the brain first: it loads the work queue's ladder before the rung's own module, the order the bot itself loads them in)
import { Brain, decide } from '../../src/client/brain/brain.js';
import { ToolFactory } from '../../src/tool-factory.js';
import { registerBrainTools } from '../../src/client/brain/brain-tools.js';
import { TRIP_URGENCY, pick, workGoals, type WorkTask } from '../../src/client/brain/work.js';
import { DAWN_URGENCY, LURE_BUDGET, dryNext, fitsMorning, lookNeedMs, lookPlan, lureNeed, lureSite, lureState, noteVerdict, prepStayIn, rungClock, tooFarFor, villagersTask } from '../../src/client/brain/villagemove.js';
import {
  FETCH_WAIT, FETCH_WAIT_MAX, JUDGE_V, WAIT_AGAIN, WAIT_MAX, fetchWait, freshFree, judgeVillage, lureOn, lureWaitHolds, noteSeen, partHolds, peekVillages, siteOpen, unseenDays, unseenWait, villagersLine, waitAgain,
  wholeFree, wholeLook,
  type Seen, type Verdict, type VillageLook, type VillageSite
} from '../../src/client/brain/village.js';
import { GAME_DAY, fetchLine, fetchOf, floorOk, need, peekFetch, startNeed, type FetchMemory, type Trip, type Ward } from '../../src/client/brain/fetch.js';
import { prep } from '../../src/client/brain/lure.js';
import { yard, type Pasture } from '../helpers/pasture.js';
import { lockAt } from '../../src/client/brain/villagerwalk.js';
import { kit } from '../../src/client/brain/chores.js';
import { activityAt } from '../../src/client/brain/schedule.js';
import type { ClientRuntime, InventoryItem } from '../../src/client/tools.js';
import type { Goal, Snapshot } from '../../src/client/brain/goals.js';
import type { Pos, WorldMemory } from '../../src/client/brain/memory.js';

/**
 * The villagers rung and the switches under the job-site lure (idle-plan V, S1 package B6): the rung's variants (a
 * prepared trip's `bring:` at its dawn, a whole `look:`, the searches), its gates (the halt, armed, a bad omen, the
 * clock), its urgency at dawn, the villages as the lure reads them (its own waits, the floor's count, the wards and the
 * lures' workers never a village), the work queue's stay-in for PREP, the villager-moves tool's switches, and the
 * brain's half (the wards brought up to its looks, a landmark the fetch holds kept, a live trip said first). With
 * `method` absent, as the bot runs, all of it is as before: the first rows pin that.
 *
 * The world is the live homestead of Nov 25 (the yard x -565..-533, z 2119..2215, the hall at (-561, 62, 2126) with
 * its gate H (-556, 63, 2134), the lock south of it as the shells goal built it), the west village's bell at
 * (-693, 69, 2262), 164 from home, judged free on a whole look.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const T0 = Date.UTC(2026, 10, 25, 16, 0, 0);
const HOME: Pos = { x: -549, y: 63, z: 2183 };
const YARD = { x1: -565, z1: 2119, x2: -533, z2: 2215, y: 62 };
const HALL = { x: -561, y: 62, z: 2126, width: 11, length: 9 };
const H: Pos = { x: -556, y: 63, z: 2134 };
const WEST: Pos = { x: -693, y: 69, z: 2262 };
const SOUTH_V: Pos = { x: -549, y: 64, z: 2400 };
const FAR_V: Pos = { x: -549, y: 64, z: 1800 };
const WEST_GATE: Pos = { x: -565, y: 63, z: 2183 };
const SOUTH_GATE: Pos = { x: -549, y: 63, z: 2215 };
const NORTH_GATE: Pos = { x: -549, y: 63, z: 2119 };
const SMITHING: Pos = { x: -541, y: 63, z: 2153 };
const LOCK = lockAt(H, 'south');
const WARD_UUID = 'ffeeb80c-1234-4abc-9def-0123456789ab';

/** A village site judged free on a whole look `ago` ms before T0, counted whole for the floor (none: no count). */
function freeSite(at: Pos, o: { ago?: number; villagers?: number; takers?: number; whole?: { ago: number; villagers: number; takes?: number } | null } = {}): VillageSite {
  const t = T0 - (o.ago ?? HOUR), v = o.villagers ?? 7;
  return {
    x: at.x, y: at.y, z: at.z, bells: 1, villagers: v, seenAt: t,
    judged: { at: t, kind: 'free', why: `${v} villagers, ${o.takers ?? 3} unemployed adult(s) to take`, v: JUDGE_V },
    area: { x1: at.x - 40, z1: at.z - 40, x2: at.x + 40, z2: at.z + 40 },
    ...(o.whole === null ? {} : { whole: { at: T0 - (o.whole?.ago ?? HOUR), villagers: o.whole?.villagers ?? v, takes: o.whole?.takes ?? 0 } })
  };
}

/** The fetch's record as the lead arms it for a trip: the lure, one trip armed, the lock and the ring read ready. */
const lureRecord = (over: Partial<FetchMemory> = {}): FetchMemory => ({ v: 1, method: 'lure', armed: 1, journal: [], wards: [], nextId: 1, shells: { at: T0, lock: [], ring: [] }, ...over });

/** The homestead with the lock standing, the moves on; `fetch` the record (none: as the bot runs today), the villages given. */
function world(o: { fetch?: FetchMemory; sites?: VillageSite[]; hall?: number } = {}): WorldMemory {
  return {
    landmarks: { chests: [], farmland: [] }, leash: 96, yard: { ...YARD }, chestItems: {}, lastDone: {},
    zones: {
      // (the fence's ring round the yard as it stands, its gates on the line: the yard whole, yardgates.ts yardWhy)
      fence: [{ x: YARD.x1, y: YARD.y, z: YARD.z1, width: YARD.x2 - YARD.x1 + 1, length: YARD.z2 - YARD.z1 + 1 }],
      hall: [{ ...HALL }], 'hall:gate': [{ ...H }], 'fence:gate': [{ ...WEST_GATE }, { ...SOUTH_GATE }, { ...NORTH_GATE }],
      'lock:gate': [{ ...LOCK.p }], 'lock:socket': [{ ...LOCK.socket }], 'lock:sill': [{ ...LOCK.sill }], 'lock:post': [{ ...LOCK.post }], 'lock:sout': [{ ...LOCK.sOut }],
      'lock:inside': LOCK.inside.map(c => ({ ...c }))
    },
    villagerMoves: true,
    villages: { sites: o.sites ?? [freeSite(WEST)], players: [], hall: { count: o.hall ?? 1, at: T0 - MINUTE } },
    ...(o.fetch ? { fetch: o.fetch } : {})
  } as WorldMemory;
}

/** A look at home by day, awake and well, at time of day `tod`. */
function look(tod: number, over: Partial<Snapshot> = {}): Snapshot {
  const items: InventoryItem[] = over.items ?? [];
  const counts = new Map<string, number>();
  for (const i of items) counts.set(i.name, (counts.get(i.name) ?? 0) + i.count);
  return {
    now: T0, timeOfDay: tod, activity: activityAt(tod), health: 20, food: 20, position: { ...HOME }, dimension: 'overworld', sleeping: false, raining: false,
    thundering: false, process: null, items, counts, slotsUsed: items.filter(i => i.slot < 36).length, home: { ...HOME, dimension: 'overworld' }, distHome: 0, ...over
  };
}

/** A trip PREP has made ready for the west village: out at dawn by the west gate. */
const prepared = (over: Partial<Trip> = {}): Trip => ({
  id: 3, kind: 'bring', site: 'village -693,2262', state: 'prep', beat: T0 - 2 * HOUR, prep: { read: T0 - 3 * HOUR, kit: T0 - 3 * HOUR, lifts: T0 - 2 * HOUR },
  prepared: { at: T0 - 2 * HOUR, day: 4 }, gate: { at: { ...WEST_GATE }, side: 'west', inner: { x: -563, y: 63, z: 2183 }, outer: { x: -567, y: 63, z: 2183 }, yard: 48 },
  spare: [], lure: 'fletching_table', avoid: [], times: {}, counts: { hops: 0, misses: 0, wedges: 0, pins: 0 }, ...over
});

const ward = (over: Partial<Ward> = {}): Ward => ({
  key: WARD_UUID, uuid: WARD_UUID, from: { site: 'village -693,2262', at: { x: -675, y: 71, z: 2249 } }, since: T0 - HOUR, bell: true, where: 'led',
  last: { at: { x: -600, y: 66, z: 2210 }, t: T0 - MINUTE, tod: 4000, health: 17, profession: 'fletcher' }, health0: 17, ...over
});

const ids = (s: Snapshot, w: WorldMemory) => villagersTask.variants(s, w).map(v => v.id);
const SEARCHES = ['north', 'east', 'south', 'west', 'north-east', 'south-east', 'south-west', 'north-west'];

// ------------------------------------------------------------------------------------------------ inert by default

test('with `method` absent (as the bot runs) the rung is as it was: the boat\'s move offered, no urgency of its own, no stay-in, the Villagers line and the gates unchanged', (t) => {
  for (const fetch of [undefined, lureRecord({ method: undefined }), lureRecord({ method: 'boat' })]) {
    const w = world({ fetch, sites: [freeSite(WEST), { ...freeSite(SOUTH_V), noBoat: { at: T0 - HOUR, why: 'a step up' } }] });
    t.false(lureOn(w));
    // (the boat's move for the west village; the south one waits on its boat way: the rails switch is off)
    t.deepEqual(ids(look(1000), w), ['village -693,2262', ...SEARCHES]);
    t.is(villagersTask.urgent!(look(23_600), w), undefined);
    t.is(prepStayIn(look(7000), w), undefined);
    t.is(villagersTask.ready(look(1000), w, 'village -693,2262'), null);
    t.notRegex(villagersLine(w, T0), /method lure|no usable village/);
    t.regex(villagersLine(w, T0), /^Villagers: moves on; the hall at/);
    t.true(siteOpen(w.villages!.sites[0], HOME, T0));
    t.false(siteOpen(w.villages!.sites[1], HOME, T0), 'the boat\'s own word still holds it');
  }
  // the work queue's urgency for the rung: 19 - rank, as before
  const [goal] = workGoals(() => undefined, [villagersTask], () => T0);
  t.is(goal.urgency!(look(23_600), world()), 19 - villagersTask.rank);
});

test('a verdict noted with `method` absent writes nothing the lure reads: no count for the floor, no count of equal waits', (t) => {
  const w = world({ sites: [freeSite(WEST, { whole: null })] });
  const site = w.villages!.sites[0];
  noteVerdict(w, site, villageLook(12, 12), freeVerdict(7), T0);
  t.is(site.whole, undefined);
  noteVerdict(w, site, villageLook(12, 12), { kind: 'wait', why: '4 villager(s) seen, 5 or more wanted' }, T0);
  t.is(site.judged!.n, undefined);
  noteVerdict(w, site, villageLook(7, 12), { kind: 'wait', why: 'not all of it seen yet (7 of 12 chunks)', unseen: true }, T0);
  t.is(site.judged!.unseen, undefined);
});

// ------------------------------------------------------------------------------------------------ the villages as the lure reads them

/** A look round the west village that saw `chunks` of `of` (`of` alike: the whole of it). */
const villageLook = (chunks: number, of: number): VillageLook => ({ bells: [{ ...WEST }], beds: [], jobs: [], seen: [], penned: new Set(), kinds: {}, looked: { chunks, of }, zones: [], players: [] });
const freeVerdict = (villagers: number): Verdict => ({
  kind: 'free', why: `${villagers} villagers, 3 unemployed adult(s) to take`, area: { x1: WEST.x - 40, z1: WEST.z - 40, x2: WEST.x + 40, z2: WEST.z + 40, y1: 50, y2: 90 },
  own: [], candidates: [], villagers, outposts: [], notes: []
});

test('siteOpen under the lure reads its own last word on a village (site.fetch) by its kind, never the boat\'s or the rails\'', (t) => {
  const s = freeSite(WEST);
  // the boat found no way home from it an hour ago: nothing to the lure
  t.true(siteOpen({ ...s, noBoat: { at: T0 - HOUR, why: 'a step up' } }, HOME, T0, 'lure'));
  const after = (kind: NonNullable<VillageSite['fetch']>['kind'], n: number, ago: number) => siteOpen({ ...s, fetch: { at: T0 - ago, ok: false, kind, why: 'x', n } }, HOME, T0, 'lure');
  t.false(after('no claim', 1, 6 * HOUR - 1));
  t.true(after('no claim', 1, 6 * HOUR));
  t.false(after('no claim', 2, 12 * HOUR - 1), 'nobody came twice in a row: 12 h');
  t.false(after('no way', 1, 72 * HOUR - 1));
  t.false(after('rival', 1, 72 * HOUR - 1));
  t.true(after('rival', 1, 72 * HOUR));
  t.false(after('no unemployed', 3, 24 * HOUR - 1), 'no unemployed adult: 24 h, never doubling');
  t.true(after('no unemployed', 3, 24 * HOUR));
  t.true(after('late', 4, 0), 'too late is the clock\'s, not the village\'s');
  t.is(fetchWait({ at: T0, ok: false, kind: 'no way', why: 'x', n: 9 }), FETCH_WAIT_MAX, 'capped at a week');
  t.is(fetchWait({ at: T0, ok: true, kind: 'no claim', why: 'a dry run measured the way', n: 1, pathLen: 210 }), 0);
  t.is(fetchWait({ at: 'yesterday', kind: 'no claim' }), 0, 'a word written by hand with no time holds nothing');
  t.is(FETCH_WAIT['no claim'], 6 * HOUR);
});

test('A4: under the lure a wait for the same reason doubles from the fourth in a row, up to a week (another reason starts again)', (t) => {
  const w = world({ fetch: lureRecord(), sites: [freeSite(WEST)] });
  const wait = (why: string, at: number) => {
    const site = w.villages!.sites[0];
    noteVerdict(w, site, villageLook(12, 12), { kind: 'wait', why }, at);
    return w.villages!.sites[0];
  };
  let site = wait('4 villager(s) seen, 5 or more wanted', T0);
  t.is(site.judged!.n, 1);
  site = wait('3 villager(s) seen, 5 or more wanted', T0 + 7 * HOUR);
  site = wait('4 villager(s) seen, 5 or more wanted', T0 + 14 * HOUR);
  t.is(site.judged!.n, 3, 'the same reason, its numbers aside');
  t.false(siteOpen(site, HOME, T0 + 14 * HOUR + WAIT_AGAIN - 1, 'lure'));
  t.true(siteOpen(site, HOME, T0 + 14 * HOUR + WAIT_AGAIN, 'lure'));
  site = wait('4 villager(s) seen, 5 or more wanted', T0 + 21 * HOUR);
  t.is(site.judged!.n, 4);
  t.false(siteOpen(site, HOME, T0 + 21 * HOUR + 2 * WAIT_AGAIN - 1, 'lure'), 'the fourth: 12 h');
  t.true(siteOpen(site, HOME, T0 + 21 * HOUR + 2 * WAIT_AGAIN, 'lure'));
  t.is(waitAgain({ n: 30 }), WAIT_MAX);
  t.is(waitAgain({}), WAIT_AGAIN);
  // the boat's rule is the old one: 6 h whatever the count
  t.true(siteOpen(site, HOME, T0 + 21 * HOUR + WAIT_AGAIN));
  site = wait('its bell not seen yet (every village has one at its meeting point)', T0 + 40 * HOUR);
  t.is(site.judged!.n, 1, 'another reason: from 1 again');
});

test('A13, F-15: a whole look counts the village for the floor; a quick look that sees part of it (3 of 5) does not lower the count', (t) => {
  const w = world({ fetch: lureRecord(), sites: [freeSite(WEST, { whole: null })] });
  let site = w.villages!.sites[0];
  t.like(floorOk(site, T0), { ok: false });
  site = noteVerdict(w, site, villageLook(132, 132), freeVerdict(7), T0)!;
  t.deepEqual(site.whole, { at: T0, villagers: 7, takes: 0 });
  site.whole!.takes = 2;
  t.like(floorOk(site, T0 + HOUR), { ok: true, left: 1, text: '1 take left at the floor of 5' });
  // the trip morning's look from one viewpoint: 42 of 121 chunks, 3 villagers in sight
  t.is(wholeLook(villageLook(42, 121), freeVerdict(3), T0 + HOUR), undefined);
  site = noteVerdict(w, site, villageLook(42, 121), { kind: 'wait', why: 'not all of it seen yet (42 of 121 chunks)', unseen: true }, T0 + HOUR)!;
  t.deepEqual(site.whole, { at: T0, villagers: 7, takes: 2 });
  t.like(floorOk(site, T0 + HOUR), { ok: true, left: 1 });
  t.truthy(freshFree(freeSite(WEST), T0));
  t.falsy(freshFree(freeSite(WEST, { ago: 72 * HOUR }), T0));
});

test('noteSeen: neither a ward nor a villager at work by a lure of the bot\'s founds a village by the yard', (t) => {
  const lure = { id: 4, trip: 3, k: 'lure' as const, at: { x: -620, y: 66, z: 2215 }, item: 'fletching_table', st: 'down' as const, role: 'hop' as const, t: T0 };
  const w = world({ fetch: lureRecord({ wards: [ward()], journal: [lure], nextId: 5 }), sites: [] });
  const villager = (id: number, at: Pos, uuid?: string): Seen => ({ id, name: 'villager', position: at, ...(uuid ? { uuid } : {}) });
  noteSeen(w, [villager(1, { x: -640.5, y: 64, z: 2230.5 }, WARD_UUID), villager(2, { x: -630.5, y: 66, z: 2240.5 }, 'b-uuid')], T0);
  t.deepEqual(peekVillages(w).sites, [], 'the ward 75 off the fence, and a villager 27 from the lure');
  noteSeen(w, [villager(3, { x: -720.5, y: 64, z: 2300.5 }, 'c-uuid')], T0);
  t.is(peekVillages(w).sites.length, 1, 'one 110 from the lure is a village\'s');
  // with no record (as the bot runs), the same look founds one as before
  const plain = world({ sites: [] });
  noteSeen(plain, [villager(1, { x: -640.5, y: 64, z: 2230.5 }, WARD_UUID)], T0);
  t.is(peekVillages(plain).sites.length, 1);
});

// ------------------------------------------------------------------------------------------------ the rung's variants

test('the lure\'s variants: a whole look first where the floor has no count, none once it has one (PREP\'s then), a prepared trip\'s bring alone at its dawn; never the boat\'s move', (t) => {
  let w = world({ fetch: lureRecord(), sites: [freeSite(WEST, { whole: null })] });
  t.deepEqual(ids(look(1000), w), ['look:village -693,2262', ...SEARCHES]);
  t.like(villagersTask.variants(look(1000), w)[0], { first: true, dist: 164 });
  t.regex((lureSite(look(7000), w) as { why: string }).why, /not counted whole yet: a whole look first/);
  // counted whole an hour ago: no look; tomorrow's trip is PREP's (care's row 10)
  w = world({ fetch: lureRecord() });
  t.deepEqual(ids(look(1000), w), SEARCHES);
  const go = lureSite(look(7000), w);
  t.like(go, { variant: 'village -693,2262' });
  t.true(('needS' in go) && go.needS > 300 && go.needS <= 460, JSON.stringify(go));
  // a free word that will be 72 h old by the trip's 9000 tomorrow (22 min on, at 7000: a game day is 20 min): a look first
  w = world({ fetch: lureRecord(), sites: [freeSite(WEST, { ago: 72 * HOUR - 10 * MINUTE })] });
  t.deepEqual(ids(look(7000), w), ['look:village -693,2262', ...SEARCHES]);
  t.like(lureState(w, w.villages!.sites[0], look(7000), HOME), { kind: 'look' });
  // no unemployed adult at a look under a day old: nothing a look would change; a day on, looked at again
  w = world({ fetch: lureRecord(), sites: [freeSite(WEST, { takers: 0, ago: 2 * HOUR })] });
  t.like(lureState(w, w.villages!.sites[0], look(7000), HOME), { kind: 'wait' });
  t.deepEqual(ids(look(7000), w), SEARCHES);
  w = world({ fetch: lureRecord(), sites: [freeSite(WEST, { takers: 0, ago: 25 * HOUR })] });
  t.like(lureState(w, w.villages!.sites[0], look(7000), HOME), { kind: 'look' });
  // no take left at the floor: wait
  w = world({ fetch: lureRecord(), sites: [freeSite(WEST, { whole: { ago: HOUR, villagers: 7, takes: 3 } })] });
  t.like(lureState(w, w.villages!.sites[0], look(7000), HOME), { kind: 'wait', why: 'the village at (-693, 69, 2262): 7 seen, 3 taken: no take left at the floor of 5' });
  // prepared: the bring alone, its need the trip's own (its gate and yard way), 115 s more for the day's clock
  w = world({ fetch: lureRecord({ trip: prepared() }) });
  const v = villagersTask.variants(look(23_600), w);
  t.deepEqual(v.map(x => x.id), ['bring:village -693,2262']);
  const need = lureNeed(w, w.villages!.sites[0], HOME, prepared()).s;
  t.deepEqual(v[0], { id: 'bring:village -693,2262', dist: 164, first: true, needMs: (need + 115) * 1000 });
  // under way, or a villager out: nothing (the care's), and said so
  for (const trip of [prepared({ state: 'hop', prepared: undefined }), undefined]) {
    w = world({ fetch: lureRecord({ ...(trip ? { trip } : {}), wards: trip ? [] : [ward({ where: 'astray' })] }) });
    t.deepEqual(villagersTask.variants(look(3000), w), []);
    t.regex(villagersTask.none!(look(3000), w).text, trip ? /trip 3 is hop \(the villager care's\)/ : /a villager is on its way/);
  }
});

/** The west village as the judge last saw it live on Nov 28 (140 x 122: its box with the markers' 16 round it 172 x 154, 132 chunks), wanting a whole look. */
const liveWest = (): VillageSite => ({ ...freeSite(WEST, { whole: null }), area: { x1: -773, z1: 2204, x2: -634, z2: 2325 } });

test('LIVE Nov 28 20:06Z (the west village looked at from 6900, 75 of its 132 chunks seen, the day spent): a whole look sets out only with the day\'s time for the walk out, every viewpoint its village needs and the walk home; declined and said, nothing written, offered again at the next day\'s start', (t) => {
  const site = liveWest(), w = world({ fetch: lureRecord(), sites: [site] });
  const plan = lookPlan(site, HOME);
  t.is(plan.viewpoints.length, 4, 'four viewpoints round it');
  // (the variant's own need is the whole look's: the work queue's hour and budget read it)
  const v = villagersTask.variants(look(6900), w)[0];
  t.deepEqual(v, { id: 'look:village -693,2262', dist: 164, first: true, needMs: plan.ms });
  t.true(plan.ms > lookNeedMs(164) + 2 * MINUTE, `${plan.ms} against one viewpoint's ${lookNeedMs(164)}`);
  const before = structuredClone(w);
  t.deepEqual(villagersTask.ready(look(6900), w, v.id), {
    cause: 'late', text: `villagers: a whole look at the village at (-693, 69, 2262) needs ${Math.ceil(plan.ms / 1000)} s (4 viewpoints round it), 190 s in hand: on a morning`
  });
  // (the rung does not set out on it: the searches go on meanwhile, the first in its turn; nothing written)
  t.like(pick(villagersTask, look(6900), w), { variant: 'north' });
  t.deepEqual(w, before, 'nothing written');
  // the next day's start: offered, and the rung's first
  t.is(villagersTask.ready(look(23_600), w, v.id), null);
  t.like(pick(villagersTask, look(23_600), w), { variant: v.id });
  // at the limit (the plan and the 15 s the work queue keeps in hand) it sets out; a second later it is the next day's
  const limit = 11_000 - Math.ceil((plan.ms + 15_000) / 50);
  t.is(villagersTask.ready(look(limit), w, v.id), null);
  t.like(villagersTask.ready(look(limit + 20), w, v.id), { cause: 'late' });
  // a village the walk out's end sees whole (its box 93 x 93 round its bell): no viewpoint, its need as before, set out on at 6900
  const small: VillageSite = { ...freeSite(WEST, { whole: null }), area: { x1: WEST.x - 30, z1: WEST.z - 30, x2: WEST.x + 30, z2: WEST.z + 30 } };
  const w2 = world({ fetch: lureRecord(), sites: [small] });
  t.deepEqual(lookPlan(small, HOME).viewpoints, []);
  t.like(villagersTask.variants(look(6900), w2)[0], { id: 'look:village -693,2262', needMs: lookNeedMs(Math.hypot(WEST.x - HOME.x, WEST.z - HOME.z)) });
  t.is(villagersTask.ready(look(6900), w2, 'look:village -693,2262'), null);
});

test('LIVE Nov 28: a whole look the run\'s own time cannot hold is not begun (said; untried, so the same variant comes first next time): nothing walked', async (t) => {
  const site = liveWest(), w = world({ fetch: lureRecord(), sites: [site] });
  const calls: string[] = [], said: string[] = [];
  const ctx = {
    s: look(6900), world: w, signal: new AbortController().signal, progress: (l: string) => { said.push(l); }, gain: () => undefined, save: () => undefined,
    status: async () => ({ inWorld: true, username: 'Bot', screen: null, position: { ...HOME }, timeOfDay: 6900, dimension: 'overworld' }),
    call: async (m: string) => { calls.push(m); return {}; }, act: async (tool: string) => { calls.push(tool); return { ok: true, text: '' }; }
  } as unknown as Parameters<WorkTask['run']>[0];
  const need = Math.ceil(lookPlan(site, HOME).ms / 1000);
  const r = await villagersTask.run(ctx, 'look:village -693,2262', 190_000, () => T0);
  const text = `a whole look at the village at (-693, 69, 2262) needs ${need} s (4 viewpoints round it), 190 s in hand: on a morning`;
  t.deepEqual(r, { gain: 0, text, untried: true });
  t.deepEqual(said, [`villagers: not looking: ${text}`]);
  t.deepEqual(calls, ['world.entities'], 'the hall counted, nothing else');
  t.is(w.villages!.sites[0].judged!.kind, 'free', 'its word as it was');
});

// ------------------------------------------------------------------------------------------------ a look cut short, a wait for what it could not see

/** Real ms from `at` (time of day `tod` then) to the start of the day `k` mornings on (WORK_AT 23500), as the clock runs with no night slept through. */
const morning = (at: number, tod: number, k = 1): number => at + ((((23_500 - tod) % 24_000) + 24_000) % 24_000) * 50 + (k - 1) * GAME_DAY;
/** The live west village's marks: its bell, and four beds at the corners of the area the judge last saw (140 x 122). */
const WEST_MARKS = [{ ...WEST, name: 'bell' }, ...[[-749, 2228], [-658, 2228], [-749, 2301], [-658, 2301]].map(([x, z]) => ({ x, y: 68, z, name: 'white_bed' }))];

/**
 * The rung's whole look at the west village (liveWest) on a scripted bridge, run as the brain runs it (work.ts's
 * wrapper: the gate, the hour, the budget, the marks booked, the walk home), set out at time of day `tod`: no fence gate
 * on the records (out and home by go-home's own way), the bot walking at `pace` blocks a second (the plan counts 3; the
 * scans take no time), the scans seeing 75 of the village's 132 chunks from its middle and 12 more from each viewpoint
 * walked to (never all of it: 123 at the four). The clock runs with the walks, the time of day with it.
 */
function westLook(o: { tod: number; pace: number; site?: VillageSite }) {
  const site = o.site ?? liveWest(), w = world({ fetch: lureRecord(), sites: [site] });
  delete w.zones!['fence:gate'];
  const clk = { now: T0 };
  const tod = () => (o.tod + Math.floor((clk.now - T0) / 50)) % 24_000;
  let pos: Pos = { ...HOME }, viewpoints = 0;
  const calls: string[] = [], said: string[] = [];
  const villagers: Seen[] = [0, 1, 2, 3, 4, 5, 6].map(i => ({ id: 300 + i, name: 'villager', position: { x: WEST.x + 3 + 2 * i, y: 69, z: WEST.z - 4 + i }, profession: i < 3 ? 'none' : 'farmer' }));
  const walk = (to: { x: number; z: number }, y = 69) => { clk.now += Math.round(Math.hypot(to.x - pos.x, to.z - pos.z) / o.pace * 1000); pos = { x: to.x, y, z: to.z }; };
  const ctx = {
    s: look(o.tod), world: w, signal: new AbortController().signal, progress: (l: string) => { said.push(l); }, gain: () => undefined, save: () => undefined,
    status: async () => ({ inWorld: true, username: 'Bot', screen: null, position: { ...pos }, timeOfDay: tod(), dimension: 'overworld', health: 20, food: 20, spawn: { x: 0, y: 64, z: 0 } }),
    call: async (m: string, p: Record<string, unknown> = {}) => {
      calls.push(m);
      if (m === 'goto') {
        // (a walk to one of the look's corners: one more viewpoint seen from)
        if (WEST_MARKS.slice(1).some(b => Math.abs(b.x - Number(p.x)) <= 1 && Math.abs(b.z - Number(p.z)) <= 1)) viewpoints++;
        walk({ x: Number(p.x), z: Number(p.z) });
        return { arrived: true };
      }
      if (m === 'world.entities') return { entities: villagers.filter(v => Math.hypot(v.position!.x - pos.x, v.position!.z - pos.z) <= Number(p.maxDistance ?? 32)) };
      if (m === 'foreign.marks') return p.match ? { at: WEST_MARKS.map(b => ({ ...b })) } : { kinds: {}, chunks: 75 + 12 * viewpoints, of: 132 };
      if (m === 'foreign.banners') return { at: [] };
      if (m === 'foreign.zones') return { zones: [] };
      return {};
    },
    act: async (tool: string) => {
      calls.push(tool);
      if (tool === 'go-home') { walk(HOME, HOME.y); return { ok: true, text: 'Arrived home' }; }
      return { ok: true, text: '' };
    }
  } as unknown as Parameters<WorkTask['run']>[0];
  const [goal] = workGoals(() => undefined, [villagersTask], () => clk.now);
  return { w, site, ctx, goal, clk, tod, calls, said, viewpoints: () => viewpoints };
}
const LOOK_ID = 'look:village -693,2262', LOOK_KEY = `villagers:${LOOK_ID}`;

// (serial, as the wrappers' runs here: the work queue's run under way is one per process)
test.serial('LIVE Nov 28 (75 of 132 chunks, the day\'s clock): a look the run\'s time cuts short writes no wait for what it had no time to see; its word stands, no dry mark, said; the next day\'s start offers it again, the gate deciding', async (t) => {
  // set out at the latest start the gate allows for its 315 s (4399), and walked at half the pace the plan counts
  // (round a lake, up a hill): two viewpoints seen from, the third not reached in what the run had left
  const plan = lookPlan(liveWest(), HOME);
  const limit = 11_000 - Math.ceil((plan.ms + 15_000) / 50);
  const L = westLook({ tod: limit, pace: 1.5 });
  const word = structuredClone(L.site.judged);
  t.like(pick(villagersTask, look(limit), L.w), { variant: LOOK_ID });
  const text = await L.goal.run(L.ctx);
  const said = 'the run\'s time ran out looking round the village at (-693, 69, 2262) (99 of 132 chunks seen): no wait for what it had no time to see, its word stays (free); looked at again at the next day\'s start';
  t.is(text, `[${LOOK_ID}] ${said}; back home`);
  t.is(L.viewpoints(), 2, 'two viewpoints walked to, the run\'s time out before the third');
  t.true(L.said.includes(`villagers: ${said}`));
  const site = L.w.villages!.sites[0];
  t.deepEqual(site.judged, word, 'its earlier word stands: no wait for what the look had no time to see');
  t.is(site.whole, undefined);
  t.is(L.w.work?.dry[LOOK_KEY], undefined, 'no dry mark: one of 20 min, a game day, held it past the next morning');
  t.is(peekFetch(L.w).why?.look?.text, said, 'what came of it counted for the Fetch: line');
  // the rest of the day: offered, but the gate has no time for it (the searches go on)
  const end = L.clk.now, endTod = L.tod();
  t.like(villagersTask.ready(look(endTod, { now: end }), L.w, LOOK_ID), { cause: 'late' });
  // the next day's start: offered first, and the gate lets it go
  const next = look(23_600, { now: morning(end, endTod) + 5000 });
  t.deepEqual(ids(next, L.w), [LOOK_ID, ...SEARCHES]);
  t.like(pick(villagersTask, next, L.w), { variant: LOOK_ID });
  // (it has no word at all: none is written either, and the next day offers it the same)
  const bare = westLook({ tod: limit, pace: 1.5, site: { ...liveWest(), judged: undefined } });
  t.regex(await bare.goal.run(bare.ctx), /no wait for what it had no time to see, it has no word yet; looked at again at the next day's start; back home$/);
  t.is(bare.w.villages!.sites[0].judged, undefined);
  t.like(pick(villagersTask, look(23_600, { now: morning(bare.clk.now, bare.tod()) + 5000 }), bare.w), { variant: LOOK_ID });
});

test.serial('a whole-time look that still could not see all of the village (its four viewpoints walked, 123 of 132 chunks) waits to the next day\'s start only, a game day at most, and leaves no dry mark; the look is offered again then', async (t) => {
  const L = westLook({ tod: 23_600, pace: 3 });
  const text = await L.goal.run(L.ctx);
  t.is(L.viewpoints(), 4);
  t.is(text, `[${LOOK_ID}] looked at the village at (-693, 69, 2262) (123 of 132 chunks seen): not all of it seen yet (123 of 132 chunks); looked at again at the next day's start; back home`);
  const j = L.w.villages!.sites[0].judged!;
  t.like(j, { kind: 'wait', why: 'not all of it seen yet (123 of 132 chunks)', n: 1, unseen: true });
  t.is(L.w.work?.dry[LOOK_KEY], undefined, 'its village\'s own hold is the wait: no dry mark beside it');
  const at = j.at, tod = L.tod();
  // the rest of that day: held (no look offered, the searches go on)
  t.false(siteOpen(L.site, HOME, at + 1000, 'lure', tod + 20));
  t.deepEqual(ids(look(10_000, { now: morning(at, tod) - (13_500 * 50) }), L.w), SEARCHES);
  t.deepEqual(ids(look(23_400, { now: morning(at, tod) - 5000 }), L.w), SEARCHES);
  // the next day's start: open, offered first and set out on
  const next = look(23_600, { now: morning(at, tod) + 5000 });
  t.deepEqual(ids(next, L.w), [LOOK_ID, ...SEARCHES]);
  t.like(pick(villagersTask, next, L.w), { variant: LOOK_ID });
  // after a night slept through (the clock from bedtime to 0): the morning is the next day's start all the same,
  // though a game day of real time has not gone by
  const slept = at + (12_542 - tod) * 50 + 100 * 50;
  t.true(slept - at < GAME_DAY);
  t.like(pick(villagersTask, look(100, { now: slept }), L.w), { variant: LOOK_ID });
  // with no time of day to tell the morning by: a game day of real time, no more
  t.false(siteOpen(L.site, HOME, at + GAME_DAY - 1, 'lure'));
  t.true(siteOpen(L.site, HOME, at + GAME_DAY, 'lure'));
  t.false(lureWaitHolds(j, at + GAME_DAY, 6000), 'a game day at most, whatever the hour');
});

test('four equal waits for what the looks could not see in a row double from the fourth (2, 4... game days, to a morning), up to WAIT_MAX; another reason starts again at one day', (t) => {
  const w = world({ fetch: lureRecord(), sites: [liveWest()] });
  // the looks each at 2000, a morning apart
  const atDay = (d: number) => T0 + d * GAME_DAY;
  const wait = (why: string, d: number) => noteVerdict(w, w.villages!.sites[0], villageLook(75, 132), { kind: 'wait', why, unseen: true }, atDay(d))!;
  let site = wait('not all of it seen yet (75 of 132 chunks)', 0);
  site = wait('not all of it seen yet (90 of 132 chunks)', 1);
  site = wait('not all of it seen yet (88 of 132 chunks)', 2);
  t.like(site.judged, { n: 3, unseen: true });
  t.is(unseenDays(site.judged!), 1);
  t.false(siteOpen(site, HOME, morning(atDay(2), 2000) - 5000, 'lure', 23_400));
  t.true(siteOpen(site, HOME, morning(atDay(2), 2000) + 5000, 'lure', 23_600), 'the third: the next morning still');
  site = wait('not all of it seen yet (75 of 132 chunks)', 3);
  t.like(site.judged, { n: 4, unseen: true });
  t.is(unseenDays(site.judged!), 2);
  t.false(siteOpen(site, HOME, morning(atDay(3), 2000) + 5000, 'lure', 23_600), 'the fourth: not the next morning');
  t.false(siteOpen(site, HOME, morning(atDay(3), 2000, 2) - 5000, 'lure', 23_400));
  t.true(siteOpen(site, HOME, morning(atDay(3), 2000, 2) + 5000, 'lure', 23_600), 'the morning two days on');
  t.false(siteOpen(site, HOME, atDay(3) + 2 * GAME_DAY - 1, 'lure'));
  t.true(siteOpen(site, HOME, atDay(3) + 2 * GAME_DAY, 'lure'), 'two game days at most');
  site = wait('not all of it seen yet (75 of 132 chunks)', 6);
  t.is(unseenDays(site.judged!), 4);
  t.false(siteOpen(site, HOME, morning(atDay(6), 2000, 3) + 5000, 'lure', 23_600));
  t.true(siteOpen(site, HOME, morning(atDay(6), 2000, 4) + 5000, 'lure', 23_600));
  // capped as the other waits: a week's game days, its morning no later than a week on
  const long = { at: T0, kind: 'wait' as const, why: 'its bell not seen yet (every village has one at its meeting point)', n: 30, unseen: true as const };
  t.is(unseenDays(long), WAIT_MAX / GAME_DAY);
  t.true(lureWaitHolds(long, T0 + WAIT_MAX - 1));
  t.false(lureWaitHolds(long, T0 + WAIT_MAX));
  t.true(lureWaitHolds(long, morning(T0, 2000, WAIT_MAX / GAME_DAY) - 5000, 23_400));
  t.false(lureWaitHolds(long, morning(T0, 2000, WAIT_MAX / GAME_DAY) + 5000, 23_600));
  // another reason: from one again, one day
  site = wait('its bell not seen yet (every village has one at its meeting point)', 20);
  t.like(site.judged, { n: 1, unseen: true });
  t.true(siteOpen(site, HOME, morning(atDay(20), 2000) + 5000, 'lure', 23_600));
});

test('under the lure a wait for anything but what the look could not see keeps its 6 h (doubling as before); the judge\'s unseen words, and only those, read as unseen', (t) => {
  const w = world({ fetch: lureRecord(), sites: [liveWest()] });
  const at = T0, next = morning(at, 2000) + 5000;
  for (const why of ['4 villager(s) seen, 5 or more wanted', '2 illager(s) about (a pillager at (-700, 70, 2270)): no move by pillagers', 'the world spawn not read']) {
    const site = noteVerdict(w, w.villages!.sites[0], villageLook(132, 132), { kind: 'wait', why }, at)!;
    t.is(site.judged!.unseen, undefined, why);
    t.false(siteOpen(site, HOME, next, 'lure', 23_600), `${why}: not the next morning`);
    t.false(siteOpen(site, HOME, at + WAIT_AGAIN - 1, 'lure', 23_600));
    t.true(siteOpen(site, HOME, at + WAIT_AGAIN, 'lure', 23_600), `${why}: 6 h`);
  }
  // beside it, a wait for what the look could not see at the same hour is open at the next morning
  const unseen = noteVerdict(w, w.villages!.sites[0], villageLook(75, 132), { kind: 'wait', why: 'not all of it seen yet (75 of 132 chunks)', unseen: true }, at)!;
  t.true(siteOpen(unseen, HOME, next, 'lure', 23_600));
  // the judge's own words: its two unseen waits read so, its others not
  const look0: VillageLook = { ...villageLook(132, 132), seen: [0, 1, 2].map(i => ({ id: i, name: 'villager', position: { x: WEST.x + i, y: 69, z: WEST.z } })), spawn: { x: 0, z: 0 } };
  const words: Verdict[] = [judgeVillage({ ...look0, looked: { chunks: 75, of: 132 } }), judgeVillage({ ...look0, bells: [], beds: [{ ...WEST }] }), judgeVillage(look0), judgeVillage({ ...look0, unread: ['the world spawn'] })];
  t.deepEqual(words.map(v => v.kind === 'wait' && [v.why, !!v.unseen]), [
    ['not all of it seen yet (75 of 132 chunks)', true], ['its bell not seen yet (every village has one at its meeting point)', true],
    ['3 villager(s) seen, 5 or more wanted', false], ['the world spawn not read', false]
  ]);
  t.deepEqual(words.map(v => unseenWait({ kind: v.kind, why: v.why })), [true, true, false, false], 'read by their words alone (a word stored before the flag)');
  t.is(waitAgain({ n: 4 }), 2 * WAIT_AGAIN);
});

test('LIVE Nov 28: the word brain.json holds (the west village\'s "not all of it seen yet (75 of 132 chunks)" at 20:07Z, no flag; the one of Nov 23 by (-748, 1874)) opens its village at once after the deploy, nothing edited; the look offered again', (t) => {
  const at = Date.parse('2026-11-28T20:07:36.340Z'), deploy = Date.parse('2026-11-28T22:12:00Z');
  const west: VillageSite = {
    x: -693, y: 69, z: 2262, villagers: 5, seenAt: Date.parse('2026-11-28T21:28:48.563Z'), bells: 1, beds: 10, jobs: 3,
    judged: { at, kind: 'wait', why: 'not all of it seen yet (75 of 132 chunks)', v: 4, n: 1 },
    noBoat: { at: Date.parse('2026-11-23T20:37:18.932Z'), why: 'no way round: straight on, a wall at (-660, 70, 2228); it got no nearer than 21' }
  };
  const south: VillageSite = { x: -748, y: 64, z: 1874, villagers: 3, seenAt: Date.parse('2026-11-28T20:56:38.386Z'), bells: 1, beds: 0, jobs: 4, judged: { at: Date.parse('2026-11-23T20:00:49.340Z'), kind: 'wait', why: 'not all of it seen yet (63 of 70 chunks)', v: 4 } };
  const w = world({ fetch: lureRecord(), sites: [west, south] });
  // (the look's dry mark of that run, 20 min: long run out)
  w.work = { dry: { [LOOK_KEY]: { n: 1, at: at + 301 } }, next: {}, sites: {}, pen: {}, tier: 0 } as unknown as WorldMemory['work'];
  t.true(unseenWait(west.judged!), 'read by its words');
  for (const tod of [undefined, 23_600, 3000, 9000]) t.true(siteOpen(west, HOME, deploy, 'lure', tod), String(tod));
  t.true(siteOpen(south, HOME, deploy, 'lure', 9000));
  t.like(lureState(w, west, look(23_600, { now: deploy }), HOME), { kind: 'look' });
  t.like(pick(villagersTask, look(23_600, { now: deploy }), w), { variant: LOOK_ID });
  // (the boat's rule would have held it to 02:07Z)
  t.false(siteOpen(west, HOME, deploy, { on: false }));
});

// ------------------------------------------------------------------------------------------------ a part look under a whole look's free word

/**
 * A look round the west village that saw `chunks` of its `of` (Nov 29: 120 of 121, 129 of 132): its bell, the four
 * beds at the corners of its area, its seven villagers by the bell (three unemployed), nothing of anyone's, the spawn far.
 */
const partLook = (chunks: number, of: number, over: Partial<VillageLook> = {}): VillageLook => ({
  bells: [{ ...WEST }], beds: WEST_MARKS.slice(1).map(b => ({ x: b.x, y: b.y, z: b.z })), jobs: [],
  seen: [0, 1, 2, 3, 4, 5, 6].map(i => ({ id: 300 + i, name: 'villager', position: { x: WEST.x + 3 + 2 * i, y: 69, z: WEST.z - 4 + i }, profession: i < 3 ? 'none' : 'farmer', level: 1 })),
  penned: new Set(), kinds: {}, looked: { chunks, of }, zones: [], players: [], spawn: { x: 0, z: 0 }, ...over
});

test('LIVE Nov 29 (05:09Z 120 of 121 chunks, 06:46Z 129 of 132): under the lure a look that saw only part of the village leaves the free word of its whole look standing (Nov 28 23:07Z, 121 of 121), its area and its count for the floor with it; the look noted beside it; freshFree still, PREP\'s state still prep', (t) => {
  const w = world({ fetch: lureRecord() });
  const site = w.villages!.sites[0];
  const word = structuredClone(site.judged), area = structuredClone(site.area), whole = structuredClone(site.whole);
  t.true(wholeFree(site, T0), 'a whole look\'s free word: its count of the same look');
  for (const [chunks, of, at] of [[120, 121, T0 - 50 * MINUTE], [129, 132, T0 - 20 * MINUTE]]) {
    const look = partLook(chunks, of);
    const v = judgeVillage(look);
    t.like(v, { kind: 'wait', why: `not all of it seen yet (${chunks} of ${of} chunks)`, unseen: true });
    noteVerdict(w, site, look, v, at);
  }
  const kept = peekVillages(w).sites[0];
  t.is(peekVillages(w).sites.length, 1);
  t.deepEqual(kept.judged, word, 'the free word stands');
  t.deepEqual(kept.area, area, 'its area too (the part looks drew 140 x 122)');
  t.deepEqual(kept.whole, whole, 'and the floor\'s count');
  // (with the ground they judged on: the whole look's area joined to theirs, the beds at its corners and 24 round)
  t.deepEqual(kept.partial, { at: T0 - 20 * MINUTE, chunks: 129, of: 132, n: 2, area: { x1: -773, z1: 2204, x2: -634, z2: 2325 } }, 'the part looks noted, two in a row');
  t.truthy(freshFree(kept, T0));
  t.like(lureState(w, kept, look(7000), HOME), { kind: 'prep' });
  t.like(lureSite(look(7000), w), { variant: 'village -693,2262' }, 'PREP prepares tomorrow\'s trip on it');
  t.false(ids(look(1000), w).includes(LOOK_ID), 'no look wanted: the searches go on');
  // the next word written drops the note: a whole look's
  noteVerdict(w, kept, partLook(132, 132), judgeVillage(partLook(132, 132)), T0);
  t.is(peekVillages(w).sites[0].partial, undefined);
  t.like(peekVillages(w).sites[0].whole, { at: T0, villagers: 7, takes: 0 });
  // with `method` absent the boat's rule is as it was: the wait written
  const plain = world({ sites: [freeSite(WEST)] });
  noteVerdict(plain, plain.villages!.sites[0], partLook(129, 132), judgeVillage(partLook(129, 132)), T0);
  t.like(peekVillages(plain).sites[0].judged, { kind: 'wait', why: 'not all of it seen yet (129 of 132 chunks)' });
});

test.serial('LIVE Nov 29 05:07Z, the rung\'s look: set out for a site of the west village\'s villagers 70 from its bell (outside the area its whole look drew), it saw part of the village; the whole look\'s word stands, said ("seen ... of 132; the whole look of ... stands"), that site folded into the village\'s, no dry mark; PREP\'s next', async (t) => {
  // the area the whole look drew (121 chunks), and the site of its villagers outside it
  const L = westLook({ tod: 23_600, pace: 3, site: { ...freeSite(WEST), area: { x1: -760, z1: 2202, x2: -636, z2: 2325 } } });
  L.w.villages!.sites.push({ x: -763, y: 70, z: 2255, villagers: 1, seenAt: T0 - 30 * MINUTE });
  const word = structuredClone(L.site.judged), area = structuredClone(L.site.area), whole = structuredClone(L.site.whole);
  const id = 'look:village -763,2255';
  t.deepEqual(ids(look(23_600), L.w), [id, ...SEARCHES], 'the site of its villagers wants a look (no word of its own)');
  const text = await L.goal.run(L.ctx);
  t.regex(text, /^\[look:village -763,2255\] looked at the village at \(-693, 69, 2262\): seen (\d+) of 132; the whole look of Nov 25 15:00Z stands \(free: 7 villagers, 3 unemployed adult\(s\) to take\); for a trip: ready to prepare; back home$/);
  const sites = peekVillages(L.w).sites;
  t.is(sites.length, 1, 'one village, one site');
  t.deepEqual(sites[0].judged, word);
  t.deepEqual(sites[0].area, area);
  t.deepEqual(sites[0].whole, whole);
  t.like(sites[0].partial, { of: 132, n: 1 });
  t.is(L.w.work?.dry[`villagers:${id}`], undefined, 'no dry mark');
  t.is(peekFetch(L.w).why?.look, undefined, 'nothing in the way of a trip to count');
  t.like(lureState(L.w, sites[0], look(7000, { now: L.clk.now }), HOME), { kind: 'prep' });
});

test('a part look 73 h after the whole look writes its wait as before (the free word too old to stand); at 71 h 50 min it stands, and a look the trip still wants (the word too old by its 9000) is held to the next morning, not walked out to again that day', (t) => {
  const part = () => partLook(129, 132);
  const w73 = world({ fetch: lureRecord(), sites: [freeSite(WEST, { ago: 73 * HOUR, whole: { ago: 73 * HOUR, villagers: 7 } })] });
  noteVerdict(w73, w73.villages!.sites[0], part(), judgeVillage(part()), T0);
  const s73 = peekVillages(w73).sites[0];
  t.like(s73.judged, { kind: 'wait', why: 'not all of it seen yet (129 of 132 chunks)', unseen: true, n: 1 });
  t.is(s73.partial, undefined);
  t.falsy(freshFree(s73, T0));
  t.like(s73.whole, { villagers: 7 }, 'the count kept, as ever');
  // a free word with no count of its own whole look (none for the floor: a look first all the same): the wait written
  const bare = world({ fetch: lureRecord(), sites: [freeSite(WEST, { whole: null })] });
  noteVerdict(bare, bare.villages!.sites[0], part(), judgeVillage(part()), T0);
  t.like(peekVillages(bare).sites[0].judged, { kind: 'wait', unseen: true });
  // 71 h 50 min: it stands
  const ago = 72 * HOUR - 10 * MINUTE;
  const w = world({ fetch: lureRecord(), sites: [freeSite(WEST, { ago, whole: { ago, villagers: 7 } })] });
  noteVerdict(w, w.villages!.sites[0], part(), judgeVillage(part()), T0);
  const site = peekVillages(w).sites[0];
  t.like(site.judged, { kind: 'free', at: T0 - ago });
  t.deepEqual(site.partial, { at: T0, chunks: 129, of: 132, n: 1, area: { x1: -773, z1: 2204, x2: -634, z2: 2325 } });
  // (over 72 h old by tomorrow's 9000: the trip wants a whole look first, but not again the same day)
  t.like(lureState(w, site, look(7000), HOME), { kind: 'look' });
  t.true(partHolds(site, T0, 7000));
  t.false(ids(look(7000), w).includes(LOOK_ID));
  const next = look(23_600, { now: morning(T0, 7000) + 5000 });
  t.false(partHolds(site, next.now, next.timeOfDay));
  t.deepEqual(ids(next, w), [LOOK_ID, ...SEARCHES], 'the next day\'s start: looked at again');
});

test('a part look that finds something that changes the word still writes it: someone\'s (two villagers used: a setup in use) over the free word; another build, a player\'s marks, a player seen since, illagers, fewer than 5 villagers, the bell gone, an outpost: its wait as before; what the whole look noted already, its numbers aside, and nothing new: the free word stands', (t) => {
  const named = (l: VillageLook): VillageLook => ({ ...l, seen: l.seen.map((e, i) => (i < 2 ? { ...e, named: true, customName: `Bob${i}` } : e)) });
  const after = (l: VillageLook, site = freeSite(WEST)) => {
    const w = world({ fetch: lureRecord(), sites: [site] });
    noteVerdict(w, w.villages!.sites[0], l, judgeVillage(l), T0);
    return peekVillages(w).sites[0];
  };
  const base = partLook(129, 132);
  // someone's: written over the free word, for good
  const theirs = after(named(base));
  t.like(theirs.judged, { kind: 'theirs', rule: 'villager', v: JUDGE_V });
  t.regex(theirs.judged!.why, /^2 villagers used by a player: /);
  t.falsy(freshFree(theirs, T0));
  t.false(siteOpen(theirs, HOME, T0, 'lure'));
  // what changes the word else: the look's own wait, as before the rule
  const barn = { x1: WEST.x - 30, y1: 64, z1: WEST.z + 45, x2: WEST.x - 20, y2: 72, z2: WEST.z + 55, markers: 40, surface: true, sample: 'cobblestone', all: { cobblestone: 30, chest: 2 } };
  const outpost = { x1: WEST.x + 60, y1: 64, z1: WEST.z - 10, x2: WEST.x + 70, y2: 90, z2: WEST.z, markers: 42, surface: true, sample: 'dark_oak_planks', all: { dark_oak_planks: 40, white_wall_banner: 2 }, ominous: 2 };
  const changes: [string, VillageLook][] = [
    ['another build', { ...base, zones: [barn] }],
    ['a player\'s marks', { ...base, kinds: { oak_sign: 1 } }],
    ['a player seen since', { ...base, players: [{ x: WEST.x + 10, z: WEST.z, at: T0 - MINUTE }] }],
    ['illagers', { ...base, seen: [...base.seen, { id: 900, name: 'pillager', position: { x: WEST.x + 20, y: 69, z: WEST.z } }] }],
    ['fewer than 5 villagers', { ...base, seen: base.seen.slice(0, 4) }],
    ['the bell gone', { ...base, bells: [] }],
    ['a bell elsewhere, its own gone', { ...base, bells: [{ x: WEST.x + 30, y: 69, z: WEST.z }] }],
    ['an outpost by it', { ...base, zones: [outpost] }]
  ];
  for (const [what, l] of changes) {
    const s2 = after(l);
    t.like(s2.judged, { kind: 'wait', unseen: true }, what);
    t.falsy(freshFree(s2, T0), what);
    t.is(s2.partial, undefined, what);
  }
  // nothing new: it stands; a player the whole look saw (its word says so) seen as before, the same
  t.like(after(base).judged, { kind: 'free' });
  const seenBefore = { ...freeSite(WEST), judged: { ...freeSite(WEST).judged!, why: '7 villagers, 3 unemployed adult(s) to take; noted: a player was seen 0 from it, at (-683, 2262) (14:30)' } };
  const s3 = after({ ...base, players: [{ x: WEST.x + 10, z: WEST.z, at: T0 - 90 * MINUTE }] }, seenBefore);
  t.like(s3.judged, { kind: 'free', why: seenBefore.judged.why });
  t.like(s3.partial, { chunks: 129, of: 132 });
});

test('a part look that counts fewer villagers in the whole look\'s area than that look did, less the takes since, writes its wait as before: counted 7 whole and 5 now (the floor\'s count gives 3 takes, the newer 1), a whole look counts them again first; with 2 taken since, 5 seen, the word stands', (t) => {
  const base = partLook(129, 132), five = { ...base, seen: base.seen.slice(0, 5) };
  const after = (site: VillageSite) => {
    const w = world({ fetch: lureRecord(), sites: [site] });
    noteVerdict(w, w.villages!.sites[0], five, judgeVillage(five), T0);
    return { w, site: peekVillages(w).sites[0] };
  };
  const seven = after(freeSite(WEST));
  t.like(seven.site.judged, { kind: 'wait', why: 'not all of it seen yet (129 of 132 chunks)', unseen: true, n: 1 });
  t.is(seven.site.partial, undefined);
  t.falsy(freshFree(seven.site, T0));
  t.like(seven.site.whole, { villagers: 7, takes: 0 }, 'the count kept, as ever');
  t.like(lureState(seven.w, seven.site, look(7000), HOME), { kind: 'look' });
  t.like(lureSite(look(7000), seven.w), { why: 'no village known open to a trip (the searches go on)' }, 'no trip prepared on the 7');
  // (2 taken since the whole look's 7: 5 left, as many as this look saw)
  const taken = after(freeSite(WEST, { whole: { ago: HOUR, villagers: 7, takes: 2 } }));
  t.like(taken.site.judged, { kind: 'free', at: T0 - HOUR });
  t.like(taken.site.partial, { at: T0, chunks: 129, of: 132, n: 1 });
  t.like(floorOk(taken.site, T0), { ok: true, left: 1 });
});

test('a part look whose own site is someone\'s, though it covers not the bell (70 off, its area short of it; or 90 off with none), never gives its word up: the look\'s word is written as ever, someone\'s kept and the village with it; from the free site the word stands, the site someone\'s 90 off as it was, and the one 70 off, inside the ground the look judged on, takes the village in', (t) => {
  const word: NonNullable<VillageSite['judged']> = { at: T0 - 2 * HOUR, kind: 'theirs', why: '2 villagers used by a player: Bob0, Bob1 (named)', rule: 'villager', v: JUDGE_V };
  const theirsAt = (x: number, area?: VillageSite['area']): VillageSite => ({ x, y: 70, z: 2255, villagers: 2, seenAt: T0 - 2 * HOUR, judged: { ...word }, ...(area ? { area } : {}) });
  const part = partLook(129, 132);
  for (const [what, mine] of [
    ['70 off, its area short of the bell', theirsAt(-763, { x1: -790, z1: 2230, x2: -757, z2: 2280 })],
    ['90 off, no area', theirsAt(-783)]
  ] as const) {
    const w = world({ fetch: lureRecord(), sites: [freeSite(WEST), structuredClone(mine)] });
    t.is(peekVillages(w).sites.length, 2, `${what}: two villages as it stands`);
    noteVerdict(w, w.villages!.sites[1], part, judgeVillage(part), T0);
    const sites = peekVillages(w).sites;
    t.deepEqual(sites.map(q => q.judged), [word], `${what}: someone's, the village's one word`);
    t.false(siteOpen(sites[0], HOME, T0, 'lure'), what);
    t.like(lureSite(look(7000), w), { why: 'no village known open to a trip (the searches go on)' }, `${what}: no trip prepared on it`);
  }
  // the same look from the free site's own run: the word stands, and the site someone's 90 off (no part of the
  // ground it judged on) is as it was
  const far = theirsAt(-783);
  const w = world({ fetch: lureRecord(), sites: [freeSite(WEST), structuredClone(far)] });
  noteVerdict(w, w.villages!.sites[0], part, judgeVillage(part), T0);
  const [west, theirs] = peekVillages(w).sites;
  t.like(west, { x: WEST.x, z: WEST.z, judged: { kind: 'free' }, partial: { chunks: 129, of: 132, n: 1 } });
  t.deepEqual(theirs, far);
  // (the one 70 off lies in that ground, x -773 on: a site of the village, and the fold keeps its word first)
  const near = world({ fetch: lureRecord(), sites: [freeSite(WEST), theirsAt(-763, { x1: -790, z1: 2230, x2: -757, z2: 2280 })] });
  noteVerdict(near, near.villages!.sites[0], part, judgeVillage(part), T0);
  t.deepEqual(peekVillages(near).sites.map(q => q.judged), [word]);
});

test('LIVE Nov 29 05:07Z on: a villager seen at the village\'s edge after a part look left its whole look\'s word standing (x -765, outside the area that look drew, 72 from the bell) is this village, not a site of its own looked at again the same day', (t) => {
  // (the area the whole look drew, 121 chunks)
  const w = world({ fetch: lureRecord(), sites: [{ ...freeSite(WEST), area: { x1: -760, z1: 2202, x2: -636, z2: 2325 } }] });
  noteVerdict(w, w.villages!.sites[0], partLook(129, 132), judgeVillage(partLook(129, 132)), T0 - 10 * MINUTE);
  t.like(peekVillages(w).sites[0], { judged: { kind: 'free' }, area: { x1: -760, z1: 2202, x2: -636, z2: 2325 }, partial: { n: 1 } });
  // (a look round on the walk home: world.entities)
  t.true(noteSeen(w, [{ id: 400, name: 'villager', position: { x: -765, y: 70, z: 2256 }, profession: 'none' }], T0));
  const sites = peekVillages(w).sites;
  t.is(sites.length, 1, 'one village, one site');
  t.like(sites[0], { x: WEST.x, z: WEST.z, judged: { kind: 'free' } });
  t.deepEqual(ids(look(1000), w), SEARCHES, 'no look offered that day: the searches go on');
  t.like(lureSite(look(7000), w), { variant: 'village -693,2262' }, 'PREP\'s, on the whole look\'s word');
});

test('A9: a village past one morning\'s reach is neither brought from nor looked at; the line says it needs the relay, and that no usable village is known (A2)', (t) => {
  const w = world({ fetch: lureRecord(), sites: [freeSite(FAR_V, { whole: null })] });
  const st = lureState(w, w.villages!.sites[0], look(1000), HOME);
  t.like(st, { kind: 'far' });
  t.regex(st.why, /too far for one morning \(383 from home: needs \d+ s, a morning has 460 s\): needs the relay/);
  t.deepEqual(ids(look(1000), w), SEARCHES);
  t.regex((lureSite(look(7000), w) as { why: string }).why, /needs the relay/);
  const line = villagersLine(w, T0, tooFarFor(w, HOME));
  t.regex(line, /^Villagers: moves on, method lure; /);
  t.regex(line, /1 free but too far for one morning \(needs the relay\)/);
  t.regex(line, /no usable village known within 640 \(the searches go on; none at all: the cure route, which needs brewing\)/);
  // the boat's word is the boat's (its day reaches about 447 by land)
  t.regex(villagersLine(world({ sites: [freeSite({ x: -549, y: 64, z: 1680 })] }), T0, tooFarFor(world(), HOME)), /free but too far for a day's move/);
});

test('A8: two villages, the nearer by its need first; the one whose trip came to nothing waits by its kind, and the other is prepared for meanwhile', (t) => {
  const w = world({ fetch: lureRecord(), sites: [freeSite(SOUTH_V), freeSite(WEST)] });
  t.like(lureSite(look(7000), w), { variant: 'village -693,2262' });
  const west = w.villages!.sites[1];
  west.fetch = { at: T0, ok: false, kind: 'no claim', why: 'nobody came to three spots', n: 1 };
  t.like(lureSite(look(7000), w), { variant: 'village -549,2400' });
  t.like(lureSite(look(7000, { now: T0 + 6 * HOUR }), w), { variant: 'village -693,2262' });
  west.fetch.n = 2;
  t.like(lureSite(look(7000, { now: T0 + 6 * HOUR }), w), { variant: 'village -549,2400' });
  t.regex(villagersLine(w, T0 + 6 * HOUR), /free, waiting \(no claim\)/);
});

test('B4, B8: the wards on their way count toward the hall; a halt, not armed, a trip or a ward on the records, the lock not ready: no trip prepared, said', (t) => {
  // two in the hall and one led: stocked
  let w = world({ fetch: lureRecord({ wards: [ward()] }), hall: 2 });
  t.deepEqual(villagersTask.variants(look(1000), w), []);
  t.deepEqual(villagersTask.none!(look(1000), w), { cause: 'stocked', text: 'the hall has 2 villagers and 1 on its way (3 wanted)' });
  w = world({ fetch: lureRecord({ wards: [ward({ where: 'astray' })] }), hall: 2 });
  t.not(villagersTask.none!(look(1000), w).cause, 'stocked', 'one astray is not on its way');
  const why = (f: Partial<FetchMemory>, o: { hall?: number } = {}) => (lureSite(look(7000), world({ fetch: lureRecord(f), ...o })) as { why?: string }).why;
  t.is(why({ halt: { at: T0, why: 'ward ffee is astray' } }), 'HALT: ward ffee is astray');
  t.is(why({ armed: 0 }), 'not armed (villager-moves {arm: 1} lets one trip begin)');
  t.is(why({ armed: undefined }), 'not armed (villager-moves {arm: 1} lets one trip begin)');
  t.is(why({ trip: prepared({ prepared: undefined }) }), 'trip 3 is prep');
  t.is(why({ wards: [ward({ where: 'astray' })] }), '1 ward(s) on the records: the care\'s first');
  t.is(why({ shells: { at: T0, lock: ['the socket at (-554, 63, 2135) is air'], ring: [] } }), 'the lock is not ready: the socket at (-554, 63, 2135) is air');
  t.is(why({ shells: { at: T0, lock: [], ring: ['the ring\'s gate reads open'] } }), 'the portal\'s ring is not ready: the ring\'s gate reads open');
  t.is(why({ shells: undefined }), 'the lock and the portal\'s ring not read yet');
  t.is(why({}, { hall: 3 }), 'the hall has 3 villagers (3 wanted)');
  t.is(why({ method: 'boat' }), 'the method is not the lure (villager-moves {method: "lure"})');
});

test('B1, B3, B8: a prepared trip sets out only dry, armed, with no halt and no bad omen, and with the clock\'s time for it (the start rule\'s words)', (t) => {
  const w = (f: Partial<FetchMemory> = {}) => world({ fetch: lureRecord({ trip: prepared(), ...f }) });
  const bring = 'bring:village -693,2262';
  t.is(villagersTask.ready(look(23_600), w(), bring), null);
  t.like(villagersTask.ready(look(23_600, { raining: true }), w(), bring), { cause: 'late', text: 'raining: no villager is moved in the rain' });
  t.like(villagersTask.ready(look(23_600), w({ halt: { at: T0, why: 'stopped at the bell' } }), bring), { cause: 'hold', text: 'villagers: HALT (stopped at the bell): no trip sets out until the lead clears it (villager-moves {halt:false})' });
  t.like(villagersTask.ready(look(23_600), w({ armed: 0 }), bring), { cause: 'hold', text: 'villagers: not armed: no trip sets out (villager-moves {arm: 1} lets one)' });
  const omen = look(23_600, { effects: [{ name: 'bad_omen', amplifier: 0, seconds: 5000 }] });
  t.like(villagersTask.ready(omen, w(), bring), { cause: 'hold', text: 'villagers: bad omen on the bot: no trip sets out (the village it walks into would be raided)' });
  // the clock: the need in hand at 23600, not at 3000
  const need = lureNeed(w(), freeSite(WEST), HOME, prepared()).s;
  const late = villagersTask.ready(look(3000), w(), bring);
  t.like(late, { cause: 'late' });
  t.is(late!.text, `villagers: the trip needs ${need} s to have it in the lock by 8700, ${Math.floor((8700 - 3000) / 20)} s left: tomorrow`);
  // a search or a look is no trip: none of the trip's gates
  t.is(villagersTask.ready(look(3000), w({ armed: 0 }), 'north'), null);
});

test('the start rule as the bring\'s gate asks it (fetch.ts startNeed, B2\'s flag): a trip sets out only with what its first hop\'s rule 3 asks in hand too; at the limit it goes, a second on it is tomorrow\'s', (t) => {
  const w = world({ fetch: lureRecord({ trip: prepared() }) });
  const bring = 'bring:village -693,2262';
  const { s, parts } = lureNeed(w, freeSite(WEST), HOME, prepared());
  t.is(s, startNeed(parts));
  t.true(s >= need(parts), 'never less than the lock shut by 8700 with the margin');
  // the west village's first hop has 1.3 x its way home left: that binds, not the 45 s margin
  t.true(s > need(parts), `${s} against ${need(parts)}`);
  const limit = 8700 - s * 20, tod = (limit + 24_000) % 24_000;
  t.is(villagersTask.ready(look(tod), w, bring), null);
  t.like(villagersTask.ready(look(tod + 20), w, bring), { cause: 'late' });
  t.true(fitsMorning(s));
});

// ------------------------------------------------------------------------------------------------ the dawn and the afternoon

test('B16 (B "urgent at dawn"): the prepared trip\'s dawn is over the kit and the stash (71); with the start rule failing it is the rung\'s own again, and the kit goes first', (t) => {
  const w = world({ fetch: lureRecord({ trip: prepared() }) });
  // the kit wants (a home chest not looked into), the stash would too: a run's haul in the pockets
  w.landmarks.chests = [{ x: -545, y: 63, z: 2185 }];
  const stash: Goal = { name: 'stash', priority: 60, timeoutMs: 1000, retryMs: 1000, wants: () => '20/36 slots used', run: async () => 'put away' };
  const goals: Goal[] = [kit, stash, ...workGoals(() => undefined, [villagersTask], () => T0)];
  const dawn = look(23_600);
  t.truthy(kit.wants(dawn, w));
  t.is(villagersTask.urgent!(dawn, w), DAWN_URGENCY);
  const rung = goals.find(g => g.name === 'work: villagers')!;
  t.is(rung.urgency!(dawn, w), 71);
  t.like(decide(dawn, w, goals, new Map()), { goal: rung });
  t.regex(decide(dawn, w, goals, new Map())!.reason, /^bring:village -693,2262: 164 blocks out/);
  // too late for it (3000): no urgency of its own, and it does not want; the kit first
  const late = look(3000);
  t.is(villagersTask.urgent!(late, w), undefined);
  t.is(decide(late, w, goals, new Map())!.goal, kit);
  // no prepared trip: the rung's own urgency
  t.is(rung.urgency!(dawn, world({ fetch: lureRecord() })), 19 - villagersTask.rank);
  t.is(LURE_BUDGET, 9 * MINUTE);
});

// (serial: the work queue's run under way is one per process, and a brain's tick elsewhere in this file clears it)
test.serial('S1 review N11: from its set-out to the first flip (out, survey, first) the rung\'s run stays at the dawn\'s 71, over the kit (70), smelt (66) and the stash; from the hop on (the lead\'s hold) and with the method absent it is TRIP_URGENCY as ever', async (t) => {
  const running = async (w: WorldMemory, during: (goal: Goal) => void) => {
    let release: (r: { gain: number; text: string }) => void = () => undefined;
    // the rung itself, its run held until the test lets it end
    const task: WorkTask = { ...villagersTask, run: () => new Promise(res => { release = res; }) };
    const [goal] = workGoals(() => undefined, [task], () => T0);
    const ctx = {
      s: look(23_600), world: w, signal: new AbortController().signal, progress: () => undefined, gain: () => undefined, save: () => undefined,
      status: async () => ({ inWorld: true, username: 'Bot', screen: null, position: { ...HOME }, timeOfDay: 23_600, dimension: 'overworld' }),
      call: async () => ({}), act: async () => ({ ok: true, text: '' })
    } as unknown as Parameters<Goal['run']>[0];
    const done = goal.run(ctx);
    for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r));
    during(goal);
    release({ gain: 0, text: 'ran' });
    await done;
  };
  const w = world({ fetch: lureRecord({ trip: prepared() }) });
  const dawn = look(23_600);
  await running(w, goal => {
    t.is(goal.urgency!(dawn, w), DAWN_URGENCY, 'prepared, setting out');
    for (const state of ['out', 'survey', 'first'] as const) {
      (w.fetch as FetchMemory).trip!.state = state;
      t.is(goal.urgency!(dawn, w), DAWN_URGENCY, state);
      t.true(goal.urgency!(dawn, w) > kit.priority, `${state}: the kit does not cut it`);
    }
    (w.fetch as FetchMemory).trip!.state = 'hop';
    t.is(goal.urgency!(dawn, w), TRIP_URGENCY, 'the lead\'s hold keeps it from here');
  });
  // inert: the method absent, a trip on the records or not, the running rung is the trip's 58
  const boat = world({ fetch: lureRecord({ method: undefined, trip: prepared({ state: 'out', prepared: undefined }) }) });
  await running(boat, goal => t.is(goal.urgency!(dawn, boat), TRIP_URGENCY));
});

test('S1 review #24: the rung\'s lure trip sleeps on a clock its run\'s end cuts short (the exit handler runs inside the brain\'s 5 s, not beside the next goal)', async (t) => {
  const ac = new AbortController();
  const clk = rungClock({ signal: ac.signal }, { now: () => T0, began: T0, budgetMs: MINUTE, enough: () => false });
  t.is(clk.now(), T0);
  t.is(clk.budgetMs, MINUTE);
  // (by the order of events, not by a time: the pasture tests beside it hold this worker's event loop for seconds)
  const nap = clk.sleep(20_000);
  ac.abort();
  const how = await Promise.race([nap.then(() => 'slept', (e: Error) => `cut: ${e.message}`), new Promise<string>(res => setImmediate(() => res('still asleep')))]);
  t.is(how, 'cut: aborted', 'ended at the abort, before the next turn of the event loop');
  await t.throwsAsync(clk.sleep(10), { message: 'aborted' }, 'given up already: no wait at all');
  // a run that goes on sleeps its time
  const live = rungClock({ signal: new AbortController().signal }, { now: () => T0, began: T0, budgetMs: MINUTE, enough: () => false });
  const t1 = Date.now();
  await live.sleep(40);
  t.true(Date.now() - t1 >= 30);
});

test('S1 follow-up R2: no trip is prepared or set out on a yard that is not whole: lureSite (PREP, the stay-in, care\'s row 10) and the bring say the yard; a trip whose gate is off the fence holds the bring', (t) => {
  const prepAt = look(7000), dawn = look(23_600), bring = 'bring:village -693,2262';
  t.true('site' in lureSite(prepAt, world({ fetch: lureRecord() })), 'the whole yard: the west village');
  const grown = (w: WorldMemory) => { w.fenceMove = { side: 'north', old: { ...YARD } }; w.yard = { ...YARD, z1: YARD.z1 - 16 }; return w; };
  t.deepEqual(lureSite(prepAt, grown(world({ fetch: lureRecord() }))), { why: 'the yard is not whole: the fence is moving out to the north' });
  const down = world({ fetch: lureRecord() });
  delete down.zones!.fence;
  t.deepEqual(lureSite(prepAt, down), { why: 'the yard is not whole: the fence is not up round the yard as it stands (being rebuilt)' });
  t.is(prepStayIn(prepAt, grown(world({ fetch: lureRecord() }))), undefined, 'no stay-in for a trip that cannot be prepared');
  // the bring: whole, it goes; the yard grown under the prepared trip, held, and no dawn urgency
  t.is(villagersTask.ready(dawn, world({ fetch: lureRecord({ trip: prepared() }) }), bring), null);
  const held = grown(world({ fetch: lureRecord({ trip: prepared() }) }));
  t.deepEqual(villagersTask.ready(dawn, held, bring), { cause: 'hold', text: 'villagers: the yard is not whole: the fence is moving out to the north: no trip sets out' });
  t.is(villagersTask.urgent!(dawn, held), undefined);
  // the trip's west gate gone from the records (the yard whole by the rest of them)
  const gone = world({ fetch: lureRecord({ trip: prepared() }) });
  gone.zones!['fence:gate'] = gone.zones!['fence:gate']!.filter(g => g.x !== WEST_GATE.x);
  t.deepEqual(villagersTask.ready(dawn, gone, bring), { cause: 'hold', text: 'villagers: the trip\'s west gate (-565, 63, 2183) is no longer on the yard\'s fence: no trip sets out' });
});

/** A stand-in rung that goes `reach` out. */
const rung = (reach: WorkTask['reach']): WorkTask => ({
  name: `out ${reach}`, rank: 6, reach, room: 'yard', budgetMs: MINUTE, variants: () => [{ id: 'there', dist: reach === 'yard' ? 0 : 60 }], ready: () => null,
  run: async () => ({ gain: 0, text: 'ran' })
});

test('B15, 6.3: from 6000 the rungs that leave the yard stay in while tomorrow\'s trip is owed its reads and kit; bounded by the switches, once a day, and inert without the lure', (t) => {
  const far = rung('far'), yard = rung('yard');
  const held = (s: Snapshot, w: WorldMemory, task = far) => { const c = pick(task, s, w); return 'decline' in c ? c.decline : undefined; };
  let w = world({ fetch: lureRecord() });
  t.deepEqual(held(look(7000), w), { cause: 'hold', text: 'out far: staying in to prepare tomorrow\'s villager trip (the village at (-693, 69, 2262))' });
  t.is(held(look(7000), w, yard), undefined, 'the yard\'s rungs go on');
  t.is(held(look(5900), w), undefined, 'before 6000');
  // PREP under way, its kit not packed: held; packed: free to go
  w = world({ fetch: lureRecord({ trip: prepared({ prepared: undefined, prep: { read: T0 } }) }) });
  t.regex(held(look(7000), w)!.text, /trip 3: its kit not packed yet/);
  w = world({ fetch: lureRecord({ trip: prepared({ prepared: undefined, prep: { read: T0, kit: T0 } }) }) });
  t.is(held(look(7000), w), undefined);
  // PREP declined today: the afternoon is the chores'
  w = world({ fetch: lureRecord({ why: { prep: { at: T0 - 10 * MINUTE, n: 1, text: 'a free fletching_table stands in the hall' } } }) });
  t.is(held(look(7000), w), undefined);
  w = world({ fetch: lureRecord({ why: { prep: { at: T0 - GAME_DAY, n: 1, text: 'a free fletching_table stands in the hall' } } }) });
  t.truthy(held(look(7000), w));
  // not armed, halted, moves off, no village: nothing held
  for (const f of [{ armed: 0 }, { halt: { at: T0, why: 'x' } }] as Partial<FetchMemory>[]) t.is(held(look(7000), world({ fetch: lureRecord(f) })), undefined);
  w = world({ fetch: lureRecord() });
  w.villagerMoves = false;
  t.is(prepStayIn(look(7000), w), undefined);
  t.is(held(look(7000), world({ fetch: lureRecord(), sites: [] })), undefined);
  t.is(held(look(7000), world()), undefined, 'without the lure');
});

// ------------------------------------------------------------------------------------------------ the switches and the brain's half

/** A runtime that answers as the bridge does for the brain's looks: the blocks given (air elsewhere), the entities given. */
function fakeRuntime(o: { tod: number; blocks?: Map<string, string | null>; entities?: () => Seen[] }) {
  const calls: string[] = [];
  const rt = {
    actions: {},
    call: (async (method: string, p: Record<string, number> = {}) => {
      calls.push(method);
      if (method === 'inventory') return { items: [] };
      if (method === 'world.region') {
        const out: (string | null)[] = [];
        for (let y = 0; y < p.height; y++) for (let z = 0; z < p.length; z++) for (let x = 0; x < p.width; x++) {
          const k = `${p.x + x},${p.y + y},${p.z + z}`;
          out.push(o.blocks?.has(k) ? o.blocks.get(k)! : 'air');
        }
        return { blocks: out };
      }
      if (method === 'world.entities') return { entities: o.entities?.() ?? [] };
      return {};
    }) as ClientRuntime['call'],
    status: async () => ({ inWorld: true, username: 'Bot', screen: null, position: { ...HOME }, block: { ...HOME }, timeOfDay: o.tod, hashedSeed: '1', dimension: 'overworld', sleeping: false, health: 20, food: 20 }),
    home: () => ({ ...HOME, dimension: 'overworld' }),
    lastDeath: () => undefined, setManualHook: () => undefined, builtNear: () => [], setHomeZone: () => undefined,
    restoreBlock: async () => undefined, adoptStates: () => undefined, protectBuilt: () => undefined
  } as unknown as ClientRuntime;
  return { rt, calls };
}

/** A brain in the homestead (its world filled in from `w` after the first look), autonomy on, no goals of its own. */
async function brainIn(w: WorldMemory, o: { tod?: number; blocks?: Map<string, string | null>; entities?: () => Seen[]; now?: () => number } = {}) {
  const { rt, calls } = fakeRuntime({ tod: o.tod ?? 3000, blocks: o.blocks, entities: o.entities });
  const brain = new Brain(rt, { tickMs: 1e9, goals: [], now: o.now ?? (() => T0) });
  brain.setEnabled(true);
  await brain.tick();
  const mem = brain.worldMemory()!;
  for (const k of Object.keys(mem)) delete (mem as unknown as Record<string, unknown>)[k];
  Object.assign(mem, structuredClone(w));
  return { brain, rt, calls, world: mem };
}

/** The brain's own tools on a stub server: a tool by name, its text (and whether it answered as an error). */
function brainTools(brain: Brain, rt: ClientRuntime) {
  const server = { tool: sinon.stub() } as unknown as McpServer;
  registerBrainTools(new ToolFactory(server, { checkConnectionAndReconnect: sinon.stub().resolves({ connected: true }) }), brain, rt);
  const calls = (server.tool as sinon.SinonStub).getCalls();
  return async (name: string, args: Record<string, unknown> = {}) => {
    const r = await calls.find(c => c.args[0] === name)!.args[3](args) as { content: { text: string }[]; isError?: boolean };
    return { text: r.content.map(c => c.text).join('\n'), error: !!r.isError };
  };
}

test('villager-moves (5.5): the method, arm, dry, a halt cleared, the bell, a ward let go; said in the log with who; "free" refused and nothing changed; the rails retired under the lure', async (t) => {
  const w = world({ fetch: { v: 1, journal: [], wards: [ward({ where: 'astray' }), ward({ key: 'aaaa1111-2222', uuid: 'aaaa1111-2222', where: 'lock' })], nextId: 1, halt: { at: T0, why: 'ward ffee is astray' } } });
  const { brain, rt, world: mem } = await brainIn(w);
  const tool = brainTools(brain, rt);
  let r = await tool('villager-moves', { method: 'lure', arm: 1, dry: true, by: 'the lead' });
  t.false(r.error, r.text);
  t.regex(r.text, /^method lure \(the job-site lure; the rails home retired\)\. armed 1: 1 trip\(s\) may begin\. dry: trips plan, log and dump, and place nothing\.\n/);
  t.regex(r.text, /\nVillagers: moves on, method lure; /);
  t.regex(r.text, /\nFetch: HALT: ward ffee is astray; lure, armed 1; idle; /);
  t.like(peekFetch(mem), { method: 'lure', armed: 1 });
  t.true(dryNext(mem));
  t.regex(brain.status(), /villagers: method lure \(the job-site lure; the rails home retired\) \(by the lead\)/);
  t.regex(brain.status(), /dry: the next trip plans and places nothing/);
  // refusals change nothing
  r = await tool('villager-moves', { arm: 'free', halt: false });
  t.true(r.error);
  t.regex(r.text, /arm "free" waits for S1\.5/);
  t.truthy(peekFetch(mem).halt, 'not cleared by a refused call');
  r = await tool('villager-moves', { forget: 'nobody00' });
  t.true(r.error);
  t.regex(r.text, /no ward nobody00 on the records/);
  // the halt, the bell, a ward let go by 8 of its first characters
  r = await tool('villager-moves', { halt: false, bell: false, forget: 'ffeeb80c', by: 'the lead' });
  t.false(r.error, r.text);
  t.regex(r.text, /the halt cleared \(it was: ward ffee is astray\)\. the bell cleared for ward ffeeb80c, ward aaaa1111/);
  t.regex(r.text, /ward ffeeb80c let go of \(it was astray, last at \(-600, 66, 2210\)\)/);
  const f = peekFetch(mem);
  t.is(f.halt, undefined);
  t.deepEqual(f.wards.map(x => [x.key, x.bell]), [['aaaa1111-2222', false]]);
  // the rails switch is not the lure's
  mem.railsHome = false;
  r = await tool('villager-moves', { rails: true });
  t.regex(r.text, /^rails: retired under the lure \(the switch is left as it was\)\./);
  t.false(mem.railsHome);
  // the dry switch stays as it is once a trip is prepared or under way (S1 review N7): refused, and nothing of the call
  // changed (the arm with it); the same value again is no change and goes through
  fetchRecord(mem).trip = prepared({ dry: true });
  r = await tool('villager-moves', { dry: false, arm: 0 });
  t.true(r.error);
  t.regex(r.text, /trip 3 is prepared dry: the dry switch stays as it is until the trip is over \(villager-moves \{enabled:false\} puts a prepared trip back\)/);
  t.true(dryNext(mem));
  t.true(peekFetch(mem).trip!.dry);
  t.is(peekFetch(mem).armed, 1, 'not disarmed by a refused call');
  r = await tool('villager-moves', { dry: true });
  t.false(r.error, r.text);
  for (const state of ['out', 'hop', 'gate', 'lock', 'door'] as const) {
    fetchRecord(mem).trip = prepared({ state, prepared: undefined });
    r = await tool('villager-moves', { dry: true });
    t.true(r.error, state);
    t.regex(r.text, new RegExp(`trip 3 is ${state}: the dry switch stays as it is`));
    t.is(peekFetch(mem).trip!.dry, undefined, state);
  }
  // before PREP's lifts (its reads and kit only) it may change: dry off, the switch and the trip's mark both go; arm 0
  fetchRecord(mem).trip = prepared({ dry: true, prepared: undefined, prep: { read: T0 - HOUR, kit: T0 - HOUR } });
  r = await tool('villager-moves', { dry: false, arm: 0 });
  t.false(r.error, r.text);
  t.false(dryNext(mem));
  t.is(peekFetch(mem).trip!.dry, undefined);
  t.is(peekFetch(mem).armed, undefined);
  t.regex(r.text, /not armed: no trip begins\. not dry: the next trip is a real one\./);
  // and once the trip is restoring
  fetchRecord(mem).trip = prepared({ state: 'restore' });
  r = await tool('villager-moves', { dry: true });
  t.false(r.error, r.text);
  t.true(dryNext(mem));
});

const fetchRecord = (w: WorldMemory) => w.fetch as FetchMemory;

test('villager-moves: the method stays and the led ward is kept while a villager is being led; nothing given, it only says how things stand', async (t) => {
  const led = ward();
  // (the tool reads the real clock, as the bot does: the trip's beat 5 s ago by it)
  const w = world({ fetch: lureRecord({ trip: prepared({ state: 'hop', prepared: undefined, ward: led.key, hop: { n: 4, replaced: 0 }, beat: Date.now() - 5000 }), wards: [led] }) });
  const { brain, rt, world: mem } = await brainIn(w, { now: () => Date.now() });
  const tool = brainTools(brain, rt);
  let r = await tool('villager-moves', { method: 'boat' });
  t.true(r.error);
  t.regex(r.text, /a villager is being led \(trip 3\): the method stays/);
  r = await tool('villager-moves', { forget: WARD_UUID });
  t.true(r.error);
  t.regex(r.text, /is being led \(trip 3\): it is not let go of mid-way/);
  t.is(peekFetch(mem).method, 'lure');
  r = await tool('villager-moves', {});
  t.false(r.error);
  t.regex(r.text, /^Villagers: moves on, method lure; [^\n]*\nFetch: LEADING \(trip 3, hop 4\)/);
  t.regex(r.text, /\. Do not restart$/);
  // brain-status says it first
  t.regex(brain.status().split('\n')[1], /^A villager is being led \(trip 3, hop 4\): do not restart \(scripts\/safe-restart\.sh waits for it\)\.$/);
});

test('the brain\'s looks bring the wards up (R-9): a ward in the lock seen out of it on a whole look is astray (halt, said); a blind look of the lock lowers nothing; a landmark the fetch holds stays known', async (t) => {
  const inLock = ward({ where: 'lock', last: { at: { x: LOCK.inside[0].x + 0.5, y: 63, z: LOCK.inside[0].z + 0.5 }, t: T0 - HOUR, tod: 8600, health: 17, profession: 'none' } });
  const lift = { id: 2, trip: 3, k: 'lift' as const, at: { ...SMITHING }, block: 'minecraft:smithing_table', item: 'smithing_table', st: 'done' as const, why: 'job site' as const, t: T0 - HOUR };
  const lure = { id: 3, trip: 3, k: 'lure' as const, at: { x: -550, y: 63, z: 2160 }, item: 'fletching_table', st: 'down' as const, role: 'yard' as const, t: T0 };
  const w = world({ fetch: lureRecord({ wards: [inLock], journal: [lift, lure], nextId: 4 }) });
  w.landmarks = { chests: [], farmland: [], smithing: { ...SMITHING } };
  const seen: Seen[] = [{ id: 40, uuid: WARD_UUID, name: 'villager', position: { x: -545.5, y: 63, z: 2150.5 }, profession: 'none', health: 17 } as Seen];
  // the lock's cells read null: a blind look
  const blind = new Map<string, string | null>(LOCK.inside.flatMap(c => [[`${c.x},${c.y},${c.z}`, null], [`${c.x},${c.y + 1},${c.z}`, null]] as [string, null][]));
  blind.set(`${lure.at.x},${lure.at.y},${lure.at.z}`, 'minecraft:fletching_table');
  let b = await brainIn(w, { blocks: blind, entities: () => seen });
  b.world.landmarks.foundAt = 0;
  await b.brain.tick();
  t.like(peekFetch(b.world).wards[0], { where: 'lock', last: { at: { x: -545.5, z: 2150.5 } } }, 'seen and noted, not lowered');
  t.is(peekFetch(b.world).halt, undefined);
  t.deepEqual(b.world.landmarks.smithing, SMITHING, 'the lifted table stays known where it goes back');
  t.is(b.world.landmarks.fletching, undefined, 'the lure in the yard is no landmark');
  // a whole look: astray, halt, said
  b = await brainIn(w, { entities: () => seen });
  b.world.landmarks.foundAt = 0;
  await b.brain.tick();
  t.like(peekFetch(b.world).wards[0], { where: 'astray', note: 'out of the lock: seen at (-546, 63, 2150)' });
  t.regex(peekFetch(b.world).halt!.why, /^ward ffeeb80c is astray/);
  t.regex(b.brain.status(), /villagers: ward ffeeb80c now astray: out of the lock: seen at \(-546, 63, 2150\)/);
  // without the lift on the journal the scan drops it as before
  const bare = world({ fetch: lureRecord() });
  bare.landmarks = { chests: [], farmland: [], smithing: { ...SMITHING } };
  b = await brainIn(bare);
  b.world.landmarks.foundAt = 0;
  await b.brain.tick();
  t.is(b.world.landmarks.smithing, undefined);
  // a ward someone took is off the wards, and said
  const named = { ...seen[0], named: true, customName: 'Bob' } as Seen;
  b = await brainIn(world({ fetch: lureRecord({ wards: [ward()] }) }), { entities: () => [named] });
  b.world.landmarks.foundAt = 0;
  await b.brain.tick();
  t.deepEqual(peekFetch(b.world).wards, []);
  t.regex(b.brain.status(), /villagers: ward ffeeb80c taken by someone \(named "Bob"\)/);
});

test('the brain\'s looks make no fetch record for a world without one, and the Fetch: line names a player seen lately (F9)', async (t) => {
  const b = await brainIn(world(), { entities: () => [{ id: 9, uuid: WARD_UUID, name: 'villager', position: { x: -545.5, y: 63, z: 2150.5 } } as Seen] });
  b.world.landmarks.foundAt = 0;
  await b.brain.tick();
  t.is(b.world.fetch, undefined);
  t.notRegex(b.brain.status(), /Fetch:/);
  const w = world({ fetch: lureRecord({ wards: [ward({ where: 'astray' })] }) });
  w.villages!.players = [{ x: -500, y: 64, z: 2100, at: T0 - 2 * MINUTE }];
  t.regex(fetchLine(w, T0, [], ['a player seen at (-500, 2100) 2 min ago']), /\(a player seen at \(-500, 2100\) 2 min ago is online: a real night\)/);
  const c = await brainIn(w);
  t.regex(c.brain.status(), /\(a player seen at \(-500, 2100\) 2 min ago is online: a real night\)/);
});

test('the rung\'s run under the lure: a boat\'s move chosen before the switch is not made, and a bring whose trip is no longer prepared is untried; neither walks', async (t) => {
  const w = world({ fetch: lureRecord() });
  const calls: string[] = [];
  const ctx = {
    s: look(23_600), world: w, signal: new AbortController().signal, progress: () => undefined, gain: () => undefined, save: () => undefined,
    status: async () => ({ inWorld: true, username: 'Bot', screen: null, position: { ...HOME }, timeOfDay: 23_600, dimension: 'overworld' }),
    call: async (m: string) => { calls.push(m); return {}; }, act: async (tool: string) => { calls.push(tool); return { ok: true, text: '' }; }
  } as unknown as Parameters<WorkTask['run']>[0];
  let r = await villagersTask.run(ctx, 'village -693,2262', 10 * MINUTE, () => T0);
  t.like(r, { gain: 0, mark: 'forget', text: '[village -693,2262] the boat\'s move is not made under the lure (method lure)' });
  r = await villagersTask.run(ctx, 'bring:village -693,2262', 10 * MINUTE, () => T0);
  t.like(r, { gain: 0, untried: true, text: 'no trip prepared for village -693,2262 any more' });
  t.deepEqual(calls, ['world.entities', 'world.entities'], 'the hall counted, nothing else');
});

// ------------------------------------------------------------------------------------------------ the rung's runs on the pasture (S1 integration)

/** The live homestead on the pasture (tests/helpers/pasture.ts) with the lure armed, the west lawn's village judged free and counted, three unemployed adults by its bell. */
function pastureHome(o: { dry?: boolean } = {}): { p: Pasture; site: VillageSite } {
  const p = yard({ crossings: false, tod: 10_000 });
  const now = p.now(), bell = { x: -720, y: 63, z: 2128 };
  p.world.villagerMoves = true;
  p.world.fetch = { v: 1, method: 'lure', armed: 1, journal: [], wards: [], nextId: 1, ...(o.dry ? { dry: true } : {}) } as FetchMemory;
  const site: VillageSite = {
    x: bell.x, y: bell.y, z: bell.z, bells: 1, beds: 7, jobs: 3, villagers: 7, seenAt: now, area: { x1: -750, z1: 2098, x2: -690, z2: 2158 },
    judged: { at: now, kind: 'free', why: '7 villagers, 3 unemployed adult(s) to take', v: JUDGE_V }, whole: { at: now, villagers: 7, takes: 1 }
  };
  p.world.villages = { sites: [site], players: [] };
  p.set(bell, 'bell[attachment=floor,facing=north,powered=false]');
  p.set({ x: -553, y: 63, z: 2127 }, 'lectern[facing=south,has_book=false,powered=false]');
  p.mine({ x: -553, y: 63, z: 2127 });
  p.villager({ at: { x: -552, y: 63, z: 2128 }, mind: 'still', profession: 'fletcher', level: 4, id: 100 });
  for (let i = 0; i < 3; i++) p.villager({ at: { x: bell.x + 4 + 3 * i, y: 63, z: bell.z + 2 * i }, mind: 'game', id: 200 + i, bell: { ...bell } });
  return { p, site };
}

test('the rung\'s bring with the dry switch on (rollout step 3): a trip prepared before the switch is made dry first, and fetchRun\'s dry run plans and dumps and places and digs nothing; the record keeps the switch', async (t) => {
  const { p } = pastureHome();
  const r0 = await prep(p.ctx, p.clock);
  t.true(r0.prepared, r0.text);
  t.falsy(peekFetch(p.world).trip?.dry, 'prepared for real');
  // the lead turns dry on by hand (no tool: the record's field), before the dawn
  fetchOf(p.world).dry = true;
  p.advance(((23_600 - p.tod) % 24_000 + 24_000) % 24_000);
  const s = p.look();
  const variant = villagersTask.variants(s, p.world).map(v => v.id)[0];
  t.is(variant, 'bring:village -720,2128');
  t.is(villagersTask.ready(s, p.world, variant), null);
  const from = p.log.length;
  const r = await villagersTask.run(p.ctx, variant, 10 * MINUTE, () => p.now());
  t.regex(r.text, /^dry run at \(-720, 63, 2128\): \d+ hop\(s\) planned, the corridor \d+ cells$/);
  t.is(r.mark, 'same');
  t.false(p.log.slice(from).some(e => e.name === 'place' || e.name === 'dig.here' || e.name === 'gates.hold'), 'nothing placed, dug or held');
  t.true(p.dumps.some(d => d.name === 'fetch-dry'));
  const f = peekFetch(p.world);
  t.true(f.dry, 'the switch stays on');
  t.true(dryNext(p.world));
  t.true(f.trip === undefined || f.trip.state === 'restore', 'the dry trip ended');
  const site = p.world.villages!.sites[0];
  t.true(site.fetch?.ok === true && (site.fetch.pathLen ?? 0) > 0, JSON.stringify(site.fetch));
});

test('the rung\'s look (a `look:` variant, as far as the pasture allows): out by the gate toward the village, a look round it, nothing placed or dug and no trip made; what came of it is counted (fetch.why.look) and the village\'s word kept', async (t) => {
  const { p, site } = pastureHome();
  // no count for the floor yet: the rung offers a whole look, not a trip
  delete site.whole;
  fetchOf(p.world).shells = { at: p.now(), lock: [], ring: [] };
  p.advance(((1_000 - p.tod) % 24_000 + 24_000) % 24_000);
  const s = p.look();
  const ids0 = villagersTask.variants(s, p.world).map(v => v.id);
  t.is(ids0[0], 'look:village -720,2128', ids0.join(', '));
  const r = await villagersTask.run(p.ctx, 'look:village -720,2128', 10 * MINUTE, () => p.now());
  t.regex(r.text, /village at \(-720, 63, 2128\)/);
  // (the pasture's look reads no chunk whole: the judge waits, and under the lure the wait word is counted, A4)
  const kept = p.world.villages!.sites[0].judged;
  t.like(kept, { kind: 'wait', n: 1 });
  t.true(kept!.at >= p.now() - 10 * MINUTE, 'the word of this look');
  t.true(p.walks.some(w => w.to.x < -650), 'walked out toward the village');
  t.false(p.log.some(e => e.name === 'place' || e.name === 'dig.here' || e.name === 'gates.hold'), 'nothing placed, dug or held');
  const f = peekFetch(p.world);
  t.is(f.trip, undefined, 'no trip made');
  t.deepEqual(f.journal, []);
  t.true(f.why?.look !== undefined || /ready to prepare/.test(r.text), JSON.stringify(f.why));
});
