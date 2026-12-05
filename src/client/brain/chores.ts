import { AVOID_UNLESS_ASKED } from '../../food.js';
import { foodsFor26, type InventoryItem } from '../tools.js';
import { fromGate, nearHome, no, outsideBy, type Gate, type Goal, type GoalContext, type Snapshot } from './goals.js';
// lives with the goal that walks the bot back to the yard now (goals.ts cannot import from here); still found here
export { outsideBy } from './goals.js';
import { breadToBake, CHEST_SPARE, COOKS_TO, FOOD_TARGET } from './food.js';
import { BREED_STOCK } from './animals.js';
import { owedItems, ownItems } from './community.js';
import { withSwapped } from './netherset.js';
// (deep.ts comes in through community.ts already; its goal is asked inside a function only)
import { deepTrip } from './deep.js';
import { NETHER_BLOCKS, NETHER_TRIP } from './mine.js';
import { atChest, chestSlots, chestTotals, freeChestTotals, key, kindChests, markOwn, peekChest, rememberReply, storeInChests, storeStack, takeFromChests, unreachableChests, withoutSpare } from './chests.js';
import { assignChests, CATEGORIES, categoryOf, depositPlan, misplaced, PACKS, PER_BLOCK, stackSize, type ChestAssign, type Deposit } from './storage.js';
import { KIT, kitNeeds, stashPlan, storedBySlot, type KitNeed, type PlanStep, type StashEntry, type StashOptions } from './kit.js';
// the pockets rule's numbers (pockets.ts takes the stash's plan from here: each uses the other's inside functions only)
import { DUG, FOOD_CARRY, GLUT, NEAR_HOME, ROOM, TRIP_STASH_RANGE, look, makeRoom, noRoom, out as afield, room, stashReach, type RoomKind } from './pockets.js';
import { inTorchReach, planTorches, spawnableCells, yardBox } from './lighting.js';
import { HeatMap, pathTorchSpots } from './paths.js';
import { fuelFor } from './project.js';
import { smeltsPerFuel } from '../../tools/furnace-tools.js';
import { daylightLeft } from './schedule.js';
import { reservedSites, stepOf } from './progress.js';
import { farmCentre, type Pos, type WorldMemory } from './memory.js';
import type { Box } from '../survey.js';
// (work.ts reaches this file through pockets.ts: its roundDue is asked inside the rounds' gates only)
import { roundDue, roundFrom, toRound } from './work.js';
import { goHome, walkHome } from './homeward.js';
import { holdHarmless, isHazard } from './fluidpick.js';
import { keepPlot } from './farming.js';
import { EXPLORE_MIN, exploreReach, leaveYard } from './yardgates.js';
// (cast.ts reaches this file through deep.ts and pockets.ts: its list is read inside castingAhead only)
import { OBSIDIAN_MILESTONES } from './cast.js';
import { heldByFetch, inHallOrLock, journalItems, peekFetch } from './fetch.js';

/**
 * The chores that keep the bot equipped and its home in order: emptying its pockets into the chests, smelting ore,
 * replacing worn tools and armour, fetching materials, and keeping the yard lit so nothing spawns in it.
 */

const MINUTE = 60_000;

/** (on home's level: 55 under the yard's edge, 16 from home across the ground, the stash found every chest too far to open) */
const awakeAtHome = (s: Snapshot) => !s.sleeping && s.dimension === 'overworld' && !!s.home && nearHome(s, NEAR_HOME);
/**
 * Where the lights and the sort round start from: anywhere in the yard on home's level (walking home first from beyond
 * NEAR_HOME), not only within 10 of home, where after the morning's trips nothing brought the bot for an hour
 */
const awakeForRound = (s: Snapshot, world: WorldMemory) => !s.sleeping && s.dimension === 'overworld' && !!s.home && roundFrom(s, world, NEAR_HOME);
/**
 * Junk is thrown 8 blocks out from the fence, which in a grown yard is past IN_YARD from home: by day only. In the
 * evening the shelter called the bot back from the dump walk each time, and stash and shelter took turns (a LOOP) till
 * dark; the junk waits for the morning, what goes in the chests doesn't.
 */
const dumpsJunk = (s: Snapshot) => s.activity === 'work';
const since = (world: WorldMemory, chore: string, now: number) => now - (world.lastDone?.[chore] ?? 0);
const done = (world: WorldMemory, chore: string, now: number) => { world.lastDone ??= {}; world.lastDone[chore] = now; };

let foodNames: Set<string> | undefined;
/** Everything edible worth carrying, raw food that cooks included. */
function foods(): Set<string> {
  foodNames ??= new Set(Object.keys(foodsFor26()).filter(n => !AVOID_UNLESS_ASKED.has(n)).concat(Object.keys(COOKS_TO)));
  return foodNames;
}

/** What the project in hand and the build jobs are gathering and building with: stays carried (the stash put a trip's logs away). */
/**
 * The casting still has obsidian to make: it's on, and a milestone with an obsidian step (cast.ts OBSIDIAN_MILESTONES:
 * the enchanting room's, the portal's) is neither past that step nor built nor done, and the milestones it waits for
 * are done. With the table made and the room waiting on leather, its 5 empty buckets stayed carried a day, five slots that
 * held the pockets at 33/36 with nothing else to put away: every farm round's wheat set the stash off, and the stash
 * cut the farm, the pens and the fetch of a cow for the pen short each time (live 2026-11-09).
 */
export function castingAhead(world: WorldMemory): boolean {
  if (!world.lavaCasting) return false;
  const p = world.progress;
  const done = (id: string) => Array.isArray(p?.done) && p.done.includes(id);
  // its step also while it is set aside (the band outside the fence redone ahead of it); one in hand or set aside has
  // what it waits for done already
  const started = (id: string) => p?.current?.id === id || !!p?.aside?.[id];
  return OBSIDIAN_MILESTONES.some(o => !o.built(world) && !done(o.milestone) && !(stepOf(p, o.milestone) > o.step) &&
    (started(o.milestone) || (o.after ?? []).every(done)));
}

function projectCarry(world: WorldMemory): Set<string> {
  // the obsidian casting's buckets stay carried (the stash put four lava buckets in the gear chest mid-test)
  const casting = castingAhead(world) ? ['lava_bucket', 'water_bucket', 'bucket'] : [];
  return new Set([...(world.progress?.carry ?? []), ...activeJobs(world).flatMap(j => j.carry ?? []), ...casting]);
}

/**
 * Empty buckets the casting keeps carried at most: 4 for the enchanting room's lava, 1 for the water. The rest go in
 * the chests (the cast takes them back out, stacked). A water or lava bucket emptied turns into an empty bucket in its
 * own slot and never stacks: with them all kept, 9 empties took 9 slots, the pockets sat at 36/36 for hours, and the
 * kit couldn't take the coal for a torch (a LOOP every half hour) nor the cow barn start.
 */
const CAST_EMPTY_BUCKETS = 5;
/**
 * What the stash leaves on the bot: food (a stack of each kind: all of it stayed before, 541 bread in nine slots), the
 * project's and the jobs' materials, capped where they would hog the slots.
 *
 * Making room for a trip (`kind` trip or deep) it does not leave the project's and the jobs' materials, nor the
 * casting's buckets: they were what held the pockets full (208 logs and 128 planks at 31 slots, five empty buckets at
 * 33), and a trip has no use for them. Nothing brings them back afterwards and nothing needs to: the bills count the
 * chests with the pockets, and the project and the jobs take what they build with from the chests when they next run.
 * Not while a build job is building: its load is in the pockets to be placed, and stays there whoever asks.
 *
 * A trip to the Nether keeps its own kit and the home kit's tools only (netherKeep), not what the bot carries for
 * life at home. Whatever the room is for, what the villager fetch carries stays (withFetchKit).
 */
export function stashKeep(world: WorldMemory, kind?: RoomKind): StashOptions {
  return withFetchKit(world, homeKeep(world, kind));
}

function homeKeep(world: WorldMemory, kind?: RoomKind): StashOptions {
  const building = activeJobs(world).some(j => j.phase === 'building');
  if (kind === 'nether' && !building) return netherKeep();
  const away = (kind === 'trip' || kind === 'deep') && !building;
  const keep = away ? new Set<string>() : projectCarry(world);
  // the ore the smelt is to load stays carried: while the furnace holds a load (the ore waits for its time) or the
  // chests hold coal for it (the smelt's own want counts that fuel). Its want stopped the stash before it got to the
  // ore, after every batch (Nov 15); it stops nothing now (it loads the furnace and goes), and a stash run to its end
  // would put the ore in the chests, where nothing smelts it again but the gear's few raw iron
  const coal = () => { const stored = freeChestTotals(world); return (stored.coal ?? 0) + (stored.charcoal ?? 0) > 0; };
  const cap: Record<string, number> = {};
  // ... two loads of it at most (ORE_CARRY): a pack run cut short by the stash just after it took nine stacks of raw
  // iron out of the chests left 576 carried, and all of it stayed in the pockets for the furnace's 64 a load, 34/36
  // slots for an hour and a half (Nov 23, 11:48Z)
  if (!away && world.landmarks.furnace && (world.furnaceLoad || coal())) {
    for (const o of Object.keys(ORES)) if (!keep.has(o)) { keep.add(o); cap[o] = ORE_CARRY; }
  }
  // (a Nether trip while a build job builds: what any trip keeps then, and its kit)
  if (kind === 'nether') for (const n of netherKit()) keep.add(n);
  // food a bill carries is material, not provisions: it keeps the bill's own cap, or none
  for (const f of foods()) if (!keep.has(f)) cap[f] = FOOD_CARRY;
  // a build job's carry is its own: only the project's capped (what its bill could still use, billCarryCap)
  if (!away) Object.assign(cap, projectCap(world), castingAhead(world) ? { bucket: CAST_EMPTY_BUCKETS } : {});
  // a trip's room keeps a stack in one slot (kit.ts StashOptions.oneSlot), never below what the kit or the food goal
  // would go back to the chests for before the trip: the kit's torches and stone, a food enough for what the food goal
  // fills to from the chests (its target and a few meals more)
  return { foods: foods(), keep, cap, ...(away ? { oneSlot: tripLeast } : {}) };
}

/** The lures a villager trip packs (fetch.ts LURES): four fletching tables, the trip's `lure`. */
const TRIP_LURES = 4;
/** The planks it packs for the lock's socket (the lock's wall block, put back at DOOR): two, of whatever wood the lock is. */
const TRIP_PLANKS = 2;
const PLANKS = ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'dark_oak', 'mangrove', 'cherry', 'pale_oak', 'bamboo', 'crimson', 'warped'].map(w => `${w}_planks`);

/**
 * What the villager fetch has the stash leave carried, whatever the room is made for (idle-plan V, 3.3 and 6.3): every
 * job block lifted out of a villager's way (fetch.ts journalItems: it goes back from the pockets once no villager is
 * out), and a trip's kit from its PREP to its restore (the lures and the socket's planks; its tools and food are kept
 * as ever). The kit is packed the evening before: put in the chests overnight, the dawn would set out without it. A
 * cap of the home's own that is higher, or none, stands. With no journal entry and no trip (always, but on a trip's
 * days) this changes nothing.
 */
function withFetchKit(world: WorldMemory, opts: StashOptions): StashOptions {
  const lifted = journalItems(world);
  if (!lifted.length && !world.fetch?.trip) return opts;
  const f = peekFetch(world), trip = f.trip;
  const want: Record<string, number> = trip && trip.state !== 'restore' ? { [trip.lure]: TRIP_LURES, ...Object.fromEntries(PLANKS.map(p => [p, TRIP_PLANKS])) } : {};
  // (one of a kind for each block lifted: the socket's wall block lifted is one of the kit's planks)
  for (const name of lifted) want[name] = Math.max(want[name] ?? 0, f.journal.filter(e => e.k === 'lift' && e.item === name).length);
  if (!Object.keys(want).length) return opts;
  const keep = new Set(opts.keep ?? []), cap = { ...(opts.cap ?? {}) };
  for (const [name, n] of Object.entries(want)) {
    // (kept already and uncapped: all of it stays; capped lower: the higher of the two)
    if (keep.has(name) && cap[name] === undefined) continue;
    keep.add(name);
    cap[name] = Math.max(cap[name] ?? 0, n);
  }
  return { ...opts, keep, cap };
}

/**
 * The least of a kind a trip's room leaves in one slot: what the kit (KIT.consumables) would fetch again, and of a
 * ready food what the food goal fills to from the chests (FOOD_TARGET and CHEST_SPARE). A food left at the target
 * alone, the first meal down the mine put it under, and the food goal called the deep trip home (Nov 14 21:41Z).
 */
function tripLeast(name: string): number {
  if (name === 'torch') return KIT.consumables.torch;
  if (name === 'cobblestone' || name === 'cobbled_deepslate') return KIT.consumables.cobblestone;
  const points = readyPoints(name);
  return points ? Math.ceil((FOOD_TARGET + CHEST_SPARE) / points) : 0;
}

/** The food points of one of a kind, ready to eat as it is (readyFoodPoints' rule: no raw meat, nothing that harms). */
const readyPoints = (name: string): number => {
  const f = foodsFor26()[name];
  return f && !COOKS_TO[name] && !AVOID_UNLESS_ASKED.has(name) ? f.foodPoints : 0;
};

/**
 * What of the Nether kit (mine.ts NETHER_TRIP) is kept by name: the frame's obsidian, the fire starter, the gold, the
 * shield, the blocks, and the potions (the one of fire resistance for the Guardian's hook, D1: every potion is
 * `potion` by name, and the bot brews none yet, so the barter's are the only ones it carries). (Made at the call:
 * nothing imported is read as this module loads, the brain's modules reaching each other round about.)
 */
const netherKit = () => ['obsidian', 'flint_and_steel', 'golden_helmet', 'shield', 'potion', ...NETHER_BLOCKS];

/**
 * What a trip to the Nether leaves carried (the pockets rule's `nether` room, and the setup's and the look's own room
 * at home, nethersetup.ts fetchSetupKit): its kit (mine.ts NETHER_TRIP) and the home kit's tools, nothing else. Two
 * pickaxes and the sword, the shield, the golden helmet, the blast-proof blocks, the frame's obsidian and the flint
 * and steel, the kit's least of torches, and of the food its best, enough for the trip's 40 points. The axe, the
 * shovel and the hoe stay too: put away at the chests, the kit goal would want them back at once ("needs axe
 * (missing)") and stop the trip for that near home, the room and the kit taking turns and no trip setting out.
 * Everything else goes in the chests (or to the dump, by the caps): the seeds, dirt, buckets (water boils away down
 * there, and an empty one picks up lava on a stray click), spare armour, the other food and the raw. Live on Nov 14
 * the setup's room kept all of the home kit, "stored 0, dropped 0", and did not set out: "9 free slots < 12".
 */
function netherKeep(): StashOptions {
  return {
    foods: foods(), keep: new Set(netherKit()), cap: { torch: KIT.consumables.torch },
    // (no one-slot rule: the torches are capped at the kit's least, and a slot of fewer than that, the kit goal would
    // stop the trip for more torches; the blocks and the food are kept by name and by points, not by a stack)
    trip: { gear: ['pickaxe', 'axe', 'shovel', 'sword', 'hoe'], foodPoints: NETHER_TRIP.foodPoints, points: readyPoints }
  };
}

/** The project's carry caps, less anything a build job carries too (its own load, never capped here). */
function projectCap(world: WorldMemory): Record<string, number> {
  const jobs = new Set(activeJobs(world).flatMap(j => j.carry ?? []));
  return Object.fromEntries(Object.entries(world.progress?.carryCap ?? {}).filter(([k]) => !jobs.has(k)));
}

/** The LLM's build jobs still going. */
export const activeJobs = (world: WorldMemory) => (world.buildJobs ?? []).filter(j => !['done', 'failed', 'cancelled'].includes(j.status));

/** Raw materials the project in hand and the build jobs are short of, together. */
export function allNeeds(world: WorldMemory): Record<string, number> {
  const out: Record<string, number> = { ...(world.progress?.need ?? {}) };
  for (const j of activeJobs(world)) for (const [k, v] of Object.entries(j.need ?? {})) out[k] = (out[k] ?? 0) + v;
  return out;
}

/**
 * Look in every home chest not looked in for a while (plans use what they hold). Not one marked out of reach
 * (chests.ts markUnreachable): its walks would come to nothing again, a minute and a half of them. One found out of
 * reach now is marked so (markOwn): else, its mark run out, the sort took its kind out of misc for it, failed at it
 * with the things in the pockets, and the next stash put them back in misc, every 45 min.
 */
async function refreshChests(ctx: GoalContext, maxAgeMs = 10 * MINUTE): Promise<void> {
  if (since(ctx.world, 'chests', ctx.s.now) < maxAgeMs && ctx.world.landmarks.chests.every(c => ctx.world.chestItems?.[key(c)])) return;
  const far = unreachableChests(ctx.world, ctx.s.now);
  for (const c of ctx.world.landmarks.chests) {
    if (!far.has(key(c))) {
      await peekChest(ctx, c).catch(async (e: unknown) => {
        await markOwn(ctx, c, e);
        ctx.progress(`chest at ${key(c)}: ${(e as Error).message}`);
      });
    }
  }
  done(ctx.world, 'chests', ctx.s.now);
}

// ------------------------------------------------------------------------------------------------ stash

/** Empty the pockets into the home chests: when nearly full, and once in a while when home anyway. */

/**
 * A trip that would set out now and has to make room first (its gate wants, and the pockets rule says the stash can
 * make the slots): for materials (3 free carry 192 of a block) or down the mine (10). The stash goes first then, with
 * all it has to put away; what it leaves carried for the project the trip's own run puts away after (makeRoom).
 */
function tripWaiting(s: Snapshot, world: WorldMemory): string | null {
  // room first: with room to spare it does no sums, and a gate is asked only when its trip is the one held up
  if (room('trip', s, world) === 'stash' && stock.wants(s, world) !== null) return 'a materials trip';
  if (room('deep', s, world) === 'stash' && deepTrip.wants(s, world) !== null) return 'the deep trip';
  return null;
}

/** A chest to put down: one carried, or 8 planks to make one. */
function canFirstChest(s: Snapshot): boolean {
  const planks = [...s.counts].filter(([n]) => /_planks$/.test(n)).reduce((a, [, k]) => a + k, 0);
  return (s.counts.get('chest') ?? 0) > 0 || planks >= 8;
}

export { firstChest } from './firsts.js';
import { firstChest } from './firsts.js';

/** Why the stash would run now (the pockets, a trip waiting on them, the time since the last), or null: before what can go. */
function stashWants(s: Snapshot, world: WorldMemory): string | null {
  if (s.sleeping || s.dimension !== 'overworld' || !s.home) return null;
  // no chest at home yet (a new bot, before its storage house): one put down beside home will do, if it has one
  if (!world.landmarks.chests.length && !canFirstChest(s)) return null;
  // a trip waiting for room is worth the walk home: the build job keeps the bot at its site, 24 blocks out, where
  // it waited all day at 31 slots
  // (not while a build job carries its load: those pockets are full on purpose)
  const building = buildingLoad(world);
  const tripWaits = building ? null : tripWaiting(s, world);
  // really full in the yard is worth the walk too: the bed is 16 from the home point there, the bot woke and sat
  // by it at 34/36 slots all day (live 2026-11-09), nothing stashed, and the cane round won't go out at 34
  const fullAt = world.progress?.carry || activeJobs(world).some(j => j.carry?.length) ? 33 : 27;
  // once in 10 min: what it carries for the project fills 31 slots, and a farm round's seeds took it back to 33 at
  // once (the stash ran 6 times in 5 min, stopping the farm, the lights and the trees each time)
  const fullOut = s.slotsUsed >= fullAt && !s.sleeping && nearHome(s, TRIP_STASH_RANGE) && !building &&
    since(world, 'stash', s.now) > 10 * MINUTE;
  if (!awakeAtHome(s) && !tripWaits && !fullOut) return null;
  const plan = stashList(s, world);
  if (!plan.deposit.length && !plan.drop.length) return null;
  if (building) {
    // a build job carrying its load fills the pockets on purpose and runs with them full: it is left alone until
    // there is not a slot free, and then stopped once in 10 min (a dug block each station would have the stash stop
    // it at every one). From 33 slots, as the rule was, the stash stopped the lookout's build at 35/36 to put away
    // a handful of things, with a slot still free for what the next station dug
    if (s.slotsUsed >= 36 && since(world, 'stash', s.now) > 10 * MINUTE) return `${s.slotsUsed}/36 slots used`;
  } else if (s.slotsUsed >= fullAt) {
    // a project carrying its materials fills the pockets on purpose: only stop it when really full
    return `${s.slotsUsed}/36 slots used`;
  }
  // a trip waiting for room: make the room. Under the stash's own limit the bot sat idle all day at 31 slots, its
  // build job waiting on 77 logs and the pockets full of seeds.
  // Once in 10 min, as from out in the yard above: what this stash leaves carried for the project only the trip's
  // own run puts away, so the trip still waits after it, and each new kind picked up would send the bot home again
  // (the deep trip outranked all morning by the larder and the farm: a walk home after every one of their rounds)
  if (tripWaits && since(world, 'stash', s.now) > 10 * MINUTE) return `${s.slotsUsed}/36 slots used, and ${tripWaits} waits for room`;
  if (!awakeAtHome(s)) return null;
  if (since(world, 'stash', s.now) > 30 * MINUTE && plan.deposit.length >= 3) return `${plan.deposit.length} kinds of things to put away`;
  return null;
}

/** How long a run of the stash that moved nothing, the storage full, keeps it from going again for the same things. */
const STUCK_FOR = 30 * MINUTE;

/**
 * Something on the stash's list can go now: into a chest with room for it, or out to the dump. Not when the storage
 * is full for all of it and nothing is to be thrown (live on Nov 14 the plan kept finding room the chests did not
 * have, and the stash ran every few minutes to put nothing away: 44 failures in four hours, a LOOP at 10:43Z), nor
 * for 30 min after a run that moved nothing with the storage full, while all it could move is what that run could
 * not (the room it promised again was not there then either). Something else to put away, and it goes. With no chest
 * at home yet its run puts one down first. A look only.
 */
function stashCanGo(s: Snapshot, world: WorldMemory): boolean {
  if (!world.landmarks.chests.length) return true;
  const { goes } = stashReach(s, world);
  if (!goes.size) return false;
  const stuck = world.stashStuck;
  const ago = stuck ? s.now - stuck.at : -1;
  return !(stuck && Array.isArray(stuck.kinds) && ago >= 0 && ago < STUCK_FOR && [...goes.keys()].every(k => stuck.kinds.includes(k)));
}

export const stash: Goal = {
  name: 'stash',
  priority: 60,
  timeoutMs: 6 * MINUTE,
  retryMs: 10 * MINUTE,
  wants: (s, world) => {
    const why = stashWants(s, world);
    return why && stashCanGo(s, world) ? why : null;
  },
  // Worth stopping a running goal for only when that goal would start losing what it picks up: fewer free slots than
  // a round in the yard needs (a build job carrying its load: none at all, as its own rule above says). With more
  // room the stash waits for the run to end and takes over at the hand-over, 2 s later: at home with the kept kit at
  // 28 slots it cut every job short for a handful of things, and the signs round never got through its chests.
  // A run of the work queue is cut short only with no slot left at all, like the build job: it made its own room as
  // it set out and makes more between its units, and a walk home at 35/36 would cost it the trip (a trip more than
  // 10 blocks out is not cut short by the stash at any count: the brain's rule for trips, brain.ts)
  cuts: (s, world) => (buildingLoad(world) || afield.work ? s.slotsUsed >= 36 : 36 - s.slotsUsed < ROOM.yard),
  run: async ctx => {
    if (!ctx.world.landmarks.chests.length) {
      const at = await firstChest(ctx);
      if (!at) throw new Error('no chest at home, and none could be put down beside it');
      ctx.world.landmarks.chests.push(at);
      ctx.progress(`no chest at home yet: put one down at (${at.x}, ${at.y}, ${at.z})`);
    }
    const list = stashList(ctx.s, ctx.world);
    const { stored, dropped, note } = await putAway(ctx, ctx.s, stashKeep(ctx.world));
    if (!stored && !dropped) {
      // what has no room anywhere, by the chests as their replies just left them (a chest that said it was full is
      // remembered so): said once, and not tried again for 30 min for the same things (stashCanGo), not "nothing
      // could be put away" every few minutes (live on Nov 14: 44 times in four hours, the farm's produce in full chests)
      const { stuck } = stashReach(ctx.s, ctx.world);
      if (!stuck.length) throw new Error(`nothing could be put away${note ? `: ${note}` : ''}`);
      ctx.world.stashStuck = { at: ctx.s.now, kinds: [...new Set([...list.deposit, ...list.drop].map(e => e.name))] };
      const where = ctx.world.landmarks.chests.length >= 3 ? `the chests for ${[...new Set(stuck.map(categoryOf))].join(', ')}` : 'the chests';
      throw new Error(`storage full: ${stuck.join(', ')} (${where} have no room)${note ? `; ${note}` : ''}`);
    }
    delete ctx.world.stashStuck;
    return `put ${stored} item(s) in the chests${dropped ? `, threw away ${dropped} junk` : ''}`;
  }
};

/** A build job is building with its load in the pockets: they are full on purpose. */
const buildingLoad = (world: WorldMemory) => activeJobs(world).some(j => j.phase === 'building' && j.carry?.length);

/**
 * How long a levelling's fill stays marked after the growth's last try. Live tries of one growth came up to 2 h 10
 * apart; a growth dropped, cancelled or bypassed (the yard had room after all) never clears its mark.
 */
const FILL_HOLD = 4 * 60 * MINUTE;

/** The kinds a yard growth still under way took out of the chests as fill (progress.fill, while its mark is fresh). */
function fillKinds(s: Snapshot, world: WorldMemory): string[] {
  const p = world.progress;
  const age = s.now - (p?.fillAt ?? 0);
  return p?.fill && age >= 0 && age < FILL_HOLD ? p.fill : [];
}

/**
 * Kinds a bill carries, is being secured for or is short of (the project's, the build jobs', the community's), and
 * what a levelling's fill took out of the chests for the yard (progress.fill): never glut.
 */
export function billKinds(s: Snapshot, world: WorldMemory): Set<string> {
  const out = new Set<string>([...projectCarry(world), ...fillKinds(s, world), ...Object.keys(allNeeds(world)),
    ...Object.keys(world.progress?.blocked?.need ?? {}), ...Object.keys(owedItems(world))]);
  for (const j of activeJobs(world)) for (const k of [...Object.keys(j.bill ?? {}), ...Object.keys(j.missing ?? {})]) out.add(k);
  for (const held of Object.values(world.reserved ?? {})) for (const [k, n] of Object.entries(held)) if (n > 0) out.add(k);
  return out;
}

/** The kinds the chests hold enough of (GLUT, by the stored totals as last seen), less what a bill has a use for. */
function glutKinds(s: Snapshot, world: WorldMemory): Set<string> {
  const stored = chestTotals(world);
  const over = Object.keys(GLUT).filter(n => (stored[n] ?? 0) >= GLUT[n]);
  if (!over.length) return new Set();
  const billed = billKinds(s, world);
  return new Set(over.filter(n => !billed.has(n)));
}

/**
 * Every one of `names` is glut (the chests hold its cap or more, and no bill has a use for it): what more of them a
 * round brought in would go to the dump. As `name stored/cap, ...` for the line that says why the round waits; null
 * when any one is not (under its cap, never capped, a bill's), or with none given. A look only.
 */
export function atCaps(s: Snapshot, world: WorldMemory, names: string[]): string | null {
  if (!names.length) return null;
  const glut = glutKinds(s, world);
  if (!names.every(n => glut.has(n))) return null;
  const stored = chestTotals(world);
  return names.map(n => `${n} ${stored[n] ?? 0}/${GLUT[n]}`).join(', ');
}

/**
 * What the stash would put away now and what it would throw away: the one list its trigger, its run and the room rule
 * (pockets.ts) all read, so the rule never promises room the run then does not make.
 */
export function stashList(s: Snapshot, world: WorldMemory, keep: StashOptions = stashKeep(world)): { deposit: StashEntry[]; drop: StashEntry[] } {
  const plan = stashPlan(s.items, keep);
  // what the project or a job carries, and a levelling's fill, is never junk, kept or not: making room for a trip
  // keeps none of it (stashKeep), and the junk rule spares only what is kept, so the trip sent for a job's logs threw
  // 136 of the job's 200 dirt and its seeds and saplings on the dump. Into the chests, where the bills count them
  const mine = new Set([...projectCarry(world), ...fillKinds(s, world)]);
  plan.deposit.push(...plan.drop.filter(e => mine.has(e.name)));
  plan.drop = plan.drop.filter(e => !mine.has(e.name));
  if (!dumpsJunk(s)) plan.drop = [];
  // only what can really go: a worse duplicate of a kept tool shares its name, and store-in-chest can't tell them
  // apart, so it stays carried; and a project's materials stay (a full pocket of planks for the storage house had the
  // stash stop the build over and over, storing nothing). The fishing rods beyond the keeper go by their slot
  // (stashWork's bySlot), which takes that rod and no other
  const dupes = (n: string) => s.items.filter(i => i.name === n && i.slot < 36).length > 1;
  plan.deposit = plan.deposit.filter(e => e.slot === undefined || !dupes(e.name) || storedBySlot(e.name));
  // enough of it in the chests already: thrown away with the junk, not stored (the storage house filled up with
  // cobblestone, then with the farm's carrots, cane and bread, and then nothing had room). Only what the plan would
  // put away goes: the stack of each food it keeps carried, and the seeds, stay. The wheat left over from a pens
  // round goes too (the stash never kept it: the round takes 16 out of the chests' plenty again, and kept, it held a
  // slot for good, a yard round at 34/36 starved of its 2). Like the junk it waits for the morning: by evening it
  // stays carried
  const glut = glutKinds(s, world);
  if (glut.size) {
    const over = plan.deposit.filter(e => e.slot === undefined && glut.has(e.name));
    plan.deposit = plan.deposit.filter(e => !over.includes(e));
    if (dumpsJunk(s)) plan.drop.push(...over);
  }
  return plan;
}

/** Baritone's throwaway stone (the bridge's list, ClaudeBridge.java): a stack of it together is what a trip down keeps. */
const THROWAWAY = new Set(['cobblestone', 'cobbled_deepslate', 'andesite', 'diorite', 'granite', 'tuff']);

/**
 * What a trip down the mine throws away where it stands, between its rounds (deep.ts oreTrip): the stone digging
 * brings up by the stack beyond what it keeps of it (KIT.carryMax: one stack of throwaway stone together, cobblestone
 * first, the bridge scaffolds the climb with it; a stack of any other kind digging turns up, DUG), and the stash's own
 * junk beyond what the stash keeps of each. Nothing else: no ore, tool, food or torch is either, nor the farm's
 * produce or the mobs' drops GLUT caps at home (those are thrown at the dump spot, and only over what the chests
 * hold). Never a kind a bill carries or is short of, whatever the count: the stash spares those too (billKinds). It
 * looks and never writes.
 */
export function mineDrops(items: InventoryItem[], s: Snapshot, world: WorldMemory): StashEntry[] {
  const billed = billKinds(s, world);
  const main = items.filter(i => i.slot >= 0 && i.slot < 36);
  // the junk, as the stash's own plan has it (what a bill carries is on its keep list, so spared)
  const drop = stashPlan(main, { keep: billed }).drop;
  const listed = new Set(drop.map(e => e.name));
  const total = (n: string) => main.filter(i => i.name === n).reduce((a, i) => a + i.count, 0);
  let stone = KIT.carryMax.cobblestone;
  for (const name of DUG) {
    const n = total(name);
    if (!n || listed.has(name) || billed.has(name)) continue;
    const keep = Math.min(n, THROWAWAY.has(name) ? stone : KIT.carryMax.cobblestone);
    if (THROWAWAY.has(name)) stone -= keep;
    if (n > keep) drop.push({ name, count: n - keep });
  }
  return drop;
}

/** The stash's list with where each thing goes. */
export interface StashWork {
  /** each kind of thing to its own chest (three chests or more) */
  moves: Deposit[];
  /** to the first chest with room: everything with fewer chests, else what its own chests have no room for */
  rest: StashEntry[];
  /** thrown away at the dump spot: junk, and what the chests hold enough of */
  drop: StashEntry[];
  /** kinds of things with no room left in their chests (sorted storage only) */
  full?: string[];
  /**
   * each one stack by its pocket slot into a chest, the chests of its kind first (kit.ts storedBySlot: the fishing
   * rods beyond the keeper), never by name: a deposit by name could take the keeper
   */
  bySlot: StashEntry[];
}

/** The stash's work for these pockets. It looks and never writes: `assign` is the chests' kinds when the caller has them. */
export function stashWork(s: Snapshot, world: WorldMemory, keep: StashOptions = stashKeep(world), assign?: ChestAssign): StashWork {
  const list = stashList(s, world, keep);
  const drop = list.drop;
  const bySlot = list.deposit.filter(e => e.slot !== undefined && storedBySlot(e.name));
  const deposit = list.deposit.filter(e => !bySlot.includes(e));
  if (world.landmarks.chests.length < 3) return { moves: [], rest: deposit, drop, bySlot };
  // sorted: each kind of thing to its own chest
  assign ??= assignChests(world.landmarks.chests, CATEGORIES, world.chestItems ?? {}, world.chestAssign ?? {});
  // (summed by name: a trip of its own kit puts away the few of a junk kept for home, and a fill's or a project's
  // junk over them goes in as well, two entries of one name; the last alone counted, 64 of 100 dirt rode along)
  const want = new Map<string, number>();
  for (const e of deposit) want.set(e.name, (want.get(e.name) ?? 0) + e.count);
  const total = (n: string) => s.items.filter(i => i.name === n && i.slot < 36).reduce((a, i) => a + i.count, 0);
  // (a chest marked out of reach gets nothing: the next of its kind does)
  const sorted = depositPlan(s.items, item => (want.has(item.name) ? total(item.name) - want.get(item.name)! : item.count), assign, world.chestItems ?? {},
    chestSlots(world), unreachableChests(world, s.now));
  return { moves: sorted.moves, rest: sorted.unplaced, drop, full: sorted.full, bySlot };
}

/**
 * The stash's body: put away and throw away what the plan says for the pockets `s`, leaving `keep` carried. One body
 * for the stash goal and for a goal making room before it sets out (pockets.ts makeRoom, which keeps less). `note`
 * says what it could not do without that being a failure of its own (no dump spot it could get to).
 */
export async function putAway(ctx: GoalContext, s: Snapshot, keep: StashOptions): Promise<{ stored: number; dropped: number; note?: string }> {
  const world = ctx.world;
  const began = Date.now();
  // the casting's lava and water buckets stay carried (stashKeep): never in hand on the walk to the chests, through
  // the storage house's door (a water bucket held so poured itself in front of it, Nov 14)
  if (s.items.some(i => i.slot < 36 && isHazard(i.name))) await holdHarmless(ctx);
  const sorts = world.landmarks.chests.length >= 3;
  const work = stashWork(s, world, keep, sorts ? chestAssignment(world) : undefined);
  let stored = 0;
  // each move by itself: a chest that fails is passed by (and marked when out of reach), not tried again this run,
  // and the rest still go in. Before, one chest out of reach ended the whole stash, and the next run planned it first
  // again: every stash, the pack chore and every goal's room-making failed so on Nov 18, at 36/36 slots for an hour
  const failed = new Map<string, string>();
  const store = async (m: Deposit): Promise<boolean> => {
    // (a chest that failed for one kind fails for the next it was to take: no second minute of walks to it)
    if (failed.has(m.chest)) return false;
    const [x, y, z] = m.chest.split(',').map(Number);
    const r = await atChest(ctx, { x, y, z }, `the ${m.name} into the chest`, () => ctx.act('store-in-chest', { x, y, z, item: m.name, count: m.count }), failed);
    if (!r) return false;
    rememberReply(world, { x, y, z }, r.text);
    stored += Number(/^Stored (\d+)/.exec(r.text)?.[1] ?? 0);
    return true;
  };
  const missed: Deposit[] = [];
  for (const m of work.moves) if (!(await store(m))) missed.push(m);
  // what a chest that failed was to take, planned again without it (nor any other that failed or is marked): the next
  // chest of its kind, then misc, then the first with room, as the plan's own rest goes
  const rest = [...work.rest];
  if (missed.length && world.chestAssign) {
    const skip = new Set([...unreachableChests(world, s.now).keys(), ...failed.keys()]);
    const again = depositPlan(missed.map(m => ({ name: m.name, count: m.count, slot: 0 })), () => 0, world.chestAssign, world.chestItems ?? {}, chestSlots(world), skip);
    // (one whose next chest fails too, often the other half or a neighbour in the same row, goes on to the first
    // chest with room, as the rest do)
    for (const m of again.moves) if (!(await store(m))) rest.push({ name: m.name, count: m.count });
    rest.push(...again.unplaced);
  }
  if (sorts) world.storageFull = work.full ?? [];
  for (const e of rest) stored += await storeInChests(ctx, e.name, e.count, failed);
  // (an enchanted one's stack is remembered by the chest it went into: the fishing rung takes it back out by it)
  for (const e of work.bySlot) if (await storeStack(ctx, e.name, e.slot!, kindChests(world, e.name))) stored += e.count;
  done(world, 'stash', s.now);
  let dropped = 0;
  // what kept it from doing all of its list, for a caller that needed the room (said, not thrown: what went in the
  // chests still counts)
  let note: string | undefined;
  if (work.drop.length) {
    // thrown where the bot stands it picks them straight back up, and anything it walks over it picks up too (the
    // farm round, then a fishing walk, brought back hundreds of dirt and leaf litter thrown minutes before): throw
    // them 8 blocks out from the fence on the side it walks least (the heat map), where they despawn in 5 minutes
    const yard = world.yard;
    const dumps = yard ? dumpSpots(yard, world.heat ? HeatMap.fromJSON(world.heat) : undefined) : [(() => {
      const home = s.home!;
      const f = farmCentre(world);
      const dx = f ? home.x - f.x : -1, dz = f ? home.z - f.z : -1;
      const len = Math.hypot(dx, dz) || 1;
      return { x: Math.round(home.x + dx / len * 14), y: home.y, z: Math.round(home.z + dz / len * 14) };
    })()];
    // the least walked side first, the next if it can't get there (the east spot was in a stone hill, and the stash
    // failed there every time, storing nothing and dropping nothing, all day). One it did not get to is passed over
    // for a day (DUMP_MISS_MS), while another is left to try
    const unreached = (world.dumpMissed ??= {});
    const spotKey = (d: { x: number; z: number }) => `${d.x},${d.z}`;
    for (const [key, at] of Object.entries(unreached)) if (s.now - at >= DUMP_MISS_MS) delete unreached[key];
    const open = dumps.filter(d => unreached[spotKey(d)] === undefined);
    let there = false;
    let dumpAt: { x: number; y: number; z: number } | undefined;
    for (const dump of open.length ? open : dumps) {
      if (ctx.signal.aborted) break;
      // (the spot is outside the fence: out by the gate on the way to it, not over the fence: yardgates.ts)
      await leaveYard(ctx, dump);
      try {
        await ctx.act('move-to-position', { ...dump, range: 2, timeoutMs: 60_000 });
        there = true;
      } catch {
        // near enough will do, as long as it's well outside the fence
        const me = (await ctx.status()).position;
        there = !!me && (!yard || outsideBy(yard, me) >= 4);
      }
      if (there) { delete unreached[spotKey(dump)]; dumpAt = dump; break; }
      if (!ctx.signal.aborted) unreached[spotKey(dump)] = s.now;
    }
    if (there) {
      // thrown away from the fence, where it lands out of the bot's reach (dumpAim; with no yard, the bridge throws
      // along the most open way round the bot)
      const toward = yard && dumpAt ? dumpAim(yard, dumpAt) : undefined;
      for (const e of work.drop) {
        const r = await ctx.act('drop-item', { item: e.name, count: e.count, ...(toward ?? {}) });
        const m = /^Dropped (\d+)/.exec(r.text);
        if (m) dropped += Number(m[1]);
        // (the farm round waits until it has despawned: FARM_PICKUP; the clock as the throw is made, not the run's start)
        if (m && Number(m[1]) > 0 && FARM_PICKUP.has(e.name)) {
          world.cropDumpAt = world.cropDumpSeen = s.now + (Date.now() - began);
          if (dumpAt) world.cropDumpSpot = { x: dumpAt.x, z: dumpAt.z };
        }
      }
    } else {
      note = 'no dump spot outside the fence it could get to';
      ctx.progress(`${note}: the junk stays carried`);
    }
    await goHome(ctx, 120_000).catch(() => undefined);
  }
  ctx.progress(`stored ${stored}, dropped ${dropped}`);
  // what the chests that failed said (could not reach the chest at ...), for a caller that needed the room: what the
  // throw used to tell makeRoom ("pockets still ... after putting away: ...")
  const said = [...new Set(failed.values()), ...(note ? [note] : [])].join('; ');
  return said ? { stored, dropped, note: said } : { stored, dropped };
}

/** Which home chest holds which kind of thing: kept, extended to new chests. */
export function chestAssignment(world: WorldMemory): ChestAssign {
  world.chestAssign = assignChests(world.landmarks.chests, CATEGORIES, world.chestItems ?? {}, world.chestAssign ?? {});
  return world.chestAssign;
}

/**
 * The chests' kinds less the chests marked out of reach (chests.ts markUnreachable): the sort neither takes from nor
 * puts into one of those, and walks to none of them, until its mark is up.
 */
function reachable(assign: ChestAssign, world: WorldMemory, now: number): ChestAssign {
  const far = unreachableChests(world, now);
  return far.size ? Object.fromEntries(Object.entries(assign).filter(([k]) => !far.has(k))) : assign;
}

/** Now and then, by day at home: move things sitting in the wrong chest to their own. */
export const sortStorage: Goal = {
  name: 'sort',
  priority: 20,
  timeoutMs: 6 * MINUTE,
  retryMs: 20 * MINUTE,
  wants: (s, world) => {
    if (s.activity !== 'work' || !awakeForRound(s, world) || world.landmarks.chests.length < 3 || s.slotsUsed > 28) return null;
    // after 30 min, and then in the evening, or when no trip could go instead (or it has waited an hour)
    if (!roundDue(s, world, 'sort', 30 * MINUTE)) return null;
    // (never the spare set's pieces: they stay in the slots it remembers them by, whatever chest they are in; nor a
    // chest marked out of reach, from or to: reachable)
    const moves = misplaced(reachable(chestAssignment(world), world, s.now), withoutSpare(world), undefined, chestSlots(world));
    return moves.length ? `${moves.length} kind(s) of things in the wrong chest` : null;
  },
  // within 10 of home it cuts in as ever; from out in the yard it waits for what runs to end
  cuts: s => nearHome(s, NEAR_HOME),
  run: async run => {
    // from out in the yard, home first (on foot); the chests' own walks take it from there, as they always did
    const ctx: GoalContext = { ...run, s: await toRound(run, NEAR_HOME) };
    done(ctx.world, 'sort', ctx.s.now);
    await refreshChests(ctx, 0);
    let moved = 0;
    for (const m of misplaced(reachable(chestAssignment(ctx.world), ctx.world, ctx.s.now), withoutSpare(ctx.world), undefined, chestSlots(ctx.world))) {
      const [fx, fy, fz] = m.from.split(',').map(Number);
      const [tx, ty, tz] = m.to.split(',').map(Number);
      const t = await ctx.act('take-from-chest', { x: fx, y: fy, z: fz, item: m.name, count: m.count });
      rememberReply(ctx.world, { x: fx, y: fy, z: fz }, t.text);
      if (!/^Took/.test(t.text)) continue;
      // a full bucket taken may land in the slot in hand (a chest's shift-click fills the hotbar from its far end):
      // out of it before the walk to the other chest (chests.ts takeFromChests does the same)
      if (isHazard(m.name)) await holdHarmless(ctx);
      const r = await ctx.act('store-in-chest', { x: tx, y: ty, z: tz, item: m.name, count: m.count });
      rememberReply(ctx.world, { x: tx, y: ty, z: tz }, r.text);
      if (/^Stored/.test(r.text)) moved++;
    }
    return `moved ${moved} kind(s) of things to their own chest`;
  }
};

// ------------------------------------------------------------------------------------------------ pack

/**
 * Loose ones of each packed ore (storage.ts PACKS) the chests keep, ten stacks: what the kit, the enchanting, the
 * anvil, the barter, the rails and the donations take at once is a few dozen at most.
 */
export const PACK_KEEP = 640;
/** Packed only a full lot over the keep at a time (a pocketful, 9 stacks into 64 blocks): no crafting by the block. */
export const PACK_LOT = 64;
/** Fewer loose ones than this, with blocks in the chests: blocks crafted back (up to half the keep). */
export const UNPACK_BELOW = 128;

export interface PackStep { item: string; block: string; blocks: number; unpack?: boolean }

/**
 * What to pack into storage blocks, or craft back out of them, by the chests' free totals (what no build job or
 * mission holds) and the pocket slots free: a lot of 64 blocks a kind over the keep, or the blocks that bring the
 * loose ones back up to half the keep. Only what the pockets can carry in and out of the crafting. Pure.
 */
export function packPlan(free: Record<string, number>, slotsFree: number): PackStep[] {
  const out: PackStep[] = [];
  // one slot of the free ones stays free (the crafting's output goes into the slots its input left, but the first one)
  const room = Math.floor((slotsFree - 1) * 64 / PER_BLOCK);
  for (const [item, block] of Object.entries(PACKS)) {
    const loose = free[item] ?? 0;
    if (loose - PACK_KEEP >= PACK_LOT * PER_BLOCK && room >= PACK_LOT) out.push({ item, block, blocks: PACK_LOT });
    else if (loose < UNPACK_BELOW && (free[block] ?? 0) > 0) {
      const blocks = Math.min(free[block], Math.ceil((PACK_KEEP / 2 - loose) / PER_BLOCK), room - 1);
      if (blocks > 0) out.push({ item, block, blocks, unpack: true });
    }
  }
  return out;
}

const packLine = (p: PackStep) => p.unpack ? `${p.blocks} ${p.block} back into ${p.item}` : `${p.blocks * PER_BLOCK} ${p.item} into ${p.block}`;
const carriedOf = (items: Snapshot['items'], name: string) => items.filter(i => i.slot < 36 && i.name === name).reduce((n, i) => n + i.count, 0);

/**
 * By day at home, now and then: the ores over the keep packed nine to a block at the crafting table, back into their
 * chests (the ores chests' room grows ninefold). The deep trips brought ore in faster than storage houses went up: the
 * improvement run built a house a day for it (storehouse2 Nov 16, storehouse3 Nov 18, the yard nearly full), and with
 * the storage maxed the pockets could not stash. The work queue counts a block as nine (storage.ts withPacked), so no
 * trip goes for what was packed; and should the loose ones run low, blocks are crafted back.
 */
export const packOres: Goal = {
  name: 'pack',
  priority: 20,
  timeoutMs: 6 * MINUTE,
  retryMs: 30 * MINUTE,
  wants: (s, world) => {
    if (s.activity !== 'work' || !awakeForRound(s, world) || !world.landmarks.table || world.landmarks.chests.length < 3 || s.slotsUsed > 26) return null;
    // (a chest not looked into may hold the loose ones: a half-read list would unpack what is there)
    if (world.landmarks.chests.some(c => !world.chestItems?.[key(c)])) return null;
    if (!roundDue(s, world, 'pack', 30 * MINUTE)) return null;
    const plan = packPlan(freeChestTotals(world), 36 - s.slotsUsed);
    return plan.length ? `pack ${plan.map(packLine).join(', ')}` : null;
  },
  cuts: s => nearHome(s, NEAR_HOME),
  run: async run => {
    const ctx: GoalContext = { ...run, s: await toRound(run, NEAR_HOME) };
    done(ctx.world, 'pack', ctx.s.now);
    // no look into every chest first (the sort's way): with 54 of them that took the first run's whole 54 s, till the
    // repair round cut in before one step (Nov 18, 05:37Z). The want saw them all looked into, and each take's and
    // store's reply writes its chest's contents: a count gone stale only makes a take smaller
    const did: string[] = [];
    for (const step of packPlan(freeChestTotals(ctx.world), 36 - ctx.s.slotsUsed)) {
      if (ctx.signal.aborted) break;
      const [from, to] = step.unpack ? [step.block, step.item] : [step.item, step.block];
      // what it carried of either before is its own business: only what this step brought out goes back
      const before = (await ctx.call<{ items: Snapshot['items'] }>('inventory')).items;
      const got = await takeFromChests(ctx, from, step.unpack ? step.blocks : step.blocks * PER_BLOCK);
      const times = step.unpack ? got : Math.floor(got / PER_BLOCK);
      let line = `no ${from} came out of the chests`;
      if (times > 0) {
        const r = await ctx.act('craft-item', { outputItem: to, amount: times });
        line = r.ok ? packLine({ ...step, blocks: times }) : `could not craft ${to}: ${r.text}`;
      }
      const after = (await ctx.call<{ items: Snapshot['items'] }>('inventory')).items;
      for (const name of [to, from]) {
        const n = carriedOf(after, name) - carriedOf(before, name);
        if (n > 0) await storeInChests(ctx, name, n);
      }
      did.push(line);
      ctx.progress(line);
    }
    // nothing packed at all: a failure, so the round waits its retry time
    if (!did.length || did.every(l => /^(no |could not )/.test(l))) throw new Error(did.join('; ') || 'nothing to pack after all');
    return `packed ${did.join('; ')}`;
  }
};

// ------------------------------------------------------------------------------------------------ smelt

/**
 * What the smelt loads, and what it cooks into: the raw ores, and the ancient debris the Nether's tunnels bring home
 * (P6: the netherite's scrap, 200 ticks a piece as an ore; project.ts SMELTED). Loaded as it comes home, the debris
 * waits in the chests as scrap, four of it an ingot when the netherite milestone smiths a piece.
 */
const ORES: Record<string, string> = { raw_iron: 'iron_ingot', raw_gold: 'gold_ingot', raw_copper: 'copper_ingot', ancient_debris: 'netherite_scrap' };
const FUELS = ['coal', 'charcoal', 'oak_log', 'birch_log', 'spruce_log', 'dark_oak_log', 'acacia_log', 'jungle_log', 'cherry_log', 'mangrove_log', 'oak_planks', 'birch_planks', 'spruce_planks'];

/** A furnace's time over one item (200 game ticks), with some of the server's lag: what a load's time is reckoned in. */
const COOK_MS = 10_500;
/** What the furnace's input slot holds. */
const INPUT_STACK = 64;
/** The raw ore the stash leaves carried for the smelt's next loads (stashKeep): two of the furnace's input stacks. */
const ORE_CARRY = 2 * INPUT_STACK;
/** Logs burnt into charcoal at a time. */
const CHARCOAL_LOAD = 8;

/** What a load cooks into, where the room for it is counted: the ingots, and charcoal from logs. */
export const cooksInto = (item: string): string | undefined => ORES[item] ?? (/^(?!stripped_)[a-z_]+_log$/.test(item) ? 'charcoal' : undefined);
/** A time of day for the log, to the second (`12:07:30Z`). */
const hms = (t: number) => (Number.isFinite(t) && Math.abs(t) < 8.64e15 ? `${new Date(t).toISOString().slice(11, 19)}Z` : '?');

/**
 * The furnace's load as remembered (world.furnaceLoad): how many are still to cook at `now` by its time, and when it
 * is all done. The furnace cooks on its own while the bot is about other things; nothing remembered, nothing known to
 * be in it.
 */
export function furnaceNow(world: WorldMemory, now: number): { item: string; count: number; left: number; doneAt: number } | undefined {
  const l = world.furnaceLoad;
  if (!l || typeof l.item !== 'string' || !(l.count > 0) || !Number.isFinite(l.at)) return undefined;
  const doneAt = l.at + l.count * COOK_MS;
  return { item: l.item, count: l.count, left: Math.min(l.count, Math.max(0, Math.ceil((doneAt - now) / COOK_MS))), doneAt };
}

/**
 * The furnace takes `n` of `item` now: nothing cooking in it, or the same cooking with room in the input for all of
 * them (a stack at most). Another kind is never taken back out for it: it waits for that load's time. Taken out, a
 * load went round between the ores (1ecdb6d took the night's raw iron out for the raw gold carried)
 */
function furnaceTakes(world: WorldMemory, now: number, item: string, n: number): boolean {
  const l = furnaceNow(world, now);
  return !l || !l.left || (l.item === item && INPUT_STACK - l.left >= Math.min(n, INPUT_STACK));
}

/**
 * Room in the pockets for what the furnace has cooked of its load, which a run takes out before it loads anything: a
 * slot free, or room for it in the stacks of it carried. With none the smelt waits and the stash goes first: its run
 * would take nothing out, said "nothing to smelt" and wanted again at once, ahead of the stash (60) that makes the room
 */
function outputRoom(s: Snapshot, world: WorldMemory): boolean {
  const l = furnaceNow(world, s.now);
  const out = l && cooksInto(l.item);
  if (!l || !out || s.slotsUsed < 36) return true;
  const cooked = l.count - l.left;
  return !cooked || s.items.filter(i => i.slot < 36 && i.name === out).reduce((a, i) => a + stackSize(out) - i.count, 0) >= cooked;
}

/** brain-status, after the furnace: what it cooks as remembered (` (cooking 31 raw_gold, done about 12:10:05Z)`), or ''. */
export function furnaceLine(world: WorldMemory, now: number): string {
  const l = furnaceNow(world, now);
  return !l ? '' : l.left ? ` (cooking ${l.left} ${l.item}, done about ${hms(l.doneAt)})` : ` (${l.count} ${l.item} cooked, to take out)`;
}

/**
 * Take whatever the home furnace has finished; how much (as "16 iron_ingot"), or '' when nothing. What it saw is what
 * the furnace holds: a load still cooking is remembered as it is now (its count, so its time is right however long the
 * bot was away and the furnace's chunk with it), an empty input forgets the load.
 */
export async function collectFurnace(ctx: GoalContext): Promise<string> {
  const at = ctx.world.landmarks.furnace;
  if (!at) return '';
  type Slot = { name: string; count: number } | null;
  const open = () => ctx.call<{ open: boolean; output: Slot; input: Slot; lit: boolean }>('furnace.open', { ...at });
  let f = await open().catch(() => undefined);
  if (!f) { await ctx.act('move-to-position', { ...at, range: 2, timeoutMs: 60_000 }); f = await open().catch(() => undefined); }
  if (!f) return '';
  try {
    const took: string[] = [];
    if (f.output) {
      const r = await ctx.call<{ took: Slot }>('furnace.take');
      if (r.took) took.push(`${r.took.count} ${r.took.name}`);
    }
    // what sits in the input unlit (no fuel left) blocks every other smelt ("input slot occupied"): take it back
    if (f.input && !f.lit) {
      const r = await ctx.call<{ took: Slot }>('furnace.take', { slot: 'input' });
      if (r.took) took.push(`${r.took.count} ${r.took.name} (not cooked)`);
    }
    if (f.input && f.lit) ctx.world.furnaceLoad = { item: f.input.name, count: f.input.count, at: ctx.s.now };
    else delete ctx.world.furnaceLoad;
    return took.join(', ');
  } finally {
    await ctx.call('container.close').catch(() => undefined);
  }
}

/** Ingots wanted at home: a full iron kit's worth. */
const INGOTS_KEPT = 24;
/**
 * Raw iron in the chests to smelt now: while the home has fewer than INGOTS_KEPT ingots. The raw iron cooking in the
 * furnace is ingots to come: uncounted, each look loaded more of the chests' iron as the last load cooked.
 */
function storedIronToSmelt(s: Snapshot, world: WorldMemory): number {
  const chest = chestTotals(world);
  const cooking = world.furnaceLoad?.item === 'raw_iron' ? world.furnaceLoad.count : 0;
  const ingots = (s.counts.get('iron_ingot') ?? 0) + (chest.iron_ingot ?? 0) + cooking;
  return Math.min(chest.raw_iron ?? 0, Math.max(0, INGOTS_KEPT - ingots), 16);
}

/**
 * Most raw ore loaded at a time: a full stack, what the furnace's input holds. The furnace cooks it on its own (64 are
 * 11 minutes) while the bot is about other things, and a trip's haul (30 to 80 raw gold on Nov 15) goes in at one or
 * two loads, not five. The batch of 16 (f0e8544) shared the one furnace while the smelt stood at it through each; a
 * build job's, the project's or another goal's few now take the ore back out of the input and go first (project.ts
 * oreAside), so a load's length holds no one up.
 */
export const ORE_BATCH = INPUT_STACK;

/**
 * Raw ore carried home that the furnace takes now (furnaceTakes: the ore cooking first, to top it up), and something
 * to burn carried or in the chests: the ore and how much, else undefined. Not only carried fuel: the smelt fetches coal
 * for the load from the chests and burns all of it, so a second load waited for the half-hourly look at the furnace.
 * Of the chests' fuel only the coal and charcoal, which it fetches for the whole load: their logs came 8 at a time
 * (pickFuel's last resort), cooked 12 of a batch of 16 and burnt the yard's building wood for ore. And only with a
 * slot free to fetch it into: at 36/36 the take moves none, the run ends "nothing to smelt" and wants again at once,
 * ahead of the stash (60) that would make the room; nor with no room for what the furnace has cooked (outputRoom).
 */
function oreWaiting(s: Snapshot, world: WorldMemory): { ore: string; n: number } | undefined {
  const cooking = world.furnaceLoad?.item;
  const ore = [...(cooking && ORES[cooking] ? [cooking] : []), ...Object.keys(ORES)].find(o => (s.counts.get(o) ?? 0) > 0);
  if (!ore || !furnaceTakes(world, s.now, ore, s.counts.get(ore)!) || !outputRoom(s, world)) return undefined;
  const stored = freeChestTotals(world);
  const fetchable = s.slotsUsed < 36 && (stored.coal ?? 0) + (stored.charcoal ?? 0) > 0;
  return fetchable || FUELS.some(f => (s.counts.get(f) ?? 0) > 0) ? { ore, n: s.counts.get(ore)! } : undefined;
}

/**
 * The furnace's turn for a build job or the project between two loads of ore: the last smelt run loaded ore and no
 * smelt run has started since, more ore waits that the furnace takes now (oreWaiting: that load done, or room in it;
 * the smelt would load it now, at home), and `ranAt` (the job's last run, the project's) came before that load. On its
 * turn it goes before the smelt (FURNACE_TURN), once: run since, it waits behind the next load again. What it saves
 * now is the load put in and taken back out for its few (oreAside), the ore's slot carried meanwhile. Not while a smelt
 * run is under way (a run on its turn would stop it); nor away from home, where ore a trip mines is no load's rest.
 */
export function furnaceTurn(s: Snapshot, world: WorldMemory, ranAt: number): boolean {
  const batch = world.lastDone?.oreBatch;
  return batch !== undefined && batch === world.lastDone?.furnace && ranAt < batch && awakeAtHome(s) && !!world.landmarks.furnace && !!oreWaiting(s, world);
}

/**
 * Logs to burn into charcoal: when coal (carried, stored and cooking: a load of logs in the furnace is its charcoal to
 * come) is under 8 and it carries 10 or more of one kind.
 */
function charcoalLogs(s: Snapshot, world: WorldMemory): { name: string; count: number } | undefined {
  const chest = chestTotals(world);
  const cooking = world.furnaceLoad && cooksInto(world.furnaceLoad.item) === 'charcoal' ? world.furnaceLoad.count : 0;
  const coal = (s.counts.get('coal') ?? 0) + (s.counts.get('charcoal') ?? 0) + (chest.coal ?? 0) + (chest.charcoal ?? 0) + cooking;
  if (coal >= 8) return undefined;
  const best = [...s.counts].filter(([n]) => /^(?!stripped_)[a-z_]+_log$/.test(n)).sort((a, b) => b[1] - a[1])[0];
  return best && best[1] >= 10 ? { name: best[0], count: best[1] } : undefined;
}

/**
 * Least time a load of the smelt's must still have to cook for another goal's batch to go between (food.ts cook): one
 * done sooner is let finish, and the smelt that takes it out loads the next at once, which the batch goes between.
 */
export const BETWEEN_MS = 2 * MINUTE;

/**
 * Why the home furnace is the smelt's now, for another goal's small batch (food.ts cook: the chests' raw food), or
 * undefined when the batch may go: a load cooked and not yet taken out (the smelt's next run takes it out), one done
 * within BETWEEN_MS, one that is no ore or logs (a cook's own batch, cut at the furnace: it cooks on); with nothing in
 * it, raw ore carried home that it loads next, the chests' raw iron for the gear or logs for charcoal that it would
 * load now. A load of ore or logs with longer to go is no hold: the batch takes it out of the way and back into the
 * pockets as the smelt's next load (project.ts oreAside, as the food goal, PREP and the jobs do), and holds it the
 * batch's few minutes. Held while any load was in, the round never ran: the smelt loaded raw gold 59 times from Nov 28
 * 10:47Z to Nov 29 02:31Z, the furnace never once free, and the ore carried for its next load between (the review).
 */
export function furnaceBusy(s: Snapshot, world: WorldMemory): string | undefined {
  const load = furnaceNow(world, s.now);
  if (load && !load.left) return `the furnace's ${load.count} ${load.item} cooked, to take out`;
  if (load) return !cooksInto(load.item) || load.doneAt - s.now < BETWEEN_MS ? `the furnace is cooking ${load.left} ${load.item}, done about ${hms(load.doneAt)}` : undefined;
  const ore = Object.keys(ORES).find(o => (s.counts.get(o) ?? 0) > 0);
  if (ore) return `${s.counts.get(ore)} ${ore} carried for the furnace`;
  if (storedIronToSmelt(s, world) > 0) return 'raw iron in the chests to smelt for the gear';
  if (charcoalLogs(s, world)) return 'logs to burn into charcoal';
  return undefined;
}

/** What the bot carries, by name, as the inventory says now. */
async function pocketCounts(ctx: GoalContext): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (const i of (await ctx.call<{ items: { name: string; count: number }[] }>('inventory')).items) out.set(i.name, (out.get(i.name) ?? 0) + i.count);
  return out;
}
/** How many of `item` the bot carries, as the inventory says now. */
const carriedNow = async (ctx: GoalContext, item: string) => (await pocketCounts(ctx)).get(item) ?? 0;

/** How many of `item` the home furnace's input holds (a look in), or undefined when it would not open. */
async function furnaceHolds(ctx: GoalContext, item: string): Promise<number | undefined> {
  const f = await ctx.call<{ input?: { name: string; count: number } | null }>('furnace.open', { ...ctx.world.landmarks.furnace! }).catch(() => undefined);
  if (!f) return undefined;
  await ctx.call('container.close').catch(() => undefined);
  return f.input?.name === item ? f.input.count : 0;
}

/**
 * Load `n` of `item` into the home furnace with `fuel` for all of it, and go: smelt-item without taking the output
 * returns once it is in. The smelt stood at the furnace through every batch (3 min each), and in the gap after each
 * the stash started and the smelt's want for the next stopped it: a LOOP at 12:10Z on Nov 15, and the morning's work
 * cut short at its gate. What went in (by the pockets) is remembered with the time, on top of the same still cooking,
 * and said: `loaded 16 raw_gold (2 coal), done about 12:07:30Z`. Nothing went in: none put, and the tool's reply.
 *
 * No more goes in than the fuel carried cooks: fuelFor's last resort is what is carried, short of the load (some
 * cooking is better than none), and the rest of a full load sat in the furnace unlit while its time was reckoned for
 * all of it; the rest stays carried for the next load. The fuel said is what left the pockets: the tool names what it
 * meant to put in, and with another kind in the fuel slot it puts none ("(4 coal)" said, the coal still carried, 28 raw
 * gold unlit). A log burnt as its own fuel comes out of the same stack as the load: the furnace says how many are in
 * its input (14 logs gone were 8 loaded and 6 burnt; counted as 14, the load's time ran a minute past the furnace's).
 */
async function loadFurnace(ctx: GoalContext, item: string, n: number, fuel: string): Promise<{ put: number; line: string }> {
  const before = await pocketCounts(ctx);
  const had = (m: Map<string, number>, name: string) => m.get(name) ?? 0;
  const cooks = fuel === item || !had(before, fuel) ? n : Math.min(n, Math.floor(had(before, fuel) * smeltsPerFuel(fuel)));
  const inBefore = fuel === item ? await furnaceHolds(ctx, item) : undefined;
  const r = await ctx.act('smelt-item', { ...ctx.world.landmarks.furnace!, inputItem: item, inputCount: cooks, fuelItem: fuel, takeOutput: false });
  const after = await pocketCounts(ctx);
  const was = furnaceNow(ctx.world, ctx.s.now);
  let put = had(before, item) - had(after, item);
  let count = put + (was?.item === item ? was.left : 0);
  let burnt = fuel === item ? 0 : had(before, fuel) - had(after, fuel);
  if (inBefore !== undefined && put > 0) {
    const held = await furnaceHolds(ctx, item);
    if (held !== undefined && held > inBefore) { count = held; burnt = Math.max(0, put - (held - inBefore)); put = held - inBefore; }
  }
  if (put <= 0) return { put: 0, line: r.text };
  ctx.world.furnaceLoad = { item, count, at: ctx.s.now };
  const fuelSaid = burnt > 0 ? ` (${burnt} ${fuel})` : / with \d+ [a-z_]+$/.test(r.text) ? ` (none of the ${fuel} went in)` : '';
  const line = `loaded ${put} ${item}${fuelSaid}, done about ${hms(furnaceNow(ctx.world, ctx.s.now)!.doneAt)}`;
  ctx.progress(line);
  return { put, line };
}

/**
 * One load, the first the furnace takes in the order the run always went: raw iron from the chests for the gear, logs
 * for charcoal, then the ore carried (the ore cooking first, topped up). The line, or '' with nothing to load.
 */
async function loadOne(ctx: GoalContext): Promise<string> {
  const { s, world } = ctx;
  // raw iron the stash put away, while the home is short of ingots (the gear wants them)
  const fromChest = storedIronToSmelt(s, world);
  if (fromChest > 0 && furnaceTakes(world, s.now, 'raw_iron', fromChest)) {
    const got = await takeFromChests(ctx, 'raw_iron', fromChest);
    const fuel = got ? await fuelFor(ctx, {}, got) : undefined;
    if (got && fuel) {
      const r = await loadFurnace(ctx, 'raw_iron', got, fuel);
      return r.put ? `${r.line} (from the chests)` : `could not smelt raw_iron: ${r.line}`;
    }
  }
  // charcoal when coal runs low (torches, cooking and smelting all burn it): logs in, planks or a log to burn
  const logs = charcoalLogs(s, world);
  if (logs) {
    const fuel = [...s.counts].find(([n, k]) => /_planks$/.test(n) && k > 0)?.[0] ?? logs.name;
    const n = Math.min(CHARCOAL_LOAD, logs.count - (fuel === logs.name ? 2 : 0));
    if (n > 0 && furnaceTakes(world, s.now, logs.name, n)) {
      const r = await loadFurnace(ctx, logs.name, n, fuel);
      return r.put ? `${r.line} (charcoal)` : `could not make charcoal: ${r.line}`;
    }
  }
  const load = furnaceNow(world, s.now);
  for (const ore of new Set([...(load && ORES[load.item] ? [load.item] : []), ...Object.keys(ORES)])) {
    const carried = await carriedNow(ctx, ore);
    if (!carried) continue;
    // another ore still cooking is never taken back out for this one: this waits for that load's time
    if (load?.left && load.item !== ore) return `${carried} ${ore} wait: the furnace is cooking ${load.left} ${load.item}, done about ${hms(load.doneAt)}`;
    const n = Math.min(carried, ORE_BATCH - (load?.item === ore ? load.left : 0));
    if (n <= 0) return `${carried} ${ore} wait: the furnace is full of it, done about ${hms(load!.doneAt)}`;
    // enough to cook all of it (coal from the chests when what is carried falls short: fuelFor)
    const fuel = await fuelFor(ctx, {}, n);
    if (!fuel) continue;
    const r = await loadFurnace(ctx, ore, n, fuel);
    // into the furnace means the ore went: a reply like "input slot is occupied" is no error, and counted as done it
    // had the bot "smelt" the same 7 raw copper every 5 seconds
    if (!r.put) throw new Error(`could not smelt ${ore}: ${r.line.slice(0, 120)}`);
    // the ore is in: the furnace's turn goes to a job or the project before the next load (furnaceTurn)
    done(world, 'oreBatch', s.now);
    return `${r.line}${carried > r.put ? `; ${carried - r.put} for the next load` : ''}`;
  }
  return load?.left ? `the furnace is cooking ${load.left} ${load.item}, done about ${hms(load.doneAt)}` : '';
}

/**
 * Raw ore carried home: smelt it at the home furnace; charcoal when coal runs low. It loads the furnace and goes (the
 * furnace cooks on its own): a run is a walk, a look in, a put and a close, and its next run takes the output out.
 */
export const smelt: Goal = {
  name: 'smelt',
  priority: 66,
  timeoutMs: 10 * MINUTE,
  retryMs: 10 * MINUTE,
  wants: (s, world) => {
    // (a smoker or a blast furnace as the furnace is a job block: lifted out of a villager's way, it waits to go back)
    if (!awakeAtHome(s) || !world.landmarks.furnace || heldByFetch(world, world.landmarks.furnace)) return null;
    // what the furnace has cooked comes out first: no room for it, the stash goes first
    if (!outputRoom(s, world)) return null;
    const ore = oreWaiting(s, world);
    if (ore) return `${ore.n} ${ore.ore} to smelt`;
    const load = furnaceNow(world, s.now);
    if (load && !load.left) return `the furnace's ${load.count} ${load.item} cooked: to take out`;
    const iron = storedIronToSmelt(s, world);
    if (iron > 0 && furnaceTakes(world, s.now, 'raw_iron', iron)) return `${iron} raw iron in the chests to smelt for the gear`;
    if (since(world, 'furnace', s.now) > 30 * MINUTE) return 'check the furnace for finished smelting';
    const logs = charcoalLogs(s, world);
    return logs && furnaceTakes(world, s.now, logs.name, CHARCOAL_LOAD) ? 'low on coal: charcoal from logs' : null;
  },
  // its runs are short now (it loads and goes): it stops nothing, and goes at the next hand-over. Its want stopped the
  // stash after every batch (Nov 15, 12:04-12:10Z), and the morning's villager search 4 s in, twice, its walk out to
  // the west gate passing within 10 of home with raw gold carried (16:12Z, 16:23Z)
  cuts: () => false,
  run: async ctx => {
    const did: string[] = [];
    done(ctx.world, 'furnace', ctx.s.now);
    // what the last load cooked comes out first, and a load gone out unlit back into the pockets (collectFurnace)
    const took = await collectFurnace(ctx);
    if (took) { did.push(`took ${took} out of the furnace`); ctx.progress(did.at(-1)!); }
    // a load whose time is up, the furnace not seen (it would not open): forgotten, the half-hourly look takes the rest.
    // Remembered, it would be wanted again at once
    if (furnaceNow(ctx.world, ctx.s.now)?.left === 0) delete ctx.world.furnaceLoad;
    // what it chooses to load from, as the pockets are after that (the charcoal just taken out is the coal it was short of)
    const loaded = await loadOne(took ? { ...ctx, s: await look(ctx) } : ctx);
    if (loaded) did.push(loaded);
    return did.join('; ') || 'nothing to smelt';
  }
};

/** The urgency of a build job or the project on its turn at the furnace (furnaceTurn): just above the smelt's. */
export const FURNACE_TURN = smelt.priority + 0.5;

// ------------------------------------------------------------------------------------------------ kit

const doable = (n: KitNeed) => n.plan.some(st => 'take' in st || 'craft' in st);
const label = (n: KitNeed) => `${'spare' in n && n.spare ? 'spare ' : ''}${n.kind} (${n.why})`;
/** A need whose plan takes something out of the chests (a stack to carry, or a craft's materials). */
const fromChests = (n: KitNeed) => n.plan.some(st => 'take' in st || ('craft' in st && Object.keys(st.fromChest ?? {}).length > 0));
/** A step's line that says it did nothing (runStep's own words). */
const stepFailed = (r: string) => /^could not |^no .+ in the chests after all$/.test(r);

/** Tools and armour worn out or missing, torches or throwaway blocks short: take from the chests or craft. */
export const kit: Goal = {
  name: 'kit',
  priority: 70,
  timeoutMs: 8 * MINUTE,
  retryMs: 10 * MINUTE,
  wants: (s, world) => {
    if (!awakeAtHome(s)) return null;
    if (world.landmarks.chests.some(c => !world.chestItems?.[key(c)])) return 'look in the home chests';
    const needs = kitNeeds(withSwapped(ownItems(s.items, world), world), freeChestTotals(world)).filter(doable);
    return needs.length ? `needs ${needs.map(label).join(', ')}` : null;
  },
  // not worth stopping a run of the work queue about the yard for: it ends within minutes, and the kit takes over at
  // the hand-over. The work queue's `trip kit` is such a run, and does the kit's own steps from out in the yard: as
  // it came to the chests, the kit wanted the same and stopped it every time ("stopping work: trip kit: kit is more
  // urgent"), a run booked empty for the walk. A trip out is the brain's to rule on (brain.ts), but never one dressed
  // for the Nether (netherset.ts: the swap at home is its run's last kit step; a want then stopped the trip by home)
  cuts: (_s, world) => !(afield.work && (!afield.trip || world.gearSwap?.wearing === 'nether')),
  run: async ctx => {
    await refreshChests(ctx, 0);
    // what it carries for a community mission is not its own to craft with
    const plan = async () => kitNeeds(withSwapped(ownItems((await ctx.call<{ items: Snapshot['items'] }>('inventory')).items, ctx.world), ctx.world), freeChestTotals(ctx.world));
    let needs = await plan();
    // what comes out of the chests needs room in the pockets. Home from a trip down at 36/36, every take came back
    // empty and the craft after it failed: "missing ingredients for diamond_helmet: needs diamond x5 (have 0)" with
    // 512 in the chests, 4 runs in 30 s till the loop watch held the kit (live, Nov 14). makeRoom puts the haul away
    // first (or throws, and the kit waits its retry time)
    if (needs.filter(doable).some(fromChests) && (await makeRoom(ctx, 'trip')) !== ctx.s) needs = await plan();
    const did: string[] = [];
    for (const need of needs.filter(doable)) {
      for (const step of need.plan) {
        const r = await runStep(ctx, step);
        if (r) { did.push(r); ctx.progress(`${label(need)}: ${r}`); }
      }
    }
    // every step came to nothing: a failure, so the kit waits its retry time (a done run is wanted again the next tick)
    if (did.length && did.every(stepFailed)) throw new Error(did.join('; '));
    return did.join('; ') || 'nothing could be done (materials ran short)';
  }
};

async function runStep(ctx: GoalContext, step: PlanStep): Promise<string | undefined> {
  if ('gather' in step) return undefined; // the stock goal fetches materials
  if ('take' in step) {
    const got = await takeFromChests(ctx, step.take, step.count);
    return got ? `took ${got} ${step.take}` : `no ${step.take} in the chests after all`;
  }
  for (const [item, n] of Object.entries(step.fromChest ?? {})) await takeFromChests(ctx, item, n);
  for (const pre of step.first ?? []) {
    const r = await ctx.act('craft-item', { outputItem: pre.craft, amount: pre.times });
    if (!r.ok) return `could not craft ${pre.craft}: ${r.text}`;
  }
  const r = await ctx.act('craft-item', { outputItem: step.craft, amount: step.times });
  return r.ok ? `crafted ${step.craft}${step.times > 1 ? ` x${step.times}` : ''}` : `could not craft ${step.craft}: ${r.text}`;
}

/**
 * The kit's own steps for some of its kinds only, planned and done as the kit goal does them (the work queue's `trip
 * kit`, worktasks.ts, which does from out in the yard what the kit goal does at home). What it did, a line a step.
 */
export async function kitSteps(ctx: GoalContext, kinds: readonly string[]): Promise<string[]> {
  const inv = await ctx.call<{ items: Snapshot['items'] }>('inventory');
  const needs = kitNeeds(withSwapped(ownItems(inv.items, ctx.world), ctx.world), freeChestTotals(ctx.world)).filter(n => kinds.includes(n.kind) && doable(n));
  const did: string[] = [];
  for (const need of needs) {
    for (const step of need.plan) {
      if (ctx.signal.aborted) return did;
      const r = await runStep(ctx, step);
      if (r) { did.push(r); ctx.progress(`${label(need)}: ${r}`); }
    }
  }
  return did;
}

// ------------------------------------------------------------------------------------------------ stock

/** Keep at least this much of each at home (carried and in the chests together). */
export const STOCK: { name: string; want: number; mine: string; counts: RegExp }[] = [
  { name: 'log', want: 32, mine: 'oak_log,birch_log,spruce_log,dark_oak_log,acacia_log,jungle_log,cherry_log', counts: /_log$/ },
  { name: 'cobblestone', want: 64, mine: 'stone,cobblestone', counts: /^(cobblestone|cobbled_deepslate)$/ },
  { name: 'coal', want: 16, mine: 'coal_ore,deepslate_coal_ore', counts: /^(coal|charcoal)$/ },
  { name: 'iron_ingot', want: 16, mine: 'iron_ore,deepslate_iron_ore', counts: /^(iron_ingot|raw_iron)$/ },
  // building materials: none kept in stock, fetched when a build job (or a project) asks for them
  { name: 'sand', want: 0, mine: 'sand', counts: /^sand$/ },
  { name: 'clay_ball', want: 0, mine: 'clay', counts: /^clay_ball$/ },
  { name: 'gravel', want: 0, mine: 'gravel', counts: /^gravel$/ },
  // (no sugar cane: the work queue's `cane patch` grows it and its `cane` rung walks for wild cane, within the leash,
  // one side a run, with marks that wait longer each time a side has none. The stock trips went for it 30 times from
  // Nov 10 to 12, a side chosen by the clock, and found none within 96 blocks of home every time)
  // fill for levelling (the yard growing, a site): grass dug gives dirt
  { name: 'dirt', want: 0, mine: 'dirt,grass_block', counts: /^dirt$/ },
  { name: 'andesite', want: 0, mine: 'andesite', counts: /^andesite$/ },
  { name: 'diorite', want: 0, mine: 'diorite', counts: /^diorite$/ },
  { name: 'granite', want: 0, mine: 'granite', counts: /^granite$/ }
];

/**
 * After a trip that found none of something, leave it this long (try the next thing; what's near may be out of reach),
 * and twice as long after each more such trip in a row, up to FRUITLESS_MAX. A flat wait sent the bot out for what
 * was not there every half hour all day: on Dec 5 the shed job (#25) waited on 4 birch logs, no birch stood within the
 * leash, and from 08:30Z to 11:20Z twelve wood trips of up to 4.6 min each walked out of all four gates and back
 * ("no birch_log within 96 blocks of home on any side"), the day "57% busy to no gain".
 */
const FRUITLESS_WAIT = 30 * MINUTE;
const FRUITLESS_MAX = 4 * 60 * MINUTE;
/** How long a stock item a trip found none of is left alone: by the fruitless trips in a row (fruitless). */
export const fruitlessWait = (world: WorldMemory, name: string): number =>
  Math.min(FRUITLESS_WAIT * 2 ** Math.max(0, (world.fruitlessRuns?.[name] ?? 1) - 1), FRUITLESS_MAX);
/** A trip found none of it: one more in a row. A trip that gets some starts the count again (stock). */
const fruitless = (world: WorldMemory, name: string, now: number) => {
  done(world, `fruitless:${name}`, now);
  (world.fruitlessRuns ??= {})[name] = (world.fruitlessRuns[name] ?? 0) + 1;
};

/** The kit is waiting on a stock trip (iron for iron gear, coal for torches, ...), and raw ore at home won't do. */
const gearShort = (s: Snapshot, world: WorldMemory) => stockShort(s, world).some(t => t.gear);

/** What the home is short of whether or not a trip found none lately, as stockShort() lists it, and how it ranks. */
function stockRows(s: Snapshot, world: WorldMemory): { rows: { name: string; short: number; mine: string; counts: RegExp; gear: boolean }[]; rank: (t: { name: string }) => number } {
  // what a build job holds in the chests is its own, not the home's stock
  const chest = freeChestTotals(world);
  const have = (re: RegExp) => [...s.counts].filter(([n]) => re.test(n)).reduce((a, [, k]) => a + k, 0) +
    Object.entries(chest).filter(([n]) => re.test(n)).reduce((a, [, k]) => a + k, 0);
  const extra: Record<string, number> = {};
  for (const n of kitNeeds(withSwapped(s.items, world), chest)) {
    for (const st of n.plan) if ('gather' in st) for (const [k, v] of Object.entries(st.gather)) extra[k] = (extra[k] ?? 0) + v;
  }
  // raw iron at home is iron the smelter turns into ingots: not a reason to mine more
  if (extra.iron_ingot) {
    const raw = (s.counts.get('raw_iron') ?? 0) + (chest.raw_iron ?? 0);
    extra.iron_ingot = Math.max(0, extra.iron_ingot - raw);
    if (!extra.iron_ingot) delete extra.iron_ingot;
  }
  // what the project in hand and the LLM's build jobs are short of (their bills broken down to raw materials)
  const project = allNeeds(world);
  // a project short of a particular wood's logs mines that wood
  const woods = Object.keys(project).filter(k => /_log$/.test(k)).map(k => ({ name: k, want: 0, mine: k, counts: new RegExp(`^${k}$`) }));
  const rows = [...STOCK, ...woods].map(t => ({ ...t, gear: (extra[t.name] ?? 0) > 0, short: Math.max(extra[t.name] ?? 0, t.want - have(t.counts), project[t.name] ?? 0) }))
    .filter(t => t.short > 0);
  // what the kit is waiting for first, then what a project or a build job is short of, then the home's own stock: the
  // home's "32 logs of any kind" came first, and with 30 carried every trip to the woods (160 blocks out) brought back
  // the 2 that topped it up, while the storage house waited for its oak
  const rank = (t: { name: string }) => (extra[t.name] ? 2 : (project[t.name] ?? 0) > 0 ? 1 : 0);
  return { rows, rank };
}

/** How short the home is of each stock item (kit gathering needs on top), most urgent first. */
export function stockShort(s: Snapshot, world: WorldMemory): { name: string; short: number; mine: string; counts: RegExp; gear: boolean }[] {
  const { rows, rank } = stockRows(s, world);
  return rows.filter(t => since(world, `fruitless:${t.name}`, s.now) > fruitlessWait(world, t.name)).sort((a, b) => rank(b) - rank(a));
}

/** What it is short of and leaves alone for now, a trip having found none lately; `until`: when it is tried again. */
function stockDry(s: Snapshot, world: WorldMemory): { name: string; short: number; until: number }[] {
  return stockRows(s, world).rows.filter(t => !(since(world, `fruitless:${t.name}`, s.now) > fruitlessWait(world, t.name)))
    .map(t => ({ name: t.name, short: t.short, until: (world.lastDone?.[`fruitless:${t.name}`] ?? 0) + fruitlessWait(world, t.name) }));
}

/** How far round the bot a tree counts as in sight for a wood trip (Baritone's miner finds what's loaded near it). */
const WOOD_SIGHT = 64;
export const WOODS_DIRS = ['north', 'east', 'south', 'west'] as const;

/**
 * Where a wood trip can mine: here if a tree of one of `kinds` is in sight; else the woods it found before; else it
 * looks for trees round home (each side in turn, within its leash) and remembers where it found them. A home out on
 * the plains had no tree within 96 blocks once its first few were felled: every trip found nothing and the storage
 * house waited for its logs all day. `text` says what it did; ok false when there are no woods within reach.
 */
export async function toTheWoods(ctx: Pick<GoalContext, 'call' | 'act' | 'world' | 'progress' | 'status' | 'signal' | 's'>, kinds: string[], ownOnly = false,
  opts: { zone?: string; what?: string; dirs?: readonly (typeof WOODS_DIRS)[number][] } = {}): Promise<{ ok: boolean; text: string }> {
  // the same search for other wild things (sugar cane), remembered under their own zone, a side or two per call
  const { zone = 'woods', what = 'woods', dirs = WOODS_DIRS } = opts;
  const thing = zone === 'woods' ? 'tree' : kinds[0].replace(/_/g, ' ');
  // a tree, not a log of its own: none in the yard or on a site the yard's projects keep (the storage house is logs)
  const y = ctx.world.yard;
  const sites = [...Object.values(ctx.world.zones ?? {}).flat().filter(b => b.width && b.length), ...reservedSites(ctx.world.progress)];
  const skip = [...(y ? [{ x1: y.x1 - 1, z1: y.z1 - 1, x2: y.x2 + 1, z2: y.z2 + 1 }] : []),
    ...sites.map(b => ({ x1: b.x - 1, z1: b.z - 1, x2: b.x + b.width!, z2: b.z + b.length! }))];
  const ours = (p: Pos) => skip.some(b => p.x >= b.x1 && p.x <= b.x2 && p.z >= b.z1 && p.z <= b.z2);
  const inSight = async () => {
    for (const block of kinds) {
      const r = await ctx.call<{ positions: Pos[] }>('world.findBlocks', { block, maxDistance: WOOD_SIGHT, count: 24 }).catch(() => ({ positions: [] as Pos[] }));
      if (r.positions.some(p => !ours(p))) return true;
    }
    return false;
  };
  // ownOnly: the logs in sight are the bot's own builds (the storage house's posts), not trees
  if (!ownOnly && await inSight()) return { ok: true, text: '' };
  const zones = (ctx.world.zones ??= {});
  // (woods remembered on its own ground, from before the search skipped it: looked for again)
  if (zones[zone]?.[0] && ours(zones[zone][0])) delete zones[zone];
  const known = zones[zone]?.[0];
  if (known) {
    ctx.progress?.(`no ${thing} in sight: to the ${what} at (${known.x}, ${known.z})`);
    // (out of the yard by the gate on the way, and home in by one between the sides: yardgates.ts)
    await leaveYard(ctx, known);
    const went = await ctx.act('move-to-position', { ...known, range: 6, timeoutMs: 150_000 });
    if (await inSight()) return { ok: true, text: `off to the ${what} at (${known.x}, ${known.z})` };
    // felled, or not there after all: look again. A walk that never got there tells nothing of the trees, and the
    // woods are kept unless the search finds others (Dec 5 05:17Z the walk to the birch woods at (-388, 2152), past
    // the leash, came back to the gate in 44 s; they were forgotten, no birch stood within 96, and the shed job waited
    // on 4 birch logs all morning, "no birch_log within 96 blocks of home on any side" every trip)
    if (went.ok) delete zones[zone];
  }
  const reach = Math.min(Math.max(ctx.world.leash ?? 96, 48), 160);
  for (const direction of dirs) {
    // a side looked along lately and found bare is not looked along again: a trip stopped midway (the pens, the farm,
    // the evening) began the whole search again from the north, and on Dec 5 seven of the wood trips for the shed's
    // birch were stopped after one to three sides, each walking the same bare sides, none of them counted fruitless.
    // (The woods only: the cane search goes one side a run in turn, with waits of its own: cane.ts)
    const looked = zone === 'woods' ? `looked:${zone}:${kinds[0]}:${direction}` : undefined;
    if (looked && since(ctx.world, looked, ctx.s.now) < FRUITLESS_WAIT) continue;
    ctx.progress?.(`no ${thing} in sight: looking ${direction} for ${kinds[0]}`);
    // out by that side's gate, and from there no further than the reach is from home (explore counts from the gate)
    const left = await exploreReach(ctx, await leaveYard(ctx, direction), reach);
    // its own logs are no woods: the search skips the yard and the sites (Dec 5 it went north, "found woods north at
    // (-535, 2149)", the new shed's 2 birch posts in its yard, mined 0 there and remembered them as the woods)
    const r = left >= EXPLORE_MIN ? await ctx.act('explore', { target: kinds[0], direction, maxDistance: left, step: 32, timeoutMs: 90_000, skip }) : { ok: false, text: '' };
    const m = /^Found [a-z_]+ at \((-?\d+), (-?\d+), (-?\d+)\)/.exec(r.text);
    const at = m ? { x: Number(m[1]), y: Number(m[2]), z: Number(m[3]) } : undefined;
    if (at && !ours(at)) {
      zones[zone] = [at];
      // explore says so as soon as it sees one, maybe 60 blocks off: Baritone's miner found no path from there
      await ctx.act('move-to-position', { ...at, range: 6, timeoutMs: 150_000 });
      return { ok: true, text: `found ${what} ${direction} at (${at.x}, ${at.z})` };
    }
    if (looked) done(ctx.world, looked, ctx.s.now);
    await goHome(ctx, 300_000).catch(() => undefined);
  }
  if (zones[zone]?.[0]) return { ok: false, text: `could not get to the ${what} at (${zones[zone][0].x}, ${zones[zone][0].z}), and no ${kinds[0]} within ${reach} blocks of home nearer` };
  return { ok: false, text: `no ${kinds[0]} within ${reach} blocks of home ${dirs.length === WOODS_DIRS.length ? 'on any side' : dirs.join(', ')}` };
}

/**
 * Run now? The "no" is said in this order: no home to bring it to; the chests not looked in (what is short cannot be
 * told); nothing short, or only what the trips found none of lately; then what keeps a trip from what is short (out
 * of the leash, hurt or hungry, no room); the hour last.
 */
const stockGate = (s: Snapshot, world: WorldMemory): Gate => {
  if (s.dimension !== 'overworld' || !s.home) return no.away(s, 'stock', world.leash);
  // the kit goal looks in them first
  const unseen = world.landmarks.chests.filter(c => !world.chestItems?.[key(c)]).length;
  if (unseen) return { cause: 'kit', text: `${unseen} home chest(s) not looked in yet` };
  const short = stockShort(s, world);
  if (!short.length) {
    const dry = stockDry(s, world);
    return dry.length ? { cause: 'dry', text: `no ${dry.map(t => `${t.name} (${t.short} short)`).join(', ')} found lately`, until: Math.min(...dry.map(t => t.until)) }
      : { cause: 'stocked', text: 'nothing short' };
  }
  if (s.distHome > world.leash) return no.away(s, 'stock', world.leash);
  if (s.health < 14 || s.food < 10) return no.health(s, 'stock', 14, 10);
  // three slots free, or the stash able to make them (the run does that on its way out)
  if (room('trip', s, world) === 'no') return noRoom('trip', 'stock', s, world);
  // under 2.5 minutes of daylight: not worth setting out
  return no.late(s, 'stock', 3000) ?? { want: `short of ${short.map(t => `${t.short} ${t.name}`).join(', ')}` };
};

/**
 * A materials trip by day: mine what the home is shortest of near home, timeboxed to be back before the evening, and
 * home again afterwards. Never low on food or hurt, and with three slots free: it puts things away first if it must.
 */
export const stock: Goal = {
  name: 'stock',
  priority: 33,
  // materials for the gear go with the gear (second only to staying alive); the rest is home upkeep
  // build jobs' materials just under the job itself (3.5)
  urgency: (s, world) => (gearShort(s, world) ? 64 : activeJobs(world).some(j => j.need) ? 43 : 33),
  timeoutMs: 12 * MINUTE,
  retryMs: 8 * MINUTE,
  gate: stockGate,
  ...fromGate(stockGate),
  run: async run => {
    // room for what it goes for, before it leaves: home to the chests where the pockets are too full. The trip is
    // then planned from the bot as it is after that: what it still carries of the thing (the count to mine up to
    // starts there, and the stash may just have put the logs away), and the hour
    const ctx: GoalContext = { ...run, s: await makeRoom(run, 'trip') };
    const [t] = stockShort(ctx.s, ctx.world);
    if (!t) return 'nothing short';
    const carried = [...ctx.s.counts].filter(([n]) => t.counts.test(n)).reduce((a, [, k]) => a + k, 0);
    // back home by the evening: daylight left less a 90 s walk home
    const budget = Math.min(6 * MINUTE, daylightLeft(ctx.s.timeOfDay) * 50 - 90_000);
    if (budget < 60_000) return 'too late in the day';
    // wood with no tree in sight (a home out on the plains): off to the woods first, remembered or looked for
    if (/_log(,|$)/.test(t.mine)) {
      const woods = await toTheWoods(ctx, t.mine.split(','));
      if (!woods.ok) {
        fruitless(ctx.world, t.name, ctx.s.now);
        await goHome(ctx, 300_000).catch(() => undefined);
        return woods.text;
      }
      if (woods.text) ctx.progress(woods.text);
    }
    ctx.progress(`mining ${t.mine.split(',')[0]} for ${Math.round(budget / 1000)}s`);
    // Baritone's miner mines nothing in the home area: out of the yard by the nearest gate first, not over the fence
    // to whatever it finds nearest (yardgates.ts)
    await leaveYard(ctx);
    // as much as the trip's time allows (a build job's whole bill, not a stack at a time). The home's own stock is
    // filled to twice its keep, not just to it: the smelter burns the coal a few at a time, and topped up to exactly 16
    // the bot set out for 1 to 4 coal 22 times on Dec 1, each trip 2.5 minutes down to y 26 and back up under the yard
    // ("short of 4 coal", "Mined for 146.25s: coal x4", then "out from under")
    const want = Math.min(Math.max(t.short, STOCK.find(x => x.name === t.name)?.want ?? 0), 256);
    let r = await ctx.act('mine-blocks', { block: t.mine, count: carried + want, timeoutMs: budget });
    ctx.progress(r.text.slice(0, 160));
    // the only logs in sight were its own (the storage house's posts are oak): off to the woods, and mine there
    // (the trip saw "trees" at home, mined nothing, and the storage house stayed 3 logs short all afternoon)
    if (/_log(,|$)/.test(t.mine) && /isn't part of a build|Unable to find any path/.test(r.text) && /Mined 0 |nothing gained/.test(r.text)) {
      const woods = await toTheWoods(ctx, t.mine.split(','), true);
      if (woods.ok) {
        ctx.progress(woods.text);
        r = await ctx.act('mine-blocks', { block: t.mine, count: carried + want, timeoutMs: budget });
        ctx.progress(r.text.slice(0, 160));
      }
    }
    if (/nothing gained|in sight outside the home area/.test(r.text)) fruitless(ctx.world, t.name, ctx.s.now);
    else if (r.ok && ctx.world.fruitlessRuns?.[t.name]) delete ctx.world.fruitlessRuns[t.name];
    // a project's shortfall is served once per trip: the project works out what's still short when it next runs
    // (left standing, it had the bot fetch 22 more birch logs trip after trip)
    const need = ctx.world.progress?.need;
    if (need && t.name in need) { delete need[t.name]; if (!Object.keys(need).length) ctx.world.progress!.need = undefined; }
    for (const j of activeJobs(ctx.world)) if (j.need && t.name in j.need) { delete j.need[t.name]; if (!Object.keys(j.need).length) j.need = undefined; }
    // Baritone's mine follows the ore down into the caves: from down there it climbs out first (homeward.ts)
    const back = await walkHome(ctx, { timeoutMs: 300_000 });
    if (!back.ok) throw new Error(`mined, but could not get home: ${back.text}`);
    if (!r.ok) throw new Error(r.text);
    return `${r.text.slice(0, 120)}; back home`;
  }
};

// ------------------------------------------------------------------------------------------------ lights

/** How far around home the yard is kept lit. */
export const YARD_RADIUS = 16;

type Io = Pick<GoalContext, 'call' | 'act'> & { progress?: (t: string) => void };
/**
 * `walled`: the dark spots a torch taken back up had in its reach. It lit none of them, so each one is walled off from
 * where that torch stood, and the plan, whose light goes through walls, would put it there again.
 */
export interface LightReport { box: Box; dark: Pos[]; placed: Pos[]; undone: Pos[]; left: Pos[]; walled: Pos[] }
const pause = (ms: number) => new Promise(r => setTimeout(r, ms));

/**
 * The dark spots (block light 0, where monsters spawn since 1.18) a mob could stand on around a point, and with
 * `place`, torches for them as the plan puts them, each one checked against the real light: the plan's light model
 * goes through walls, and the daily round kept putting two torches by an enclosed air pocket that they never lit,
 * every day. A torch that lights no dark spot is taken back up. `ignore` holds spots to leave out ("x,y,z"); `before`
 * goes before each torch (the band's: out of the yard by a gate first, as place-block's own walk to it went over the
 * fence).
 */
export async function lightArea(io: Io, centre: Pos, radius: number, opts: { place: boolean; max: number; ignore: Set<string>; only?: (p: Pos) => boolean; before?: (t: Pos) => Promise<unknown> }): Promise<LightReport> {
  const box = yardBox(centre, radius);
  const mask = (p: Pos) => !opts.ignore.has(key(p)) && (opts.only?.(p) ?? true);
  // in slabs of whole layers: one region call holds at most 65536 blocks, and the square round an 82 x 26 yard is
  // 85 x 85 x 13 (the round failed every day, the yard stayed dark, and creepers took bits of the watchtower)
  const slabs = async <T>(rpc: string, field: string): Promise<T[]> => {
    const layers = Math.max(1, Math.floor(65_536 / (box.width * box.length)));
    const out: T[] = [];
    for (let y = 0; y < box.height; y += layers) {
      const part = await io.call<Record<string, T[]>>(rpc, { ...box, y: box.y + y, height: Math.min(layers, box.height - y) }, 60_000);
      out.push(...part[field]);
    }
    return out;
  };
  const read = async () => {
    const blocks = await slabs<string | null>('world.region', 'blocks');
    const block = await slabs<number>('world.light', 'block');
    return { blocks, block, dark: spawnableCells(box, blocks, block, { mask }) };
  };
  let now = await read();
  const report: LightReport = { box, dark: now.dark, placed: [], undone: [], left: now.dark, walled: [] };
  if (!opts.place || !now.dark.length) return report;
  const plan = planTorches(box, now.blocks, now.block, { prefer: centre, max: opts.max, mask });
  for (const t of plan.torches) {
    if (!now.dark.length) break;
    await opts.before?.(t);
    const r = await io.act('place-block', { ...t, faceDirection: 'down', item: 'torch' });
    if (!/^Placed/.test(r.text)) { io.progress?.(`torch at ${key(t)}: ${r.text}`); continue; }
    await pause(500); // the client relights a moment after the block update
    const after = await read();
    if (after.dark.length >= now.dark.length) {
      await io.act('dig-block', { ...t, collect: true });
      report.undone.push(t);
      for (const p of now.dark) if (inTorchReach(t, p) && !report.walled.some(q => key(q) === key(p))) report.walled.push(p);
      io.progress?.(`torch at ${key(t)} lit nothing dark: took it back`);
      now = await read();
    } else {
      report.placed.push(t);
      now = after;
    }
  }
  report.left = now.dark;
  return report;
}

/** Torches kept back for the mine and the trips (the kit's own count). */
const TORCH_RESERVE = 16;
/** A day's torches for the band outside the fence, and for the routes. */
const BAND_PER_DAY = 8;
const PATH_PER_DAY = 6;
/** The band outside the fence: 2 to 12 blocks out. */
const BAND = { from: 2, to: 12 };

/**
 * How long a dump spot the stash's walk did not get to is passed over (putAway). Once the yard grew north (Nov 27, z
 * 2103), the least walked spot was the north one, 88 from home and in a hill (the ground 5 up): every stash walked out
 * by the north gate, did not get there, and walked on round the fence to the next spot. Out by the north gate 89, 59
 * and 42 times a day on Nov 27 to 29, in by it never, the stash 76 s against 55 before, and a Nether trip's
 * room-making ate the evening it set out in (`not setting out: ... home by dusk`, five tries in an hour on Nov 29).
 */
export const DUMP_MISS_MS = 24 * 60 * MINUTE;

/**
 * What Baritone's farm walks to wherever it lies on the ground (its FarmProcess goes to every one of these the client
 * sees, with no range: the farm round's range is for the crops only), and how long after the stash threw some at the
 * dump spot the farm round waits: an item lies 5 minutes (6000 ticks), and a little over. The stash throws the farm's
 * own produce there once its caps are reached (pockets.ts GLUT), and the farm round that came next walked out of the
 * yard to the dump spot for the seeds and picked up everything thrown with them: "Farmed for 14.65s: wheat_seeds x13,
 * ... cobbled_deepslate x230, tuff x13" a minute after "dropped 258", and back to the stash with it (Nov 27 to 29,
 * one farm round in four after a stash, 13 times, 60 to 440 blocks of junk each).
 */
export const FARM_PICKUP = new Set(['wheat_seeds', 'wheat', 'beetroot_seeds', 'beetroot', 'melon_seeds', 'melon_slice', 'melon',
  'pumpkin_seeds', 'pumpkin', 'potato', 'carrot', 'nether_wart', 'cocoa_beans', 'sugar_cane', 'bamboo']);
export const CROP_DUMP_WAIT_MS = 5 * MINUTE + 30_000;
/**
 * How near the dump spot the bot must be for what lies there to age: a dropped item counts its 6000 ticks only while
 * its chunk is ticked, within the server's simulation distance of a player (8 chunks here, under vanilla's 10: the
 * yard's far dump spot lies about 100 from the bed). Out of that, or in the Nether, the farm's wait stands still.
 */
export const DUMP_TICK_RANGE = 128;

/**
 * Called each brain tick (5 s apart): the farm's wait after a crop dump (CROP_DUMP_WAIT_MS) runs only while the bot is
 * near enough the dump spot for the items there to age. On Dec 2 (01:52Z) the stash threw 225 junk there with its
 * seeds, the bot went straight off to its deep mine 300 out, and the farm round that came 6 min later, the wait run
 * out by the clock, walked out for the seeds and picked up 103 cobbled_deepslate, 40 tuff, 12 gravel and 11 andesite
 * of it; back in the pockets, 31/36, for the stash to throw again.
 */
export function ageCropDump(world: WorldMemory, s: Snapshot): void {
  const at = world.cropDumpAt, spot = world.cropDumpSpot;
  if (at === undefined || !spot) return;
  const last = world.cropDumpSeen ?? s.now;
  world.cropDumpSeen = s.now;
  if (s.now - at >= CROP_DUMP_WAIT_MS) { delete world.cropDumpSpot; delete world.cropDumpSeen; return; }
  const gap = s.now - last;
  // (a gap over a minute is the brain not ticking, a restart: counted as time near, so the wait cannot hang on it)
  if (gap <= 0 || gap > MINUTE) return;
  const away = s.dimension !== 'overworld' || Math.hypot(s.position.x - spot.x, s.position.z - spot.z) > DUMP_TICK_RANGE;
  if (away) world.cropDumpAt = at + gap;
}

/** Where to throw junk: 8 out from the middle of the yard's least walked side (heat summed within 6 of each spot). */
export function dumpSpot(yard: { x1: number; z1: number; x2: number; z2: number; y: number }, heat?: HeatMap): { x: number; y: number; z: number } {
  return dumpSpots(yard, heat)[0];
}

/**
 * Where the junk is thrown toward at a dump spot: 8 further out along the line from the yard's middle through the
 * spot, at eye height. A throw goes along the bot's look, and the look after the walk out was anything: down at the
 * ground or into a hill, where the stack fell at its feet and came straight back into the pockets once its 2 s were
 * up (Nov 19: "stored 0, dropped 605", the pockets still 32/36, three stashes in a row; the farm round "gained" 392
 * cobbled deepslate). Away from the fence: none of it lies where the bot walks home.
 */
export function dumpAim(yard: { x1: number; z1: number; x2: number; z2: number; y: number }, dump: { x: number; y: number; z: number }): { x: number; y: number; z: number } {
  const dx = dump.x - (yard.x1 + yard.x2) / 2, dz = dump.z - (yard.z1 + yard.z2) / 2;
  const len = Math.hypot(dx, dz) || 1;
  return { x: Math.round(dump.x + dx / len * 8), y: dump.y + 1, z: Math.round(dump.z + dz / len * 8) };
}

/** The four dump spots, the least walked first: one may be in a hill or a lake (the east one was in stone). */
export function dumpSpots(yard: { x1: number; z1: number; x2: number; z2: number; y: number }, heat?: HeatMap): { x: number; y: number; z: number }[] {
  const mx = Math.round((yard.x1 + yard.x2) / 2), mz = Math.round((yard.z1 + yard.z2) / 2), out = 8;
  const spots = [{ x: mx, z: yard.z1 - out }, { x: mx, z: yard.z2 + out }, { x: yard.x1 - out, z: mz }, { x: yard.x2 + out, z: mz }];
  const warmth = (p: { x: number; z: number }) => {
    let h = 0;
    for (let dz = -6; dz <= 6; dz++) for (let dx = -6; dx <= 6; dx++) h += heat?.get(p.x + dx, p.z + dz) ?? 0;
    return h;
  };
  return spots.map(p => ({ p, h: warmth(p) })).sort((a, b) => a.h - b.h).map(({ p }) => ({ ...p, y: yard.y + 1 }));
}

/**
 * Once a day, in order, while torches last: the yard (none dark, spots no torch reached are left out from then on);
 * a band 2 to 12 blocks outside the fence, nearest first, a few a day, so mobs don't spawn right at the fence; and
 * the dark stretches of the routes the bot walks most (the heat map the brain keeps), a torch every 10 blocks.
 */
export const lights: Goal = {
  name: 'lights',
  priority: 36,
  timeoutMs: 12 * MINUTE,
  retryMs: 15 * MINUTE,
  wants: (s, world) => {
    if (s.activity !== 'work' || !awakeForRound(s, world) || (s.counts.get('torch') ?? 0) === 0) return null;
    // after 20 min, and then in the evening, or when no trip could go instead (or it has waited 40): the morning is the trips'
    return roundDue(s, world, 'lights', 20 * MINUTE) ? 'daily round: dark spots in the yard' : null;
  },
  // within 10 of home it cuts in as ever; from out in the yard it waits for what runs to end
  cuts: s => nearHome(s, NEAR_HOME),
  // a round that finds the yard lit placed nothing: busy time to no gain
  gains: true,
  run: async run => {
    // from out in the yard, home first (on foot): the round as it always started, from within 10 of home
    const ctx: GoalContext = { ...run, s: await toRound(run, NEAR_HOME) };
    done(ctx.world, 'lights', ctx.s.now);
    const ignore = new Set(ctx.world.darkIgnore ?? []);
    const leaveOut = (ps: Pos[]) => { if (ps.length) ctx.world.darkIgnore = [...new Set([...(ctx.world.darkIgnore ?? []), ...ps.map(key)])].slice(-500); };
    const yard = ctx.world.yard;
    const centre = yard ? { x: Math.round((yard.x1 + yard.x2) / 2), y: yard.y + 1, z: Math.round((yard.z1 + yard.z2) / 2) } : ctx.s.home!;
    const radius = yard ? Math.ceil(Math.max(yard.x2 - yard.x1, yard.z2 - yard.z1) / 2) + 1 : YARD_RADIUS;
    let torches = ctx.s.counts.get('torch') ?? 0;
    const out: string[] = [];

    // (not in the villager hall nor its lock: those cells are the hall chores' alone, and a walk in there for a torch
    // is a walk past villagers by an open gate)
    const offHall = (p: Pos) => !inHallOrLock(ctx.world, p);
    const r = await lightArea(ctx, centre, radius, { place: true, max: torches, ignore, only: yard ? p => outsideBy(yard, p) === 0 && offHall(p) : offHall });
    torches -= r.placed.length;
    ctx.gain(r.placed.length);
    // what no torch reached is out of reach for this plan (enclosed, or out of the bot's reach): leave it be
    leaveOut(r.left);
    out.push(!r.dark.length ? 'the yard is lit' : `yard: placed ${r.placed.length} torch(es)${r.undone.length ? `, took back ${r.undone.length} that lit nothing` : ''}; ` +
      `${r.left.length} of ${r.dark.length} dark spot(s) left${r.left.length ? ' (left out from now on)' : ''}`);
    if (!yard || ctx.signal.aborted) return out.join('; ');

    // the band outside the fence (not remembered as left out: there's always more of it than a day's torches)
    if (torches > TORCH_RESERVE) {
      ctx.progress('lighting the band outside the fence');
      // (place-block walks into reach by Baritone's own way: from the yard, out by the gate on the way first)
      const b = await lightArea(ctx, centre, Math.min(radius + BAND.to, 34), {
        place: true, max: Math.min(BAND_PER_DAY, torches - TORCH_RESERVE), ignore,
        only: p => { const d = outsideBy(yard, p); return d >= BAND.from && d <= BAND.to; },
        before: t => leaveYard(ctx, t)
      });
      torches -= b.placed.length;
      ctx.gain(b.placed.length);
      // but what a torch there lit none of is walled off from it, and is left out from now on: the plan put a torch
      // at (-567, 63, 2167) by the west gate, lit nothing and took it back, 19 rounds over Nov 13-15 (each one a walk
      // out of the gate), and another at (-531, 63, 2177) 7 times, the same 10 dark spots left every time
      leaveOut(b.walled);
      out.push(`outside the fence: ${b.placed.length} torch(es), ${b.left.length} dark spot(s) to go`);
    }

    // the routes beyond the band
    if (torches > TORCH_RESERVE && ctx.world.heat && !ctx.signal.aborted) {
      const spots = pathTorchSpots(HeatMap.fromJSON(ctx.world.heat), () => true, 10, (x, z) => outsideBy(yard, { x, z }) <= BAND.to, 3);
      let lit = 0, tried = 0;
      for (const spot of spots) {
        if (lit >= PATH_PER_DAY || torches <= TORCH_RESERVE || tried >= 3 * PATH_PER_DAY || ctx.signal.aborted) break;
        tried++;
        const y = Math.floor(ctx.s.position.y);
        const p = await lightArea(ctx, { x: spot.x, y: Math.min(y, yard.y + 1), z: spot.z }, 3, { place: true, max: 1, ignore, before: t => leaveYard(ctx, t) });
        leaveOut(p.walled);
        if (p.placed.length) { lit++; torches--; ctx.gain(1); ctx.progress(`a torch on the route at (${spot.x}, ${spot.z})`); }
      }
      if (tried) out.push(`routes: ${lit} torch(es) (${tried} of ${spots.length} spot(s) looked at)`);
    }
    return out.join('; ');
  }
};


// ------------------------------------------------------------------------------------------------ farm

/**
 * The crops farmland grows, by their block, and what each is stored as (GLUT caps those). The farm round bakes its
 * wheat beyond the pens' stock into bread, unless the bread is at its cap (then the wheat is stored): so the wheat is
 * a full crop only with both at their caps. The seeds are left out: beyond a few they are junk.
 */
const CROP_YIELD: Record<string, string[]> = {
  wheat: ['wheat', 'bread'], carrots: ['carrot'], potatoes: ['potato'], beetroots: ['beetroot'],
  melon_stem: ['melon_slice'], attached_melon_stem: ['melon_slice'], pumpkin_stem: ['pumpkin'], attached_pumpkin_stem: ['pumpkin']
};
/** A crop's block on farmland: the ones above, and those whose yield no cap counts (never a full crop, then). */
const CROP = /^(wheat|carrots|potatoes|beetroots|(attached_)?(melon|pumpkin)_stem|torchflower_crop|pitcher_crop)$/;

/**
 * What stands on the farmland now, a block above each cell (one region read over them all): the crops' block ids;
 * undefined where it could not be read (no reply, or farmland spread too wide for one read).
 */
async function cropsOn(ctx: GoalContext, cells: Pos[]): Promise<string[] | undefined> {
  if (!cells.length) return [];
  const xs = cells.map(c => c.x), ys = cells.map(c => c.y + 1), zs = cells.map(c => c.z);
  const box = { x: Math.min(...xs), y: Math.min(...ys), z: Math.min(...zs), width: Math.max(...xs) - Math.min(...xs) + 1,
    height: Math.max(...ys) - Math.min(...ys) + 1, length: Math.max(...zs) - Math.min(...zs) + 1 };
  const size = box.width * box.height * box.length;
  if (size > 65_536) return undefined;
  let blocks: (string | null)[] | undefined;
  try { blocks = (await ctx.call<{ blocks?: (string | null)[] }>('world.region', box))?.blocks; } catch { return undefined; }
  if (!Array.isArray(blocks) || blocks.length !== size) return undefined;
  const crops = new Set<string>();
  for (const c of cells) {
    const b = (blocks[(c.x - box.x) + (c.z - box.z) * box.width + (c.y + 1 - box.y) * box.width * box.length] ?? '').replace(/^minecraft:/, '').replace(/\[.*$/, '');
    if (CROP.test(b)) crops.add(b);
  }
  return [...crops].sort();
}

/**
 * The larder is full: every crop the plot grows (as a farm round last saw it standing on the farmland) is stored at
 * its cap or over, and no bill has a use for it, so whatever a harvest brought in would go to the dump. As `carrot
 * 3233/640, potato 330/320, ...`; null when one is under, or not capped at all, or the farm was not looked at yet or
 * has more or less farmland since, or nothing grows on it (a round sows it). A look only.
 */
export function larderFull(s: Snapshot, world: WorldMemory): string | null {
  // the cows' wheat is a use for the harvest, or for the seeds a round sows (penWheat)
  if (penWheat(s, world).short && (cropsWheat(world) || penWheat(s, world).seeds > 0)) return null;
  const seen = world.farmCrops;
  if (!seen || !Array.isArray(seen.crops) || !seen.crops.length || seen.cells !== world.landmarks.farmland.length) return null;
  const yields = seen.crops.map(c => CROP_YIELD[c]);
  if (yields.some(y => !y)) return null;
  return atCaps(s, world, [...new Set(yields.flat())]);
}


/** The plot grew wheat when a round last looked at it. */
const cropsWheat = (world: WorldMemory) => !!world.farmCrops?.crops?.includes('wheat');

/**
 * The cow pen is short of wheat (one for cows, and less than the pens' BREED_STOCK stored and carried: the stock the
 * bake leaves, food.ts breadToBake), and the wheat seeds there are to sow (stored and carried). A look only. The farm
 * baked every bit of its wheat into bread (558 bread stored, under its cap of 640), the plot drifted to carrots and
 * potatoes (Baritone replants with whatever seed it carries, and the stash puts the wheat seeds away), and with those
 * over their caps the round waited: from Nov 15 the pen never bred again, "cow: need 2 wheat to breed (have 0)", 178
 * rounds. (The chests' free wheat, as the bake counts it: not a build job's.)
 */
export function penWheat(s: Snapshot, world: WorldMemory): { short: boolean; seeds: number } {
  const stored = freeChestTotals(world);
  const n = (name: string) => (stored[name] ?? 0) + (s.counts.get(name) ?? 0);
  return { short: !!world.zones?.['pen:cow']?.length && n('wheat') < BREED_STOCK, seeds: n('wheat_seeds') };
}

/**
 * Harvest and replant every plot (the farm tool works around where the bot stands): each crop plot from its middle,
 * and the farmland outside the plots from its own middle; replanted with `seed` first when one is given. Then a look at what stands on the farmland (the crops
 * replanted), for the farm round's gate: with every one of them stored over its cap, the round waits.
 */
export async function farmAll(ctx: GoalContext, seed?: string): Promise<{ ok: boolean; text: string }> {
  const plots = ctx.world.zones?.plot ?? [];
  const inPlot = (f: Pos) => plots.some(p => f.x >= p.x && f.x < p.x + (p.width ?? 9) && f.z >= p.z && f.z < p.z + (p.length ?? 9));
  const loose = ctx.world.landmarks.farmland.filter(f => !inPlot(f));
  // each plot from just outside its north edge (Baritone won't path onto farmland), far enough to reach its far side
  const spots: { at: Pos; range: number }[] = plots.map(p => ({ at: { x: p.x + Math.floor((p.width ?? 9) / 2), y: p.y + 1, z: p.z - 1 }, range: (p.length ?? 9) + 2 }));
  if (loose.length) spots.push({ at: farmCentre({ ...ctx.world, landmarks: { ...ctx.world.landmarks, farmland: loose } })!, range: 12 });
  const out: string[] = [];
  let ok = true;
  for (const [i, sp] of spots.entries()) {
    if (ctx.signal.aborted) break;
    // a plot kept up first (farming.ts keepPlot: its water, the cells gone back to ground tilled), and seeds enough
    // carried for what was tilled: Baritone sows only what the hotbar holds
    const kept = i < plots.length ? await keepPlot(ctx, plots[i]).catch((e: Error) => `the plot's upkeep failed: ${e.message.slice(0, 80)}`) : undefined;
    if (kept) {
      ctx.progress(kept);
      out.push(kept);
      const tilled = Number(/tilled (\d+)/.exec(kept)?.[1] ?? 0);
      const sowing = seed ?? 'wheat_seeds';
      const carried = ctx.s.counts.get(sowing) ?? 0;
      if (tilled > carried) await takeFromChests(ctx, sowing, tilled - carried).catch(() => 0);
    }
    // short of the spot but near it will do: the farm works around wherever the bot ends up
    await ctx.act('move-to-position', { ...sp.at, range: 3, timeoutMs: 90_000 }).catch(() => undefined);
    const r = await ctx.act('farm', { range: sp.range, timeoutMs: 180_000, ...(seed ? { seed } : {}) });
    ctx.progress(r.text.slice(0, 160));
    out.push(r.text.slice(0, 100));
    ok &&= r.ok;
  }
  // (a round stopped midway looked at part of it only: what it saw before stays)
  const cells = ctx.world.landmarks.farmland;
  const crops = spots.length && !ctx.signal.aborted ? await cropsOn(ctx, cells) : undefined;
  if (crops) ctx.world.farmCrops = { crops, cells: cells.length, at: ctx.s.now };
  return { ok, text: out.join(' | ') || 'no farmland' };
}

/**
 * Run now? The "no" is said in this order: no farm, or nothing to harvest worth the round (the larder full); not due;
 * then not at home; the hour last.
 */
const farmGate = (s: Snapshot, world: WorldMemory): Gate => {
  if (!world.landmarks.farmland.length) return { cause: 'unneeded', text: 'no farmland' };
  const full = larderFull(s, world);
  if (full) return { cause: 'stocked', text: `the larder is full (${full})` };
  const last = world.lastDone?.farm ?? 0;
  if (!(s.now - last > 20 * MINUTE)) return no.notDue('farm', s.now, last, 20 * MINUTE);
  // seeds or crops the stash threw at the dump spot lie there 5 minutes: Baritone's farm would walk out for them
  const dumped = world.cropDumpAt;
  if (dumped !== undefined && s.now - dumped >= 0 && s.now - dumped < CROP_DUMP_WAIT_MS) {
    return { cause: 'unneeded', text: `crops thrown at the dump spot ${Math.max(1, Math.round((s.now - dumped) / 60_000))} min ago (the farm waits until they are gone)`, until: dumped + CROP_DUMP_WAIT_MS };
  }
  // in the yard beyond NEAR_HOME (by the bed, 16 out) the farm waits for the bot to come by, and says so below a hold:
  // "away" there led the idle line ahead of a hold, and an ordinary hold was no longer let go after its minute
  // (brain.ts releaseHold), as it was before the farm had a gate. Out of the yard or off home's level, away.
  if (!s.sleeping && !awakeAtHome(s)) {
    return awakeForRound(s, world) ? { cause: 'unneeded', text: `${Math.round(s.distHome)} blocks from home (farm works within ${NEAR_HOME})` }
      : no.away(s, 'farm', NEAR_HOME);
  }
  return no.late(s, 'farm') ?? { want: 'daily round: the farm' };
};

/**
 * Each morning: harvest what's ripe and replant (crops left ripe just sit there), and bake the wheat beyond the pens'
 * stock (the stash puts that away, and the pens round takes it out again to breed from). Not while every
 * crop the plot grows is stored over its cap (larderFull): the harvest would go to the dump, and the stash's walks out
 * there with it (live on Nov 14, 3233 carrots stored and every round's carrots carried with nowhere to go). It harvests
 * again once one of them is under its cap; the ripe crops wait in the plot meanwhile.
 */
export const farm: Goal = {
  name: 'farm',
  priority: 47,
  timeoutMs: 6 * MINUTE,
  retryMs: 15 * MINUTE,
  gate: farmGate,
  ...fromGate(farmGate),
  daily: (s, world) => {
    const g = farmGate(s, world);
    return 'cause' in g && g.cause === 'stocked' ? g.text : null;
  },
  run: async ctx => {
    done(ctx.world, 'farm', ctx.s.now);
    // the cows short of wheat: wheat seeds in the pockets, so the bare farmland is sown with wheat; with none carried,
    // it sowed the carrots it had just dug up. And the farm told to replant with them first: Baritone replants with the
    // first seed in the hotbar, and the carrots the bot eats sat ahead of the wheat seeds (slot 3, the seeds 6), so on
    // Nov 16 every round after 9b52f00 dug up 80-119 carrots, sowed carrots again, and the pen stayed "have 0"
    const pen = penWheat(ctx.s, ctx.world);
    let sow = '';
    if (pen.short && (ctx.s.counts.get('wheat_seeds') ?? 0) < 8 && pen.seeds > 0) {
      const got = await takeFromChests(ctx, 'wheat_seeds', 32);
      if (got) sow = `; took ${got} wheat_seeds to sow for the cows`;
    }
    const r = await farmAll(ctx, pen.short ? 'wheat_seeds' : undefined);
    const inv = await ctx.call<{ items: { name: string; count: number }[] }>('inventory');
    const wheat = inv.items.filter(i => i.name === 'wheat').reduce((a, i) => a + i.count, 0);
    // what the pens are short of stays wheat: into the chests with the stash, for the pens round
    // (breadToBake, the one rule of every bake: the round baked whatever wheat it carried, the pens round's leftover
    // too, "carrot x174; baked 5 bread" on Nov 14, and the pens had none left to breed from)
    const stored = freeChestTotals(ctx.world).wheat ?? 0;
    const loaves = breadToBake(wheat, stored);
    const kept = Math.min(wheat - 3 * loaves, BREED_STOCK - stored);
    let baked = '';
    // not into bread the chests hold enough of: that would go to the dump, the wheat itself to the chests
    if (loaves > 0 && !atCaps(ctx.s, ctx.world, ['bread'])) {
      const b = await ctx.act('craft-item', { outputItem: 'bread', amount: loaves });
      if (b.ok) baked = `; baked ${loaves} bread`;
    }
    if (kept > 0) baked += `; kept ${kept} wheat for the cows`;
    baked = sow + baked;
    if (!r.ok) throw new Error(r.text);
    return `${r.text.slice(0, 120)}${baked}`;
  }
};
