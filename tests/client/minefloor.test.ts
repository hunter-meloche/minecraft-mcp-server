import test from 'ava';
import fs from 'fs';
import path from 'path';

// A mine with a floor (the surface rung's coal, minY 24 under home) explores nowhere. Baritone's miner, with every ore it
// knows of pruned off (Protection.mineAbove), explores for more (exploreForBlocks, on by default) by running away toward
// its legitMineYLevel, -59 in the pinned jar (javap: `bipush -59` into legitMineYLevel, Boolean.TRUE into
// exploreForBlocks): the very depth the floor is there to keep it from. Live Nov 30 a surface run with the floor on walked
// from the yard down to (-434, -54, 2041) in 98 s, water over its head, and lost the round. Here, that the mine handler
// turns exploring off while a floor is set and gives the setting back as it ends.

const read = (f: string): string => fs.readFileSync(path.join(process.cwd(), 'client-mod', f), 'utf8');

test('a mine with a floor does not explore, and the setting is given back at its end', (t) => {
  const java = read('src/claudebridge/Handlers.java');
  const fn = java.slice(java.indexOf('s.register("mine",'), java.indexOf('s.register("farm",'));
  t.true(fn.length > 0);
  t.regex(fn, /var explore = baritone\.api\.BaritoneAPI\.getSettings\(\)\.exploreForBlocks;\s+boolean exploreBefore = explore\.value;/);
  t.regex(fn, /if \(Protection\.mineFloor != Integer\.MIN_VALUE\) explore\.value = false;/);
  // set before the miner starts (its first scan cancels at once when nothing is left and exploring is off)
  t.true(fn.indexOf('explore.value = false') < fn.indexOf('getMineProcess().mineByName('));
  // and given back with the floor in the end handler
  const end = fn.slice(fn.indexOf('reason -> {'));
  t.regex(end, /Protection\.mineFloor = Integer\.MIN_VALUE;\s+explore\.value = exploreBefore;/);
});

test('the floor itself still prunes the miner\'s targets', (t) => {
  const java = read('src/claudebridge/Protection.java');
  t.regex(java, /public static List<BlockPos> mineTargets\(List<BlockPos> locs\) \{\s+locs = mineAbove\(locs, mineFloor\);/);
});
