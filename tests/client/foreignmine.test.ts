import test from 'ava';
import fs from 'fs';
import path from 'path';

// No mine targets by someone's build on the surface. Within Protection's RADIUS (24) of one Baritone may break no kind
// its box holds (Foreign.typesNear: the stone and dirt round it too) and places nothing within 8 of it, so ore was all
// it could dig there. Live Dec 2 (15:12Z) a surface coal run followed a coal vein 6 deep beside two chests at
// (-610, 59, 2180) and (-607, 59, 2177) and stood at its bottom, (-615, 58, 2190), in a pocket of the vein's 7 cells:
// every walk home "Stopped 67 blocks from home ... after 1s" (a path map of 12 nodes) for hours. Here, that the miner's
// targets are pruned by Foreign.nearSurface at that radius, with the same reach as typesNear's.

const read = (f: string): string => fs.readFileSync(path.join(process.cwd(), 'client-mod', f), 'utf8');

test('the miner\'s targets leave out ore within the no-break radius of a build on the surface', (t) => {
  const prot = read('src/claudebridge/Protection.java');
  const pub = prot.slice(prot.indexOf('public static List<BlockPos> mineTargets(List<BlockPos> locs)'), prot.indexOf('static volatile int mineFloor'));
  t.regex(pub, /List<BlockPos> clear = byNoBuild\(kept, RADIUS\);/);
  t.regex(pub, /return clear;/);
  const by = prot.slice(prot.indexOf('static List<BlockPos> byNoBuild('));
  t.regex(by, /boolean off = Foreign\.nearSurface\(p, radius\);/);
  // the same radius as the kind rule's (typesNear is called with RADIUS in both places that apply it)
  t.is((prot.match(/Foreign\.typesNear\(me, RADIUS\)/g) ?? []).length, 2);
});

test('nearSurface reaches as far as typesNear: across the ground, and on the build\'s levels give or take the radius, surface builds only', (t) => {
  const java = read('src/claudebridge/Foreign.java');
  const near = java.slice(java.indexOf('static boolean nearSurface('), java.indexOf('static double nearest('));
  t.regex(near, /!z\.surface \|\| z\.flatDistance\(p\.getX\(\), p\.getZ\(\)\) > radius/);
  t.regex(near, /p\.getY\(\) < z\.y1 - radius \|\| p\.getY\(\) > z\.y2 \+ radius/);
  const types = java.slice(java.indexOf('static Set<Block> typesNear('), java.indexOf('static boolean nearSurface('));
  t.regex(types, /z\.flatDistance\(me\.getX\(\), me\.getZ\(\)\) > radius/);
  t.regex(types, /me\.getY\(\) < z\.y1 - radius \|\| me\.getY\(\) > z\.y2 \+ radius/);
});
