import test from 'ava';
import { SURVIVAL } from '../../src/client/brain/brain.js';
import { outOfPocketGoal, pocketBox, pocketOut, resetPocket, POCKET_STILL_MS, type Box } from '../../src/client/brain/pocket.js';
import type { GoalContext, Snapshot } from '../../src/client/brain/goals.js';
import type { Pos } from '../../src/client/brain/memory.js';
import { T0, liveWorld, lookAt } from '../helpers/homestead.js';

/**
 * Out of a pocket on the lawn (Nov 30, 05:55Z): the lights round walked the bot home into the old storage cabin, and
 * there it stayed 2.5 hours. The floor round the home cell held an old wall-in's cobblestone and two oak fences stood
 * at head height over the cell inside the door, none of them on the bot's record: by kind Baritone may break neither
 * near the bot's builds, every walk failed "no path found" from (-550, 63, 2181), and no goal got it out. The blocks
 * are the live ones (get-block-info at 08:30Z), x -553..-545, z 2177..2188, y 62..65; round them the lawn.
 */

test.beforeEach(() => { resetPocket(); });
const FEET: Pos = { x: -550, y: 63, z: 2181 };
const KEY: Record<string, string> = {
  '.': 'air', C: 'chest[facing=east,type=left]', '#': 'cobblestone', d: 'dirt', g: 'grass_block', L: 'lantern[hanging=false]',
  D: 'oak_door[facing=south,half=lower]', f: 'oak_fence', O: 'oak_log[axis=y]', P: 'oak_planks', s: 'oak_wall_sign[facing=east]',
  t: 'torch', w: 'wall_torch[facing=east]'
};
const LIVE = [
  ['ggggggggg', 'gdddddddg', 'gdgdgdgdg', 'gdgggggdg', 'gdggdggdg', 'gdggddgdg', '#dgdgdg..', '#dggdg...', '#dgggg...', '#dddgd..#', '#########', 'gggg#gggg'],
  ['.........', '.OPPPPPO.', '.PC#.#CP.', '.PC.t.CP.', '.PC.#.CP.', '.PC.##CP.', '.PC#.#CP.', '.PC.#.CP.', '.P.....P.', '.OPPDPPO.', '...tt....', '..f......'],
  ['.........', '.OPPPPPO.', 'wPs...CP.', '.PC...CP.', '.PC...CP.', '.PC.#.CP.', '.PC..#CP.', '.PC.tw.P.', '.Pwffw.P.', '.OPPDPPO.', '...#ww...', '..f......'],
  ['.........', '.OPPPPPO.', '.PC...CP.', '.Ps...sP.', '.PC...CP.', '.PC...sP.', '.Ps...CP.', '.PC...CP.', '.Pw#C..P.', '.OPPPPPO.', '.........', '..L......']
];
/** The live cells, and the bot's record among them: the cabin, its chests, signs, lights and door, the 2 cobblestone it put by its chests. */
function liveCabin(): { blocks: Map<string, string>; built: Set<string> } {
  const blocks = new Map<string, string>();
  const built = new Set<string>();
  LIVE.forEach((layer, i) => layer.forEach((row, j) => [...row].forEach((ch, k) => {
    const x = -553 + k, y = 62 + i, z = 2177 + j;
    blocks.set(`${x},${y},${z}`, KEY[ch]);
    if (y > 62 && /[COPDswtL]/.test(ch)) built.add(`${x},${y},${z}`);
  })));
  built.add('-550,63,2179'); built.add('-548,63,2179');
  // the door's top half
  blocks.set('-549,64,2186', 'oak_door[facing=south,half=upper]'); built.add('-549,64,2186');
  return { blocks, built };
}
function regionOf(m: Map<string, string>, b: Box): (string | null)[] {
  const out: (string | null)[] = [];
  for (let y = b.y; y < b.y + b.height; y++) for (let z = b.z; z < b.z + b.length; z++) for (let x = b.x; x < b.x + b.width; x++) {
    out.push(m.get(`${x},${y},${z}`) ?? (y < 62 ? 'dirt' : y === 62 ? 'grass_block' : 'air'));
  }
  return out;
}

test('the live cabin: shut in; the one way out digs the oak fence over the cell inside the door, from the cell east of it', (t) => {
  const { blocks, built } = liveCabin();
  const box = pocketBox(FEET);
  t.deepEqual(pocketOut(regionOf(blocks, box), box, FEET, built), {
    dig: [{ cell: { x: -549, y: 64, z: 2185 }, from: { x: -548, y: 63, z: 2185 } }],
    to: { x: -549, y: 63, z: 2187 }
  });
  // the fence gone: a way out on foot, no pocket
  const gone = liveCabin(); gone.blocks.set('-549,64,2185', 'air');
  t.deepEqual(pocketOut(regionOf(gone.blocks, box), box, FEET, gone.built), { open: { x: -549, y: 63, z: 2187 } });
  // the fences on the bot's record: never dug; the old wall-in's cobblestone round the home cell is no way out either
  const own = liveCabin(); own.built.add('-549,64,2185'); own.built.add('-550,64,2185');
  t.deepEqual(pocketOut(regionOf(own.blocks, box), box, FEET, own.built), { why: 'shut in at (-550, 63, 2181), with no stray block of a kind it may dig on any way out' });
  // out on the lawn: open
  const lawn: Pos = { x: -556, y: 63, z: 2170 };
  const lb = pocketBox(lawn);
  t.true('open' in pocketOut(regionOf(blocks, lb), lb, lawn, built));
});

test('out of a pocket wants after 5 minutes by one spot on the lawn of the yard, never asleep, off the lawn or walled in', (t) => {
  const world = liveWorld();
  const goal = outOfPocketGoal(() => []);
  const at = (p: Pos, now: number, over: Partial<Snapshot> = {}) => goal.wants(lookAt([], 3000, { position: p, now, distHome: 2, ...over }), world);
  t.is(at(FEET, T0), null);
  t.is(at({ x: -549, y: 63, z: 2183 }, T0 + 60_000), null);
  t.is(at(FEET, T0 + POCKET_STILL_MS), '5 min by (-550, 63, 2181) on the lawn: shut in?');
  // by night too (the shelter's walks fail in it the same)
  t.truthy(at(FEET, T0 + POCKET_STILL_MS + 1000, { activity: 'rest', timeOfDay: 15_000 }));
  t.is(at(FEET, T0 + POCKET_STILL_MS + 2000, { sleeping: true }), null);
  // walked off: the clock starts again
  t.is(at({ x: -556, y: 63, z: 2170 }, T0 + POCKET_STILL_MS + 3000), null);
  t.is(at({ x: -556, y: 63, z: 2170 }, T0 + POCKET_STILL_MS + 5000), null);
  // walled in is break out's; under the yard out from under's; out past the fence it is not this
  resetPocket();
  t.is(at(FEET, T0, { boxedIn: [] }), null);
  t.is(at(FEET, T0 + 2 * POCKET_STILL_MS, { boxedIn: [] }), null);
  t.is(at({ ...FEET, y: 40 }, T0 + 3 * POCKET_STILL_MS), null);
  t.is(at({ ...FEET, y: 40 }, T0 + 5 * POCKET_STILL_MS), null);
  t.is(at({ x: -480, y: 63, z: 2181 }, T0 + 6 * POCKET_STILL_MS), null);
  t.is(at({ x: -480, y: 63, z: 2181 }, T0 + 8 * POCKET_STILL_MS), null);
  t.true(SURVIVAL.has('out of a pocket'));
});

function ctxIn(blocks: Map<string, string>, reach = 3) {
  const calls: { method: string; p?: Record<string, unknown> }[] = [];
  const s = lookAt([], 3000, { position: { x: FEET.x + 0.5, y: FEET.y, z: FEET.z + 0.5 }, distHome: 2, now: T0 });
  let here: Pos = FEET;
  const ctx = {
    s, world: liveWorld(), signal: new AbortController().signal, progress: () => {}, gain: () => {},
    act: async () => ({ ok: false, text: 'no tools here' }),
    status: async () => ({ position: s.position }),
    call: (async (method: string, p?: Record<string, unknown>) => {
      calls.push({ method, p });
      if (method === 'world.region') return { blocks: regionOf(blocks, p as unknown as Box) };
      if (method === 'goto') { here = { x: p!.x as number, y: p!.y as number, z: p!.z as number }; return { arrived: true, at: here }; }
      if (method === 'dig.here') {
        const c = { x: p!.x as number, y: p!.y as number, z: p!.z as number };
        const k = `${c.x},${c.y},${c.z}`;
        const b = blocks.get(k) ?? 'air';
        if (b === 'air') return { dug: false, reason: 'air' };
        if (Math.hypot(c.x - here.x, c.y - here.y, c.z - here.z) > reach) return { dug: false, reason: 'out of reach or out of sight' };
        blocks.set(k, 'air');
        return { dug: true, block: b };
      }
      throw new Error(`unexpected ${method}`);
    }) as GoalContext['call']
  } as unknown as GoalContext;
  return { ctx, calls };
}

test('the live cabin: the run digs the fence from the cell before it once it is out of reach, and leaves the rest; a way out on foot digs nothing', async (t) => {
  const { blocks, built } = liveCabin();
  const goal = outOfPocketGoal(() => [...built].map(k => { const [x, y, z] = k.split(',').map(Number); return { at: { x, y, z } }; }));
  const { ctx, calls } = ctxIn(blocks);
  t.is(await goal.run(ctx), 'out of a pocket at (-550, 63, 2181): dug oak_fence at (-549, 64, 2185); the way out to (-549, 63, 2187)');
  t.deepEqual(calls.filter(c => c.method === 'goto').map(c => c.p), [{ x: -548, y: 63, z: 2185, range: 0, careful: true, timeoutMs: 30_000 }]);
  t.is(blocks.get('-549,64,2185'), 'air');
  t.is(blocks.get('-550,64,2185'), 'oak_fence');
  t.is(blocks.get('-550,63,2183'), 'cobblestone');
  // again: the way is open, nothing dug, and it does not look again for a while
  const again = ctxIn(blocks);
  t.is(await goal.run(again.ctx), 'no pocket: a way out on foot from (-550, 63, 2181) to (-549, 63, 2187)');
  t.false(again.calls.some(c => c.method === 'dig.here'));
  t.is(goal.wants(lookAt([], 3000, { position: FEET, now: T0 + POCKET_STILL_MS, distHome: 2 }), liveWorld()), null);
});
