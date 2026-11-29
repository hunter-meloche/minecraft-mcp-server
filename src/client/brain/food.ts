import { AVOID_UNLESS_ASKED } from '../../food.js';
import { foodsFor26 } from '../tools.js';
import { AT_HOME, fromGate, nearHome, no, type Gate, type Goal, type GoalContext, type Snapshot } from './goals.js';
import type { Pos, WorldMemory } from './memory.js';
import { collectFurnace, farmAll, furnaceBusy, furnaceNow } from './chores.js';
import { fuelFor, oreAside } from './project.js';
import { FOOD_CARRY, NEAR_HOME } from './pockets.js';
import { chestTotals, freeChestTotals, key, peekChest, rememberReply, storeInChests, takeFromChests } from './chests.js';
import { heldByFetch } from './fetch.js';
import { someones, type Creature } from './courtesy.js';
import { BREED_STOCK } from './animals.js';
import { placeNearHome } from './firsts.js';
import { underNow } from './underyard.js';
import { goHome, walkHome } from './homeward.js';
import { EXPLORE_MIN, exploreReach, leaveYard } from './yardgates.js';

/** How far round the bot the hunt looks for game. */
const HUNT_RANGE = 64;
/** Most animals one food round hunts. */
const HUNT_MAX = 4;

/**
 * Food: keep enough ready-to-eat food on the bot that the Guardian can always heal it, the cheapest way first:
 * the home chest, cooking what it carries, bread from wheat, the farm, fishing, and last hunting (never the last two
 * of a kind nearby, so the herds stay).
 */

/** Raw foods worth cooking (a third of the cooked value raw, and some make you sick). */
export const COOKS_TO: Record<string, string> = {
  beef: 'cooked_beef', porkchop: 'cooked_porkchop', chicken: 'cooked_chicken', mutton: 'cooked_mutton', rabbit: 'cooked_rabbit',
  cod: 'cooked_cod', salmon: 'cooked_salmon', potato: 'baked_potato'
};
/** Carry at least this many food points of ready food. */
export const FOOD_TARGET = 20;
/**
 * From the home chests (cheap: a few steps) the food goal takes this much beyond the target, a few meals' worth. Taken
 * to the target exactly (16 -> 24, one cooked_beef), the first meal down the mine put it under 20 again and the food
 * goal called the deep trip home with nothing brought in (2026-11-14 21:41Z and again 21:48Z).
 */
export const CHEST_SPARE = 20;
/** Fuel, best first (coal smelts 8, a log or planks 1.5). */
const FUELS = ['coal', 'charcoal', 'coal_block', 'oak_log', 'birch_log', 'spruce_log', 'acacia_log', 'jungle_log', 'dark_oak_log', 'cherry_log', 'mangrove_log', 'oak_planks', 'birch_planks', 'spruce_planks'];
/** Animals to hunt, preferred first (sheep last: they're the wool for beds). */
const GAME = ['cow', 'pig', 'chicken', 'rabbit', 'sheep'];

/** Food points of ready food (cooked, bread, ...) in a count map; raw meat and harmful food don't count. */
export function readyFoodPoints(counts: Map<string, number>): number {
  const foods = foodsFor26();
  let points = 0;
  for (const [name, n] of counts) {
    if (!foods[name] || COOKS_TO[name] || AVOID_UNLESS_ASKED.has(name)) continue;
    points += foods[name].foodPoints * n;
  }
  return points;
}

const short = (s: Snapshot) => FOOD_TARGET - readyFoodPoints(s.counts);
const fmt = (p: Pos) => `(${p.x}, ${p.y}, ${p.z})`;

async function counts(ctx: GoalContext): Promise<Map<string, number>> {
  const inv = await ctx.call<{ items: { name: string; count: number }[] }>('inventory');
  const m = new Map<string, number>();
  for (const it of inv.items) m.set(it.name, (m.get(it.name) ?? 0) + it.count);
  return m;
}

/** Within this of home the bot is in its fenced, lit yard: no need to retreat, and the chests and furnace are there. */
const RETREAT_FROM = 16;

/** Nothing ready to eat while hungry or hurt: worse than being out at dusk (it went to bed at 7 health, food 8). */
const starving = (s: Snapshot) => readyFoodPoints(s.counts) < 3 && (s.food <= 14 || s.health < 10);

/**
 * Bread to bake from `carried` wheat, with `stored` more in the home chests: only from what is beyond the pens' stock
 * (BREED_STOCK, carried and stored together), which the pens round takes out of the chests to breed from. Every 3
 * wheat went into bread before, the pens round's leftover with it, and the cow pen said "need 2 wheat to breed (have
 * 0)" every round on Nov 15 with 723 bread stored. Starving, all of it: staying alive comes before a calf.
 */
export function breadToBake(carried: number, stored: number, starve = false): number {
  const kept = Number.isFinite(stored) && stored > 0 ? stored : 0;
  const spare = starve ? carried : Math.min(carried, carried + kept - BREED_STOCK);
  return Number.isFinite(spare) && spare > 0 ? Math.floor(spare / 3) : 0;
}

/** Wheat in the chests beyond the pens' stock, as last seen: what the bake may take out of them (starving, all of it). */
const wheatSpare = (world: WorldMemory, starve: boolean) => Math.max(0, (freeChestTotals(world).wheat ?? 0) - (starve ? 0 : BREED_STOCK));

export const food: Goal = {
  name: 'food',
  priority: 76,
  // above the shelter's evening walk and the retreat, which kept pulling it back to the doorstep on its way to the
  // chests and the furnace in the yard, so it never ate
  urgency: s => (starving(s) ? 88 : 76),
  timeoutMs: 15 * 60_000,
  retryMs: 5 * 60_000,
  wants: s => {
    if (s.dimension !== 'overworld' || !s.home) return null;
    const need = short(s);
    if (need <= 0) return null;
    // at night only what can be done at home: cook, bake, the chest
    if (s.activity !== 'work' && !nearHome(s, starving(s) ? RETREAT_FROM : AT_HOME)) return null;
    return `carrying ${FOOD_TARGET - need} food points of ready food (want ${FOOD_TARGET})`;
  },
  run: ctx => gatherFood(ctx, FOOD_TARGET, true)
};

/**
 * What a trip sets out with: the target and the chests' spare. Down the mine the Guardian ate 25 points in 6 minutes
 * (5 bread), and a deep trip that set out with the 20 the deep kit asks for was called home by the food goal (a
 * survival goal: it cuts any trip) at 18, five times on 2026-11-15 (14:38Z to 19:17Z, once into the under-yard trap),
 * each with the walk out and the climb down spent for one round at the ore.
 */
export const TRIP_FOOD = FOOD_TARGET + CHEST_SPARE;

/**
 * Before a trip leaves the yard: ready food from the home chests up to TRIP_FOOD (and their spare beyond it), when
 * it carries less and the chests are known to hold some. The chests only (a few steps): no farm, hunt or fishing,
 * the food goal's business when it is really short. Says what it took, or nothing (none taken, or no need).
 */
export async function topUpForTrip(ctx: GoalContext): Promise<string | undefined> {
  if (!ctx.s.home || readyFoodPoints(ctx.s.counts) >= TRIP_FOOD || storedFood(ctx.world) <= 0) return undefined;
  return gatherFood(ctx, TRIP_FOOD, true, true).catch(() => undefined);
}

/** Ready food kept at home, carried and in the chests together (food points). */
export const LARDER = 60;
const storedFood = (world: WorldMemory) => readyFoodPoints(new Map(Object.entries(chestTotals(world))));

/**
 * Run now? The "no" is said in this order: no home to stock; the larder is full; then what keeps a round that is
 * wanted from going (not in the yard, hungry or hurt: the food goal's turn); the hour last.
 */
const larderGate = (s: Snapshot, world: WorldMemory): Gate => {
  if (!s.home || s.dimension !== 'overworld') return no.away(s, 'larder', 24);
  const total = readyFoodPoints(s.counts) + storedFood(world);
  if (!(total < LARDER)) return { cause: 'stocked', text: `${total} food points at home (keep ${LARDER})` };
  if (!nearHome(s, 24)) return no.away(s, 'larder', 24);
  if (s.health < 14 || s.food < 14) return no.health(s, 'larder', 14, 14);
  return no.late(s, 'larder', 3000) ?? { want: `${total} food points at home (keep ${LARDER})` };
};

/**
 * The stockpile (third after staying alive and the gear): by day, fed and healthy, farm, fish and hunt until the
 * home holds LARDER food points, so a bad day (rain, no fish, a fight) never leaves the bot short.
 */
export const larder: Goal = {
  name: 'larder',
  priority: 48,
  timeoutMs: 12 * 60_000,
  retryMs: 10 * 60_000,
  gate: larderGate,
  ...fromGate(larderGate),
  run: async ctx => {
    const before = readyFoodPoints(ctx.s.counts) + storedFood(ctx.world);
    const text = await gatherFood(ctx, Math.max(FOOD_TARGET, LARDER - storedFood(ctx.world)), false);
    const inv = await ctx.call<{ items: { name: string; count: number }[] }>('inventory');
    const counts = new Map<string, number>();
    for (const i of inv.items) counts.set(i.name, (counts.get(i.name) ?? 0) + i.count);
    // nothing gained (nothing ripe, no fish biting, no game about): a failure, so it waits before trying again rather
    // than going straight back to the same empty farm
    if (readyFoodPoints(counts) + storedFood(ctx.world) <= before) throw new Error(`nothing gained: ${text.slice(0, 120)}`);
    return text;
  }
};

/**
 * Ready food kept in the home chests (food points), for the trips' top-ups from them (topUpForTrip, PREP's kit): a
 * lure trip's 40 (TRIP_FOOD) and a deep trip's top-up after it. The larder keeps what is carried and stored together
 * (LARDER), and with the bot carrying its meals the chests held a few meals beside 970 raw beef, potatoes and fish, and
 * nothing cooked more of it: PREP declined "short of food: 21 food points ... carried, 40 wanted" (live, Nov 29 01:51Z).
 */
export const READY_STOCK = 64;
/** Most raw food the cook round puts in at a time: one batch, about 3 minutes at the furnace (10.5 s a piece). */
export const COOK_BATCH = 16;
/** Free pocket slots the cook round runs with: the raw food, the fuel, what it cooks into. */
const COOK_ROOM = 3;

/**
 * The cook round's batch: the raw kind in the chests that cooks into the most (beef and porkchops first), as many as
 * bring the stock to READY_STOCK in coal's lots of 8 (one coal cooks 8: a batch of 4 burnt half of one for nothing), a
 * batch at most and no more than the chests hold; undefined with no raw food stored. `stored`: the chests' free totals.
 */
export function cookBatch(stored: Record<string, number>, stock: number): { raw: string; n: number } | undefined {
  const foods = foodsFor26();
  const pts = (raw: string) => foods[COOKS_TO[raw]]?.foodPoints ?? 0;
  const raw = Object.keys(COOKS_TO).filter(r => (stored[r] ?? 0) > 0 && pts(r) > 0).sort((a, b) => pts(b) - pts(a))[0];
  if (!raw) return undefined;
  const lots = Math.ceil(Math.ceil(Math.max(1, READY_STOCK - stock) / pts(raw)) / 8) * 8;
  return { raw, n: Math.min(COOK_BATCH, stored[raw], lots) };
}

/** The ready food in the home chests as last seen, the jobs' and the community's held stock left out (food points). */
const readyStored = (world: WorldMemory) => readyFoodPoints(new Map(Object.entries(freeChestTotals(world))));

/**
 * Run now? The "no" in the larder's order: no home; the stock full; no raw food in the chests to cook (it never runs
 * for none); then what keeps a wanted round from going (no furnace, not at home, the furnace the smelt's for now, no
 * room, no fuel); the hour last.
 */
const cookGate = (s: Snapshot, world: WorldMemory): Gate => {
  if (!s.home || s.dimension !== 'overworld') return no.away(s, 'cook', NEAR_HOME);
  const stored = freeChestTotals(world), stock = readyStored(world);
  const keep = `${stock} food points of ready food in the chests (keep ${READY_STOCK})`;
  if (stock >= READY_STOCK) return { cause: 'stocked', text: keep };
  const batch = cookBatch(stored, stock);
  if (!batch) return { cause: 'unneeded', text: `${keep}: no raw food in them to cook` };
  const furnace = world.landmarks.furnace;
  if (!furnace) return { cause: 'unneeded', text: `${keep}: no furnace at home` };
  // (a smoker or a blast furnace as the furnace is a job block: lifted out of a villager's way, it waits to go back)
  if (heldByFetch(world, furnace)) return { cause: 'hold', text: `${keep}: the furnace is lifted for a villager` };
  if (s.sleeping || !nearHome(s, NEAR_HOME)) return no.away(s, 'cook', NEAR_HOME);
  // the smelt's load done or nearly, and its next with the furnace free, go first; a load with longer to go comes out
  // of the way for the batch (furnaceBusy), and wants its slots: the ore and what it cooked of it
  const busy = furnaceBusy(s, world);
  if (busy) return { cause: 'hold', text: `${keep}: ${busy} (the smelt's first)` };
  const room = COOK_ROOM + (furnaceNow(world, s.now)?.left ? 2 : 0);
  if (36 - s.slotsUsed < room) return no.pockets(s, 'cook', 37 - room);
  if (!FUELS.some(f => (s.counts.get(f) ?? 0) > 0 || (stored[f] ?? 0) > 0)) return { cause: 'unneeded', text: `${keep}: no fuel to cook with, carried or stored` };
  return no.late(s, 'cook', 3000) ?? { want: `${keep}: ${batch.n} ${batch.raw} to cook` };
};

/**
 * The cook round: by day at home, raw food from the chests cooked in one batch at the home furnace and the cooked food
 * put in the chests, so a trip's top-up from them (PREP's, the deep trip's) finds ready food there and the
 * furnace is never wanted for its meals as it sets out. Low (21): just above the sort and the pack, under every other
 * chore and every survival goal, over the work queue's rungs (18 down: by day one always wants, and a round under
 * them would never run); it stops nothing (it goes at a hand-over), so a trip under way (TRIP_URGENCY) is never cut.
 * Its batch waits for the smelt's load done or nearly and for its next with the furnace free, and goes between a load
 * with longer to go, which comes out of the way for it and back in the pockets (furnaceBusy, oreAside): with the ore
 * coming in all day it would never find the furnace free. It holds the smelt's next load a few minutes at most.
 */
export const cook: Goal = {
  name: 'cook',
  priority: 21,
  timeoutMs: 6 * 60_000,
  retryMs: 10 * 60_000,
  gate: cookGate,
  ...fromGate(cookGate),
  cuts: () => false,
  run: async ctx => {
    const did: string[] = [];
    const say = (t: string) => { did.push(t); ctx.progress(t); };
    const furnace = ctx.world.landmarks.furnace;
    if (!furnace) throw new Error('no furnace at home');
    // (what it carries before: the cooked food that comes out after, this batch's and a cut one's, goes in the chests)
    const before = await counts(ctx);
    // a look in first: what it finished comes out (the smelt's ingots, a cut batch's food), and a load still in it is
    // the smelt's (one gone in since the snapshot, or a look 30 min old): with time to go, out of the way and back in
    // the pockets as its next load (oreAside: what it cooked of it first; no room for it, it fails on the pockets);
    // nearly done, or no ore, it is left to finish and no batch goes now (furnaceBusy)
    const took = await collectFurnace(ctx);
    if (took) say(`took ${took} out of the furnace`);
    const smelt = furnaceNow(ctx.world, ctx.s.now);
    if (smelt?.left && !furnaceBusy(ctx.s, ctx.world)) {
      await oreAside(ctx);
      if (!furnaceNow(ctx.world, ctx.s.now)?.left) say(`the smelt's ${smelt.left} ${smelt.item} out of the way, carried for its next load`);
    }
    const load = furnaceNow(ctx.world, ctx.s.now);
    if (load?.left) return [...did, `the furnace is cooking ${load.left} ${load.item}: the smelt's, no batch now`].join('; ');
    const batch = cookBatch(freeChestTotals(ctx.world), readyStored(ctx.world));
    if (!batch) throw new Error('no raw food in the chests to cook');
    const { raw } = batch;
    const got = await takeFromChests(ctx, raw, batch.n);
    if (!got) throw new Error(`no ${raw} came out of the chests (${batch.n} wanted)`);
    say(`took ${got} ${raw} out of the chests`);
    const raws = (await counts(ctx)).get(raw) ?? 0;
    // (fuel for the whole batch: carried, else coal from the chests, project.ts fuelFor)
    const fuel = await fuelFor(ctx, {}, got);
    // the batch is the furnace's load while it cooks, as the smelt's is: a run cut at the furnace (a round more urgent)
    // leaves it cooking on its own, and the smelt's ore then waits for it rather than finding the input taken
    if (fuel) ctx.world.furnaceLoad = { item: raw, count: got, at: ctx.s.now };
    const r = fuel ? await ctx.act('smelt-item', { ...furnace, inputItem: raw, inputCount: got, fuelItem: fuel, takeOutput: true, timeoutMs: got * 10_500 + 15_000 }) : undefined;
    // and looked in again: emptied, the load is forgotten; any of it left unlit comes back out (collectFurnace)
    if (fuel) await collectFurnace(ctx).catch(() => '');
    const after = await counts(ctx);
    const made = raws - (after.get(raw) ?? 0);
    // the cooked food into the chests (the meals carried are the food goal's), and any of the batch left raw back
    const into: string[] = [];
    let out = 0, stored = 0;
    for (const c of new Set(Object.values(COOKS_TO))) {
      const k = (after.get(c) ?? 0) - (before.get(c) ?? 0);
      if (k <= 0) continue;
      const n = await storeInChests(ctx, c, k);
      out += k;
      stored += n;
      into.push(`${n} ${c}`);
    }
    if (made > 0) say(`cooked ${made} ${raw}, ${into.join(' and ')} into the chests`);
    const rawLeft = (after.get(raw) ?? 0) - (before.get(raw) ?? 0);
    if (rawLeft > 0) await storeInChests(ctx, raw, rawLeft).catch(() => 0);
    if (made <= 0) throw new Error(`could not cook ${raw}: ${r ? r.text.slice(0, 120) : 'no fuel to cook with'}`);
    // (none of it in the chests, the storage full: a failure, so it waits its retry; done, the stock still short, it
    // would cook a batch into the pockets again at once)
    if (!stored && out) throw new Error(`${did.join('; ')}: the chests took none of it`);
    return `${did.join('; ')}; ${readyStored(ctx.world)} food points of ready food in the chests (keep ${READY_STOCK})`;
  }
};

/**
 * How far gatherFood goes beyond the chests' ready food: `true`, nowhere (a trip's top-up: no raw food out for a cook
 * that never comes); `{ cook }`, to the home furnace only, with the chests' raw food too: as much as cooks into the rest
 * of the target, `cook` pieces at most (each is 10 s at the furnace: PREP's evening hours), and nothing further (no
 * bread from the pens' wheat, no farm, fishing or hunt: those are the food goal's, and go out); `keep`, what is carried
 * that is no fuel for it (PREP's 2 planks for the lock's socket). `false`: all of it.
 */
export type FoodReach = boolean | { cook: number; keep?: Record<string, number> };

/**
 * Get ready food up to `target` points carried: from the home chests (unless `useChests` is off: the larder adds to
 * the stock rather than moving it about), baked, cooked, farmed, fished, hunted; `only` stops it short (FoodReach).
 */
export async function gatherFood(ctx: GoalContext, target: number, useChests: boolean, only: FoodReach = false): Promise<string> {
  const did: string[] = [];
  const say = (t: string) => { did.push(t); ctx.progress(t); };
  const { landmarks } = ctx.world;
  let have = await counts(ctx);
  const enough = () => readyFoodPoints(have) >= target;
  // what the chests fill it to (CHEST_SPARE); the farm, the furnace and the hunt still stop at the target
  const fill = target + CHEST_SPARE;
  const filled = () => readyFoodPoints(have) >= fill;
  const refresh = async () => { have = await counts(ctx); };
  const foods = foodsFor26();
  const chestsOnly = only === true;
  // (the home's cook for a target, PREP's: the pieces it has time for, the raw kinds that cook into the most first)
  const pieces = typeof only === 'object' ? Math.max(0, Math.floor(only.cook)) : undefined;
  const keep = typeof only === 'object' ? only.keep ?? {} : {};
  const cooked = (raw: string) => foods[COOKS_TO[raw]]?.foodPoints ?? 0;
  const rawBest = Object.keys(COOKS_TO).sort((a, b) => cooked(b) - cooked(a));
  /** The raw food carried that the home's cook takes (its pieces, the best first), as [kind, pieces]. */
  const toCook = (): [string, number][] => {
    let left = pieces ?? Infinity;
    const out: [string, number][] = [];
    for (const raw of rawBest) { const k = Math.min(have.get(raw) ?? 0, left); if (k > 0) { out.push([raw, k]); left -= k; } }
    return out;
  };
  // with what it carries raw cooked, the target is reached: no more raw out of the chests for the home's cook
  const covered = () => enough() || readyFoodPoints(have) + toCook().reduce((a, [raw, k]) => a + k * cooked(raw), 0) >= target;
  // the pens' wheat stays out of the bake (breadToBake), unless the bot is starving
  const starve = starving(ctx.s);
  const bake = async () => {
    const n = breadToBake(have.get('wheat') ?? 0, freeChestTotals(ctx.world).wheat ?? 0, starve);
    if (!n) return;
    const r = await ctx.act('craft-item', { outputItem: 'bread', amount: n });
    if (r.ok) say(`baked ${n} bread`);
    await refresh();
  };
  // a cook that could not (the furnace's ore with no room, the input taken): said in the home's cook's words, which
  // PREP's decline gives; in the log only otherwise, as ever
  const couldNot = (t: string) => (pieces !== undefined ? say(t) : ctx.progress(t));
  // (the home's cook: only the chests remembered with food in them, not a walk to each of the 54 for none)
  const hasFood = (c: Pos) => Object.keys(ctx.world.chestItems?.[key(c)] ?? {}).some(n => foods[n] && !AVOID_UNLESS_ASKED.has(n));

  // 1. the home chests
  for (const chest of useChests ? landmarks.chests.filter(c => pieces === undefined || hasFood(c)) : []) {
    // no walk to another chest once at the target: the spare is taken from a chest it opens anyway
    if (enough() || (pieces !== undefined && covered())) break;
    const inside = await peekChest(ctx, chest).catch(() => ({} as Record<string, number>));
    const edible = Object.entries(inside)
      // (chests only, nothing is cooked after: no raw food out for a cook that never comes. Live, Nov 22: the rails
      // move's top-up took salmon, chicken, mutton and potatoes, a slot each, filled all 36, and the stash cut it short)
      .filter(([n]) => foods[n] && !AVOID_UNLESS_ASKED.has(n) && !((chestsOnly || pieces === 0) && COOKS_TO[n]))
      .sort(([a], [b]) => (COOKS_TO[a] ? 1 : 0) - (COOKS_TO[b] ? 1 : 0) ||
        (pieces !== undefined && COOKS_TO[a] ? cooked(b) - cooked(a) : foods[b].foodPoints - foods[a].foodPoints));
    for (const [name, n] of edible) {
      if (filled()) break;
      // the spare is ready food only: raw meat (sorted last) comes out for the cook just while short of the target
      if (COOKS_TO[name] && (pieces !== undefined ? covered() : enough())) break;
      // never past the stack of a kind the stash leaves carried (FOOD_CARRY): all the raw meat of a chest came out to
      // be cooked, and with more than a stack of it and a furnace that would not cook, the stash would put the rest
      // back and this take it out again, turn about
      const most = FOOD_CARRY - (have.get(name) ?? 0);
      if (most <= 0) continue;
      let want = Math.min(most, COOKS_TO[name] ? n : Math.min(n, Math.ceil((fill - readyFoodPoints(have)) / foods[name].foodPoints)));
      // (the home's cook: no more raw out than cooks into the rest of the target, nor than the pieces it has time for)
      if (COOKS_TO[name] && pieces !== undefined) {
        const rest = target - readyFoodPoints(have) - toCook().reduce((a, [raw, k]) => a + k * cooked(raw), 0);
        want = Math.min(want, pieces - toCook().reduce((a, [, k]) => a + k, 0), Math.ceil(rest / cooked(name)));
        if (want <= 0) continue;
      }
      const r = await ctx.act('take-from-chest', { ...chest, item: name, count: want });
      rememberReply(ctx.world, chest, r.text);
      if (r.ok) say(`took ${want} ${name}`);
      await refresh();
    }
    // (the wheat beyond the pens' stock only: the round takes that out of the chests to breed from)
    const wheat = Math.min(27, inside.wheat ?? 0, wheatSpare(ctx.world, starve));
    if (wheat > 0 && !enough() && only === false) {
      const r = await ctx.act('take-from-chest', { ...chest, item: 'wheat', count: wheat });
      rememberReply(ctx.world, chest, r.text);
      if (r.ok) say('took wheat');
      await refresh();
    }
  }

  if (chestsOnly) {
    if (!did.length) throw new Error(`no ready food taken from the chests (carrying ${readyFoodPoints(have)} points)`);
    return `${did.join('; ')}; now carrying ${readyFoodPoints(have)} food points`;
  }

  // 2. bread from wheat (not the home's cook: the bread is PREP's own next step, from the chests' or the wheat)
  if (!enough() && pieces === undefined) await bake();

  // 3. cook what it carries
  let cleared = false;
  let cookLeft = pieces ?? Infinity;
  const cook = async () => {
    // a new bot with meat and no furnace yet: one from 8 cobblestone beside home (raw meat isn't ready food)
    if (!landmarks.furnace && Object.keys(COOKS_TO).some(raw => (have.get(raw) ?? 0) > 0) && ctx.s.home &&
      ((have.get('furnace') ?? 0) > 0 || (have.get('cobblestone') ?? 0) + (have.get('cobbled_deepslate') ?? 0) >= 8)) {
      const at = await placeNearHome(ctx, 'furnace');
      if (at) { landmarks.furnace = at; say(`put a furnace down at (${at.x}, ${at.y}, ${at.z})`); }
    }
    if (!landmarks.furnace) return;
    // logs left in the input from a charcoal burn that ran out of fuel block every cook ("input slot is occupied"):
    // take them back first, and anything finished with them
    if (!cleared) {
      cleared = true;
      const took = await collectFurnace(ctx).catch(() => '');
      if (took) { ctx.progress(`took ${took} out of the furnace`); await refresh(); }
    }
    for (const raw of pieces !== undefined ? rawBest : Object.keys(COOKS_TO)) {
      const carried = have.get(raw) ?? 0;
      // (the home's cook: what the rest of the target takes of it, within the pieces left; else all of it)
      const n = pieces === undefined ? carried : Math.min(carried, cookLeft, Math.ceil(Math.max(0, target - readyFoodPoints(have)) / (cooked(raw) || 1)));
      if (!n) continue;
      // (the home's cook: fuel for all of it, none of what it keeps, else the chests' coal for it (project.ts fuelFor).
      // The first fuel carried was burnt as it came, and with the stash's coal put away that was PREP's 2 planks for the
      // lock's socket, checked just before: 3 beef burnt both, 29 coal in the chests, and the door step had no plank to
      // put the socket's wall back with (the review of the Nov 29 fix))
      let fuel = pieces !== undefined ? await fuelFor(ctx, keep, n).catch(() => undefined) : FUELS.find(f => (have.get(f) ?? 0) > 0);
      if (!fuel && pieces === undefined) {
        // the stash puts the coal and the logs away: fetch some back (it sat at 7 health with raw fish and no fuel)
        const stored = chestTotals(ctx.world);
        const want = FUELS.find(f => (stored[f] ?? 0) > 0);
        if (want && await takeFromChests(ctx, want, Math.min(stored[want], Math.ceil(n / (/_planks$/.test(want) ? 1.5 : 8)) + 1))) {
          await refresh();
          fuel = FUELS.find(f => (have.get(f) ?? 0) > 0);
        }
      }
      if (!fuel) { say('no fuel to cook with'); return; }
      // the smelt's ore cooking in there (it loads the furnace and goes) refuses the meat: out of the way first, and
      // the smelt loads it again. No room for it and the meat after it: no cooking now (the stash makes the room)
      try {
        await oreAside(ctx);
      } catch (e) {
        couldNot(`could not cook ${raw}: ${(e as Error).message}`);
        return;
      }
      const r = await ctx.act('smelt-item', { ...landmarks.furnace, inputItem: raw, inputCount: n, fuelItem: fuel, takeOutput: true, timeoutMs: n * 10_500 + 15_000 });
      await refresh();
      // cooked means the raw meat went: "input slot is occupied" is no error, and counted as done the food goal
      // "cooked 2 beef; cooked 2 chicken" every 30 s for two hours, the same 4 raw pieces, the bot at 0 food points
      const left = have.get(raw) ?? 0;
      if (left < carried) { say(`cooked ${carried - left} ${raw}`); cookLeft -= carried - left; }
      else couldNot(`could not cook ${raw}: ${r.text.slice(0, 120)}`);
      if (pieces !== undefined && (enough() || cookLeft <= 0)) return;
    }
  };
  if (!enough()) await cook();

  // the home's cook ends at the furnace: the farm, the fishing and the hunt are the food goal's, out of the yard
  if (pieces !== undefined) {
    const points = readyFoodPoints(have);
    if (!did.length) throw new Error(enough() ? `carrying ${points} food points already` : `nothing to cook: no raw food carried, nor in the chests as last seen (carrying ${points} points)`);
    return `${did.join('; ')}; now carrying ${points} food points`;
  }

  // the rest means going out: by day only
  const day = (await ctx.status()).timeOfDay ?? 0;
  const working = day < 11_000 || day >= 23_500;

  // 4. the farm
  if (!enough() && working && landmarks.farmland.length) {
    const before = readyFoodPoints(have) + (have.get('wheat') ?? 0);
    const r = await farmAll(ctx);
    await refresh();
    // farmed is something only when food or wheat came of it: "nothing ripe to harvest" counted as done, and with
    // the cooking also failing the goal finished every 20 s with nothing, instead of failing and waiting
    if (readyFoodPoints(have) + (have.get('wheat') ?? 0) > before) say(`farmed (${r.text.slice(0, 80)})`);
    else ctx.progress(`farmed, nothing to eat from it (${r.text.slice(0, 80)})`);
    await bake();
  }

  // 5. fish (a rod wears out: make another from string and sticks, the chests' included)
  if (!enough() && working && !(have.get('fishing_rod') ?? 0)) {
    if (await makeRod(ctx)) say('made a fishing rod');
    await refresh();
  }
  if (!enough() && working && (have.get('fishing_rod') ?? 0) > 0) {
    const r = await ctx.act('fish', { times: 8, timeoutMs: 240_000 });
    if (r.ok) say(`fished (${r.text.slice(0, 80)})`);
    await refresh();
    await cook();
  }

  // 6. hunt, keeping two of each kind: wild ones only (never named, tamed, on a lead, in someone's pen, or grazing by
  // someone's builds: on a friend's server those are theirs), one in particular each time, not "the nearest cow".
  // As many as it takes (up to HUNT_MAX) for what it carries to cook into the target, then all of it cooked: a trip
  // came back with one chicken, and the bot ate it raw
  if (!enough() && working) {
    const hungry = ctx.s.food < 14;
    const cookable = () => [...have].reduce((a, [n, k]) => a + (COOKS_TO[n] && foods[COOKS_TO[n]] ? k * foods[COOKS_TO[n]].foodPoints : 0), 0);
    const hunted = new Map<string, number>();
    let walked = false;
    // hungry with nothing to hunt round here (the herds near home hunted out, a horse left): out looking for game,
    // a side at a time within the leash, and the hunt goes on from where it found some
    if (hungry) {
      const near = (await ctx.call<{ entities: (Creature & { position: Pos })[] }>('world.entities', { maxDistance: HUNT_RANGE })).entities
        .filter(e => !someones(e, ctx.world.yard) && GAME.includes(e.name));
      if (!near.length) {
        const sides = ['north', 'east', 'south', 'west'] as const;
        for (let i = 0; i < sides.length && !ctx.signal.aborted; i++) {
          const target = GAME[i % GAME.length];
          // (out of the yard by the gate on that side, and in by one between the sides: not over the fence, yardgates.ts;
          // the explore from the gate no further than the leash is from home)
          const left = await exploreReach(ctx, await leaveYard(ctx, sides[i]), Math.min(ctx.world.leash ?? 96, 128));
          const r = left >= EXPLORE_MIN ? await ctx.act('explore', { target, direction: sides[i], maxDistance: left, step: 32, timeoutMs: 90_000 }) : { ok: false, text: '' };
          if (/^Found /.test(r.text)) { say(`found ${target} to the ${sides[i]}`); break; }
          await goHome(ctx, 300_000).catch(() => undefined);
        }
      }
    }
    for (let kills = 0; kills < HUNT_MAX && readyFoodPoints(have) + cookable() < target && !ctx.signal.aborted; kills++) {
      // 64 round: out on the plains the herds grazed 40 to 65 blocks off, never 3 of a kind within 32
      const { entities } = await ctx.call<{ entities: (Creature & { position: Pos })[] }>('world.entities', { maxDistance: HUNT_RANGE });
      const wild = entities.filter(e => !someones(e, ctx.world.yard));
      // fed, it leaves two of a kind to breed; hungry, a lone one will do (the herds had moved off, one of each stayed)
      const kind = GAME.find(g => wild.filter(e => e.name === g).length >= (hungry ? 1 : 3));
      const prey = kind ? wild.filter(e => e.name === kind).sort((a, b) => a.distance - b.distance)[0] : undefined;
      if (!kind || !prey) {
        // hungry, and the game it saw is past the hunting range (explore says "Found" for a cow 80 blocks off without
        // walking a step: the food goal spun on that, 3 s a run, the bot starving at home): walk over to it, once
        if (!hungry || walked) break;
        walked = true;
        const far = (await ctx.call<{ entities: (Creature & { position: Pos })[] }>('world.entities', { maxDistance: Math.min(Math.max(ctx.world.leash ?? 96, HUNT_RANGE), 128) })).entities
          .filter(e => !someones(e, ctx.world.yard) && GAME.includes(e.name) && e.position)
          .sort((a, b) => a.distance - b.distance)[0];
        if (!far) break;
        say(`walking over to a ${far.name} ${Math.round(far.distance)} blocks off`);
        await leaveYard(ctx, far.position);
        await ctx.call('goto', { x: Math.floor(far.position.x), y: Math.floor(far.position.y), z: Math.floor(far.position.z), range: 12, timeoutMs: 90_000 }, 100_000).catch(() => undefined);
        kills--;
        continue;
      }
      // the chase is Baritone's walk to the animal: from in the yard to one outside it, out by a gate first
      await leaveYard(ctx, prey.position);
      const r = await ctx.act('attack-entity', { target: `#${prey.id}`, maxDistance: HUNT_RANGE, timeoutMs: 45_000 });
      if (!r.ok) { say(`could not hunt a ${kind}`); break; }
      hunted.set(kind, (hunted.get(kind) ?? 0) + 1);
      await ctx.act('collect-items', { radius: 6, timeoutMs: 30_000 }).catch(() => undefined);
      await refresh();
    }
    if (hunted.size) say(`hunted ${[...hunted].map(([k, n]) => `${n} ${k}`).join(', ')}`);
    await cook();
  }

  const points = readyFoodPoints(have);
  if (!did.length) throw new Error(`no food to be had right now (carrying ${points} points)`);
  return `${did.join('; ')}; now carrying ${points} food points`;
}


/**
 * Craft a fishing rod (3 sticks, 2 string) from what's carried and in the home chests; true when it has one.
 * `keepString`: string that stays, carried and stored together (the leads' for the evening's fishing rung, fish.ts:
 * the pens walk the cows home on them); with less beyond it than a rod takes, none is made. `careful`: the walk to the
 * home table is on foot only first (the rod is made at the table's 3 x 3 grid, and the craft's own walk is Baritone's,
 * which may place and break on the way: A11).
 */
export async function makeRod(ctx: GoalContext, opts: { keepString?: number; careful?: boolean } = {}): Promise<boolean> {
  const count = async (n: string) => (await ctx.call<{ items: { name: string; count: number }[] }>('inventory')).items
    .filter(i => i.name === n).reduce((a, i) => a + i.count, 0);
  const keep = opts.keepString ?? 0;
  if (keep > 0 && (await count('string')) + (freeChestTotals(ctx.world).string ?? 0) - keep < 2) return false;
  if ((await count('string')) < 2) await takeFromChests(ctx, 'string', 2 - (await count('string')));
  if ((await count('stick')) < 3) await takeFromChests(ctx, 'stick', 3 - (await count('stick')));
  if ((await count('stick')) < 3) await ctx.act('craft-item', { outputItem: 'stick', amount: 1 });
  if ((await count('string')) < 2 || (await count('stick')) < 3) return false;
  const table = ctx.world.landmarks.table;
  if (opts.careful && table) {
    await ctx.call('goto', { ...table, range: 2, careful: true, timeoutMs: 30_000 }, 45_000).catch(() => undefined);
    if (ctx.signal.aborted) throw new Error('aborted');
  }
  return (await ctx.act('craft-item', { outputItem: 'fishing_rod', amount: 1 })).ok;
}

/** Died a moment ago: go back for the drops while they last (5 minutes), by day and when the spot is safe enough. */
export function recoverGoal(lastDeath: () => { at: Pos; time: number; dimension?: string } | undefined): Goal {
  let handled = 0;
  /** a death outside the overworld (the Nether): its drops are another place's, and losing them there is accepted */
  const elsewhere = (d: { dimension?: string }) => d.dimension !== undefined && d.dimension !== 'overworld';
  return {
    name: 'recover',
    priority: 90,
    timeoutMs: 4 * 60_000,
    retryMs: 60_000,
    wants: s => {
      const d = lastDeath();
      if (!d || d.time <= handled || s.now - d.time > 4 * 60_000) return null;
      // (no walk for it: said once, by day or night; the regear comes from the spare set and the stores)
      if (elsewhere(d)) return `died in ${d.dimension === 'the_nether' ? 'the nether' : d.dimension} at ${fmt(d.at)}: nothing is recovered there`;
      if (s.activity !== 'work' || d.at.y < -60) return null; // night, or fell into the void
      return `died at ${fmt(d.at)} ${Math.round((s.now - d.time) / 1000)}s ago: get the drops back`;
    },
    run: async ctx => {
      const d = lastDeath()!;
      handled = d.time;
      if (elsewhere(d)) return `death in ${d.dimension === 'the_nether' ? 'the nether' : d.dimension}: not recovered`;
      const r = await ctx.act('collect-items', { ...d.at, radius: 10, timeoutMs: 180_000 });
      if (!r.ok) throw new Error(r.text);
      return r.text;
    }
  };
}

/** Badly hurt away from home by day: go home where it's safe and let the Guardian eat and heal. */
export const retreat: Goal = {
  name: 'retreat',
  priority: 85,
  timeoutMs: 10 * 60_000,
  retryMs: 60_000,
  // the yard counts as home: within it the food goal walks to the chests and the furnace, which is how it heals (with
  // AT_HOME it pulled the bot back to the doorstep every few steps, and the food never got fetched)
  // (and under it: 15 from home across the ground in a cave 55 below the yard is not home). Under the yard itself the
  // walk home stops in a second, and three of those held the retreat for the rest of the day: out from under heals
  // first and digs out, and the retreat is for once it is up
  wants: (s, world) => (s.health < 10 && s.home && !nearHome(s, RETREAT_FROM) && Number.isFinite(s.distHome) && !underNow(s, world) ? `health ${s.health.toFixed(1)}: home to heal` : null),
  run: async ctx => {
    // up out of a mine first: from down there go-home's way runs under the ground into the yard's column (walkHome)
    const r = await walkHome(ctx, { timeoutMs: 600_000 });
    if (!r.ok) throw new Error(r.text);
    return 'home to heal';
  }
};
