import test from 'ava';
import fs from 'fs';
import path from 'path';

// The step out of a portal (client-mod PortalStep.java, Portal.java STEP). Live Nov 28 19:41Z: back from the Nether
// through its home portal, portal.enter said "did not step out: no safe side" and the bot stood on in the portal it had
// come out of. The fence ring round that portal (blueprints.ts portalRing, x -564..-555, z 2145..2149, round the portal
// blocks at x -560..-559, y 64..65, z 2147) has its fence lines exactly two out of the portal's plane on both sides,
// where the old rule looked; the cells one out (z 2146 and 2148, a drop of 1 off the obsidian sill onto the stone at
// y 62) were open all along. So two out comes first on both sides as before, and then one out, a drop of 2 at most;
// and a cell one out is stood in within 0.15 of its middle, since the body (0.3 each way) 0.3 off toward the portal
// still reaches into the portal's cell.
//
// PortalStep.java holds the rule with no Minecraft type in it. The port below is that file rule for rule: it was run
// against the compiled class in scratch (Nov 28: the fixer's PortalStepCheck, 26 cases and 200,000 random worlds, all
// passed; and this port against the compiled class on 50,000 random worlds round portals along x and along z, 2 or 3
// wide and high, each side asked or none: stepOut and stepAside the same answer every time, and a copy of the Java with
// ONE_OUT short of its -2 told apart on 382 of 5,000). The repo has no place that runs a Java check, so the check stays
// in this form. Here the port is held to what the Nov 28 ring and the safety asks want of it, and the Java to the port
// by the lines the rules stand on, as tests/client/gates-bridge.test.ts holds GateHolds.java. Portal.java is compiled
// against the 26.3 jar and pinned where it asks PortalStep and where its STEP walk stands the bot.

const mod = path.join(process.cwd(), 'client-mod', 'src', 'claudebridge');
const read = (f: string): string => fs.readFileSync(path.join(mod, f), 'utf8');

// ---- the port of PortalStep.java ----

/** A cell as the step out judges it (PortalStep.Cell; Portal.cell reads the level into it). */
type Cell = 'OPEN' | 'FLOOR' | 'LAVA_FIRE' | 'PORTAL' | 'OTHER';
interface At { x: number; y: number; z: number }
interface Side { dx: number; dz: number }
interface Out { via: At; to: At; side: Side }
type CellOf = (a: At) => Cell;

const PLAIN = [0, -1, 1];
const MAX_DROP = 2;
const ONE_OUT = [0, -1, 1, -2];

const up = (a: At, n: number): At => ({ x: a.x, y: a.y + n, z: a.z });
const toward = (a: At, s: Side, dy: number): At => ({ x: a.x + s.dx, y: a.y + dy, z: a.z + s.dz });
const sameSide = (a: Side | null, b: Side | null): boolean => !!a && !!b && a.dx === b.dx && a.dz === b.dz;
const passable = (c: Cell): boolean => c === 'OPEN' || c === 'PORTAL';
const standable = (cell: CellOf, feet: At): boolean => cell(up(feet, -1)) === 'FLOOR' && cell(feet) === 'OPEN' && cell(up(feet, 1)) === 'OPEN';

function step(cell: CellOf, a: At, b: At, maxDrop = 1): boolean {
  const dy = b.y - a.y;
  if (dy > 1 || dy < -maxDrop || !standable(cell, b)) return false;
  if (dy === 1) return passable(cell(up(a, 2)));
  for (let y = b.y + 2; y <= a.y + 1; y++) if (!passable(cell({ x: b.x, y, z: b.z }))) return false;
  return true;
}

function safe(cell: CellOf, feet: At): boolean {
  for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 2; dy++) {
    if (cell({ x: feet.x + dx, y: feet.y + dy, z: feet.z + dz }) === 'LAVA_FIRE') return false;
  }
  return true;
}

/** The bottom row, the cell nearest the bot first (a stable sort, as Java's List.sort). */
const nearestFirst = (bottom: readonly At[], fromX: number, fromZ: number): At[] =>
  [...bottom].sort((a, b) => Math.hypot(a.x + 0.5 - fromX, a.z + 0.5 - fromZ) - Math.hypot(b.x + 0.5 - fromX, b.z + 0.5 - fromZ));

function stepOut(bottom: readonly At[], sides: readonly [Side, Side], fromX: number, fromZ: number, cell: CellOf, prefer: Side | null): Out | null {
  const cols = nearestFirst(bottom, fromX, fromZ);
  const order = sameSide(sides[1], prefer) ? [sides[1], sides[0]] : [...sides];
  for (const side of order) {
    for (const p of cols) {
      for (const dy1 of PLAIN) {
        const via = toward(p, side, dy1);
        if (!step(cell, p, via)) continue;
        for (const dy2 of PLAIN) {
          const to = toward(via, side, dy2);
          if (step(cell, via, to) && safe(cell, to)) return { via, to, side };
        }
      }
    }
  }
  for (const side of order) {
    for (const p of cols) {
      for (const dy of ONE_OUT) {
        const to = toward(p, side, dy);
        if (step(cell, p, to, MAX_DROP) && safe(cell, to)) return { via: to, to, side };
      }
    }
  }
  return null;
}

function stepAside(bottom: readonly At[], sides: readonly [Side, Side], fromX: number, fromZ: number, cell: CellOf): Out | null {
  for (const p of nearestFirst(bottom, fromX, fromZ)) {
    for (const side of sides) {
      for (const dy of PLAIN) {
        const via = toward(p, side, dy);
        if (step(cell, p, via)) return { via, to: p, side };
      }
    }
  }
  return null;
}

// ---- the old rule (Portal.stepOut at b26d984): two out only ----

function oldStep(cell: CellOf, a: At, b: At): boolean {
  const dy = b.y - a.y;
  if (Math.abs(dy) > 1 || !standable(cell, b)) return false;
  if (dy === 1 && !passable(cell(up(a, 2)))) return false;
  return dy !== -1 || passable(cell(up(b, 2)));
}

function oldStepOut(bottom: readonly At[], sides: readonly [Side, Side], fromX: number, fromZ: number, cell: CellOf, prefer: Side | null): Out | null {
  const cols = nearestFirst(bottom, fromX, fromZ);
  const order = sameSide(sides[1], prefer) ? [sides[1], sides[0]] : [...sides];
  for (const side of order) for (const p of cols) for (const dy1 of PLAIN) {
    const via = toward(p, side, dy1);
    if (!oldStep(cell, p, via)) continue;
    for (const dy2 of PLAIN) {
      const to = toward(via, side, dy2);
      if (oldStep(cell, via, to) && safe(cell, to)) return { via, to, side };
    }
  }
  return null;
}

// ---- end of the port ----

const N: Side = { dx: 0, dz: -1 }, S: Side = { dx: 0, dz: 1 }, W: Side = { dx: -1, dz: 0 }, E: Side = { dx: 1, dz: 0 };
const NS: [Side, Side] = [N, S];
const at = (x: number, y: number, z: number): At => ({ x, y, z });
const k = (a: At): string => `${a.x},${a.y},${a.z}`;

/** A world: stone (FLOOR) at y 62 and under, open over it, with cells set by hand. */
class World {
  readonly set = new Map<string, Cell>();
  constructor(readonly ground = 62) {}
  at = (p: At): Cell => this.set.get(k(p)) ?? (p.y <= this.ground ? 'FLOOR' : 'OPEN');
  put(x: number, y: number, z: number, c: Cell): this { this.set.set(k(at(x, y, z)), c); return this; }
  box(x1: number, y1: number, z1: number, x2: number, y2: number, z2: number, c: Cell): this {
    for (let x = x1; x <= x2; x++) for (let y = y1; y <= y2; y++) for (let z = z1; z <= z2; z++) this.put(x, y, z, c);
    return this;
  }
}

/** Its home portal as on Nov 28: portal x -560..-559, y 64..(63 + h), z 2147, obsidian round it, a cobblestone plinth under. */
function portal(height: number): World {
  return new World()
    .box(-562, 62, 2147, -557, 62, 2147, 'FLOOR') // the plinth
    .box(-561, 63, 2147, -558, 63, 2147, 'FLOOR') // the sill
    .box(-561, 64, 2147, -561, 63 + height, 2147, 'FLOOR')
    .box(-558, 64, 2147, -558, 63 + height, 2147, 'FLOOR')
    .box(-561, 64 + height, 2147, -558, 64 + height, 2147, 'FLOOR') // the top
    .box(-560, 64, 2147, -559, 63 + height, 2147, 'PORTAL');
}

/** The fence ring of blueprints.ts portalRing round it: x -564..-555, z 2145..2149, 1 high on the ground (y 63). A fence reads OTHER. */
function ring(height: number): World {
  return portal(height)
    .box(-564, 63, 2145, -555, 63, 2145, 'OTHER')
    .box(-564, 63, 2149, -555, 63, 2149, 'OTHER')
    .box(-564, 63, 2145, -564, 63, 2149, 'OTHER')
    .box(-555, 63, 2145, -555, 63, 2149, 'OTHER');
}

const BOTTOM = [at(-560, 64, 2147), at(-559, 64, 2147)];
/** Where the bot stands as it arrives (nearest: the -560 column). */
const FX = -559.3, FZ = 2147.5;
const out = (w: World, prefer: Side | null): Out | null => stepOut(BOTTOM, NS, FX, FZ, w.at, prefer);
const said = (o: Out | null): string => (o ? `via ${k(o.via)} to ${k(o.to)} side ${o.side.dx},${o.side.dz}` : 'none');
const one = (to: At, side: Side): string => said({ via: to, to, side });

test('PortalStep.java holds the step out with no Minecraft type in it, and Portal.java asks it for both steps', (t) => {
  const java = read('PortalStep.java');
  t.notRegex(java, /net\.minecraft|com\.mojang|import claudebridge|baritone/);
  t.deepEqual([...java.matchAll(/^import ([\w.]+);$/gm)].map(m => m[1]).sort(), ['java.util.ArrayList', 'java.util.Comparator', 'java.util.List', 'java.util.function.Function']);
  const portalJava = read('Portal.java');
  t.regex(portalJava, /import claudebridge\.PortalStep\.Cell;/);
  t.regex(portalJava, /return stepOf\(portal, PortalStep\.stepOut\(stepCells\(portal\), stepSides\(portal\), fromX, fromZ, stepCell\(cell\), stepSide\(prefer\)\)\);/);
  t.regex(portalJava, /return stepOf\(portal, PortalStep\.stepAside\(stepCells\(portal\), stepSides\(portal\), fromX, fromZ, stepCell\(cell\)\)\);/);
  t.regex(portalJava, /for \(BlockPos b : portal\.bottom\(\)\) out\.add\(new PortalStep\.At\(b\.getX\(\), b\.getY\(\), b\.getZ\(\)\)\);/);
  t.regex(portalJava, /return new PortalStep\.Side\[\]\{stepSide\(sides\[0\]\), stepSide\(sides\[1\]\)\};/);
  t.regex(portalJava, /return d == null \? null : new PortalStep\.Side\(d\.getStepX\(\), d\.getStepZ\(\)\);/);
  t.regex(portalJava, /for \(Direction d : portal\.sides\(\)\) if \(d\.getStepX\(\) == o\.side\(\)\.dx\(\) && d\.getStepZ\(\) == o\.side\(\)\.dz\(\)\) side = d;\s+return new StepOut\(block\(o\.via\(\)\), block\(o\.to\(\)\), side\);/);
  // no rule of its own left in Portal.java
  t.notRegex(portalJava, /static boolean (standable|step|safe|passable)\(/);
  // the live cells: a portal block PORTAL, lava and fire LAVA_FIRE, a fence's or a wall's top (no sturdy face) OTHER
  t.regex(portalJava, /if \(s\.is\(Blocks\.NETHER_PORTAL\)\) return Cell\.PORTAL;/);
  t.regex(portalJava, /if \(s\.getFluidState\(\)\.is\(FluidTags\.LAVA\) \|\| s\.getBlock\(\) instanceof net\.minecraft\.world\.level\.block\.BaseFireBlock\) return Cell\.LAVA_FIRE;/);
  t.regex(portalJava, /return s\.isFaceSturdy\(level, p, Direction\.UP\) \? Cell\.FLOOR : Cell\.OTHER;/);
  t.regex(portalJava, /out = stepOut\(arrived, me\.getX\(\), me\.getZ\(\), b -> cell\(m\.level, b\), side\(arrived, toward, me\)\);/);
});

test('PortalStep.java is the port\'s: its numbers and the lines its rules stand on (two out on both sides before one out, a drop of 2 at most)', (t) => {
  const java = read('PortalStep.java');
  t.regex(java, /private static final int\[\] PLAIN = \{0, -1, 1\};/);
  t.regex(java, /static final int MAX_DROP = 2;/);
  t.regex(java, /private static final int\[\] ONE_OUT = \{0, -1, 1, -2\};/);
  t.deepEqual([PLAIN, MAX_DROP, ONE_OUT], [[0, -1, 1], 2, [0, -1, 1, -2]]);
  t.regex(java, /static boolean passable\(Cell c\) \{ return c == Cell\.OPEN \|\| c == Cell\.PORTAL; \}/);
  t.regex(java, /return cell\.apply\(feet\.up\(-1\)\) == Cell\.FLOOR && cell\.apply\(feet\) == Cell\.OPEN && cell\.apply\(feet\.up\(1\)\) == Cell\.OPEN;/);
  // a step: a plain one drops 1 at most; up 1 with the room over the cell it rises from; down, the cells over the
  // lower cell's head up to the height of the head it has open
  t.regex(java, /static boolean step\(Function<At, Cell> cell, At a, At b\) \{\s+return step\(cell, a, b, 1\);\s+\}/);
  t.regex(java, /int dy = b\.y\(\) - a\.y\(\);\s+if \(dy > 1 \|\| dy < -maxDrop \|\| !standable\(cell, b\)\) return false;\s+if \(dy == 1\) return passable\(cell\.apply\(a\.up\(2\)\)\);\s+for \(int y = b\.y\(\) \+ 2; y <= a\.y\(\) \+ 1; y\+\+\) if \(!passable\(cell\.apply\(new At\(b\.x\(\), y, b\.z\(\)\)\)\)\) return false;\s+return true;/);
  t.regex(java, /for \(int dx = -1; dx <= 1; dx\+\+\) for \(int dz = -1; dz <= 1; dz\+\+\) for \(int dy = -1; dy <= 2; dy\+\+\) \{\s+if \(cell\.apply\(new At\(feet\.x\(\) \+ dx, feet\.y\(\) \+ dy, feet\.z\(\) \+ dz\)\) == Cell\.LAVA_FIRE\) return false;/);
  t.regex(java, /cols\.sort\(Comparator\.comparingDouble\(b -> Math\.hypot\(b\.x\(\) \+ 0\.5 - fromX, b\.z\(\) \+ 0\.5 - fromZ\)\)\);/);
  t.regex(java, /At up\(int n\) \{ return new At\(x, y \+ n, z\); \}/);
  t.regex(java, /At toward\(Side s, int dy\) \{ return new At\(x \+ s\.dx\(\), y \+ dy, z \+ s\.dz\(\)\); \}/);
  // stepOut: the side asked first; two out (plain steps both) on both sides, then one out (MAX_DROP) on both sides
  const so = java.slice(java.indexOf('static Out stepOut('), java.indexOf('static Out stepAside('));
  t.regex(so, /Side\[\] order = sides\[1\]\.equals\(prefer\) \? new Side\[\]\{sides\[1\], sides\[0\]\} : sides;/);
  const two = so.indexOf('if (step(cell, via, to) && safe(cell, to)) return new Out(via, to, side);');
  const oneLoop = so.indexOf('for (int dy : ONE_OUT) {');
  const oneRet = so.indexOf('if (step(cell, p, to, MAX_DROP) && safe(cell, to)) return new Out(to, to, side);');
  t.true(two > 0 && two < oneLoop && oneLoop < oneRet, 'the two-out loop before the one-out loop');
  t.regex(so, /At via = p\.toward\(side, dy1\);\s+if \(!step\(cell, p, via\)\) continue;\s+for \(int dy2 : PLAIN\) \{\s+At to = via\.toward\(side, dy2\);/);
  t.regex(so, /for \(int dy : ONE_OUT\) \{\s+At to = p\.toward\(side, dy\);/);
  t.is(so.split('for (Side side : order) {\n            for (At p : cols) {').length - 1, 2, 'both loops go side by side, the side asked first');
  t.true(so.indexOf('return null;') > oneRet);
  // stepAside, as it was
  const sa = java.slice(java.indexOf('static Out stepAside('));
  t.regex(sa, /for \(At p : nearestFirst\(bottom, fromX, fromZ\)\) \{\s+for \(Side side : sides\) \{\s+for \(int dy : PLAIN\) \{\s+At via = p\.toward\(side, dy\);\s+if \(step\(cell, p, via\)\) return new Out\(via, p, side\);/);
});

test('the ring round its home portal (Nov 28 19:41Z): the fence lines two out on both sides, so one out on the side asked, a drop of 1 off the sill onto the stone; the old rule had no cell (the live "no safe side")', (t) => {
  t.is(said(out(ring(2), N)), one(at(-560, 63, 2146), N), 'north asked');
  t.is(said(out(ring(2), S)), one(at(-560, 63, 2148), S), 'south asked');
  t.is(said(stepOut(BOTTOM, NS, -558.2, 2147.5, ring(2).at, N)), one(at(-559, 63, 2146), N), 'arrived in the east column: its own cell');
  t.is(oldStepOut(BOTTOM, NS, FX, FZ, ring(2).at, N), null);
  t.is(oldStepOut(BOTTOM, NS, FX, FZ, ring(2).at, S), null);
  // the ring's cells: the fence two out (z 2145, 2149) is never the cell; the one out has the stone under it, air over
  const w = ring(2);
  for (const o of [out(w, N), out(w, S)]) {
    t.truthy(o);
    t.is(w.at(o!.to), 'OPEN');
    t.is(w.at(up(o!.to, 1)), 'OPEN');
    t.is(w.at(up(o!.to, -1)), 'FLOOR');
    t.true(o!.to.z === 2146 || o!.to.z === 2148);
    t.is(BOTTOM[0].y - o!.to.y, 1);
  }
});

test('two out comes first on both sides, as the old rule had it: open ground steps two out on the side asked, and the ring\'s north line alone sends it two out south before one out north', (t) => {
  t.is(said(out(portal(2), N)), said({ via: at(-560, 63, 2146), to: at(-560, 63, 2145), side: N }));
  t.is(said(out(portal(2), S)), said({ via: at(-560, 63, 2148), to: at(-560, 63, 2149), side: S }));
  t.deepEqual(out(portal(2), null)?.side, N, 'no side asked: the first');
  const w = ring(2).box(-563, 63, 2149, -556, 63, 2149, 'OPEN');
  t.is(said(out(w, N)), said({ via: at(-560, 63, 2148), to: at(-560, 63, 2149), side: S }));
  for (const p of [portal(2), portal(3), w]) for (const s of [N, S, null]) t.is(said(out(p, s)), said(oldStepOut(BOTTOM, NS, FX, FZ, p.at, s)));
});

test('one out is never a fence, a wall, a portal\'s cell or by lava, and drops 2 at most with room over it; up a block only with room over the head', (t) => {
  const cases: [string, World, Side | null, string][] = [
    ['a fence in the cells one out on both sides', ring(2).box(-560, 63, 2146, -559, 63, 2146, 'OTHER').box(-560, 63, 2148, -559, 63, 2148, 'OTHER'), N, 'none'],
    ['a fence for a floor north', ring(2).box(-560, 62, 2146, -559, 62, 2146, 'OTHER'), N, one(at(-560, 63, 2148), S)],
    ['a wall at head height one out north', ring(2).box(-560, 64, 2146, -559, 64, 2146, 'OTHER'), N, one(at(-560, 63, 2148), S)],
    ['a portal block in the cells one out north (another portal\'s)', ring(2).box(-560, 63, 2146, -559, 64, 2146, 'PORTAL'), N, one(at(-560, 63, 2148), S)],
    ['a drop of 2 one out north', ring(2).box(-560, 62, 2146, -559, 62, 2146, 'OPEN'), N, one(at(-560, 62, 2146), N)],
    ['a drop of 2 with no room at head height over it', ring(2).box(-560, 62, 2146, -559, 62, 2146, 'OPEN').box(-560, 65, 2146, -559, 65, 2146, 'OTHER'), N, one(at(-560, 63, 2148), S)],
    ['a drop of 3 one out on both sides', ring(2).box(-560, 61, 2146, -559, 62, 2146, 'OPEN').box(-560, 61, 2148, -559, 62, 2148, 'OPEN'), N, 'none'],
    ['fire beside both cells one out north', ring(2).put(-561, 63, 2146, 'LAVA_FIRE').put(-558, 63, 2146, 'LAVA_FIRE'), N, one(at(-560, 63, 2148), S)],
    ['fire beside every cell one out', ring(2).put(-561, 63, 2146, 'LAVA_FIRE').put(-558, 63, 2146, 'LAVA_FIRE').put(-561, 64, 2148, 'LAVA_FIRE').put(-558, 64, 2148, 'LAVA_FIRE'), N, 'none'],
    ['lava by the floor of the near column\'s cell one out: the other column\'s', ring(2).put(-561, 62, 2146, 'LAVA_FIRE'), N, one(at(-559, 63, 2146), N)],
    ['lava two under the cell one out: out of reach of it, that cell', ring(2).put(-561, 61, 2146, 'LAVA_FIRE'), N, one(at(-560, 63, 2146), N)],
    ['a block up one out, the obsidian top over the head', ring(2).box(-560, 63, 2146, -559, 64, 2146, 'FLOOR').box(-560, 63, 2148, -559, 64, 2148, 'FLOOR'), N, 'none'],
    ['a block up one out from a 3-high portal', ring(3).box(-560, 63, 2146, -559, 64, 2146, 'FLOOR'), N, one(at(-560, 65, 2146), N)],
    ['level one out (the ground at the sill\'s height)', ring(2).box(-560, 63, 2146, -559, 63, 2146, 'FLOOR'), N, one(at(-560, 64, 2146), N)],
  ];
  for (const [name, w, s, want] of cases) t.is(said(out(w, s)), want, name);
  // a portal along z: west and east, fences two out: one out east
  const zb = [at(10, 64, 20), at(10, 64, 21)];
  const zw = new World().box(10, 63, 19, 10, 63, 22, 'FLOOR').box(10, 64, 20, 10, 65, 21, 'PORTAL').box(8, 63, 15, 8, 63, 26, 'OTHER').box(12, 63, 15, 12, 63, 26, 'OTHER');
  t.is(said(stepOut(zb, [W, E], 10.5, 20.4, zw.at, E)), one(at(11, 63, 20), E));
});

test('stepAside is as it was: fire beside the cell is no bar (Nov 20), fire in it is', (t) => {
  const w = portal(2).put(-560, 63, 2145, 'LAVA_FIRE');
  t.is(said(stepAside(BOTTOM, NS, FX, FZ, w.at)), said({ via: at(-560, 63, 2146), to: at(-560, 64, 2147), side: N }));
  w.put(-560, 63, 2146, 'LAVA_FIRE');
  t.is(said(stepAside(BOTTOM, NS, FX, FZ, w.at)), said({ via: at(-560, 63, 2148), to: at(-560, 64, 2147), side: S }));
});

/** A seeded random (mulberry32): the same worlds every run. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let r = Math.imul(a ^ (a >>> 15), 1 | a);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

test('random ground round the portal (20,000 worlds): where the old rule stepped out, the same cell; else one out only, from a bottom column across the plane, never into a fence, a wall, a portal\'s cell or by lava or fire, a drop of 2 at most and a rise of 1, with room over the lower cell for the body', (t) => {
  const r = rng(28), kinds: Cell[] = ['OPEN', 'FLOOR', 'LAVA_FIRE', 'PORTAL', 'OTHER'];
  let same = 0, oneOut = 0, none = 0;
  const bad: string[] = [];
  for (let trial = 0; trial < 20_000; trial++) {
    const w = portal(2 + Math.floor(r() * 2));
    for (let x = -562; x <= -557; x++) for (let z = 2143; z <= 2151; z++) {
      if (z === 2147) continue;
      for (let y = 59; y <= 68; y++) {
        const q = r();
        if (q < 0.55) continue;
        w.put(x, y, z, q < 0.75 ? 'OPEN' : q < 0.9 ? 'FLOOR' : kinds[Math.floor(r() * kinds.length)]);
      }
    }
    const prefer = r() < 0.5 ? N : S, fx = -560 + r() * 2, fz = 2147 + r();
    const was = oldStepOut(BOTTOM, NS, fx, fz, w.at, prefer), now = stepOut(BOTTOM, NS, fx, fz, w.at, prefer);
    if (was) {
      same++;
      if (said(was) !== said(now)) bad.push(`trial ${trial}: was ${said(was)}, now ${said(now)}`);
    } else if (now) {
      oneOut++;
      const to = now.to, from = BOTTOM.find(p => to.x === p.x + now.side.dx && to.z === p.z + now.side.dz && to.y - p.y <= 1 && p.y - to.y <= MAX_DROP);
      const cells = [to, up(to, 1)].map(w.at), floor = w.at(up(to, -1));
      // the room the body goes out over the lower cell in (a drop), or rises in over the bottom cell (a step up)
      const room: At[] = [];
      if (from && to.y < from.y) for (let y = to.y + 2; y <= from.y + 1; y++) room.push({ ...to, y });
      if (from && to.y > from.y) room.push(up(from, 2));
      if (k(now.via) !== k(to) || !from || cells.some(c => c !== 'OPEN') || floor !== 'FLOOR' || !safe(w.at, to) || room.some(c => !passable(w.at(c)))) {
        bad.push(`trial ${trial}: one out ${said(now)} (${cells.join(' ')} on ${floor})`);
      }
    } else none++;
    // whatever it says, a cell stood in is never in a fence, a wall, a portal or lava, and lava and fire keep 1 off it
    if (now) for (const c of [now.via, now.to]) if (!standable(w.at, c) || !safe(w.at, now.to)) bad.push(`trial ${trial}: ${said(now)} not standable`);
    if (bad.length > 5) break;
  }
  t.log(`${same} stepped out as before, ${oneOut} one out where the old rule had none, ${none} none`);
  t.deepEqual(bad, []);
  t.true(same > 1000 && oneOut > 1000 && none > 1000, 'every kind of answer met');
});

// ---- the STEP walk (Portal.java): where it stands the bot ----

/** Portal.java near: the body's middle in a cell's column, within `within` of the cell's middle across the ground. */
const near = (me: { x: number; z: number }, to: At, within: number): boolean =>
  Math.hypot(to.x + 0.5 - me.x, to.z + 0.5 - me.z) < within && Math.floor(me.x) === to.x && Math.floor(me.z) === to.z;
/** Whether a player's box (0.3 each way, deflated as the server's) reaches a cell across the ground. */
const reaches = (me: { x: number; z: number }, cell: { x: number; z: number }): boolean => {
  const d = 1e-5;
  return Math.floor(me.x - 0.3 + d) <= cell.x && Math.floor(me.x + 0.3 - d) >= cell.x && Math.floor(me.z - 0.3 + d) <= cell.z && Math.floor(me.z + 0.3 - d) >= cell.z;
};

test('the STEP walk (Portal.java): a cell one out is stood in within 0.15 of its middle (0.3 for two out), and the give-up says stepped by the same window test, never for a body in the cell one out that still reaches into the portal\'s', (t) => {
  const java = read('Portal.java');
  t.regex(java, /private static boolean near\(LocalPlayer me, BlockPos to, double within\) \{\s+double dx = to\.getX\(\) \+ 0\.5 - me\.getX\(\), dz = to\.getZ\(\) \+ 0\.5 - me\.getZ\(\);\s+return Math\.hypot\(dx, dz\) < within && me\.blockPosition\(\)\.getX\(\) == to\.getX\(\) && me\.blockPosition\(\)\.getZ\(\) == to\.getZ\(\);/);
  t.regex(java, /private static boolean steer\(Minecraft m, LocalPlayer me, BlockPos to, double within\) \{\s+double dx = [^\n]+\n\s+if \(near\(me, to, within\)\) \{ releaseKeys\(m\); return true; \}/);
  const stepCase = java.slice(java.indexOf('case STEP -> {'), java.indexOf('default -> { return fail(m, "lost track"); }'));
  t.regex(stepCase, /double window = out\.to\(\)\.equals\(out\.via\(\)\) \? 0\.15 : 0\.3;/);
  t.regex(stepCase, /else if \(steer\(m, me, out\.to\(\), window\) && me\.blockPosition\(\)\.equals\(out\.to\(\)\)\) return done\(m, true, null\);/);
  t.regex(stepCase, /if \(stepAge > 60\) \{ releaseKeys\(m\); return done\(m, near\(me, out\.to\(\), window\) && me\.blockPosition\(\)\.equals\(out\.to\(\)\), "the step out did not get all the way"\); \}/);
  t.notRegex(stepCase, /done\(m, me\.blockPosition\(\)\.equals\(out\.to\(\)\),/, 'the give-up never says stepped by the cell alone');
  t.is(stepCase.split('return done(m, ').length - 1, 2);

  // the ring's north cell one out (-560, 63, 2146); the portal's cell (-560, 2147) south of it
  const to = at(-560, 63, 2146), portalCell = { x: -560, z: 2147 };
  const offs = Array.from({ length: 50 }, (_, i) => i / 100); // 0 to 0.49 off toward the portal
  for (const d of offs) {
    const me = { x: -559.5, z: 2146.5 + d };
    const inCell = Math.floor(me.z) === to.z;
    // within the 0.15 window the body is always clear of the portal's cell
    if (near(me, to, 0.15)) t.false(reaches(me, portalCell), `0.15 window, ${d} off`);
    // the cell alone (the give-up's old test) says stepped where the body still reaches into the portal's cell
    if (d >= 0.21) t.true(inCell && reaches(me, portalCell), `${d} off: in the cell one out, and in the portal's cell`);
  }
  t.true(near({ x: -559.5, z: 2146.5 + 0.25 }, to, 0.3) && reaches({ x: -559.5, z: 2146.5 + 0.25 }, portalCell), 'the 0.3 window is not enough one out');
  t.false(near({ x: -559.5, z: 2146.5 + 0.25 }, to, 0.15));
});
