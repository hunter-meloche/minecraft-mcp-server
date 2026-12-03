import test from 'ava';
import fs from 'fs';
import path from 'path';

// The bridge's click guard (client-mod Hazards.java, HazardUseMixin: every right click the client makes). Here, the
// stray placement rule: Baritone opens a gate or a door by a right click on its crosshair, and with a block in hand that
// the click's block does not take (the wall beside the gate), the block goes down there. On Dec 3 the villager hall's
// lectern, in hand after the reroll's put-back, went down so by the hall's and the lock's gates three times: the
// librarian kept its job by those, so no reroll could be made. strayPlace is the rule with no Minecraft type in it; the
// port below is it line for line (checked against the compiled class in scratch: every combination of its six inputs),
// and the Java is pinned by the lines the rule stands on.

const mod = path.join(process.cwd(), 'client-mod', 'src', 'claudebridge');
const read = (f: string): string => fs.readFileSync(path.join(mod, f), 'utf8');

/** Hazards.strayPlace, ported. */
function strayPlace(who: string, blockItem: boolean, throwaway: boolean, clickTaken: boolean, sneaking: boolean, buildingOrFarming: boolean): string | null {
  if (who !== 'baritone' || !blockItem || throwaway || buildingOrFarming) return null;
  if (clickTaken && !sneaking) return null;
  return 'a block Baritone never places (not its scaffold, and no build or farm of its own going)';
}

test('strayPlace: a lectern Baritone\'s gate click would put down against the wall beside the gate is refused', (t) => {
  t.truthy(strayPlace('baritone', true, false, false, false, false));
  // a sneaking click on the gate itself skips the gate's use and goes to the item: refused too
  t.truthy(strayPlace('baritone', true, false, true, true, false));
});

test('strayPlace: Baritone\'s own placements and the bridge\'s go on', (t) => {
  // the gate itself takes the click: no placement
  t.is(strayPlace('baritone', true, false, true, false, false), null);
  // scaffold (its throwaway items), its builder's or its farm's blocks
  t.is(strayPlace('baritone', true, true, false, false, false), null);
  t.is(strayPlace('baritone', true, false, false, false, true), null);
  // not a block (a sword, a bucket: the hazard rule's)
  t.is(strayPlace('baritone', false, false, false, false, false), null);
  // the bridge's own place, Terraslicer, Gates, the use key
  for (const who of ['other: Interact', 'other: Terraslicer', 'other: Gates', 'key']) t.is(strayPlace(who, true, false, false, false, false), null, who);
});

test('the Java holds the rule as ported, and every click comes through it before the hazard check', (t) => {
  const java = read('Hazards.java');
  t.regex(java, /static String strayPlace\(String who, boolean blockItem, boolean throwaway, boolean clickTaken, boolean sneaking, boolean buildingOrFarming\) \{\s+if \(!"baritone"\.equals\(who\) \|\| !blockItem \|\| throwaway \|\| buildingOrFarming\) return null;\s+if \(clickTaken && !sneaking\) return null;\s+return "/);
  const refuse = java.slice(java.indexOf('public static boolean refuse('));
  const stray = refuse.indexOf('refuseStrayPlace(');
  t.true(stray > 0 && stray < refuse.indexOf('if (!isHazard(item)) return false;'), 'checked before the hazard rule returns');
  t.regex(java, /instanceof net\.minecraft\.world\.item\.BlockItem/);
  t.regex(java, /acceptableThrowawayItems\.value\.contains\(st\.getItem\(\)\)/);
  t.regex(java, /getBuilderProcess\(\)\.isActive\(\) \|\| b\.getFarmProcess\(\)\.isActive\(\)/);
  t.regex(java, /hand == InteractionHand\.MAIN_HAND && takesClick\(block\), sneaking\(mc, player\), own\)/);
  t.regex(read('mixin/HazardUseMixin.java'), /method = "useItemOn"[\s\S]*Hazards\.refuse\(player, hand, hit\)/);
});
