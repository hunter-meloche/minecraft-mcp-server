/**
 * Scouting out from its own Nether-side portal (P3b of the progression plan, stage 2 of the Nether trips, beside the
 * debris): the user's "as far as needed" down there, one leg a trip, bounded by the day and the trip's time.
 *
 * The trip (worktasks.ts NETHER_WORK `scout`, from stage 2 while a bearing is due): the Nether kit at home, through the
 * home portal into its own hut (anywhere else: the link is broken the one way, as the barter has it: straight back,
 * the setup held a day), and one leg out on foot along one of the eight bearings (nether.ts BEARINGS), the least known
 * first: one never walked before one walked, and of those the one with the fewest sites known that way; then each
 * again in turn, the longest ago first, a day after its last (scoutBearing). The leg:
 * - up to 96 out from its portal along the bearing (256 on a bearing it has tunnelled), within 12 of the bearing's line
 *   through the portal (and 8 behind it at most: the way out of its hut's door may start the other way);
 * - on foot over open ground: a careful walk (the bridge's goto, nothing broken or placed: no bridging over lava, no
 *   towers) over the ground read 32 ahead at a time (the chunks near the bot are the loaded ones), by the barter's
 *   rules: no lava or fire within 2, at no drop's edge, 16 from every zone the bridge's scan has down there (anyone's
 *   build: courtesy; a natural fortress or bastion: blazes and brutes), asked again at every look;
 * - where the walk closes (the way on refused by those rules: from Nov 22 every leg closed 0-2 out on the terraces by
 *   its hut, lava and fire on them and the community's portal's 16 to the east, so no fortress was ever found), a 1x2
 *   tunnel dug on along the bearing by the debris tunnel's rules (nethertunnel.ts digFault: through netherrack, basalt
 *   and blackstone, and soul sand and soul soil, only; no lava or fire within 2, nothing that falls over it, a firm floor, 16 from every zone and
 *   others' portals, off its hut's ground, 2 from cobblestone not its own; each step on a fresh read of the ground round
 *   it), from the cell furthest out the walk reached into a face of rock (where none off its hut's ground will do: out of
 *   its hut, from its room or the cell outside its door, through its wall by one 1x2 opening into the cliff it is dug
 *   into, its portal, frame, floor, door and sill never dug: hutWalls; Dec 4 the walk from its hut reached only its room,
 *   door and outside cell, all its hut's ground, and no tunnel could begin): level on along the bearing, a block up or down
 *   where that will not do, a step across (four in a row at most) where neither will (tunnelChoices); lava the dig bares
 *   plugged with cobblestone (its own, kept) and that face given up; a step none of those passes for shuts the tunnel.
 *   Kept in `world.nether.scoutTunnels` (its mouth and its steps), so the next leg along the bearing (an hour after, not
 *   a day: scoutBearing) walks its own tunnel to the face and digs on, SCOUT_DIG_TRIP blocks a trip at most; where a
 *   step opens onto ground a walk goes on over, the leg walks on by the rules above, and where that closes again a new
 *   tunnel sets out (SCOUT_TUNNELS_EACH a bearing, those that broke out aside);
 * - every walk over ground 2 from every drop's edge (KNOCK_GAP) wherever that goes on: the way back is the way out
 *   again, walked blind, and a ghast come by then finds the bot at no edge a fireball's blast could throw it off; by a
 *   drop's edge (a ledge the only way on) only with no ghast watched;
 * - the barter's ghast rule and the rest of its dangers (barterDanger: a ghast within 16 that sees it, a fireball
 *   coming at it, a hit, a hoglin or a brute near, a piglin turned, on fire: back at once; a ghast within 32 watched,
 *   no drop's edge within 2 meanwhile, and the way on only by one: back as from a danger), looked for between every
 *   4 steps;
 * - turned back once half of what the trip had left as it set foot out of the hut is gone (the way back is the way
 *   out again, its tunnels' cells among it), at its reach, or where the ground goes on no further along the bearing
 *   and no tunnel goes on.
 * It reads what it passes into `world.nether.sites`, each with the bearing of the leg that found it (its way leads
 * there): others' builds and the natural fortresses and bastions by the bridge's zones (Foreign's natural flag), the
 * lava lakes of the ground read, the biomes it walks into (the status' biome: a soul sand valley, a crimson or a
 * warped forest), and the ancient debris of its reads with a face open to air and no lava by it, within 24 of a
 * waypoint (the debris trip goes out to it by the way: netherdebris.ts); and the leg into `world.nether.legs` with the
 * way it took (waypoints of the cells it walked, 8 apart), so a later trip can follow a known way. Says `nether: scouted 96 to the north-east: a fortress at nether
 * (x, y, z) (natural), 2 lava lakes`, then walks back along the cells it walked out (the known way: it judged each
 * by the rules as it went out), into its hut and through its own portal.
 *
 * A leg is the trip's work once it got LEG_LEAST (24) out, past what the look from its hut read: only then does the
 * trip count for the stages. One turned back before that by a danger (a watched ghast with the way on only by a drop's
 * edge among them) or by its time counts for nothing and leaves the bearing as it was (the next trip tries it again);
 * one whose ground went no further (the cliff its hut is dug into, a lava lake, someone's build across the way) and no
 * tunnel went on is kept as walked, so the next trip takes the next bearing. A tunnel dug on and still open (or broken
 * out into open ground) is the trip's work too, however far out it got.
 *
 * Coordinates are `nether (x, y, z)` and `overworld (x, y, z)` in the lines, as nether.ts says them. Nothing here is
 * used at the module's top level (worktasks.ts reaches it, and this module reaches most of the brain).
 */
import { no, type Decline, type GoalContext, type Snapshot } from './goals.js';
import type { Pos, WorldMemory } from './memory.js';
import type { WorkResult } from './work.js';
import { clock } from './idlelog.js';
import { homePortal } from './portal.js';
import type { InventoryItem } from '../tools.js';
import {
  BEARINGS, NETHER, PLUGS_KEPT, SCOUT_FACE_MISSES, SCOUT_GAVE_UP, SCOUT_STEP, SCOUT_TUNNELS_EACH, SCOUT_TUNNEL_STEPS, WAYPOINTS, barterHold, gameDay, netherOf, noteSites, peekNether,
  portalCells, type Bearing, type Heading, type NetherSite, type PortalShape, type ScoutLeg, type ScoutTunnel, type ScoutTunnelMemory, type SetupSpot
} from './nether.js';
import { BACK_MS, KNOCK_GAP, LAVA_GAP, backThroughOwn, barterDanger, ghastAbout, ghastWatched, lavaBy, overDrop, toOwnPortal, type Seen } from './netherbarter.js';
import { HUT_GAP } from './netherquartz.js';
import { PLUG, digFault, lavaAhead, tunnelOpen, tunnelsFor, type TunnelView } from './nethertunnel.js';
import { LAKE_MIN, LOOK_RADIUS } from './netherlook.js';
import { DEBRIS, DEBRIS_DEPTH, DEBRIS_KEPT, DEBRIS_RADIUS, exposedDebrisIn } from './netherdebris.js';
import {
  FROM_BUILDS, GONE, SETUP_HEALTH, SETUP_WAITS, blockAt, boxGap, boxOf, cellOf, feetCell, fetchSetupKit, footing, grow, hutCell, hutOf, inNether, pathOf, placedIn, readGround, setOpen,
  setupShort, stepsFrom, walkAlong, walkFrom, zoneBox, type Box, type Grid, type Hut, type NetherZone
} from './nethersetup.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const fmt = (p: { x: number; y: number; z: number }) => `(${Math.floor(p.x)}, ${Math.floor(p.y)}, ${Math.floor(p.z)})`;
const pause = (ms: number) => (ms > 0 ? new Promise(r => setTimeout(r, ms)) : Promise.resolve());
const cellKey = (p: Pos) => `${p.x},${p.y},${p.z}`;
const parse = (k: string): Pos => { const [x, y, z] = k.split(',').map(Number); return { x, y, z }; };
const floorOf = (p: Pos): Pos => ({ x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z) });
const cellBox = (p: Pos): Box => ({ x1: p.x, y1: p.y, z1: p.z, x2: p.x, y2: p.y, z2: p.z });
const dist3 = (a: Pos, b: Pos) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** A box's middle, to the block. */
const middle = (b: Box): Pos => ({ x: Math.floor((b.x1 + b.x2) / 2), y: Math.floor((b.y1 + b.y2) / 2), z: Math.floor((b.z1 + b.z2) / 2) });

// ------------------------------------------------------------------------------------------------ the leg's rules

/** How far out from its portal a leg goes along its bearing, at most. */
export const SCOUT_REACH = 96;
/** How far off the bearing's line through its portal a leg may walk, across (a way round a lava pool or a pillar). */
export const CORRIDOR = 12;
/** How far behind its portal along the bearing (its hut's door may face the other way: out of it first). */
export const SCOUT_BEHIND = 8;
/** The ground is read this far ahead of where the bot stands, a time (the next read once it has walked it). */
export const SEGMENT = 32;
/** The read down and up from the bot's feet (a walk climbs a block a step and drops three at most). */
const SEG_DOWN = 12;
const SEG_UP = 12;
/** A read again behind where it stands, along the bearing (a way round may go back a little first). */
const SEG_BACK = 8;
/**
 * A leg that got this far out from its portal is the trip's work (it counts for the stages): past the look's 24 round
 * its hut, which saw that much from the door.
 */
export const LEG_LEAST = LOOK_RADIUS;
/** The scouting's whole time, from the kit at home to back through its own portal (the barter's), and what it still needs after the kit. */
export const SCOUT_MAX_MS = 8 * MINUTE;
export const SCOUT_LEAST_MS = 3 * MINUTE;
/** A bearing walked is due again this long after its leg (the Nether changes slowly: someone's build, a fortress found). */
export const SCOUT_AGAIN_MS = DAY;
/** A waypoint every so many cells of the walk out (then each next one is a careful walk of a few steps on). */
export const WAY_EVERY = 8;
/** Steps a walk leg of the way out (a look between every two). */
const STEP = 4;
/** Walks planned on a leg at most (the ground read again before each): three or four reach 96; the rest are ways round. */
const SCOUT_ROUNDS = 16;
/** Walks that did not arrive (the careful walk could not), and the leg ends there. */
const STUCK_MOST = 2;
/** The bridge's scan reaches 48 round the bot: a zone this near a cell it walked was passed on the way. */
const PASSED = 48;
/** Sites kept from one leg: the builds of others nearest the way, the lava lakes nearest it (every natural one seen is kept). */
const BUILDS_KEPT = 4;
const LAKES_KEPT = 3;
/**
 * How far out a leg goes on a bearing it has tunnelled (its own tunnel walked to the face, the face dug on, the open
 * ground it breaks out into walked by the leg's rules): the ground near its hut closed every leg 0-2 out from Nov 22 on,
 * so what lies past it is reached only over days, a trip's tunnel at a time. Still bounded by the trip's time, the way
 * back kept (the half-time rule), and the leg's corridor.
 */
export const SCOUT_FAR = 256;
/** Blocks of tunnel dug a trip at most (each a fresh read, two digs and a step: some three seconds live). */
export const SCOUT_DIG_TRIP = 64;
/**
 * A bearing whose tunnel's face is open (not shut) is due again this long after its leg, not a day: the face is
 * where the leg goes on, and the Nether trips' own pace (2 a game day, the probation) and the rung's other work bound it.
 */
export const SCOUT_FACE_AGAIN_MS = HOUR;
/**
 * The heights its tunnels keep to: over the lava sea (y 31: a tunnel that broke out over its shore would stand at
 * lava), under the bedrock roof (from y 123).
 */
export const SCOUT_TUNNEL_Y = { low: 36, high: 118 } as const;
/** A new tunnel's mouth keeps this far across (and half as far up and down) from the mouth of one of its bearing shut by what lay ahead. */
export const MOUTH_GAP = 8;
/** Steps across its bearing in a row at most (round a pocket of lava or someone's cobblestone ahead). */
export const SCOUT_ACROSS = 4;
/** The biomes a leg notes as it walks into them (the status' biome at the bot's feet), and their words. */
export const SCOUT_BIOMES: Readonly<Record<string, string>> = { soul_sand_valley: 'soul sand valley', crimson_forest: 'crimson forest', warped_forest: 'warped forest' };

/** A bearing's line through its portal: the portal's middle across the ground and the bearing's way, a block long. */
export interface ScoutFrame { bearing: Bearing; ox: number; oz: number; ux: number; uz: number }

/** The line of a bearing through a portal (its box). */
export function frameOf(portal: Box, bearing: Bearing): ScoutFrame {
  const b = BEARINGS.find(x => x.name === bearing)!;
  const len = Math.hypot(b.dx, b.dz);
  return { bearing, ox: (portal.x1 + portal.x2 + 1) / 2, oz: (portal.z1 + portal.z2 + 1) / 2, ux: b.dx / len, uz: b.dz / len };
}

/** How far out along its bearing a cell is (its middle), from its portal's middle; less than 0 behind it. */
export const outAlong = (f: ScoutFrame, p: { x: number; z: number }): number => (p.x + 0.5 - f.ox) * f.ux + (p.z + 0.5 - f.oz) * f.uz;
/** How far off the bearing's line a cell is (its middle), across. */
export const offLine = (f: ScoutFrame, p: { x: number; z: number }): number => Math.abs((p.z + 0.5 - f.oz) * f.ux - (p.x + 0.5 - f.ox) * f.uz);

/**
 * The box of ground to read for the stretch of a leg from `from` to `to` out along its bearing, pure: the corridor's
 * width and the lava rule's cells round it (and round its ends), from SEG_DOWN under the feet at `y` (and the lava
 * rule's under that floor) to SEG_UP over them.
 */
export function aheadBox(f: ScoutFrame, from: number, to: number, y: number): Box {
  const w = CORRIDOR + LAVA_GAP + 1;
  const xs: number[] = [], zs: number[] = [];
  for (const t of [from - LAVA_GAP - 1, to + LAVA_GAP + 1]) for (const l of [-w, w]) { xs.push(f.ox + t * f.ux - l * f.uz); zs.push(f.oz + t * f.uz + l * f.ux); }
  return {
    x1: Math.floor(Math.min(...xs)), y1: Math.max(1, y - SEG_DOWN - LAVA_GAP - 1), z1: Math.floor(Math.min(...zs)),
    x2: Math.ceil(Math.max(...xs)), y2: Math.min(126, y + SEG_UP), z2: Math.ceil(Math.max(...zs))
  };
}

/**
 * The cells a leg may walk and stand on, pure: within CORRIDOR of its bearing's line, from SCOUT_BEHIND behind its
 * portal to SCOUT_REACH out (`reach`: SCOUT_FAR on a bearing it has tunnelled), and by the barter's rules (netherbarter.ts barterGround): FROM_BUILDS (16) from every
 * zone, no lava or fire within LAVA_GAP, at no drop's edge. Each cell judged once on the ground it was read on.
 */
export function scoutGround(g: Grid, f: ScoutFrame, zones: Box[], reach = SCOUT_REACH, own: Set<string> = new Set()): (p: Pos) => boolean {
  const judged = new Map<string, boolean>();
  return p => {
    const k = cellKey(p);
    let ok = judged.get(k);
    if (ok === undefined) {
      const out = outAlong(f, p);
      const bounds = out >= -SCOUT_BEHIND && out <= reach && offLine(f, p) <= CORRIDOR && !zones.some(z => boxGap(z, cellBox(p)) < FROM_BUILDS);
      // (its own tunnel's cells: judged as they were dug (no lava within 2, a firm floor, no drop's edge) and lava bared
      // since plugged; walked again whatever the read round them (unread ground counts as lava to lavaBy, and the read
      // may stop short of a long tunnel), refused only for lava or fire touching them. Live Dec 4 12:59Z the walk to the
      // west tunnel's face "closed 5 out" at its mouth and a second tunnel was begun from the same mouth)
      if (own.has(k)) ok = bounds && !touchingFire(g, p);
      else ok = bounds && !lavaBy(g, p) && !overDrop(g, p);
      judged.set(k, ok);
    }
    return ok;
  };
}

/** Lava or fire in a cell beside (or over) one, as read (unread is not fire here: its own tunnel's cells only). */
function touchingFire(g: Grid, p: Pos): boolean {
  for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0], [0, 2, 0], [0, -1, 0], [1, 1, 0], [-1, 1, 0], [0, 1, 1], [0, 1, -1]]) {
    const b = blockAt(g, { x: p.x + dx, y: p.y + dy, z: p.z + dz });
    if (b && /^(lava|fire|soul_fire)$/.test(b)) return true;
  }
  return false;
}

/**
 * Why the way on closed, pure: of the steps from the cells a walk reached (`reach`) to a cell further out along the
 * bearing that it may not walk, how many each rule refused (the first rule a cell fails): past the leg's corridor, within
 * FROM_BUILDS of a zone (the nearest such zone's middle named), unread ground by it (a chunk not loaded yet: lavaBy
 * counts it as lava), lava or fire within LAVA_GAP, a drop's edge. Empty where no step leads further out (rock or a
 * drop past MAX_DROP all round). Nov 22-23: from 23:28 every leg of four bearings closed 0 or 2 out where it had walked
 * 5 to 21 out on the same ground for four days, and nothing in the lines told which rule had shut it.
 */
export function closedWhy(g: Grid, f: ScoutFrame, zones: Box[], reach: Map<string, unknown>, far = SCOUT_REACH): string {
  const counts = new Map<string, number>();
  let build: { at: Pos; gap: number } | undefined;
  const seen = new Set<string>();
  for (const k of reach.keys()) {
    const p = parse(k);
    for (const q of stepsFrom(g, p)) {
      const qk = cellKey(q);
      if (reach.has(qk) || seen.has(qk) || outAlong(f, q) <= outAlong(f, p)) continue;
      seen.add(qk);
      const out = outAlong(f, q);
      let why: string;
      const near = zones.map(z => ({ z, gap: boxGap(z, cellBox(q)) })).filter(x => x.gap < FROM_BUILDS).sort((a, b) => a.gap - b.gap)[0];
      if (out < -SCOUT_BEHIND || out > far || offLine(f, q) > CORRIDOR) why = 'past its corridor';
      else if (near) {
        why = `within ${FROM_BUILDS} of a build`;
        if (!build || near.gap < build.gap) build = { at: middle(near.z), gap: near.gap };
      } else if (unreadBy(g, q)) why = 'by unread ground';
      else if (lavaBy(g, q)) why = 'by lava or fire';
      else if (overDrop(g, q)) why = "at a drop's edge";
      else continue;
      counts.set(why, (counts.get(why) ?? 0) + 1);
    }
  }
  return [...counts].sort((a, b) => b[1] - a[1])
    .map(([why, n]) => `${n} ${why}${why.startsWith('within') && build ? ` (nether ${fmt(build.at)})` : ''}`).join(', ');
}
/** Unread ground (a cell the read has none for) in the box lavaBy looks over round a cell. */
const unreadBy = (g: Grid, p: Pos): boolean => {
  for (let dy = -LAVA_GAP - 1; dy <= 1; dy++) for (let dx = -LAVA_GAP; dx <= LAVA_GAP; dx++) for (let dz = -LAVA_GAP; dz <= LAVA_GAP; dz++) {
    if (blockAt(g, { x: p.x + dx, y: p.y + dy, z: p.z + dz }) === null) return true;
  }
  return false;
};

/**
 * Where a walk goes next on a leg, pure: of the cells a walk reaches (`reach`), the one furthest out along the bearing
 * (to the block), then the nearest its line, then the fewest steps. Undefined with none.
 */
export function furthest(f: ScoutFrame, reach: Map<string, { from: string | null; n: number }>): { at: Pos; out: number; n: number } | undefined {
  let best: { at: Pos; out: number; off: number; n: number } | undefined;
  for (const [k, r] of reach) {
    const at = parse(k);
    const out = outAlong(f, at), off = offLine(f, at);
    const a = Math.floor(out), b = best ? Math.floor(best.out) : -Infinity;
    if (!best || a > b || (a === b && (Math.round(off) < Math.round(best.off) || (Math.round(off) === Math.round(best.off) && r.n < best.n)))) best = { at, out, off, n: r.n };
  }
  return best && { at: best.at, out: best.out, n: best.n };
}

/** A leg's waypoints, pure: the first cell (its hut's), one every WAY_EVERY cells walked (more apart on a long way: WAYPOINTS at most), and the last. */
export function waypoints(cells: Pos[]): Pos[] {
  if (!cells.length) return [];
  const step = Math.max(WAY_EVERY, Math.ceil((cells.length - 1) / (WAYPOINTS - 1)));
  const out: Pos[] = [];
  for (let i = 0; i < cells.length - 1; i += step) out.push({ ...cells[i] });
  out.push({ ...cells[cells.length - 1] });
  return out;
}

/**
 * The lava lakes among lava cells read (`cells`, keys), pure: joined face to face, LAKE_MIN of them at the least (the
 * look's rule), each by its cell nearest the way (`way`), the nearest the way first. The cells come of every read of
 * a leg together: a lake two reads saw is one. With `past`, only a lake that reaches further from the portal than
 * the radius (the look's own read saw those nearer).
 */
export function lakesBy(cells: Set<string>, way: Pos[], past?: { portal: Box; radius: number }): { at: Pos; size: number; off: number }[] {
  const seen = new Set<string>();
  const out: { at: Pos; size: number; off: number }[] = [];
  const gap = (c: Pos) => Math.min(...way.map(w => dist3(c, w)));
  for (const k of cells) {
    if (seen.has(k)) continue;
    seen.add(k);
    const lake: Pos[] = [];
    for (const queue = [parse(k)]; queue.length;) {
      const c = queue.pop()!;
      lake.push(c);
      for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
        const q = { x: c.x + dx, y: c.y + dy, z: c.z + dz };
        const qk = cellKey(q);
        if (seen.has(qk) || !cells.has(qk)) continue;
        seen.add(qk);
        queue.push(q);
      }
    }
    if (lake.length < LAKE_MIN) continue;
    if (past && !lake.some(c => boxGap(past.portal, cellBox(c)) > past.radius)) continue;
    const near = way.length ? lake.reduce((a, c) => (gap(c) < gap(a) ? c : a)) : lake[0];
    out.push({ at: near, size: lake.length, off: way.length ? Math.round(gap(near)) : 0 });
  }
  return out.sort((a, b) => a.off - b.off || b.size - a.size);
}

// ------------------------------------------------------------------------------------------------ the tunnels

const DIR: Readonly<Record<Heading, readonly [number, number]>> = { n: [0, -1], e: [1, 0], s: [0, 1], w: [-1, 0] };
const passable = (b: string | null) => { const c = cellOf(b); return c === 'open' || c === 'plant'; };
const add = (p: Pos, dx: number, dy: number, dz: number): Pos => ({ x: p.x + dx, y: p.y + dy, z: p.z + dz });
const same = (a: Pos, b: Pos) => a.x === b.x && a.y === b.y && a.z === b.z;

/** A step of a scouting tunnel: its heading across the ground, and a block down (-1), level (0) or up (1). */
export interface ScoutStep { h: Heading; dy: -1 | 0 | 1 }

/** A step's token in a tunnel's way (nether.ts ScoutTunnel): `n` level, `N` down, `^n` up. */
export const stepToken = (s: ScoutStep): string => (s.dy < 0 ? s.h.toUpperCase() : s.dy > 0 ? `^${s.h}` : s.h);
/** The steps of a tunnel's way, pure. */
export const scoutSteps = (way: string): ScoutStep[] =>
  (way.match(SCOUT_STEP) ?? []).map(t => (t.startsWith('^') ? { h: t[1] as Heading, dy: 1 as const } : t === t.toUpperCase() ? { h: t.toLowerCase() as Heading, dy: -1 as const } : { h: t as Heading, dy: 0 as const }));

/**
 * A scouting tunnel's step from a standing cell, pure: the cells it digs (the top first: each then seen from the one
 * before it) and the cell it ends on. Level: the two ahead (as the debris tunnel's, nethertunnel.ts stepOf). Down: the
 * three ahead from the head down to the next floor's. Up: the head room over where it stands (the jump's), then the
 * two over the next cell (its floor kept).
 */
export function scoutStepOf(f: Pos, s: ScoutStep): { dig: Pos[]; to: Pos } {
  const a = add(f, DIR[s.h][0], 0, DIR[s.h][1]);
  if (s.dy < 0) return { dig: [add(a, 0, 1, 0), a, add(a, 0, -1, 0)], to: add(a, 0, -1, 0) };
  if (s.dy > 0) return { dig: [add(f, 0, 2, 0), add(a, 0, 2, 0), add(a, 0, 1, 0)], to: add(a, 0, 1, 0) };
  return { dig: [add(a, 0, 1, 0), a], to: a };
}

/** The standing cells of a scouting tunnel, pure: its start, then where each step of its way ends. */
export function scoutTunnelCells(t: Pick<ScoutTunnel, 'start' | 'way'>): Pos[] {
  const out = [{ ...t.start }];
  for (const s of scoutSteps(t.way)) out.push(scoutStepOf(out[out.length - 1], s).to);
  return out;
}
/** Where a scouting tunnel goes on from: its last standing cell. */
export const faceOf = (t: Pick<ScoutTunnel, 'start' | 'way'>): Pos => scoutTunnelCells(t).at(-1)!;

/** The open cells of scouting tunnels, pure: every standing cell, the head over it, and every cell a step dug. */
export function scoutTunnelOpen(list: readonly Pick<ScoutTunnel, 'start' | 'way'>[]): Set<string> {
  const out = new Set<string>();
  for (const t of list) {
    const cells = scoutTunnelCells(t);
    out.add(cellKey(cells[0])).add(cellKey(add(cells[0], 0, 1, 0)));
    scoutSteps(t.way).forEach((s, i) => { for (const c of scoutStepOf(cells[i], s).dig) out.add(cellKey(c)); out.add(cellKey(cells[i + 1])).add(cellKey(add(cells[i + 1], 0, 1, 0))); });
  }
  return out;
}

/**
 * The steps a tunnel's face tries, pure, in order: on along its bearing level (a diagonal bearing's two headings, the
 * one that keeps nearer its line first), then a block up or down along it (back toward the height it set out at first;
 * level with it, up first: the lava sea is below), then (a bearing along a heading) a step left or right across it, the
 * side nearer its line first, SCOUT_ACROSS in a row at most (`way`: the tunnel's so far). A turn across goes on along
 * the bearing at the next step; its own tunnel is never dug into again, so it cannot go back and forth.
 */
export function tunnelChoices(fr: ScoutFrame, f: Pos, startY: number, way = ''): ScoutStep[] {
  const heads = Object.keys(DIR) as Heading[];
  const dot = (h: Heading) => DIR[h][0] * fr.ux + DIR[h][1] * fr.uz;
  const offAfter = (h: Heading) => offLine(fr, { x: f.x + DIR[h][0], z: f.z + DIR[h][1] });
  const on = heads.filter(h => dot(h) > 0.5).sort((a, b) => offAfter(a) - offAfter(b) || dot(b) - dot(a));
  // (SCOUT_ACROSS turns across in a row at most: past that the face is shut by what is ahead, not gone round)
  let inRow = 0;
  for (const st of scoutSteps(way).reverse()) { if (Math.abs(dot(st.h)) >= 0.5) break; inRow++; }
  const across = inRow >= SCOUT_ACROSS ? [] : heads.filter(h => Math.abs(dot(h)) < 0.5).sort((a, b) => offAfter(a) - offAfter(b));
  const vert: (-1 | 1)[] = f.y > startY ? [-1, 1] : [1, -1];
  return [...on.map(h => ({ h, dy: 0 as const })), ...on.flatMap(h => vert.map(dy => ({ h, dy }))), ...across.map(h => ({ h, dy: 0 as const }))];
}

/** A step across its bearing (neither on along it nor back): a turn round something ahead. */
export const isAcross = (fr: ScoutFrame, h: Heading): boolean => Math.abs(DIR[h][0] * fr.ux + DIR[h][1] * fr.uz) < 0.5;
/** A fault no turn goes round: someone's build or a natural structure (its 16 reaches as far each way), the leg's bounds. */
const WIDE = /^(within \d+ of someone's build|\d+ out from its portal|past its corridor|off the heights)/;

/** Why a step lies outside where a leg's tunnel may go, pure, or null: past its corridor, behind its portal or past SCOUT_FAR, off its heights. */
export function stepBounds(fr: ScoutFrame, step: { dig: Pos[]; to: Pos }): string | null {
  const out = outAlong(fr, step.to);
  if (out > SCOUT_FAR) return `${SCOUT_FAR} out from its portal`;
  if (out < -SCOUT_BEHIND || [...step.dig, step.to].some(c => offLine(fr, c) > CORRIDOR)) return 'past its corridor';
  if (step.to.y < SCOUT_TUNNEL_Y.low || step.to.y > SCOUT_TUNNEL_Y.high) return `off the heights it tunnels at (y ${SCOUT_TUNNEL_Y.low}-${SCOUT_TUNNEL_Y.high})`;
  return null;
}

/**
 * Why a step of a leg's tunnel may not be dug, pure, or null: its bounds (stepBounds), an ancient debris in the way (the
 * debris tunnel's, with a diamond pickaxe: any other drops nothing and takes a minute), then the debris tunnel's rules
 * (nethertunnel.ts digFault, with its caves: a cave is the open ground it digs to reach): its hut's ground, FROM_BUILDS
 * from every zone and others' portals, through netherrack, basalt, blackstone, soul sand and soul soil only, no lava or fire within
 * LAVA_GAP, nothing that falls over it, a firm floor, at no drop's edge, PLACED_GAP from cobblestone not its own. `hut`:
 * a tunnel out of its hut (its mouth one of `walls.mouths`), whose step is the hut's rules' (hutFault) instead of its
 * hut's ground, its shell's cells its own cobblestone or the rock; `opening`: the tunnel's first step, the one that may cut its wall.
 */
export function scoutStepFault(g: Grid, fr: ScoutFrame, f: Pos, s: ScoutStep, v: TunnelView, hut?: { walls: HutWalls; opening: boolean }): string | null {
  const step = scoutStepOf(f, s);
  const out = stepBounds(fr, step);
  if (out) return out;
  const debris = step.dig.find(c => blockAt(g, c) === DEBRIS);
  if (debris) return `ancient debris ahead at nether ${fmt(debris)} (left for the debris tunnel)`;
  // (a tunnel out of its hut: the hut's own rules for its cells instead of keeping HUT_GAP off its portal)
  const cut = hut && hutFault(hut.walls, s, step, hut.opening);
  if (cut) return cut;
  const why = digFault(g, f, step, v, { caves: true, ...(hut ? { hut: { shell: hut.walls.shell } } : {}) });
  if (why) return why;
  // (nothing to dig: open ground, which the leg's walk judged by its own rules and would not go over; a tunnel is for
  // the rock alone)
  if (step.dig.every(c => passable(blockAt(g, c)))) return `open ground ahead at nether ${fmt(step.to)} (the walk's)`;
  return null;
}

/** The ground to read round a step: its cells and where it stands, four across and under, three over (the lava rule's 2 and a block; a drop's edge 3 under). */
export function scoutStepBox(f: Pos, s: ScoutStep): Box {
  const { dig, to } = scoutStepOf(f, s);
  const b = boxOf([f, add(f, 0, 1, 0), ...dig, to]);
  return { x1: b.x1 - 4, y1: Math.max(1, b.y1 - 4), z1: b.z1 - 4, x2: b.x2 + 4, y2: Math.min(126, b.y2 + 3), z2: b.z2 + 4 };
}

/**
 * Its hut as a scouting tunnel may set out from it, pure: the cells never dug (`keep`, each with its part's word: its
 * portal, the frame and its corners (the light among them), the room, the room's floor and the ground under the frame,
 * the door, the sill), the rest of its shell (`shell`: its walls and roof, the bot's cobblestone or the cliff's rock it is
 * dug into, cut by one 1x2 opening, the tunnel's first step out, level), and the mouths a tunnel sets out from (the
 * room's standing cells and the cell outside its door). Dec 4 (02:34Z): the walk from its hut reached only its room, its
 * door and the cell outside it, all within HUT_GAP of its portal, so no tunnel could begin ("no ground it reached off its
 * hut's"): every bearing had closed 0-2 out on Dec 3.
 */
export interface HutWalls { keep: Map<string, string>; shell: Set<string>; mouths: Pos[] }

export function hutWalls(hut: Hut): HutWalls {
  const keep = new Map<string, string>();
  const put = (cells: Pos[], part: string) => { for (const c of cells) if (!keep.has(cellKey(c))) keep.set(cellKey(c), part); };
  const standing = hut.room.filter(p => p.y === hut.spot.y);
  put(hut.inside, 'portal');
  put([...hut.frame, ...hut.corners], 'frame');
  put(hut.room, 'room');
  put([...hut.under, ...standing.map(p => add(p, 0, -1, 0))], 'floor');
  put(hut.door, 'door');
  put([hut.sill], 'sill');
  return { keep, shell: new Set(hut.shell.map(cellKey).filter(k => !keep.has(k))), mouths: [...standing, hut.outside] };
}

/**
 * Its hut round its portal as the ground shows it, pure (the setup lets its spot go once its portal stands): the spot
 * the setup kept (`spot`) where it is this portal's; else of the two sides of the portal's plane and the two columns its
 * door may stand in front of, the one whose portal is lit in its obsidian frame, whose room and door are open, and
 * whose wall beside the door is not (or is open only where its own tunnels are: `own`). Undefined where none or more than
 * one fits (a hut not as the setup builds them, or open both sides): its tunnels keep off its hut's ground then.
 */
export function hutFromGround(g: Grid, portal: PortalShape, spot?: SetupSpot, own: Set<string> = new Set()): Hut | undefined {
  if ((portal.width ?? 2) !== 2 || (portal.height ?? 3) !== 3 || (portal.axis !== 'x' && portal.axis !== 'z')) return undefined;
  const axis = portal.axis;
  if (spot && spot.x === portal.x && spot.y === portal.y && spot.z === portal.z && spot.axis === axis) return hutOf(spot);
  const open = (p: Pos) => passable(blockAt(g, p));
  const fits: Hut[] = [];
  for (const side of [1, -1] as const) for (const door of [0, 1] as const) {
    const hut = hutOf({ x: portal.x, y: portal.y, z: portal.z, axis, side, door });
    const wall = [0, 1].map(u => hutCell(hut.spot, 1 - door, 3, u));
    if (hut.inside.every(p => cellOf(blockAt(g, p)) === 'portal') && hut.frame.every(p => blockAt(g, p) === 'obsidian') && hut.room.every(open) && hut.door.every(open) &&
      !wall.some(p => open(p) && !own.has(cellKey(p)))) fits.push(hut);
  }
  return fits.length === 1 ? fits[0] : undefined;
}

/**
 * Its portal's own cells as its tunnels must keep them where no hut stands round it as the setup builds them, pure (the
 * hut blown open: live Dec 4, its own hut at nether (-78, 91, 260) gone but a few cobblestones on the frame's sides and
 * top, so hutFromGround found none and every leg kept off the ground by its portal: "no tunnel on: no ground it reached
 * off its hut's (its hut not as the setup builds them ...)"): the portal lit in its whole obsidian frame or nothing.
 * Kept: the portal, its frame and corners, the two cells under its foot, and the two cells in front of it and behind it
 * (where the game puts the bot as it comes through), two high. No wall to cut (an empty shell); its mouths every cell
 * by its portal (HUT_GAP + 1 round it, two up and down) a walk may reach.
 */
export function bareWalls(g: Grid, portal: PortalShape): HutWalls | undefined {
  if ((portal.width ?? 2) !== 2 || (portal.height ?? 3) !== 3 || (portal.axis !== 'x' && portal.axis !== 'z')) return undefined;
  const ax = portal.axis;
  const c = (i: number, d: number, u: number): Pos => (ax === 'x' ? { x: portal.x + i, y: portal.y + u, z: portal.z + d } : { x: portal.x + d, y: portal.y + u, z: portal.z + i });
  const inside: Pos[] = [], frame: Pos[] = [], corners: Pos[] = [], under: Pos[] = [], arrive: Pos[] = [];
  for (const u of [0, 1, 2]) for (const i of [0, 1]) inside.push(c(i, 0, u));
  for (const i of [0, 1]) { frame.push(c(i, 0, -1)); frame.push(c(i, 0, 3)); }
  for (const u of [0, 1, 2]) for (const i of [-1, 2]) frame.push(c(i, 0, u));
  for (const i of [-1, 2]) for (const u of [-1, 3]) corners.push(c(i, 0, u));
  for (const i of [-1, 0, 1, 2]) under.push(c(i, 0, -2));
  for (const d of [-1, 1]) for (const u of [0, 1]) for (const i of [0, 1]) arrive.push(c(i, d, u));
  if (!inside.every(p => cellOf(blockAt(g, p)) === 'portal') || !frame.every(p => blockAt(g, p) === 'obsidian')) return undefined;
  const keep = new Map<string, string>();
  const put = (cells: Pos[], part: string) => { for (const q of cells) if (!keep.has(cellKey(q))) keep.set(cellKey(q), part); };
  put(inside, 'portal');
  put([...frame, ...corners], 'frame');
  put(under, 'floor');
  put(arrive, 'arrival');
  const mouths: Pos[] = [];
  const r = HUT_GAP + 1;
  for (let i = -r - 1; i <= r + 2; i++) for (let d = -r - 1; d <= r + 1; d++) for (let u = -2; u <= 2; u++) {
    const q = c(i, d, u);
    if (!keep.has(cellKey(q))) mouths.push(q);
  }
  return { keep, shell: new Set(), mouths };
}

/**
 * Why a step of a tunnel out of its hut may not be dug for its hut's sake, pure, or null: a cell of what is never dug
 * (its portal, frame, room, floor, door or sill), or of its shell but by the tunnel's first step (`opening`), level: one
 * 1x2 opening, the way back into its hut through it.
 */
export function hutFault(walls: HutWalls, s: ScoutStep, step: { dig: Pos[]; to: Pos }, opening: boolean): string | null {
  const cells = [...step.dig, step.to];
  for (const c of cells) {
    const part = walls.keep.get(cellKey(c));
    if (part) return `its hut's ${part} at nether ${fmt(c)}`;
  }
  const wall = cells.find(c => walls.shell.has(cellKey(c)));
  if (wall && (!opening || s.dy !== 0)) return `its hut's wall at nether ${fmt(wall)} (one opening, level, by its first step)`;
  return null;
}

/**
 * Where a new tunnel of a leg sets out, pure: of the cells a walk reached (`reach`), those off its hut's ground (more
 * than HUT_GAP + 1 from its portal) and MOUTH_GAP from the mouth of a tunnel of the bearing shut by what lay ahead
 * (`shutMouths`: one dug beside it would only meet the same lava or build's 16, a tunnel a day), the furthest out along the bearing first (to the block), then the nearest its line,
 * the fewest steps; the first whose level step on along the bearing (tunnelChoices, no turn) passes scoutStepFault on
 * the ground read. Where none does and its hut is known (`hut`: hutWalls), out of its hut: of its mouths a walk reached
 * (its room's standing cells, the cell outside its door) in the same order, the first whose level step (on along the
 * bearing first, then across it: a wall of the hut may face the bearing or not) passes with the hut's rules, its first
 * step the opening through its wall (`hut` set). Undefined with none, and the most common fault.
 */
export function scoutMouth(g: Grid, fr: ScoutFrame, reach: Map<string, { from: string | null; n: number }>, v: TunnelView, shutMouths: Pos[] = [], hut?: HutWalls):
  { at: Pos; s: ScoutStep; hut?: true } | { why: string } {
  const byShut = (p: Pos) => shutMouths.some(m => Math.max(Math.abs(m.x - p.x), Math.abs(m.z - p.z)) <= MOUTH_GAP && Math.abs(m.y - p.y) <= MOUTH_GAP / 2);
  const order = (a: { p: Pos; n: number }, b: { p: Pos; n: number }) =>
    Math.floor(outAlong(fr, b.p)) - Math.floor(outAlong(fr, a.p)) || Math.round(offLine(fr, a.p)) - Math.round(offLine(fr, b.p)) || a.n - b.n;
  const cells = [...reach.entries()].map(([k, r]) => ({ p: parse(k), n: r.n }))
    .filter(c => boxGap(v.portal, cellBox(c.p)) > HUT_GAP + 1 && !byShut(c.p))
    .sort(order);
  const faults = new Map<string, number>();
  const count = (why: string) => { const kind = why.replace(/ at nether \(.*$/, ''); faults.set(kind, (faults.get(kind) ?? 0) + 1); };
  for (const c of cells.slice(0, 40)) {
    // (a tunnel sets out level along its bearing, into a face of rock: a turn up, down or across is for its face, round
    // something ahead; dug down into open ground the walk would not go over, it would only be a ditch by what shut it)
    for (const s of tunnelChoices(fr, c.p, c.p.y).filter(x => !isAcross(fr, x.h) && x.dy === 0)) {
      const why = scoutStepFault(g, fr, c.p, s, v);
      if (!why) return { at: c.p, s };
      count(why);
    }
  }
  // (out of its hut where nothing off its ground will do: through a wall of its room into the cliff it is dug into, or
  // aside from the cell outside its door; level, the opening the way back in)
  const reached = (hut?.mouths ?? []).filter(p => reach.has(cellKey(p)));
  const mouths = reached.filter(p => !byShut(p)).map(p => ({ p, n: reach.get(cellKey(p))!.n })).sort(order);
  for (const c of mouths) {
    for (const s of tunnelChoices(fr, c.p, c.p.y).filter(x => x.dy === 0)) {
      const why = scoutStepFault(g, fr, c.p, s, v, { walls: hut as HutWalls, opening: true });
      if (!why) return { at: c.p, s, hut: true };
      count(why);
    }
  }
  const top = [...faults].sort((a, b) => b[1] - a[1])[0];
  const tried = cells.length || mouths.length;
  return {
    why: tried ? `no step on into the rock from the ground it reached${mouths.length ? ' or through its hut\'s walls' : ''}${top ? ` (${top[1]} ${top[0]})` : ''}`
      : `no ground it reached off its hut's${reached.length ? ' (its hut by a tunnel of the bearing shut there)' : ''}`
  };
}

/** The scouting's tunnels as the memory has them, for its own portal (from another portal: none). A look only. */
export function scoutTunnelsFor(world: WorldMemory): ScoutTunnel[] {
  const n = peekNether(world);
  return n.portal && n.scoutTunnels && same(n.scoutTunnels.portal, n.portal) ? n.scoutTunnels.list : [];
}

/** A bearing's tunnel still going on (its face open: not shut), the one dug last. A look only. */
export function openFace(world: WorldMemory, bearing: Bearing): ScoutTunnel | undefined {
  return scoutTunnelsFor(world).filter(t => t.bearing === bearing && !t.shut).sort((a, b) => b.at - a.at)[0];
}

/** The scouting's tunnels for its own portal, written (from another portal: let go, and begun again). */
function scoutTunnelsOf(world: WorldMemory, own: Pos): ScoutTunnelMemory {
  const n = netherOf(world);
  if (!n.scoutTunnels || !same(n.scoutTunnels.portal, own)) n.scoutTunnels = { portal: { ...own }, list: [] };
  return n.scoutTunnels;
}

// ------------------------------------------------------------------------------------------------ the bearing

/** Which of the eight bearings a place lies along from a point, the nearest its way; none at the point itself. */
export function bearingOf(from: { x: number; z: number }, p: { x: number; z: number }): Bearing | undefined {
  const dx = p.x - from.x, dz = p.z - from.z;
  if (Math.hypot(dx, dz) < 1) return undefined;
  let best: { name: Bearing; dot: number } | undefined;
  for (const b of BEARINGS) {
    const dot = (dx * b.dx + dz * b.dz) / Math.hypot(b.dx, b.dz);
    if (!best || dot > best.dot) best = { name: b.name, dot };
  }
  return best?.name;
}

/**
 * The bearing the next leg goes along, pure (the eight in turn, the least known first): one never walked before one
 * walked; of those never walked, the one with the fewest sites known that way from its portal (the look's builds and
 * lava lakes; the hut's exit is none), then the compass order from the north; of those walked, one whose tunnel's face
 * is open first (where the leg goes on: SCOUT_FACE_AGAIN_MS after its leg, not a day), then the longest ago first, once
 * SCOUT_AGAIN_MS (a day) has gone since. With every one walked within that, a decline until the next is due.
 */
export function scoutBearing(world: WorldMemory, now: number): { bearing: Bearing; why: string } | { decline: Decline } {
  const n = peekNether(world);
  const legs = n.legs ?? [];
  const known = new Map<Bearing, number>();
  if (n.portal) {
    for (const site of n.sites) {
      if (site.kind === 'exit') continue;
      const b = bearingOf(n.portal, site);
      if (b) known.set(b, (known.get(b) ?? 0) + 1);
    }
  }
  const all = BEARINGS.map((b, i) => {
    const face = openFace(world, b.name);
    return { bearing: b.name as Bearing, i, leg: legs.find(l => l.bearing === b.name), known: known.get(b.name) ?? 0, face, again: face ? SCOUT_FACE_AGAIN_MS : SCOUT_AGAIN_MS };
  });
  // (a leg stamped after now: the clock went back; due rather than held for good)
  const due = all.filter(c => !c.leg || now - c.leg.at >= c.again || now < c.leg.at);
  if (!due.length) {
    const next = [...all].sort((a, b) => a.leg!.at + a.again - (b.leg!.at + b.again))[0];
    const until = next.leg!.at + next.again;
    return { decline: { cause: 'unneeded', text: `every bearing scouted in the last ${SCOUT_AGAIN_MS / HOUR} h${all.some(c => c.face) ? ' (its tunnels\' faces an hour after)' : ''} (the next, the ${next.bearing}, at ${clock(until)})`, until } };
  }
  due.sort((a, b) => (a.leg ? 1 : 0) - (b.leg ? 1 : 0) || (a.face ? 0 : 1) - (b.face ? 0 : 1) || (a.leg?.at ?? 0) - (b.leg?.at ?? 0) || a.known - b.known || a.i - b.i);
  const c = due[0];
  const face = c.face && faceOf(c.face);
  return {
    bearing: c.bearing,
    why: face && c.leg ? `its tunnel's face open at nether ${fmt(face)}, ${c.leg.reach} out`
      : c.leg ? `last scouted ${Math.max(1, Math.round((now - c.leg.at) / HOUR))} h ago, ${c.leg.reach} out` : `never scouted, ${c.known ? plural(c.known, 'site') : 'no site'} known that way`
  };
}

// ------------------------------------------------------------------------------------------------ the gate

/** The scouting is open from stage 2, its own portal standing and the two sides linked. */
export function scoutOpen(world: WorldMemory): boolean {
  const n = peekNether(world);
  return n.linked === true && !!n.portal && n.stage >= 2;
}

/**
 * Whether the scouting can set out now, pure: not held (a piglin turned on the bot by its portal today: the barter's
 * hold, the same piglins round the same hut), a bearing due (scoutBearing), not hurt past what the run heals at home,
 * and nothing of the Nether kit short that the chests lack (the setup's own list). The hour is the rung's.
 */
export function scoutReady(s: Snapshot, world: WorldMemory): Decline | null {
  const held = barterHold(world, s.now);
  if (held) return { cause: 'hold', text: `scouting held for the day: ${held.why}` };
  const b = scoutBearing(world, s.now);
  if ('decline' in b) return b.decline;
  if (s.health < SETUP_HEALTH) return no.health(s, 'the scouting', SETUP_HEALTH, 10);
  const short = setupShort(s, world);
  if (short.length) return { cause: 'kit', text: `scout: short of ${short.join(', ')} (carried or in the chests)` };
  return null;
}

// ------------------------------------------------------------------------------------------------ the trip

/**
 * The scouting trip (see the top of the file). From home with the Nether kit (or it does not set out: untried),
 * through the home portal into its own hut, one leg out on foot along the bearing due, what it passed kept, back along
 * the way it walked and through its own portal; `nether: scouted N to the <bearing>: ...` said once the leg is walked.
 * Gain: 1 for a leg walked (LEG_LEAST out). Out of the Nether halfway (a death), it stops at once: what the leg had
 * found by then is kept, and nothing more is sent.
 */
export async function scoutRun(ctx: GoalContext, budgetMs: number, now: () => number): Promise<WorkResult> {
  const began = now();
  const left = () => Math.min(budgetMs, SCOUT_MAX_MS) - (now() - began);
  const world = ctx.world;
  const home = homePortal(world);
  const own = peekNether(world).portal;
  if (!home) return { gain: 0, text: 'no home portal lit', untried: true };
  if (!own) return { gain: 0, text: 'no portal of its own down there to scout from', untried: true };
  const chosen = scoutBearing(world, began);
  if ('decline' in chosen) return { gain: 0, text: `no bearing to scout: ${chosen.decline.text}`, untried: true };
  const bearing = chosen.bearing;
  const toward = `to the ${bearing}`;
  const lacking = await fetchSetupKit(ctx);
  if (lacking) return { gain: 0, text: `not setting out: ${lacking}`, untried: true };
  if (left() < SCOUT_LEAST_MS) {
    return { gain: 0, text: `not setting out: the kit took ${Math.round((now() - began) / 1000)} s, too little of the scouting's ${SCOUT_MAX_MS / MINUTE} min is left`, untried: true };
  }
  const to = await toOwnPortal(ctx, home, own, now, 'scouting');
  if ('result' in to) return to.result;
  const { arrived, homeShape } = to;
  if (left() <= BACK_MS) return { gain: 0, text: `out of the scouting's ${SCOUT_MAX_MS / MINUTE} min on the way down: no leg walked ${toward}` };

  // ---- the ground by its portal and the first stretch out (the bridge's scan follows the protection sync: a
  // moment), then the zones down there, asked once the read is in (the bridge's scan reads loaded chunks only) and
  // again at every look: its scan follows the bot, 48 round it, and the leg keeps 16 from each. Every zone seen on the
  // trip is kept (one gone from a later scan is still someone's); the ground it may walk follows them
  await pause(SETUP_WAITS.loadMs);
  if (ctx.signal.aborted) throw new Error('aborted');
  const pb = boxOf(portalCells(arrived));
  const f = frameOf(pb, bearing);
  /** how far out the leg may go: SCOUT_FAR once the bearing has a tunnel of its own (the ground past it is reached by it) */
  let legReach = scoutTunnelsFor(world).some(t => t.bearing === bearing) ? SCOUT_FAR : SCOUT_REACH;
  const st0 = await ctx.status().catch(() => undefined);
  let me: Pos = st0?.position ?? to.me;
  let g = await readGround(ctx, aheadBox(f, -SCOUT_BEHIND, SEGMENT, floorOf(me).y));
  const seenZones = new Map<string, NetherZone>();
  let zones: Box[] = [];
  const ownWay = () => scoutTunnelOpen(scoutTunnelsFor(world));
  let may = scoutGround(g, f, zones, legReach, ownWay());
  /** a cell at no drop's edge within KNOCK_GAP (the walks' first choice, the only one while a ghast is watched), each judged once on the ground it was read on */
  let knocks = new Map<string, boolean>();
  const knockSafe = (p: Pos) => {
    const k = cellKey(p);
    let ok = knocks.get(k);
    if (ok === undefined) knocks.set(k, ok = !overDrop(g, p, KNOCK_GAP));
    return ok;
  };
  /** a ghast within GHAST_WATCH at the last look: the ground it walks and stands on keeps KNOCK_GAP from drops */
  let watched = false;
  const walkable = (p: Pos) => may(p) && (!watched || knockSafe(p));
  /** The bridge's zones down there added to those seen: false when it did not answer. */
  const askZones = async (): Promise<boolean> => {
    const r = await ctx.call<{ zones?: NetherZone[] }>('foreign.zones', { dimension: NETHER }).catch(() => undefined);
    if (!r) return false;
    let more = false;
    for (const z of r.zones ?? []) {
      const b = zoneBox(z);
      const k = `${b.x1},${b.y1},${b.z1},${b.x2},${b.y2},${b.z2}`;
      if (!seenZones.has(k)) { seenZones.set(k, z); more = true; }
    }
    if (more) { zones = [...seenZones.values()].map(zoneBox); may = scoutGround(g, f, zones, legReach, ownWay()); }
    return true;
  };
  /** the lava cells of every read on the leg (its lakes, counted once at its end: a lake two reads saw is one) */
  const lava = new Set<string>();
  const noteLava = (grid: Grid) => {
    for (let y = grid.y; y < grid.y + grid.height; y++) for (let z = grid.z; z < grid.z + grid.length; z++) for (let x = grid.x; x < grid.x + grid.width; x++) {
      if (blockAt(grid, { x, y, z }) === 'lava') lava.add(`${x},${y},${z}`);
    }
  };
  /** the ancient debris of every read on the leg with a face open to air and no lava by it (netherdebris.ts exposedDebrisIn) */
  const debris = new Map<string, Pos>();
  const noteDebris = (grid: Grid) => { for (const p of exposedDebrisIn(grid)) debris.set(cellKey(p), p); };
  noteLava(g);
  noteDebris(g);
  /**
   * its hut as its tunnels may set out from it (hutWalls), read off the first read's ground round its portal (the setup
   * lets its spot go once the portal stands): none where the ground does not show it, and its tunnels keep off its hut's ground
   */
  const hut = hutFromGround(g, arrived, peekNether(world).setupSpot, scoutTunnelOpen(scoutTunnelsFor(world)));
  const walls = hut ? hutWalls(hut) : bareWalls(g, arrived);
  const hutMouths = new Set((walls?.mouths ?? []).map(cellKey));
  // (no word of the builds down there: no rule of 16 from them to walk by. Back through its portal, from where it
  // stands by it)
  if (!(await askZones())) {
    const b = await backThroughOwn(ctx, arrived, homeShape, now);
    return { gain: 0, text: `no leg walked: the bridge did not say where the builds down there are; ${b.text}`, mark: 'same', ...(b.cameBack ? { cameBack: true as const } : {}) };
  }
  const start = footing(g, me);
  if (!start) return { gain: 0, text: `no ground to stand on by its portal at nether ${fmt(arrived)}: no leg walked ${toward}` };

  // ---- the looks: where it stands, what is round it, what would send it back, the biome it is in
  let health = st0?.health ?? 20;
  let ents: Seen[] = [];
  let stop: string | undefined;
  let angry: string | undefined;
  /** sent back by a danger (not by the ground): the bearing is not found closed */
  let danger = false;
  let gone = false;
  /** the biomes walked into, each where it was first (its cell, how far out) */
  const biomes = new Map<string, { at: Pos; out: number }>();
  /** A look round: false when something sends it back (`stop` says what) or it is out of the Nether (`gone`). */
  const watch = async (): Promise<boolean> => {
    if (ctx.signal.aborted) throw new Error('aborted');
    const st = await ctx.status().catch(() => undefined);
    if ((st?.dimension ?? NETHER) !== NETHER) { gone = true; return false; }
    me = st?.position ?? me;
    await askZones();
    ents = (await ctx.call<{ entities?: Seen[] }>('world.entities', { maxDistance: 64 }).catch(() => ({ entities: [] as Seen[] }))).entities ?? [];
    const was = health;
    health = st?.health ?? health;
    watched = ghastWatched(ents);
    const biome = st?.biome?.replace(/^minecraft:/, '');
    if (biome && Object.hasOwn(SCOUT_BIOMES, biome) && !biomes.has(biome)) { const at = floorOf(me); biomes.set(biome, { at, out: Math.max(0, Math.round(outAlong(f, at))) }); }
    const d = barterDanger(ents, health, was, { g, me });
    if (d) { stop = d.why; danger = true; if (d.angry) angry = d.why; return false; }
    if (st?.onFire) { stop = 'on fire'; danger = true; return false; }
    return true;
  };

  // ---- the leg: walks planned over the ground read ahead, each to the cell furthest out a walk reaches, a look between
  // every STEP steps; the time it turns back at is half of what is left as it sets foot out
  const walked: Pos[] = [start];
  let far = outAlong(f, start);
  let end: string | undefined;
  let timeUp = false;
  const turnAt = now() + left() / 2;
  const out = () => Math.max(0, Math.round(far));
  /**
   * A walk out along a path, a leg of STEP steps at a time: before each leg after the first, the time (past the turn:
   * `back`), a look (what sends it back: `back`), and the rest of the way still on ground it may walk (a zone come in
   * since it set out, or a ghast come within GHAST_WATCH with a drop's edge on the way: `back` with nothing set, and the
   * walk is planned again). The cells of every leg it arrived at are the way it walked.
   */
  const walkOut = async (path: Pos[]): Promise<'ok' | 'stuck' | 'gone' | 'back'> => {
    const was = zones, calm = !watched;
    for (let i = 0; i < path.length - 1;) {
      const j = Math.min(i + STEP, path.length - 1);
      if (i > 0) {
        if (now() >= turnAt) { timeUp = true; return 'back'; }
        if (!(await watch())) return 'back';
        if ((zones !== was || (calm && watched)) && !path.slice(i + 1).every(walkable)) return 'back';
      }
      const r = await walkAlong(ctx, path.slice(i, j + 1), STEP);
      if (r !== 'ok') return r;
      for (const c of path.slice(i + 1, j + 1)) { walked.push(c); far = Math.max(far, outAlong(f, c)); }
      i = j;
    }
    return 'ok';
  };
  /** The ground read again from where it stands, SEG_BACK behind it to SEGMENT ahead along the bearing. */
  const readAhead = async () => {
    const at = footing(g, me) ?? floorOf(me);
    const t = outAlong(f, at);
    g = await readGround(ctx, aheadBox(f, Math.max(-SCOUT_BEHIND, t - SEG_BACK), Math.min(legReach, t + SEGMENT), at.y));
    if (ctx.signal.aborted) throw new Error('aborted');
    may = scoutGround(g, f, zones, legReach, ownWay());
    knocks = new Map();
    noteLava(g);
    noteDebris(g);
  };
  // ---- the tunnel (Dec 3: every leg closed 0-2 out on the ground by its hut, lava and fire on its terraces, the
  // community's portal's 16 to the east, so no fortress was ever found): where the walk closes, a 1x2 tunnel dug on
  // along the bearing by the debris tunnel's rules, each step on a fresh read; kept, so the next leg walks it to its face
  // and digs on. Its own cobblestone plugs, and the zones and others' portals (16 from every cell it digs)
  const sm = () => scoutTunnelsOf(world, own);
  // others' portals down there kept as builds too (the community's by its hut: a bare portal the bridge's scan may
  // make no zone of), as the debris tunnel keeps them
  const theirs = (peekNether(world).seen?.[NETHER] ?? []).filter(p => !portalCells(p).some(c => Math.abs(c.x - own.x) <= 1 && Math.abs(c.y - own.y) <= 1 && Math.abs(c.z - own.z) <= 1))
    .map(p => grow(boxOf(portalCells(p)), 1));
  const placedOf = (grid: Grid) => {
    const mine = new Set([...(peekNether(world).scoutTunnels?.plugs ?? []), ...(peekNether(world).tunnels?.plugs ?? [])].map(cellKey));
    return placedIn(grid).filter(p => !mine.has(cellKey(p)) && boxGap(pb, cellBox(p)) > HUT_GAP + 2);
  };
  const viewOf = (grid: Grid): TunnelView => ({
    portal: pb, zones: [...zones, ...theirs], placed: placedOf(grid), own: new Set([...scoutTunnelOpen(scoutTunnelsFor(world)), ...tunnelOpen(tunnelsFor(world))])
  });
  let dugSteps = 0, plugged = 0;
  /** where its tunnelling on this leg set out from (the face gone on from, or a new tunnel's mouth; `dugWall`: the opening of one out of its hut), and the tunnel */
  let dugFrom: Pos | undefined;
  let dugWall: Pos | undefined;
  let dugIn: ScoutTunnel | undefined;
  /** a tunnel of this leg broke out into open ground (its way on the ground's from there) */
  let brokeOut = false;
  // (how far out the leg had come when the tunnel that broke out last was begun: a new tunnel only once the walk from
  // its ground has gone 2 further. Live Dec 4 17:50Z five tunnels in a trip each broke out 1 out by its portal onto
  // ground the next walk closed on again by the same lava, 19 blocks dug round its portal for nothing)
  let brokeFrom: number | undefined;
  /** what the tunnelling said of itself where it dug nothing: kept out of the leg's end (the walk's closing is that) */
  let tunnelNote: string | undefined;
  const plugOf = (items: InventoryItem[]) => items.find(i => i.slot >= 0 && i.slot < 36 && (PLUG as readonly string[]).includes(i.name))?.name;
  const inventory = async () => (await ctx.call<{ items?: InventoryItem[] }>('inventory').catch(() => ({ items: [] as InventoryItem[] }))).items ?? [];
  /** a tunnel whose face is no obstacle's: it broke out into open ground, or the walk went on past it (let go first) */
  const letGo = (x: ScoutTunnel) => !!x.shut && /^(broke out|its face left behind)/.test(x.shut);
  const shut = (t: ScoutTunnel, why: string) => {
    t.shut = why.slice(0, 200);
    ctx.progress(`scout: its tunnel ${toward} shut at nether ${fmt(faceOf(t))}: ${why}`);
  };
  /**
   * Dig on from where the walk closed (`plain`: the cells it reaches over the ground it may walk): the face of its
   * bearing's tunnel the walk reaches (walked to first), or a new tunnel's mouth (scoutMouth: the furthest out it reached,
   * off its hut's ground, else out of its hut through its wall), step after step, each the first of tunnelChoices that passes on a fresh read of the ground round
   * it, until the step it dug opens onto open ground a walk goes on over (`out`: the walk goes on) or the leg ends there
   * (`end`: `end`, `stop`, `timeUp` or `gone` say why). Lava the dig bares is plugged with cobblestone and that face given
   * up (the next choice tried); a step no choice passes for shuts the tunnel for good, but ground not loaded or a dig that
   * did not go (no verdict on the rock: the next trip tries again, and a second failure at that face shuts it).
   */
  const tunnelOn = async (plain: Map<string, { from: string | null; n: number }>, closed: string): Promise<'out' | 'end'> => {
    const mineAll = scoutTunnelsFor(world).filter(x => x.bearing === bearing);
    // (a face the walk reaches, as far out as the furthest cell it reaches: the way on. One the walk got past by other
    // ground is left behind for good)
    const furthestOut = furthest(f, plain)?.out ?? -Infinity;
    const reached = mineAll.filter(x => !x.shut).map(x => ({ x, face: faceOf(x) })).filter(o => plain.has(cellKey(o.face)));
    for (const o of reached) if (outAlong(f, o.face) < furthestOut - 2) shut(o.x, `its face left behind: the leg's walk went on past it to ${Math.round(furthestOut)} out`);
    const faces = reached.filter(o => !o.x.shut).sort((a, b) => plain.get(cellKey(a.face))!.n - plain.get(cellKey(b.face))!.n);
    let t: ScoutTunnel | undefined = faces[0]?.x;
    let at: Pos;
    for (const o of reached) delete o.x.missed;
    if (t) at = faces[0].face;
    else {
      // (a face of its own still open that the walk did not come to: no second tunnel beside it (live Dec 4 12:59Z one
      // was begun from the same mouth); the next trip tries the face again. But SCOUT_FACE_MISSES trips in a row short of
      // it let it go, and a tunnel may set out from where the walk closed: live Dec 4 21:20Z and 22:31Z the west's walk
      // closed 31 out, 3 short of its face (nether (-112, 90, 248), in a soul sand valley), and every trip an hour apart
      // went there, said "not reached: no second tunnel begun" and came back, the bearing shut for good)
      const notReached = mineAll.find(x => !x.shut);
      if (notReached) {
        notReached.missed = (notReached.missed ?? 0) + 1;
        if (notReached.missed < SCOUT_FACE_MISSES) {
          end = closed;
          tunnelNote = `its tunnel's face ${toward} at nether ${fmt(faceOf(notReached))} not reached: no second tunnel begun`;
          return 'end';
        }
        delete notReached.missed;
        shut(notReached, `its face left behind: not reached on ${SCOUT_FACE_MISSES} trips in a row (${closed})`);
      }
      // (SCOUT_TUNNELS_EACH a bearing, open or shut by what lay ahead: past that the bearing digs no more, so a way shut
      // by lava or someone's build's 16 costs a few tunnels, not one a day; those that broke out or were left behind are
      // let go first)
      const kept = mineAll.filter(x => !letGo(x));
      if (kept.length >= SCOUT_TUNNELS_EACH) {
        end = closed;
        const last = [...kept].sort((a, b) => b.at - a.at)[0];
        tunnelNote = kept.every(x => x.shut) ? `its ${SCOUT_TUNNELS_EACH} tunnels ${toward} shut (the last: ${last.shut})` : `none of its tunnels' faces ${toward} reached`;
        return 'end';
      }
      if (brokeFrom !== undefined && furthestOut < brokeFrom + 2) {
        end = closed;
        tunnelNote = `its tunnel ${toward} broke out onto ground that led no further (${Math.max(0, Math.round(furthestOut))} out): no more tunnels this trip`;
        return 'end';
      }
      // (no tunnel begun on open ground with a ghast watched: its time at the face is a fireball's mark)
      if (watched) { stop = `${ghastAbout(ents)}: no tunnel begun, ${out()} out`; danger = true; return 'end'; }
      const m = scoutMouth(g, f, plain, viewOf(g), kept.filter(x => x.shut).map(x => x.start), walls);
      // (its hut not read off the ground: said, the way out of it the hut's shape's to find)
      if ('why' in m) { end = closed; tunnelNote = `no tunnel on: ${m.why}${!walls && /^no ground/.test(m.why) ? ' (its hut not as the setup builds them on the ground by its portal)' : ''}`; return 'end'; }
      at = m.at;
    }
    if (!plugOf(await inventory())) { end = closed; tunnelNote = 'no tunnel on: no cobblestone carried to plug lava with'; return 'end'; }
    // (to the face, or the mouth: over the ground it reaches, the cells of the way it walked)
    const here0 = footing(g, me);
    if (!here0 || !same(here0, at)) {
      const w = await walkOut(pathOf(plain, at));
      if (w === 'gone') { gone = true; return 'end'; }
      // (a zone come in or a ghast about with an edge on the way, nothing said: the walk is planned again)
      if (w === 'back') return stop || gone || timeUp ? 'end' : 'out';
      if (w === 'stuck') { end = `stuck on the way to its tunnel ${toward} at nether ${fmt(at)}`; return 'end'; }
    }
    me = { x: at.x + 0.5, y: at.y, z: at.z + 0.5 };
    const first = !dugFrom;
    dugFrom ??= { ...at };
    // (a tunnel out of its hut: its mouth a cell of its room or the one outside its door, its first step the opening
    // through its wall, said once it is chosen; its later steps by the hut's rules too, never through its wall again)
    const outOfHut = !!walls && hutMouths.has(cellKey(t ? t.start : at));
    if (t || !outOfHut) ctx.progress(t ? `scout: on along its tunnel ${toward} from its face at nether ${fmt(at)}, ${Math.round(outAlong(f, at))} out` : `scout: ${closed}; a tunnel on ${toward} from nether ${fmt(at)}`);
    let fc = at;
    const startY = t?.start.y ?? at.y;
    const gaveUp = new Set((t?.gaveUp ?? []).map(cellKey));
    for (;;) {
      if (dugSteps >= SCOUT_DIG_TRIP) { end = `the trip's ${SCOUT_DIG_TRIP} blocks of tunnel dug, ${out()} out`; return 'end'; }
      if (now() >= turnAt) { timeUp = true; return 'end'; }
      if (!(await watch())) return 'end';
      if (!plugOf(await inventory())) { end = `no cobblestone left to plug lava with, its tunnel's face at nether ${fmt(fc)}`; return 'end'; }
      let chosen: { s: ScoutStep; step: { dig: Pos[]; to: Pos } } | undefined;
      let firstWhy: string | undefined;
      let unread = false;
      // (out of its hut: the first step the opening through its wall, level)
      const opening = outOfHut && !t?.way;
      const hutRule = outOfHut ? { walls: walls!, opening } : undefined;
      for (const s of tunnelChoices(f, fc, startY, t?.way ?? '').filter(x => !opening || x.dy === 0)) {
        const step = scoutStepOf(fc, s);
        if (gaveUp.has(cellKey(step.to))) continue;
        // (no turn across round someone's build's 16 or the leg's bounds: they reach as far that way)
        if (isAcross(f, s.h) && firstWhy && WIDE.test(firstWhy)) break;
        const bound = stepBounds(f, step);
        if (bound) { firstWhy ??= bound; continue; }
        g = await readGround(ctx, scoutStepBox(fc, s));
        if (ctx.signal.aborted) throw new Error('aborted');
        const why = scoutStepFault(g, f, fc, s, viewOf(g), hutRule);
        if (!why) { chosen = { s, step }; break; }
        firstWhy ??= why;
        if (/not loaded/.test(why)) unread = true;
      }
      if (!chosen) {
        // (ground not loaded: no verdict, the next trip tries again from there)
        if (unread) { end = `the ground by its tunnel's face at nether ${fmt(fc)} not loaded, ${out()} out`; return 'end'; }
        const why = firstWhy ?? 'nothing ahead it may dig';
        if (t) shut(t, why);
        end = t ? `its tunnel ${toward} shut ${out()} out: ${why}` : closed;
        if (!t) tunnelNote = `no tunnel on: ${why}`;
        return 'end';
      }
      const { s, step } = chosen;
      if (!t) {
        // a new tunnel kept before its first dig (the cells it opens are its own from then on); the oldest of the
        // bearing's that broke out or was left behind let go where it has SCOUT_TUNNELS_EACH
        const mem = sm();
        const ofIt = mem.list.filter(x => x.bearing === bearing);
        if (ofIt.length >= SCOUT_TUNNELS_EACH) {
          const old = ofIt.filter(letGo).sort((a, b) => a.at - b.at)[0];
          mem.list = mem.list.filter(x => x !== old);
        }
        t = { bearing, start: { ...fc }, way: '', at: now() };
        mem.list.push(t);
        legReach = SCOUT_FAR;
        if (outOfHut) {
          // (no hut as the setup builds them round its portal, blown open: the bare portal's rules, no wall cut. Live
          // Dec 4 09:01Z this read `hut!.outside` and threw on the first tunnel from by the bare portal)
          const room = !!hut && !same(fc, hut.outside);
          if (first && room) dugWall = { ...step.to };
          const from = !hut ? `from by its portal at nether ${fmt(fc)}` : room ? `from its hut's wall at nether ${fmt(step.to)}` : `from outside its hut's door at nether ${fmt(fc)}`;
          ctx.progress(`scout: ${closed}; a tunnel on ${toward} ${from}`);
        }
      }
      const tt = t;
      dugIn = tt;
      // the dig, the top first; a block that would not go is no verdict on the rock (the next trip goes on there), but
      // the second time at the same face shuts it
      for (const c of step.dig) {
        if (passable(blockAt(g, c))) continue;
        const r = await ctx.call<{ dug?: boolean; reason?: string }>('dig.here', { ...c, timeoutMs: 10_000 }, 20_000).catch((e: Error) => ({ dug: false, reason: e.message }));
        if (ctx.signal.aborted) throw new Error('aborted');
        if (!(await inNether(ctx))) { gone = true; return 'end'; }
        if (r?.dug || r?.reason === 'air') { setOpen(g, c); continue; }
        const why = `could not dig the ${blockAt(g, c) ?? 'block'} at nether ${fmt(c)}: ${(r?.reason ?? 'no answer').slice(0, 100)}`;
        if (tt.failed && same(tt.failed, fc)) { delete tt.failed; shut(tt, `${why} (the second time there)`); end = `its tunnel ${toward} shut ${out()} out: ${why}`; return 'end'; }
        tt.failed = { ...fc };
        end = `${why}; its tunnel ${toward} is gone on with next trip`;
        return 'end';
      }
      // read again: lava that shows by the open cells round where it stands is plugged, and that face given up (the
      // next choice tried from where it stands); lava come within 2 of the step gives it up too
      g = await readGround(ctx, scoutStepBox(fc, s));
      if (ctx.signal.aborted) throw new Error('aborted');
      const openNow = new Set([...scoutTunnelOpen([tt]), ...step.dig.map(cellKey)]);
      const lava: Pos[] = [];
      for (const k of openNow) {
        const c = parse(k);
        if (Math.max(Math.abs(c.x - fc.x), Math.abs(c.y - fc.y - 1), Math.abs(c.z - fc.z)) > 2) continue;
        for (const [dx, dy, dz] of [[0, 1, 0], [0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]]) {
          const q = add(c, dx, dy, dz);
          if (cellOf(blockAt(g, q)) === 'hot' && !lava.some(l => same(l, q))) lava.push(q);
        }
      }
      const giveUp = (why: string) => {
        gaveUp.add(cellKey(step.to));
        tt.gaveUp = [...(tt.gaveUp ?? []), { ...step.to }].slice(-SCOUT_GAVE_UP);
        ctx.progress(`scout: ${why}: that face given up, its tunnel ${toward} turns`);
      };
      if (lava.length) {
        let done = 0;
        for (const q of lava) {
          const item = plugOf(await inventory());
          if (!item) break;
          const r = await ctx.act('place-block', { ...q, item }).catch((e: Error) => ({ text: e.message }));
          if (ctx.signal.aborted) throw new Error('aborted');
          if (/^Placed /.test(r.text)) { done += 1; plugged += 1; const mem = sm(); mem.plugs = [...(mem.plugs ?? []), { ...q }].slice(-PLUGS_KEPT); }
        }
        if (done < lava.length) {
          shut(tt, `lava showed at nether ${fmt(lava[0])}`);
          stop = `lava by its tunnel at nether ${fmt(lava[0])} it could not plug (${done} of ${lava.length})`;
          danger = true;
          return 'end';
        }
        giveUp(`lava showed by its tunnel at nether ${fmt(lava[0])}: plugged with cobblestone`);
        continue;
      }
      const hot = lavaAhead(g, step.dig, step.to);
      // (the ground round it not loaded on the read again: no verdict on the face, the next trip goes on there)
      if (hot && /not loaded/.test(hot)) { end = `the ground by its tunnel's face at nether ${fmt(fc)} not loaded, ${out()} out`; return 'end'; }
      if (hot) { giveUp(hot); continue; }
      // the step
      let w = await walkAlong(ctx, [fc, step.to], 1);
      if (w === 'gone') { gone = true; return 'end'; }
      // (Baritone's careful walk will not always take one step into a cell just dug in its own 1x2 tunnel: live Dec 4
      // 11:56Z and 13:01Z "could not step to nether (...)" at the face, twice. The tunnel is its own and judged: steered
      // straight into the cell's middle (a hop for a step up, crouched for a level or up step so no edge is gone over),
      // and the cell it stands in read back)
      if (w === 'stuck') {
        await ctx.call('steer', { x: step.to.x + 0.5, y: step.to.y, z: step.to.z + 0.5, within: 0.3, sneak: s.dy >= 0 && s.dy !== 1, timeoutMs: 4000 }, 8000).catch(() => undefined);
        if (ctx.signal.aborted) throw new Error('aborted');
        const st = await ctx.status().catch(() => undefined);
        const now3 = st?.position ? feetCell(st.position) : undefined;
        if (!(await inNether(ctx))) { gone = true; return 'end'; }
        if (now3 && same(now3, step.to)) w = 'ok';
      }
      if (w !== 'ok') {
        const why = `could not step to nether ${fmt(step.to)}`;
        if (tt.failed && same(tt.failed, fc)) { delete tt.failed; shut(tt, `${why} (the second time there)`); end = `its tunnel ${toward} shut ${out()} out: ${why}`; return 'end'; }
        tt.failed = { ...fc };
        end = `${why}; its tunnel ${toward} is gone on with next trip`;
        return 'end';
      }
      delete tt.failed;
      tt.way += stepToken(s);
      tt.at = now();
      fc = step.to;
      me = { x: fc.x + 0.5, y: fc.y, z: fc.z + 0.5 };
      walked.push({ ...fc });
      far = Math.max(far, outAlong(f, fc));
      dugSteps += 1;
      if ((tt.way.match(SCOUT_STEP) ?? []).length >= SCOUT_TUNNEL_STEPS) { shut(tt, `its ${SCOUT_TUNNEL_STEPS} steps dug`); end = `its tunnel ${toward} shut ${out()} out: its ${SCOUT_TUNNEL_STEPS} steps dug`; return 'end'; }
      if (far >= SCOUT_FAR - 1) { end = `the leg's ${SCOUT_FAR} reached by its tunnel`; return 'end'; }
      // broke out: open ground a walk from the cell it stands on reaches 2 further out (a cave, a slope, the far side of a
      // ridge): the walk goes on over it by the leg's rules
      const reach = walkFrom(g, [fc], scoutGround(g, f, [...zones, ...theirs], legReach));
      const on = furthest(f, reach);
      if (on && on.out >= outAlong(f, fc) + 2) {
        // (that tunnel goes no further: the leg's way on is the ground; where that closes, a new tunnel sets out)
        tt.shut = `broke out into open ground at nether ${fmt(fc)}`;
        brokeOut = true;
        brokeFrom = Math.max(brokeFrom ?? -Infinity, furthestOut);
        ctx.progress(`scout: its tunnel ${toward} broke out into open ground at nether ${fmt(fc)}, ${out()} out`);
        return 'out';
      }
    }
  };

  ctx.progress(`scout: a leg ${toward} from its portal at nether ${fmt(arrived)}: ${chosen.why}`);
  let stuck = 0, walks = 0;
  // (walks planned at most: SCOUT_ROUNDS to 96, more on a leg that may go to SCOUT_FAR; the rounds besides bound the
  // tunnel's breaking out into ground that leads no further)
  for (let round = 0; !end && !stop && !gone && !timeUp; round++) {
    if (walks >= Math.ceil(SCOUT_ROUNDS * legReach / SCOUT_REACH) || round >= 2 * SCOUT_ROUNDS + SCOUT_DIG_TRIP) { end = `${walks} walks planned, ${out()} out`; break; }
    if (now() >= turnAt) { timeUp = true; break; }
    if (!(await watch())) break;
    if (round > 0) await readAhead();
    const here = footing(g, me);
    if (!here) { end = `no ground under it ${out()} out`; break; }
    const from = outAlong(f, here);
    const outHere = Math.max(out(), Math.round(from));
    // the walk to the cell furthest out over ground 2 from every drop's edge: the way back is these cells again,
    // walked blind (live, ghasts were within 30 of the hut on four trips of five). Where that goes on no further and
    // only the plain ground does (a ledge the way on), over the plain ground; but not with a ghast watched: back as from
    // a danger then, the bearing left as it was (the ghast closed the way, not the ground)
    let reach = walkFrom(g, [here], c => may(c) && knockSafe(c));
    let next = furthest(f, reach);
    if (!next || next.out < from + 2) {
      const plain = walkFrom(g, [here], may);
      const on = furthest(f, plain);
      // (no cell a walk reaches 2 further out than where it stands: the ground goes on no further that way. A tunnel
      // dug on from there, where the rules let it)
      if (!on || on.out < from + 2) {
        const why = closedWhy(g, f, zones, plain, legReach);
        const closed = `the way on closed ${outHere} out${why ? ` (the steps on refused: ${why})` : ''}`;
        if ((await tunnelOn(plain, closed)) === 'out') continue;
        break;
      }
      if (watched) { stop = `${ghastAbout(ents)}: the way on only by a drop's edge, ${outHere} out`; danger = true; break; }
      reach = plain;
      next = on;
    }
    walks += 1;
    const w = await walkOut(pathOf(reach, next.at));
    if (w === 'gone') { gone = true; break; }
    if (w === 'stuck' && ++stuck >= STUCK_MOST) { end = `stuck ${out()} out`; break; }
    if (far >= legReach - 1) end = `the leg's ${legReach} walked`;
  }
  if (timeUp && !end && !stop) end = `turned back at half its time, ${out()} out`;
  // (a tunnel dug on and still open is the trip's work too: the next leg walks it and goes on from its face; one shut
  // on the way before LEG_LEAST is a closed leg as the walk's would be)
  const worked = far >= LEG_LEAST || (dugSteps > 0 && (brokeOut || (!!dugIn && !dugIn.shut)));

  // ---- what it passed: the zones within the bridge's scan of the way, the lava lakes of its reads, the biomes it
  // walked into (the builds and the lakes past the look's own 24 round its portal: the community's room by it, the
  // pool behind it, are the look's); kept with the leg, unless a danger sent it back before it got anywhere (the
  // bearing is tried again as it was)
  const way = waypoints(walked);
  const passed = [...seenZones.values()].filter(z => walked.some(c => boxGap(zoneBox(z), cellBox(c)) <= PASSED));
  const offWay = (b: Box) => Math.min(...walked.map(c => boxGap(b, cellBox(c))));
  const natural = passed.filter(z => !!z.natural).sort((a, b) => offWay(zoneBox(a)) - offWay(zoneBox(b)));
  const builds = passed.filter(z => !z.natural && boxGap(pb, zoneBox(z)) > LOOK_RADIUS).sort((a, b) => offWay(zoneBox(a)) - offWay(zoneBox(b)));
  const lakes = lakesBy(lava, way, { portal: pb, radius: LOOK_RADIUS });
  // (the debris a trip may go out to by this leg's way: within 24 of a waypoint and no more than 4 under its floor,
  // past the 24 round its portal (the debris trip reads that itself every time), 16 from every zone seen; the nearest
  // the way first)
  const byWay = (p: Pos) => way.some(w => boxGap(cellBox(w), cellBox(p)) <= DEBRIS_RADIUS && p.y >= w.y - 1 - DEBRIS_DEPTH);
  const bare = [...debris.values()]
    .filter(p => boxGap(pb, cellBox(p)) > DEBRIS_RADIUS && byWay(p) && !zones.some(z => boxGap(z, cellBox(p)) < FROM_BUILDS))
    .sort((a, b) => Math.min(...way.map(w => dist3(w, a))) - Math.min(...way.map(w => dist3(w, b))))
    .slice(0, DEBRIS_KEPT);
  const sites: NetherSite[] = [
    ...natural.map(z => ({ kind: z.natural!, ...middle(zoneBox(z)), leg: bearing })),
    ...builds.slice(0, BUILDS_KEPT).map(z => ({ kind: 'build', ...middle(zoneBox(z)), leg: bearing })),
    ...lakes.slice(0, LAKES_KEPT).map(l => ({ kind: 'lava', ...l.at, leg: bearing })),
    ...bare.map(p => ({ kind: DEBRIS, ...p, leg: bearing })),
    ...[...biomes].map(([kind, b]) => ({ kind, ...b.at, leg: bearing }))
  ];
  const found = [
    ...natural.map(z => `a ${z.natural} at nether ${fmt(middle(zoneBox(z)))} (natural)`),
    builds.length ? `${plural(builds.length, 'build of others', 'builds of others')} (the nearest at nether ${fmt(middle(zoneBox(builds[0])))})` : '',
    lakes.length ? plural(lakes.length, 'lava lake') : '',
    bare.length ? `${bare.length} ancient debris with a face open (the nearest at nether ${fmt(bare[0])})` : '',
    ...[...biomes].map(([kind, b]) => `a ${SCOUT_BIOMES[kind]} from ${b.out} out`)
  ].filter(Boolean).join(', ') || 'nothing of note';
  const why = end ?? stop ?? 'done';
  // (turned back at half its time before LEG_LEAST: what it found of the bearing is nothing, as a danger's)
  const cut = danger || timeUp;
  if (worked || (!cut && !gone)) {
    const n = netherOf(world);
    const leg: ScoutLeg = { bearing, at: now(), reach: out(), end: why.slice(0, 120), way };
    n.legs = [leg, ...(n.legs ?? []).filter(l => l.bearing !== bearing)].slice(0, BEARINGS.length);
    if (sites.length) noteSites(world, sites, leg.at);
  }
  const dugWords = dugSteps && dugFrom ? `, ${plural(dugSteps, 'block')} of tunnel dug on from ${dugWall ? `its hut's wall at nether ${fmt(dugWall)}` : `nether ${fmt(dugFrom)}`}${plugged ? ` (${plural(plugged, 'lava cell')} plugged)` : ''}` : '';
  const did = worked ? `scouted ${out()} ${toward}: ${found}${dugWords}` : `no leg walked ${toward}`;
  if (worked) ctx.progress(`nether: ${did}`);
  const work = worked ? { worked: true as const } : {};
  if (gone || !(await inNether(ctx))) return { gain: worked ? 1 : 0, text: worked ? `${did}; ${GONE.text}` : GONE.text, ...work };
  if (angry) {
    (netherOf(world).barter ??= {}).held = { day: gameDay(world), at: now(), why: angry.slice(0, 160) };
    ctx.progress(`nether: ${angry}: back to its portal, the barter, the quartz and the scouting held for the day`);
  }
  const said = `${why}${tunnelNote ? `; ${tunnelNote}` : ''}${angry ? ', the barter, the quartz and the scouting held for the day' : ''}`;
  // (turned back by a danger or its time before the leg got anywhere: the bearing is not found closed, and the
  // wrapper's dry mark must not grow 20, 40, 80, 160 min as for one that is: the mark stays as it was, 20 min at least.
  // A leg walked is the trip's work: only then does it count for the stages)
  const mark = { ...(cut && !worked ? { mark: 'same' as const } : {}), ...work };

  // ---- back along the cells it walked out, into its hut, and through its own portal: the known way, every cell of it
  // judged by the rules as it went out, 2 from every drop's edge wherever the ground let it (by one only where the
  // ground left no other way, and no ghast was watched: the barter's way back has the plain ground's as its last way
  // too). A walk leg that did not arrive (a mob in the way): once more, from the cell of the way nearest where it stands
  const back = [...walked].reverse();
  let w = await walkAlong(ctx, back, STEP);
  if (w === 'stuck') {
    const st = await ctx.status().catch(() => undefined);
    const p = floorOf(st?.position ?? me);
    const i = back.reduce((best, c, j) => (dist3(c, p) < dist3(back[best], p) ? j : best), 0);
    w = await walkAlong(ctx, back.slice(i), STEP);
  }
  if (w === 'gone') return { gain: worked ? 1 : 0, text: `${did}; ${GONE.text}`, ...work };
  if (w === 'stuck') return { gain: worked ? 1 : 0, text: `${did}; ${said}; stuck on the way back to its hut`, ...mark };
  const b = await backThroughOwn(ctx, arrived, homeShape, now);
  return { gain: worked ? 1 : 0, text: `${did}; ${said}; ${b.text}`, ...mark, ...(b.cameBack ? { cameBack: true as const } : {}) };
}
