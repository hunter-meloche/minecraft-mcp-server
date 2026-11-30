import type { ClientRuntime } from '../tools.js';
import type { Goal, GoalContext, Snapshot } from './goals.js';
import type { Pos, WorldMemory } from './memory.js';
import { underNow } from './underyard.js';
import { inHallOrLock } from './fetch.js';

/**
 * Out of a pocket on the yard's lawn: a few open cells the bot walked into and can't walk out of, shut by stray blocks
 * that are none of its record. Near the bot's builds Baritone may break no block of a kind it built (Protection.java:
 * Baritone's own setting goes by kind), and the yard is full of its cobblestone and oak fences, so a stray of either
 * kind is a wall to it there. Live on Nov 30 (05:55Z) the lights round walked it home into the old storage cabin
 * (-552..-546, 2178..2186), and there it stayed for 2.5 hours and more: the floor round the home cell still held the
 * cobblestone of an old night's wall-in, and two oak fences stood at head height over the cell inside its one door,
 * none of them on the bot's record. Every walk from there failed at once ("no path found", 889 of them from the one
 * cell (-550, 63, 2181)), the shelter left it out of bed for the night, and neither break out (no wall-in of its own
 * that day) nor out of a pit (on the lawn's level) wanted.
 *
 * Once the bot has stayed by one spot on the lawn a while, it looks at what it can walk to from there; shut in, it
 * digs the fewest stray blocks between it and the open lawn (only scaffold kinds and fences, never one of its own
 * record), from where it stands, or from the cell before each when that one is out of reach. Not in the villager
 * hall or its lock: what shuts a villager in there is the hall's to keep.
 */

const MINUTE = 60_000;
/** Still this long by one spot before it looks. */
export const POCKET_STILL_MS = 5 * MINUTE;
/** How far it may move about and still count as by the spot (the pocket was 7 cells: it stood 2.2 apart in it). */
const STILL_WITHIN = 3;
/** After a look that found a way out, it looks again no sooner than this (standing at home doing chores is no pocket). */
const AGAIN_MS = 20 * MINUTE;
/** The look's reach: a pocket is shut within it; a cell this far out (on either axis) is the open lawn. */
export const POCKET_REACH = 7;
/** A dug cell costs this many steps: the way out that digs least, then the shortest. */
const DIG_COST = 10;

const idOf = (b: string | null | undefined) => (b ?? '').replace(/^minecraft:/, '').replace(/\[.*$/, '');
/** What the bot walks through: air, the plants and lights, signs, and the doors and gates it opens. */
const PASS = /^(air|cave_air|void_air|(soul_|copper_)?(wall_)?torch|short_grass|tall_grass|fern|large_fern|dead_bush|dandelion|poppy|\w+_tulip|cornflower|oxeye_daisy|azure_bluet|allium|blue_orchid|lily_of_the_valley|\w+_sapling|\w+_carpet|\w+_(wall_)?sign|\w+_(wall_)?hanging_sign|\w+_button|\w+_pressure_plate|lever|rail|\w+_rail|redstone_wire|(?!iron_)\w+_door|\w+_fence_gate)$/;
const LIQUID = /^(water|lava|flowing_water|flowing_lava|bubble_column)$/;
/** What it digs to get out: the stray kinds (tidy.ts STRAY) and a fence. Never planks, glass, chests or anything built with. */
const DIG = /^(dirt|coarse_dirt|cobblestone|cobbled_deepslate|netherrack|\w+_fence)$/;

export type Box = { x: number; y: number; z: number; width: number; height: number; length: number };
const fmt = (p: Pos) => `(${p.x}, ${p.y}, ${p.z})`;
const key = (p: Pos) => `${p.x},${p.y},${p.z}`;
const floored = (p: Pos): Pos => ({ x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z) });

/** The box the look reads round the bot's feet: its reach each way, from 2 under its feet to 2 over (a step down and up). */
export const pocketBox = (feet: Pos): Box =>
  ({ x: feet.x - POCKET_REACH, y: feet.y - 2, z: feet.z - POCKET_REACH, width: 2 * POCKET_REACH + 1, height: 5, length: 2 * POCKET_REACH + 1 });

/**
 * The way out of where the bot stands, by walking (a step up or down a block as well) and digging. `cells` are the
 * box's, x fastest, then z, then y (world.region); `built` the keys ("x,y,z") of the bot's own record, never dug. Out:
 * a cell 1 inside the box's edge, as far as the reach goes. `open`: no dig needed (no pocket). `dig`: the cells to dig
 * in the order the way meets them, each with the cell the way stands on just before it (where to dig it from).
 */
export function pocketOut(cells: (string | null)[], box: Box, feet: Pos, built: Set<string>):
  { open: Pos } | { dig: { cell: Pos; from: Pos }[]; to: Pos } | { why: string } {
  const at = (x: number, y: number, z: number) => {
    if (x < box.x || y < box.y || z < box.z || x >= box.x + box.width || y >= box.y + box.height || z >= box.z + box.length) return undefined;
    return cells[(y - box.y) * box.width * box.length + (z - box.z) * box.width + (x - box.x)] ?? undefined;
  };
  const pass = (x: number, y: number, z: number) => { const b = at(x, y, z); return b != null && PASS.test(idOf(b)); };
  const floor = (x: number, y: number, z: number) => { const b = at(x, y, z); return b != null && !PASS.test(idOf(b)) && !LIQUID.test(idOf(b)) && !/_door$|_fence_gate$/.test(idOf(b)); };
  const diggable = (x: number, y: number, z: number) => { const b = at(x, y, z); return b != null && DIG.test(idOf(b)) && !built.has(`${x},${y},${z}`); };
  const out = (p: Pos) => Math.max(Math.abs(p.x - feet.x), Math.abs(p.z - feet.z)) >= POCKET_REACH - 1;
  type Node = { p: Pos; cost: number; digs: number; prev?: Node; dug: Pos[] };
  const best = new Map<string, number>();
  const queue: Node[] = [{ p: feet, cost: 0, digs: 0, dug: [] }];
  best.set(key(feet), 0);
  let found: Node | undefined;
  while (queue.length) {
    queue.sort((a, b) => a.cost - b.cost);
    const n = queue.shift()!;
    if ((best.get(key(n.p)) ?? Infinity) < n.cost) continue;
    if (out(n.p)) { found = n; break; }
    const { x, y, z } = n.p;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, nz = z + dz;
      const steps: { p: Pos; cost: number; dug: Pos[] }[] = [];
      // on the level: ground under it, feet and head open or dug
      if (floor(nx, y - 1, nz)) {
        const dug: Pos[] = [];
        let ok = true;
        for (const cy of [y, y + 1]) {
          if (pass(nx, cy, nz)) continue;
          if (diggable(nx, cy, nz)) dug.push({ x: nx, y: cy, z: nz }); else ok = false;
        }
        if (ok) steps.push({ p: { x: nx, y, z: nz }, cost: 1 + DIG_COST * dug.length, dug });
      }
      // a step up onto a block, with room over its head here and there
      if (floor(nx, y, nz) && pass(nx, y + 1, nz) && pass(nx, y + 2, nz) && pass(x, y + 2, z)) steps.push({ p: { x: nx, y: y + 1, z: nz }, cost: 2, dug: [] });
      // a step down a block
      if (pass(nx, y + 1, nz) && pass(nx, y, nz) && pass(nx, y - 1, nz) && floor(nx, y - 2, nz)) steps.push({ p: { x: nx, y: y - 1, z: nz }, cost: 1, dug: [] });
      for (const st of steps) {
        const cost = n.cost + st.cost;
        if ((best.get(key(st.p)) ?? Infinity) <= cost) continue;
        best.set(key(st.p), cost);
        queue.push({ p: st.p, cost, digs: n.digs + st.dug.length, prev: n, dug: st.dug });
      }
    }
  }
  if (!found) return { why: `shut in at ${fmt(feet)}, with no stray block of a kind it may dig on any way out` };
  if (!found.digs) return { open: found.p };
  const dig: { cell: Pos; from: Pos }[] = [];
  for (let n: Node | undefined = found; n?.prev; n = n.prev) {
    // (a step's own cells in its order: the feet's, then the head's)
    for (const c of [...n.dug].reverse()) dig.unshift({ cell: c, from: n.prev.p });
  }
  return { dig, to: found.p };
}

/** Where the bot last stayed, and since when (the snapshot's clock; ahead of it after a look found a way out). */
let still: { at: Pos; since: number } | undefined;
/** For tests: the bot has stood nowhere yet. */
export function resetPocket(): void { still = undefined; }

const onLawn = (s: Pick<Snapshot, 'home' | 'dimension' | 'position'>, world: WorldMemory, feet: Pos) => {
  const y = world.yard;
  return !!y && feet.x >= y.x1 && feet.x <= y.x2 && feet.z >= y.z1 && feet.z <= y.z2 && feet.y >= y.y && feet.y <= y.y + 3 && !underNow(s, world);
};

export function outOfPocketGoal(builtNear: ClientRuntime['builtNear']): Goal {
  return {
    name: 'out of a pocket',
    // below break out (its own wall-in is break out's to dig, all of it) and above the shelter, whose walks fail in it
    priority: 91,
    timeoutMs: 3 * MINUTE,
    retryMs: 20_000,
    failHoldMs: 10 * MINUTE,
    wants: (s, world) => {
      if (s.sleeping || !s.home || s.home.dimension !== s.dimension || s.boxedIn || s.riding) { still = undefined; return null; }
      const feet = floored(s.position);
      if (!onLawn(s, world, feet) || inHallOrLock(world, feet)) { still = undefined; return null; }
      if (!still || Math.hypot(feet.x - still.at.x, feet.z - still.at.z) > STILL_WITHIN || Math.abs(feet.y - still.at.y) > 1) still = { at: feet, since: s.now };
      const by = s.now - still.since;
      return by >= POCKET_STILL_MS ? `${Math.round(by / MINUTE)} min by ${fmt(still.at)} on the lawn: shut in?` : null;
    },
    run: async (ctx: GoalContext) => {
      const stopped = () => { if (ctx.signal.aborted) throw new Error('aborted'); };
      const st = await ctx.status().catch(() => undefined);
      stopped();
      const feet = floored(st?.position ?? ctx.s.position);
      const box = pocketBox(feet);
      const blocks = (await ctx.call<{ blocks?: (string | null)[] }>('world.region', box).catch(() => undefined))?.blocks;
      stopped();
      if (!blocks || blocks.length < box.width * box.height * box.length) throw new Error(`could not look round ${fmt(feet)}`);
      const built = new Set(builtNear(feet, POCKET_REACH + 3).map(b => key(b.at)));
      const way = pocketOut(blocks, box, feet, built);
      if ('why' in way) throw new Error(way.why);
      if ('open' in way) {
        still = { at: feet, since: ctx.s.now + AGAIN_MS };
        return `no pocket: a way out on foot from ${fmt(feet)} to ${fmt(way.open)}`;
      }
      const dug: string[] = [];
      for (const { cell, from } of way.dig) {
        stopped();
        type Dug = { dug?: boolean; reason?: string; block?: string };
        const dig = () => ctx.call<Dug>('dig.here', { ...cell, timeoutMs: 15_000 }, 25_000).catch((e: Error) => ({ dug: false, reason: e.message }) as Dug);
        let r = await dig();
        if (!r.dug && r.reason !== 'air') {
          // out of reach from here: from the cell the way stands on before it (open now: what came before is dug)
          stopped();
          await ctx.call('goto', { ...from, range: 0, careful: true, timeoutMs: 30_000 }, 45_000).catch(() => undefined);
          stopped();
          r = await dig();
        }
        if (!r.dug && r.reason !== 'air') {
          throw new Error(`could not dig ${fmt(cell)} out of the way${dug.length ? ` (dug ${dug.join(', ')})` : ''}: ${(r.reason ?? 'not dug').slice(0, 80)}`);
        }
        if (r.dug) { dug.push(`${r.block ?? 'a block'} at ${fmt(cell)}`); ctx.progress(`dug ${r.block ?? 'a block'} at ${fmt(cell)}`); }
      }
      still = undefined;
      return `out of a pocket at ${fmt(feet)}: dug ${dug.length ? dug.join(', ') : 'nothing (gone already)'}; the way out to ${fmt(way.to)}`;
    }
  };
}
