import type { Pos, WorldMemory } from './memory.js';
import { zoneDistance, type Zone } from './courtesy.js';
import { clock } from './idlelog.js';
import { cellOf } from './boatroute.js';
import { WORK_AT } from './schedule.js';
// (fetch.ts reads this file only inside its functions, and this one reads it only inside its own: either loads first)
import { FRESH_FREE, GAME_DAY } from './fetch.js';

/**
 * Villages for the villager move (P5c of the progression plan): where they are (remembered from any walk: a bell, a
 * village's beds and job sites, villagers seen), the players seen anywhere (the courtesy judge reads them), the hall's
 * count, and the courtesy judge itself. On a shared server a whole village belongs to whoever uses it, and is left
 * alone, only when (the user's word of Nov 20: "The bot doesn't need to be this careful. A player utilizing it should
 * know to give them some distance") it lies within 256 of the world spawn, or two or more of its villagers are named,
 * traded with, on a lead or riding something (a trading setup in use). A villager penned in, a player seen by it, a
 * player's sign or banner by it, another build beside it: noted in its verdict, no longer someone's. Only from a village
 * of 5 villagers or more, only an unemployed adult (never a nitwit, a baby, one by a job site it may be taking, nor one
 * named, traded with, on a lead, riding or penned in), one a move, and never with a player within 32 right then. The
 * move itself (the boat, the hall) is villagemove.ts's; the switch that lets it run is `villagerMoves` (off as it ships:
 * the lead turns it on and watches the first move).
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/**
 * How far from home villages are looked for and moved from: 384 was the user's word of Nov 13; on Nov 17 they let it go
 * to 640 (the eight bearings out to 384 found two villages, both judged someone's). A search out to 640 and back is
 * more than one day's work with its looks, and goes on from where it stopped the next run (`searched`); a move from out
 * there must come home with its villager by the day's end (villagemove.ts moveNeedMs), or it is not set out on.
 */
export const VILLAGE_RANGE = 640;
/** The fewest villagers a village has for one to be taken from it. */
export const VILLAGE_MIN = 5;
/** Within this of the world spawn every village is someone's (the server's spawn town and its neighbours). */
export const SPAWN_CLEAR = 256;
/** This many villagers of a village named, traded with, on a lead or riding something make it someone's (a setup in use). */
export const USED_VILLAGERS = 2;
/** No villager is taken with a player this near the bot or the village right then (the move's own look before it acts). */
export const PLAYER_NOW = 32;
/** A player seen this near a village, ever, is noted in its verdict (no longer someone's: version 4). */
export const PLAYER_CLEAR = 64;
/** Player-only markers this near the village's area are noted in its verdict (no longer someone's: version 4). */
export const MARKERS_NEAR = 16;
/** Another build of others this near the village's area (not its own houses) makes it someone's. */
export const ZONES_NEAR = 48;
/** The village's area: the box round its bell, beds, job sites and villagers, grown by this (its outer houses and fields). */
export const AREA_GROW = 24;
/**
 * The village's own marks: its bell, and the beds and job sites chained to it, each within CHAIN of the bell or of
 * another chained one, and within VILLAGE_REACH of the bell (about how far a village reaches from its meeting point).
 * A player's house by a village has a bed and a barrel too: one farther than CHAIN from all of the village's own is not
 * chained in, and its zone is another build.
 */
export const CHAIN = 32;
export const VILLAGE_REACH = 80;
/** A build (a zone) this near one of the village's own marks is one of its houses; any other near it is someone's. */
export const OWN_NEAR = 8;
/** The hall wants this many villagers (P5c moves them in until it has them; P5d breeds from there). */
export const HALL_WANTS = 3;
/** The hall's count is good this long; older, a move looks at the hall again before it goes. */
export const HALL_FRESH = 30 * MINUTE;
/** A villager that can walk to fewer cells than this round where it stands is penned in (a trading hall's cell, a pen). */
export const PENNED_ROOM = 24;
/** An unemployed villager this near a job site block may be taking the job: it is left be. */
export const JOB_NEAR = 2;
/** A village the boat found no way home from is tried again after this (the rails fallback, planned and off, is for it). */
export const NO_BOAT_WAIT = 24 * HOUR;
/**
 * A village too small, or not all seen, is looked at again after this (the boat's and the rails' rule; under the lure a
 * wait for what the look could not see holds its village to the next morning only: lureWaitHolds).
 */
export const WAIT_AGAIN = 6 * HOUR;
/** Under the lure a wait for the same reason doubles from the fourth in a row, up to this (a village too small is looked at weekly). */
export const WAIT_MAX = 7 * 24 * HOUR;
/**
 * The lure's wait on a village after a trip or a look there came to nothing (`site.fetch.kind`, idle-plan V 3.1): nobody
 * came to the first lure (6 h, doubling), no villager's way home or a job site of someone's by every way (72 h,
 * doubling), no unemployed adult (24 h and never doubling: a baby is an adult in 20 minutes), too late (no wait: it is
 * the clock's, not the village's). At most FETCH_WAIT_MAX.
 */
export const FETCH_WAIT: Readonly<Record<NonNullable<VillageSite['fetch']>['kind'], number>> = {
  'no claim': 6 * HOUR, 'no way': 72 * HOUR, rival: 72 * HOUR, 'no unemployed': 24 * HOUR, late: 0
};
export const FETCH_WAIT_MAX = 7 * 24 * HOUR;
/** A villager seen this near a lure of the bot's is no village's: it is at work there (fetchKeeps). */
const LURE_NEAR = 48;
/**
 * A pillager outpost (a build with an ominous banner, of nothing but what the game builds an outpost of) is danger, not
 * someone's: its pillagers spawn round it all day and shoot from 32 off (26.3 Pillager FOLLOW_RANGE). No villager by
 * it is taken, the boat's way home keeps this far off it, and the walks out and the looks round a village turn back
 * from one within this and a stop on, its banner read where it hangs about 96 round the bot (villagemove.ts
 * outpostNear: a move's walk out comes no nearer than about 40, a search's 56). One by a village is no outpost but a
 * player's trophy: another build to the judge (the game keeps outposts 10 chunks off a village).
 */
export const OUTPOST_CLEAR = 48;
/** Illagers (an outpost's, a patrol's, a raid's): one seen this near a village's area makes the move wait for another day. */
export const ILLAGER = /^(pillager|vindicator|evoker|illusioner|ravager)$/;
/**
 * The judge's version on a verdict (`judged.v`). Version 2 (the user's word of Nov 17): a village's own outbuildings
 * (village-made, in its area) are its own. Version 3 (the user's word of Nov 17, said again once told that an ominous
 * banner by a village is likely a player's raid trophy: "Ignore it"): an ominous banner is no player's mark. A word of
 * someone's given before the version that changed its rule may be wrong under it: such a site is looked at and judged
 * again, once (rejudge: REJUDGE_BEFORE). Version 4 (the user's word of Nov 20: "The nearby village is indeed available.
 * The bot doesn't need to be this careful"): a whole village is someone's only near the spawn or with two or more of its
 * villagers named, traded with, on a lead or riding (`villager`); a villager penned in, a player seen, a player's
 * marker or banner, another build no longer decide (noted only).
 */
export const JUDGE_V = 4;
/**
 * The judge's version each rule of someone's last changed in: a word for it given before then is judged again
 * (rejudge). Another build: version 2, the outbuildings, and version 4; banners alone: version 3, the ominous ones, and
 * version 4; a player's marker, a player seen: version 4 (no longer someone's). A villager's word before version 4 is
 * judged again only for one penned in (rejudge): one named, riding, on a lead or traded with stays someone's.
 */
const REJUDGE_BEFORE: Partial<Record<TheirsRule, number>> = { build: JUDGE_V, banner: JUDGE_V, marker: JUDGE_V, player: JUDGE_V };
/** Villages kept that are not someone's (the newest); those judged someone's are kept apart, up to THEIRS_KEPT. */
const SITES = 8;
/**
 * Villages judged someone's, kept for good beside the others (the oldest go only past this many): one forgotten would be
 * judged again from scratch, the player who made it someone's perhaps forgotten too.
 */
const THEIRS_KEPT = 32;
/**
 * Player sightings kept: those that can bear on a village the rung may visit (within PLAYERS_FROM of the yard), the most
 * recently seen first past this many (a place seen again stays). Live, every look of every run in the overworld adds
 * one: 64 were a few hours of a friend walking about by the community chest, and the one by an unjudged village rolled off.
 */
const PLAYERS = 512;
const PLAYERS_FROM = VILLAGE_RANGE + AREA_GROW + PLAYER_CLEAR;
/** Sightings within this of a known village are that village. */
export const SAME_VILLAGE = 64;
/** Player sightings within this of each other are one place (the newest time kept). */
const SAME_PLAYER = 16;
/** A villager seen this far outside the yard is out in the world (the hall's own, strayed out of it, are not a village). */
const OUT_OF_YARD = 48;

/** A villager's job site blocks (26.3): an unemployed villager by one may be about to take it. */
export const JOB_SITE = /^(lectern|composter|barrel|blast_furnace|smoker|cartography_table|brewing_stand|cauldron|water_cauldron|lava_cauldron|powder_snow_cauldron|fletching_table|grindstone|loom|smithing_table|stonecutter)$/;
/**
 * What a natural village is built of, of the blocks the bridge's scans record (Foreign.MARKER): every such block in
 * the 26.3 jar's village pieces (data/minecraft/structure/village/**: all five kinds of village, their streets, decor
 * and lamps), with the crops its farms' processors put in (carrots, potatoes, beetroots, melon and pumpkin stems) and
 * the hay its decor piles. Not here, though some pieces hold them: a chest, a sign (two taiga houses), a banner (the
 * savanna's): an outbuilding with one of those is no village's to the judge, the courteous side (the user's word, Nov
 * 17: "no chest, sign, banner or other block only a player puts down"). A build in a village's area of these alone,
 * near its own marks, is one of its outbuildings (a stable, a hay pile, a lamp, a pen), not another build.
 */
export const VILLAGE_MADE: ReadonlySet<string> = new Set([
  'acacia_door', 'acacia_fence', 'acacia_fence_gate', 'acacia_planks', 'acacia_pressure_plate', 'acacia_slab', 'acacia_stairs', 'barrel', 'bell', 'blast_furnace',
  'blue_bed', 'blue_carpet', 'bookshelf', 'brewing_stand', 'bricks', 'campfire', 'cartography_table', 'chiseled_sandstone', 'cobblestone_slab', 'cobblestone_stairs',
  'cobblestone_wall', 'composter', 'crafting_table', 'cut_sandstone', 'cyan_bed', 'diorite_slab', 'diorite_stairs', 'diorite_wall', 'farmland', 'fletching_table',
  'furnace', 'glass_pane', 'granite_stairs', 'granite_wall', 'green_bed', 'green_carpet', 'grindstone', 'hay_block', 'iron_bars', 'jungle_button', 'jungle_door',
  'jungle_fence', 'jungle_fence_gate', 'jungle_trapdoor', 'ladder', 'lantern', 'lectern', 'light_blue_glazed_terracotta', 'light_gray_wool', 'lime_bed', 'lime_carpet',
  'lime_glazed_terracotta', 'loom', 'melon_stem', 'oak_door', 'oak_fence', 'oak_fence_gate', 'oak_planks', 'oak_pressure_plate', 'oak_slab', 'oak_stairs',
  'oak_trapdoor', 'orange_bed', 'orange_carpet', 'orange_glazed_terracotta', 'orange_stained_glass_pane', 'potted_cactus', 'potted_dandelion', 'potted_dead_bush',
  'potted_poppy', 'potted_spruce_sapling', 'pumpkin_stem', 'purple_bed', 'purple_carpet', 'red_bed', 'red_carpet', 'sandstone_slab', 'sandstone_stairs',
  'sandstone_wall', 'smithing_table', 'smoker', 'smooth_sandstone', 'smooth_sandstone_slab', 'smooth_sandstone_stairs', 'smooth_stone', 'smooth_stone_slab',
  'spruce_door', 'spruce_fence', 'spruce_fence_gate', 'spruce_planks', 'spruce_pressure_plate', 'spruce_slab', 'spruce_stairs', 'spruce_trapdoor', 'stone_bricks',
  'stone_button', 'stonecutter', 'stripped_acacia_log', 'stripped_oak_log', 'stripped_oak_wood', 'stripped_spruce_log', 'stripped_spruce_wood', 'torch',
  'wall_torch', 'water_cauldron', 'wheat', 'white_bed', 'white_carpet', 'white_glazed_terracotta', 'white_stained_glass_pane', 'white_wool', 'yellow_bed',
  'yellow_carpet', 'yellow_glazed_terracotta', 'yellow_stained_glass_pane', 'yellow_wool',
  'carrots', 'potatoes', 'beetroots', 'attached_melon_stem', 'attached_pumpkin_stem'
]);
/**
 * What a pillager outpost is built of, of the scans' markers (the jar's data/minecraft/structure/pillager_outpost/**:
 * the watchtower, its plate and features), its white wall banners all ominous ones (the bridge tells them apart:
 * Foreign.java). Anything else in a build with an ominous banner (a hopper, a rail, a player's banner) is someone's raid
 * farm, another build.
 */
export const OUTPOST_MADE: ReadonlySet<string> = new Set([
  'birch_planks', 'chest', 'cobblestone_slab', 'cobblestone_stairs', 'cobblestone_wall', 'crafting_table', 'dark_oak_fence', 'dark_oak_planks', 'dark_oak_slab',
  'dark_oak_stairs', 'hay_block', 'mossy_cobblestone_slab', 'mossy_cobblestone_stairs', 'mossy_cobblestone_wall', 'torch', 'white_wall_banner', 'white_wool'
]);
const BANNER = /_banner$/;
/** What tells a village from the scans' markers: its bell, its beds, its job sites. */
export const VILLAGE_MARK = /^(bell|.*_bed|lectern|composter|barrel|blast_furnace|smoker|cartography_table|brewing_stand|cauldron|water_cauldron|fletching_table|grindstone|loom|smithing_table|stonecutter)$/;
/**
 * What only a player puts down: no village (no structure the world makes round one) has it. Signs, rails, redstone and
 * its parts, a portal, the blocks of a player's base (concrete, shulker boxes, beacons, ender chests, enchanting
 * tables), buttons, banners, candles, coloured glass, iron doors, the soul and copper lights. Lanterns, anvils, campfires,
 * barrels, bookshelves and the rest of a village's own furnishing are not here.
 */
export const PLAYER_ONLY = new RegExp('^(.*_sign|.*_wall_sign|.*_hanging_sign|.*_wall_hanging_sign|rail|powered_rail|detector_rail|activator_rail'
  + '|redstone_wire|redstone_torch|redstone_wall_torch|repeater|comparator|redstone_lamp|observer|piston|sticky_piston|hopper|dropper|dispenser'
  + '|lever|target|daylight_detector|tripwire_hook|note_block|crafter|nether_portal|tnt|slime_block|honey_block|beacon|ender_chest|respawn_anchor'
  + '|lodestone|.*shulker_box|.*_concrete|.*_concrete_powder|enchanting_table|jukebox|end_rod|[a-z_]*copper_bulb|.*_button|.*_banner|.*_wall_banner'
  + '|.*_candle|candle|tinted_glass|.*_stained_glass|.*_stained_glass_pane|iron_door|iron_trapdoor|soul_torch|soul_wall_torch|soul_lantern)$');

/** A creature as world.entities reports it, with what the judge reads. */
export interface Seen {
  id: number;
  name: string;
  position?: Pos;
  distance?: number;
  baby?: boolean;
  named?: boolean;
  customName?: string;
  tamed?: boolean;
  leashed?: boolean;
  vehicle?: string;
  vehicleId?: number;
  /** a villager's job ('none' unemployed, 'nitwit'), level and biome type */
  profession?: string;
  level?: number;
  /** a villager's trade xp, where reported (26.3 syncs no villager's xp to the client: none from the bridge today) */
  xp?: number;
  type?: string;
  /** a boat or minecart: the bot's own (vehicle.place's), its riders' ids (front seat first) */
  own?: boolean;
  /** the game's own id for it: a boat's or a minecart's before the S0 jar of Nov 25, every row's since (a ward is keyed by it: fetch.ts) */
  uuid?: string;
  passengers?: number[];
  /** a creature asleep (in its bed): true only then, never false (the S0 jar's world.entities) */
  sleeping?: boolean;
}

/** One village as remembered. */
export interface VillageSite {
  /** its middle: the bell, else where its villagers or beds were seen */
  x: number; y: number; z: number;
  /** what was seen there at the last look */
  bells?: number; beds?: number; jobs?: number; villagers?: number;
  seenAt: number;
  /**
   * the courtesy judge's last word: `free` (villagers may be taken), `theirs` (someone's: left alone, for good), `wait`
   * (too small, or not all of it seen: looked at again after WAIT_AGAIN; under the lure one for what the look could not
   * see at the next morning: lureWaitHolds)
   */
  judged?: {
    at: number; kind: 'free' | 'theirs' | 'wait'; why: string;
    /**
     * which rule gave a word of someone's (`spawn`; `villager`: from version 4 two or more villagers named, traded with,
     * on a lead or riding, before it one villager so or penned in; older rules, judged again since version 4: `build`
     * another build by it, `banner` banners alone were what only a player puts down, `marker`, `player`), and the
     * judge's version (JUDGE_V; none: before it)
     */
    rule?: TheirsRule; v?: number;
    /** under the lure, a wait word's count of equal ones in a row (the same reason, its numbers aside): from the fourth its wait doubles (waitAgain) */
    n?: number;
    /** under the lure, a wait for what the look could not see (the verdict's `unseen`: not all of it, its bell): held to the next morning (lureWaitHolds) */
    unseen?: true;
  };
  /** no boat way home found from it (the rails fallback's): why, and when (tried again after NO_BOAT_WAIT) */
  noBoat?: { at: number; why: string };
  /** the rails fallback's dry run then (railroute.ts: planned only, never laid): its plan in short, or why none */
  rails?: { at: number; ok: boolean; text: string };
  /** villagers brought home from it */
  moved?: number;
  /**
   * the lure's last trip or look there that came to nothing (fetch.ts, lure.ts): why, its kind and how many in a row
   * (siteOpen waits by the kind, doubling with `n`), and what a dry run measured of the way: the corridor's cells home
   * and the walk out's seconds (the clock's `need` counts on them once known)
   */
  fetch?: { at: number; ok: boolean; kind: 'no claim' | 'no unemployed' | 'no way' | 'rival' | 'late'; why: string; n: number; pathLen?: number; outS?: number };
  /** the villagers counted at the last WHOLE look and the takes since: the floor a lure trip keeps (fetch.ts floorOk) */
  whole?: { at: number; villagers: number; takes: number };
  /**
   * under the lure, the last look that saw only part of the village and left the free word of its whole look standing
   * (freeStands): when, the chunks it saw of how many, and how many such looks in a row since that word, and the ground
   * those looks judged on (the whole look's area and each one's own: judgeOnWhole), a sighting in which is this village
   * (covers) as in the area. Dropped with the next word written. It holds the next look to a morning as a wait for what
   * a look could not see would (partHolds)
   */
  partial?: { at: number; chunks: number; of: number; n: number; area?: { x1: number; z1: number; x2: number; z2: number } };
  /**
   * its area as the judge last saw it (the box round its bell, beds, job sites and villagers, grown by AREA_GROW): a
   * sighting or a bell in it is this village, whatever its distance from the middle
   */
  area?: { x1: number; z1: number; x2: number; z2: number };
}

/** Kept in brain.json per world (world.villages). */
export interface VillagesMemory {
  sites: VillageSite[];
  /** players seen in the overworld: where and when (the newest of each place), the latest PLAYERS */
  players: { x: number; y: number; z: number; at: number }[];
  /** the hall as last counted: villagers inside its box, and when */
  hall?: { count: number; at: number };
  /** the last move's word */
  last?: { at: number; text: string; moved: boolean };
  /**
   * What a move dug out and has not put back yet (the hall's wall, the yard's fence, what stood on its posts): the block
   * each held, in the order to put them back. Written before each dig, so a run cut short leaves it for `close up`
   */
  open?: { at: Pos; block: string }[];
  /** the bot's own boat out in the world (vehicle.place's uuid, and where): a move cut short left it there */
  boat?: { uuid: string; at: Pos; since: number };
  /**
   * how far out each bearing's search has looked (blocks from home), and when: a search out to 640 that the day cut
   * short goes on from there the next run (dropped once the bearing is done, or turned back from)
   */
  searched?: Record<string, { out: number; at: number }>;
}

/** Which of the judge's rules made a village someone's. */
export type TheirsRule = 'spawn' | 'player' | 'marker' | 'banner' | 'villager' | 'build';

/**
 * A word of someone's the judge of today may undo (pure), read from the rule kept, or, for a word older than the rules
 * kept, from what it said. Since version 4 (the user's word of Nov 20: "The nearby village is indeed available. The bot
 * doesn't need to be this careful") a whole village is someone's only near the world spawn or with a trading setup in
 * use (two or more villagers named, traded with, on a lead or riding): every older word for another build, a player's
 * marker or banner, a player seen, or a villager penned in is looked at and judged again, once. Live: the west village
 * (-693, 69, 2262), someone's on Nov 20 for one villager penned in, and the north-west one (-748, 64, 1874) for one
 * white_wall_banner. A word for the spawn, a villager named, riding, on a lead or traded with (the setup rule's older
 * form), or any word of today's judge stays for good.
 */
export function rejudge(s: Pick<VillageSite, 'judged'>): boolean {
  const j = s.judged;
  if (!j || j.kind !== 'theirs') return false;
  // (one with no word at all: only a damaged brain.json has that, and it must not throw in the gates or the status)
  const why = typeof j.why === 'string' ? j.why : '';
  const rule = j.rule ?? (/^another build /.test(why) ? 'build' : /^what only a player puts down /.test(why) ? 'marker'
    : /^a player (was seen|came by) /.test(why) ? 'player' : / is penned in /.test(why) ? 'villager' : undefined);
  if (fin(j.v) && j.v >= JUDGE_V) return false;
  if (rule === 'villager') return / is penned in /.test(why);
  const before = rule && REJUDGE_BEFORE[rule];
  return !!before && !(fin(j.v) && j.v >= before);
}

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isPos = (p: unknown): p is Pos => !!p && fin((p as Pos).x) && fin((p as Pos).y) && fin((p as Pos).z);
const horiz = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

const areaOk = (a: VillageSite['area']): a is NonNullable<VillageSite['area']> => !!a && fin(a.x1) && fin(a.z1) && fin(a.x2) && fin(a.z2);
const inArea = (a: VillageSite['area'], p: { x: number; z: number }) => areaOk(a) && p.x >= a.x1 && p.x <= a.x2 && p.z >= a.z1 && p.z <= a.z2;
/**
 * A place that is this village: within SAME_VILLAGE of its middle, or inside the area its judge saw, or inside the
 * ground the part looks under its standing free word judged on (`partial.area`: freeStands, the area kept as the whole
 * look drew it). A site judged with no area (by the code before areas were kept, or someone's by a player seen:
 * noteSeen before version 4) reaches SAME_VILLAGE + AREA_GROW, about the area a judge draws: live, the village judged
 * someone's on Nov 15 has none and is never judged again, and its villagers stand 70 and more from its bell (a site made
 * for them was a trip out for nothing). Live on Nov 29 the west village's villagers stood at x -763, its whole look's
 * area from x -760: a site of their own, not judged, had a look the same day after each part look.
 */
const covers = (s: VillageSite, p: { x: number; z: number }) => horiz(s, p) <= SAME_VILLAGE || inArea(s.area, p) || inArea(s.partial?.area, p)
  || (!!s.judged && !areaOk(s.area) && horiz(s, p) <= SAME_VILLAGE + AREA_GROW);

/**
 * The site a place belongs to (pure): the first within SAME_VILLAGE of it, else a judged one that covers it (a village
 * is wider than SAME_VILLAGE: live on Nov 15 its villagers stood 40 and 60 from its bell).
 */
export function siteFor(sites: readonly VillageSite[], p: { x: number; z: number }): VillageSite | undefined {
  return sites.find(q => horiz(q, p) <= SAME_VILLAGE) ?? sites.find(q => q.judged && covers(q, p));
}

type Box = NonNullable<VillageSite['area']>;
/** Two boxes joined (pure): `a` (none: just `b`) grown to hold `b`. */
export const joinAreas = (a: VillageSite['area'], b: Box): Box =>
  (areaOk(a) ? { x1: Math.min(a.x1, b.x1), z1: Math.min(a.z1, b.z1), x2: Math.max(a.x2, b.x2), z2: Math.max(a.z2, b.z2) } : { x1: b.x1, z1: b.z1, x2: b.x2, z2: b.z2 });
/**
 * All the ground a site covers, as a box (pure): its area, and round its middle SAME_VILLAGE, or SAME_VILLAGE +
 * AREA_GROW judged with no area. A site someone's that moves (to a bell) or takes an area keeps this as its area: the
 * ground round where it stood stays someone's.
 */
export function reachOf(s: VillageSite): Box {
  const r = s.judged && !areaOk(s.area) ? SAME_VILLAGE + AREA_GROW : SAME_VILLAGE;
  return joinAreas(s.area, { x1: s.x - r, z1: s.z - r, x2: s.x + r, z2: s.z + r });
}
/**
 * The ground a look at a site is reckoned on before it sets out (pure): the area its judge last saw, else all the
 * ground the site covers (reachOf). villagemove.ts lookPlan counts a whole look's viewpoints on it.
 */
export const lookArea = (s: VillageSite): Box => (areaOk(s.area) ? { x1: s.area.x1, z1: s.area.z1, x2: s.area.x2, z2: s.area.z2 } : reachOf(s));

/**
 * Which site each one a write folded went into (foldSites in place): the run that holds a site folded away reads its
 * village's word from the one it went into, not from whichever site is nearest (one not judged, ahead of it in the list,
 * would say nothing of someone's).
 */
const foldedTo = new WeakMap<VillageSite, VillageSite>();
/** The site a write folded `s` into, or undefined (never folded). */
export const foldedInto = (s: VillageSite): VillageSite | undefined => foldedTo.get(s);
/**
 * Where a site a run holds is now (pure but for the folds' record): itself while among `sites`, else the one a write
 * folded it into (and on, where that one was folded in turn); undefined when it is gone (forgotten, trimmed).
 */
export function siteNow(sites: readonly VillageSite[], s: VillageSite): VillageSite | undefined {
  const seen = new Set<VillageSite>();
  for (let q: VillageSite | undefined = s; q && !seen.has(q); q = foldedTo.get(q)) {
    if (sites.includes(q)) return q;
    seen.add(q);
  }
  return undefined;
}

/**
 * One village, one site (pure but for `inPlace`, the writes' own): a site within SAME_VILLAGE of a judged one, or inside
 * its area, or with the judged one inside its own, is that village, and is folded into it: its counts kept (the most
 * seen of each), its moves added, the newer of their boat and rails words kept, the areas joined, the position the
 * bell's; a site someone's never covers less for it (reachOf: what it and a site someone's folded into it reached is
 * its area). Someone's comes first (a village one site of which is someone's is someone's: the courteous side), then the
 * newest verdict. Live on Nov 15 the look round a village noted two sites from its villagers (40 and 60 from its bell) a
 * minute before the judge wrote the bell's site someone's, and the next run set out for one of them, 192 out. Each site
 * is judged against the judged one as folded so far, both ways (a site someone's by a player seen has no area, and may
 * lie in a newer free one's), and the fold goes round again until nothing more folds (one moved to a bell, or grown by
 * an area, reaches a site it passed over): the gates' copy and the write fold alike. `inPlace`: the site kept is
 * written itself (a run holds it across its awaits); else a copy is (the gates write nothing). Returns the sites kept,
 * in their order, and which kept site each folded one went into.
 */
function foldSites(sites: VillageSite[], inPlace: boolean): { sites: VillageSite[]; into: Map<VillageSite, VillageSite> } {
  const into = new Map<VillageSite, VillageSite>();
  // (someone's for good before someone's to be judged again: a fold keeps the first one's word, and a player seen by
  // one site of a village must not be lost to the newer word of another site's stable)
  const weight = (s: VillageSite) => (s.judged!.kind !== 'theirs' ? 0 : rejudge(s) ? 1 : 2);
  const judged = sites.filter(s => s.judged).sort((a, b) => weight(b) - weight(a) || b.judged!.at - a.judged!.at);
  if (!judged.length) return { sites, into };
  const rank = new Map(judged.map((s, i) => [s, i] as const));
  const kept = new Map<VillageSite, VillageSite>();
  // (a site as folded so far: the gates' copy, or the site itself)
  const cur = (s: VillageSite) => kept.get(s) ?? s;
  for (let grew = true; grew;) {
    grew = false;
    for (const t of judged) {
      if (into.has(t)) continue;
      for (const s of sites) {
        // (never into one that comes after it: someone's first, then the newest word)
        if (s === t || into.has(s) || (rank.get(s) ?? judged.length) < rank.get(t)!) continue;
        const c = cur(s);
        if (!covers(cur(t), c) && !covers(c, cur(t))) continue;
        let m = kept.get(t);
        if (!m) { m = inPlace ? t : { ...t }; kept.set(t, m); }
        // (the bell's place: a site from villagers seen takes the bell of one folded into it)
        const moves = !m.bells && !!c.bells;
        // (someone's keeps all the ground it covered: moved to the bell, or its reach with no area given up for one, the
        // box round where it stood is its area first; a site someone's folded into it brings its own reach along. Else
        // the ground round a site someone's by a player seen opened up to a new site the rung went to)
        if (m.judged?.kind === 'theirs' && (moves || !areaOk(m.area))) m.area = reachOf(m);
        if (moves) { m.x = c.x; m.y = c.y; m.z = c.z; }
        for (const k of ['bells', 'beds', 'jobs', 'villagers'] as const) if (fin(c[k])) m[k] = Math.max(m[k] ?? 0, c[k]!);
        m.seenAt = Math.max(m.seenAt, c.seenAt);
        if (fin(c.moved) && c.moved > 0) m.moved = (m.moved ?? 0) + c.moved;
        if (c.noBoat && fin(c.noBoat.at) && (!m.noBoat || c.noBoat.at > m.noBoat.at)) m.noBoat = c.noBoat;
        if (c.rails && fin(c.rails.at) && (!m.rails || c.rails.at > m.rails.at)) m.rails = c.rails;
        // (the lure's words, the newer of each: a trip's that came to nothing, and the count of a whole look)
        if (c.fetch && fin(c.fetch.at) && (!m.fetch || !fin(m.fetch.at) || c.fetch.at > m.fetch.at)) m.fetch = c.fetch;
        if (c.whole && fin(c.whole.at) && (!m.whole || !fin(m.whole.at) || c.whole.at > m.whole.at)) m.whole = c.whole;
        if (c.partial && fin(c.partial.at) && (!m.partial || !fin(m.partial.at) || c.partial.at > m.partial.at)) m.partial = c.partial;
        const add = c.judged?.kind === 'theirs' ? reachOf(c) : areaOk(c.area) ? c.area : undefined;
        if (add) m.area = joinAreas(m.area, add);
        into.set(s, t);
        grew = true;
      }
    }
  }
  if (!into.size) return { sites, into };
  // (a judged site folded into another after it took some in: those go on into that one)
  const root = (s: VillageSite): VillageSite => { let t = into.get(s)!; while (into.has(t)) t = into.get(t)!; return t; };
  const went = new Map([...into.keys()].map(s => [s, cur(root(s))] as const));
  if (inPlace) for (const [s, t] of went) foldedTo.set(s, t);
  return { sites: sites.filter(s => !went.has(s)).map(cur), into: went };
}

/** The sites kept (pure): every one judged someone's (the newest THEIRS_KEPT), and the newest SITES of the rest, in their order. */
function trimSites(sites: VillageSite[]): VillageSite[] {
  const theirs = sites.filter(s => s.judged?.kind === 'theirs');
  if (theirs.length <= THEIRS_KEPT && sites.length - theirs.length <= SITES) return sites;
  const keep = new Set([...theirs.slice(-THEIRS_KEPT), ...sites.filter(s => s.judged?.kind !== 'theirs').slice(-SITES)]);
  return sites.filter(s => keep.has(s));
}

/** The sightings kept (pure): those within PLAYERS_FROM of the yard (all, with no yard), the PLAYERS seen most lately, in their order. */
function trimPlayers<T extends { x: number; z: number; at: number }>(players: T[], yard?: WorldMemory['yard']): T[] {
  const near = yard ? players.filter(p => Math.max(yard.x1 - p.x, 0, p.x - yard.x2, yard.z1 - p.z, p.z - yard.z2) <= PLAYERS_FROM) : players;
  if (near.length <= PLAYERS) return near;
  const keep = new Set([...near].sort((a, b) => b.at - a.at).slice(0, PLAYERS));
  return near.filter(p => keep.has(p));
}

function clean(raw: unknown, yard?: WorldMemory['yard'], inPlace = false): VillagesMemory {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<VillagesMemory>;
  const sites = Array.isArray(r.sites) ? trimSites(foldSites(r.sites.filter(s => isPos(s) && fin(s.seenAt)), inPlace).sites) : [];
  const players = Array.isArray(r.players) ? trimPlayers(r.players.filter(p => isPos(p) && fin(p.at)), yard) : [];
  const out: VillagesMemory = { sites, players };
  if (r.hall && fin(r.hall.count) && fin(r.hall.at)) out.hall = { count: r.hall.count, at: r.hall.at };
  if (r.last && fin(r.last.at) && typeof r.last.text === 'string') out.last = { at: r.last.at, text: r.last.text, moved: !!r.last.moved };
  if (Array.isArray(r.open)) {
    const open = r.open.filter(o => o && isPos(o.at) && typeof o.block === 'string');
    if (open.length) out.open = open;
  }
  if (r.boat && typeof r.boat.uuid === 'string' && isPos(r.boat.at) && fin(r.boat.since)) out.boat = r.boat;
  if (r.searched && typeof r.searched === 'object') {
    const searched = Object.fromEntries(Object.entries(r.searched).filter(([, q]) => q && fin(q.out) && fin(q.at) && q.out > 0 && q.out < VILLAGE_RANGE));
    if (Object.keys(searched).length) out.searched = searched;
  }
  return out;
}

/**
 * The villages' memory, made whole in the world (a write: runs only, never a gate). The same object every time, made
 * whole in place: a run holds it across its awaits, and a look round (noteSeen) may come in between. A village's sites
 * are folded into its judged one here (foldSites), that site itself written.
 */
export function villagesOf(world: WorldMemory): VillagesMemory {
  const c = clean(world.villages, world.yard, true);
  const v = world.villages && typeof world.villages === 'object' ? world.villages : (world.villages = c);
  if (v === c) return v;
  v.sites = c.sites;
  v.players = c.players;
  for (const key of ['hall', 'last', 'open', 'boat', 'searched'] as const) {
    if (c[key] === undefined) delete v[key];
    else (v as unknown as Record<string, unknown>)[key] = c[key];
  }
  return v;
}

/** The same to read only (the gates): a world without it reads empty, and nothing is written. */
export function peekVillages(world: WorldMemory): VillagesMemory {
  return clean(world.villages, world.yard);
}

/** The villager-moves switch: the move runs only while it is true (off, undefined, as it ships). */
export const movesOn = (world: WorldMemory): boolean => world.villagerMoves === true;
/**
 * The method switch (villager-moves {method}, fetch.ts FetchMemory.method): the job-site lure (idle-plan V) only when it
 * says so; absent, as it ships, or 'boat': the boat's move as before. Read where it stands, nothing made (the gates ask it).
 */
export const lureOn = (world: WorldMemory): boolean => (world.fetch as { method?: unknown } | undefined)?.method === 'lure';

// ------------------------------------------------------------------------------------------------ sightings

/**
 * What a look round (world.entities) saw, remembered: every player (where and when: the judge notes one seen within 64
 * of a village, but since version 4 it no longer makes the village someone's), and villagers out in the world (outside
 * the yard, its hall's aside), as a village site where none is known within SAME_VILLAGE, nor a judged one whose area
 * holds them (siteFor: its count kept to the most seen). Overworld only. Returns whether anything was written.
 */
export function noteSeen(world: WorldMemory, seen: readonly Seen[], now: number, dimension = 'overworld'): boolean {
  if (dimension !== 'overworld') return false;
  const players = seen.filter(e => e.name === 'player' && isPos(e.position));
  const yard = world.yard;
  const out = (p: Pos) => !yard || Math.max(yard.x1 - p.x, 0, p.x - yard.x2, yard.z1 - p.z, p.z - yard.z2) > OUT_OF_YARD;
  // (nor the fetch's own: its wards, and whoever works at a lure of the bot's)
  const keeps = fetchKeeps(world);
  const villagers = seen.filter(e => e.name === 'villager' && isPos(e.position) && out(e.position!) && !keeps(e));
  if (!players.length && !villagers.length) return false;
  const v = villagesOf(world);
  const spots = players.map(p => ({ x: Math.round(p.position!.x), y: Math.round(p.position!.y), z: Math.round(p.position!.z) }));
  for (const at of spots) {
    const near = v.players.find(q => horiz(q, at) <= SAME_PLAYER);
    if (near) { near.at = Math.max(near.at, now); continue; }
    v.players.push({ ...at, at: now });
  }
  v.players = trimPlayers(v.players, yard);
  for (const e of villagers) {
    const p = e.position!;
    const site = siteFor(v.sites, p);
    const here = villagers.filter(o => horiz(o.position!, p) <= SAME_VILLAGE).length;
    if (site) {
      site.villagers = Math.max(site.villagers ?? 0, here);
      site.seenAt = now;
      continue;
    }
    v.sites.push({ x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z), villagers: here, seenAt: now });
  }
  v.sites = trimSites(v.sites);
  return true;
}

/**
 * The villagers the fetch answers for (its wards, by uuid) and whoever stands within LURE_NEAR of a lure of the bot's (a
 * journal entry): never a village of their own. A ward led home from 180 out walks the last hops 50 to 100 off the
 * fence, where a look would found a "village" of it by the yard. Pure: world.fetch read as it stands, nothing made; a
 * world without one (as it ships) keeps no one back.
 */
function fetchKeeps(world: WorldMemory): (e: Seen) => boolean {
  const f: unknown = world.fetch;
  if (!f || typeof f !== 'object') return () => false;
  const { wards, journal } = f as { wards?: unknown; journal?: unknown };
  const ids = new Set<string>();
  for (const w of Array.isArray(wards) ? wards : []) {
    for (const k of [(w as { key?: unknown })?.key, (w as { uuid?: unknown })?.uuid]) if (typeof k === 'string') ids.add(k);
  }
  const lures = (Array.isArray(journal) ? journal : []).filter(e => (e as { k?: unknown })?.k === 'lure' && isPos((e as { at?: unknown }).at)).map(e => (e as { at: Pos }).at);
  if (!ids.size && !lures.length) return () => false;
  return e => (typeof e.uuid === 'string' && ids.has(e.uuid)) || (isPos(e.position) && lures.some(l => horiz({ x: l.x + 0.5, z: l.z + 0.5 }, e.position!) <= LURE_NEAR));
}

/**
 * A village's bell seen (and what is round it): its site, kept with the bell as its middle (a site from villagers seen
 * moves to its bell); one inside a judged village's area is that village, which stays where it is. Returns the site.
 */
export function noteVillage(world: WorldMemory, at: Pos, counts: { bells?: number; beds?: number; jobs?: number; villagers?: number }, now: number): VillageSite {
  const v = villagesOf(world);
  let site = v.sites.find(q => horiz(q, at) <= SAME_VILLAGE);
  if (site && counts.bells) { site.x = at.x; site.y = at.y; site.z = at.z; }
  site ??= siteFor(v.sites, at);
  if (!site) {
    site = { x: at.x, y: at.y, z: at.z, seenAt: now };
    v.sites.push(site);
    v.sites = trimSites(v.sites);
  }
  Object.assign(site, Object.fromEntries(Object.entries(counts).filter(([, n]) => fin(n))));
  site.seenAt = now;
  return site;
}

/**
 * The bells the bridge's scans have seen (foreign.marks: on any walk this client session, the cows' fetches out past
 * the leash among them), each a village site: within VILLAGE_RANGE of home, not in or by the yard. Returns how many
 * sites are new.
 */
export function noteBells(world: WorldMemory, bells: readonly { x: number; y: number; z: number }[], now: number, home: { x: number; z: number }): number {
  const yard = world.yard;
  const out = (p: Pos) => !yard || Math.max(yard.x1 - p.x, 0, p.x - yard.x2, yard.z1 - p.z, p.z - yard.z2) > OUT_OF_YARD;
  let fresh = 0;
  for (const b of bells) {
    const p = { x: Math.floor(b.x), y: Math.floor(b.y), z: Math.floor(b.z) };
    if (!isPos(p) || horiz(p, home) > VILLAGE_RANGE || !out(p)) continue;
    const known = !!siteFor(peekVillages(world).sites, p);
    noteVillage(world, p, { bells: 1 }, now);
    if (!known) fresh++;
  }
  return fresh;
}

/**
 * A village already judged (any word) or found with no boat way home, within SAME_VILLAGE of `p` or with `p` inside its
 * area: the side search walks on past it, as it would past nothing (its own variant goes to it while it is open: a
 * known village is never found afresh). Read as the gates read the sites (folded: siteOpen's), so the two agree. Pure.
 */
export function knownVillage(world: WorldMemory, p: { x: number; z: number }): VillageSite | undefined {
  return peekVillages(world).sites.find(s => (s.judged || s.noBoat) && covers(s, p));
}

/** The site of a variant (`village x,z`), or undefined. */
export function siteOf(world: WorldMemory, variant: string): VillageSite | undefined {
  const m = /^village (-?\d+),(-?\d+)$/.exec(variant);
  if (!m) return undefined;
  return (world.villages?.sites ?? []).find(s => s.x === Number(m[1]) && s.z === Number(m[2]));
}
export const variantOf = (s: { x: number; z: number }) => `village ${s.x},${s.z}`;

/**
 * The rails home as the gates read it (railshome.ts, which this file stays out of the imports of): the switch
 * (world.railsHome) and the village of the line under way, if any (world.rails.line.site).
 */
export interface RailsGate { on: boolean; line?: { x: number; z: number } }

/**
 * The rails fallback given up on for the boat's last failure there: its plan, made with that failure (at it or after),
 * found no way, or the line it kept was given up and taken back up. Pure.
 */
export const railsFailed = (site: VillageSite): boolean =>
  !!site.noBoat && !!site.rails && fin(site.rails.at) && site.rails.at >= site.noBoat.at
  && (site.rails.ok === false || (typeof site.rails.text === 'string' && site.rails.text.startsWith('given up and taken up')));

/**
 * How long the lure waits on a village after its last trip or look there came to nothing (`site.fetch`, pure): by the
 * kind (FETCH_WAIT), doubling with each such word in a row (`n`) up to FETCH_WAIT_MAX, but `no unemployed` (no doubling)
 * and `late` (none). A word that came to something (`ok`), or one with no time (written by hand), holds nothing: the
 * sanitizer of the villages does not read these words, so this is where they are read whole.
 */
export function fetchWait(f: unknown): number {
  if (!f || typeof f !== 'object') return 0;
  const r = f as Partial<NonNullable<VillageSite['fetch']>>;
  if (r.ok === true || !fin(r.at)) return 0;
  const kind = typeof r.kind === 'string' && Object.hasOwn(FETCH_WAIT, r.kind) ? r.kind : 'no claim';
  if (kind === 'no unemployed' || kind === 'late') return FETCH_WAIT[kind];
  const n = fin(r.n) && r.n > 1 ? Math.floor(r.n) : 1;
  return Math.min(FETCH_WAIT_MAX, FETCH_WAIT[kind] * 2 ** Math.min(n - 1, 16));
}

/** A wait word's doubling by its equal ones in a row (`n`; pure): 1 to the third, then 2, 4, 8... */
const twice = (j: { n?: unknown }): number => 2 ** Math.min((fin(j.n) && j.n > 3 ? Math.floor(j.n) : 3) - 3, 16);
/**
 * A wait word's own wait under the lure (pure): WAIT_AGAIN, doubling from the fourth equal word in a row (`judged.n`,
 * the same reason with its numbers aside) up to WAIT_MAX. A village of 4 is looked at every 6 h three times, then at 12,
 * 24, 48, 96 h and weekly: its babies grow up in 20 minutes, its count changes in days. A wait for what the look could
 * not see is held by the mornings instead (lureWaitHolds).
 */
export const waitAgain = (j: { n?: unknown }): number => Math.min(WAIT_MAX, WAIT_AGAIN * twice(j));

/** The judge's words for a wait on what the look could not see (judgeVillage's `unseen`): not all of it seen, its bell not seen. */
const UNSEEN_WHY = /^(not all of it seen yet|its bell not seen yet)\b/;
/**
 * A wait word for what the look could not see (pure): not all of the village seen yet, or its bell (the verdict's
 * `unseen`, judgeVillage). Written on the word under the lure (`judged.unseen`); a word written before it is read by
 * the judge's own words for it (live: the west village's of Nov 28 20:07Z, "not all of it seen yet (75 of 132 chunks)").
 */
export const unseenWait = (j: { kind?: unknown; why?: unknown; unseen?: unknown }): boolean =>
  j.kind === 'wait' && (j.unseen === true || (typeof j.why === 'string' && UNSEEN_WHY.test(j.why)));

/**
 * The game days a wait for what the look could not see holds its village under the lure (pure): 1, doubling from the
 * fourth equal word in a row as waitAgain's does (2, 4, 8...), and never more than WAIT_MAX's worth.
 */
export const unseenDays = (j: { n?: unknown }): number => Math.min(Math.ceil(WAIT_MAX / GAME_DAY), twice(j));

/**
 * Whether a wait word holds its village under the lure now (pure). A wait for what the look could not see (unseenWait:
 * not all of it, its bell) is for nothing the village is, and the next morning's whole look may see it all: it holds
 * the village to the next day's start (WORK_AT) and a game day (GAME_DAY) at most, and the look is offered again from
 * then, the rung's gate deciding whether it fits the day (villagemove.ts lookWhy). From the fourth equal word in a row
 * to the start of the day `unseenDays` on, that many game days at most, up to WAIT_MAX: a village that never shows its
 * bell does not draw a look every day for good. `tod`: the time of day now, which tells when today began (none: the game
 * days' time alone, which a night slept through stretches past its morning). Any other wait: waitAgain (6 h, doubling).
 * Live on Nov 28 the west village's "not all of it seen yet (75 of 132 chunks)" from a look the day's clock cut short
 * held it 6 h, 18 game days, though the next morning could have seen it whole.
 */
export function lureWaitHolds(j: Pick<NonNullable<VillageSite['judged']>, 'at' | 'kind' | 'why' | 'n' | 'unseen'>, now: number, tod?: number): boolean {
  const age = now - j.at;
  if (!unseenWait(j)) return age < waitAgain(j);
  const days = unseenDays(j);
  if (!(age < Math.min(WAIT_MAX, days * GAME_DAY))) return false;
  if (!fin(tod)) return true;
  // (today's start, real ms: the last WORK_AT before now. A night slept through jumps the clock from bedtime to 0, past
  // WORK_AT: today then began at the jump, some 25 s before 0, and a word of the day before is behind it all the same)
  const began = now - ((((tod - WORK_AT) % 24_000) + 24_000) % 24_000) * 50;
  return j.at >= began - (days - 1) * GAME_DAY;
}

/**
 * A site the rung may go to now: within range, not someone's (but for a word of someone's to be judged again, which is
 * gone to for a look: rejudge), no recent failure of the boat's way, not waiting. With the rails switch on (`rails`), a
 * recent failure of the boat's way is no wait: the move's no-boat branch keeps the rails line (the user, Nov 21), unless
 * the rails fallback failed there too (railsFailed) or a line is under way (one at a time). The village of the line
 * under way is never gone to: the rails rung owns it. Under the lure (`'lure'`, idle-plan V) the boat's and the rails'
 * words are never read (it takes neither way home): a wait word waits as it doubles (waitAgain), one for what the look
 * could not see to the next morning (lureWaitHolds, by `tod`, the time of day now), and the lure's own last word on the
 * village (`site.fetch`) waits by its kind (fetchWait). Pure.
 */
export function siteOpen(site: VillageSite, home: { x: number; z: number }, now: number, rails?: RailsGate | 'lure', tod?: number): boolean {
  if (horiz(site, home) > VILLAGE_RANGE) return false;
  if (rails === 'lure') {
    if (site.judged?.kind === 'theirs') return rejudge(site);
    if (site.judged?.kind === 'wait' && lureWaitHolds(site.judged, now, tod)) return false;
    const w = fetchWait(site.fetch);
    return !(w > 0 && now - site.fetch!.at < w);
  }
  if (rails?.line && covers(site, rails.line)) return false;
  if (site.judged?.kind === 'theirs') return rejudge(site);
  if (site.judged?.kind === 'wait' && now - site.judged.at < WAIT_AGAIN) return false;
  if (!(site.noBoat && now - site.noBoat.at < NO_BOAT_WAIT)) return true;
  return !!rails?.on && !rails.line && !railsFailed(site);
}

/**
 * The village's free word of today's judge (JUDGE_V), given on a look that saw it whole (the judge says free of no
 * other) less than FRESH_FREE ago, and the area it saw; else undefined (pure). Moved here for the lure (idle-plan V 5.2:
 * its PREP and its looks read it); railshome.ts keeps its own copy until its package is taken out.
 */
export function freshFree(site: VillageSite, now: number): { judged: NonNullable<VillageSite['judged']>; area: NonNullable<VillageSite['area']> } | undefined {
  const j = site.judged, a = site.area;
  if (!j || j.kind !== 'free' || !fin(j.v) || j.v < JUDGE_V || !fin(j.at) || now - j.at >= FRESH_FREE || now < j.at) return undefined;
  if (!areaOk(a)) return undefined;
  return { judged: { ...j }, area: { x1: a.x1, z1: a.z1, x2: a.x2, z2: a.z2 } };
}

/**
 * What a look leaves of the village's count for the lure's floor (fetch.ts floorOk; pure): a free word on a look that
 * saw all of it (every chunk of its area read: the judge says free of no other), with the villagers it counted in it and
 * no take since; anything else: undefined, and the count kept stands. One viewpoint sees a part of a village 126 x 121
 * (the west village, Nov 21): the trip morning's quick look must never lower the floor's count.
 */
export function wholeLook(look: Pick<VillageLook, 'looked'>, v: Verdict, now: number): VillageSite['whole'] {
  if (v.kind !== 'free' || !(look.looked.chunks >= look.looked.of)) return undefined;
  return { at: now, villagers: v.villagers, takes: 0 };
}

/**
 * A free word of a WHOLE look (pure): freshFree's (today's judge, under FRESH_FREE old), its floor's count written by
 * the same look (`whole`, at the word's own time: wholeLook). A free word with no such count (the boat's, a hand's)
 * gives PREP nothing to go on, and no look leaves it standing.
 */
export const wholeFree = (site: VillageSite, now: number): boolean => !!freshFree(site, now) && fin(site.whole?.at) && site.whole!.at === site.judged!.at;

const gist = (s: unknown) => String(s).replace(/-?\d+(\.\d+)?/g, '#');

/**
 * Under the lure, the village's site whose free word a look leaves standing (pure), or undefined (the look's word is
 * written as ever). The look's only finding is what it could not see: the judge's "not all of it seen yet", its bell
 * seen, every call answered. The word is a WHOLE look's free one (wholeFree) on a site that is this village (one
 * covering the bell seen; none of its sites someone's, nor the look's own site, wherever it stands: the rule moves that
 * one to the bell with its word given up, and never a word someone's). What this look saw, judged on the whole look's area
 * (judgeOnWhole), finds nothing that changes the word: free (no trading setup in use, no illagers by it, not by the
 * spawn), VILLAGE_MIN or more villagers in that area (the floor of 5) and no fewer than the whole look counted less the
 * takes since (its count for the floor stands: fetch.ts floorOk, and the trip's survey, read it; whole 7 and 5 seen gave
 * 3 takes where the newer count gives 1), the bell where the whole look saw it, nothing noted that the whole look's word
 * did not say (a player's marks, another build, a villager used, a pillager outpost; its numbers aside), and no player
 * seen within PLAYER_CLEAR of it since. The bridge keeps no bed's place for a look
 * to miss one by: beds count only to the village's area, which stands. Live on Nov 29 the west village's looks at
 * 05:09Z (120 of 121 chunks, from a site of its villagers 70 from the bell) and 06:46Z (129 of 132) each wrote "not
 * all of it seen yet" over the free word of its whole look of Nov 28 23:07Z (121 of 121, 5 villagers), and PREP had
 * nothing to prepare a trip on.
 */
export function freeStands(sites: readonly VillageSite[], site: VillageSite, look: VillageLook, v: Verdict, now: number): VillageSite | undefined {
  if (v.kind !== 'wait' || !v.unseen || look.unread?.length || !look.bells.length) return undefined;
  const bell = look.bells[0], all = sites.includes(site) ? sites : [site, ...sites];
  // (a site of the village someone's makes it someone's: the fold puts that word first. And the look's own site
  // someone's, though it covers not the bell (more than SAME_VILLAGE off, its area short of it): the word stands, never
  // dropped by the move to the bell; the look's word is written as ever (villagemove.ts noteVerdict: a word someone's
  // kept, but one today's judge may undo: rejudge))
  if (site.judged?.kind === 'theirs' || all.some(q => q.judged?.kind === 'theirs' && covers(q, bell))) return undefined;
  const free = [site, ...all].find(q => wholeFree(q, now) && covers(q, bell));
  if (!free || !areaOk(free.area)) return undefined;
  if (fin(free.bells) && free.bells > 0 && !look.bells.some(b => Math.abs(b.x - free.x) <= 1 && Math.abs(b.y - free.y) <= 1 && Math.abs(b.z - free.z) <= 1)) return undefined;
  const w = judgeOnWhole(look, free.area);
  // (a count with no number to it: none to keep, a whole look's first)
  if (w.kind !== 'free' || w.villagers < VILLAGE_MIN || !(w.villagers >= free.whole!.villagers - free.whole!.takes)) return undefined;
  const j = free.judged!, said = gist(j.why);
  if ([...w.notes, ...(w.outposts.length ? ['a pillager outpost'] : [])].some(n => !said.includes(gist(n)))) return undefined;
  if (look.players.some(p => fin(p.at) && p.at > j.at && offArea(w.area, p) < PLAYER_CLEAR)) return undefined;
  return free;
}

/**
 * Whether a look that left a whole look's free word standing (`site.partial`: freeStands) holds the village's next look
 * under the lure (pure), as a wait for what the look could not see holds it (lureWaitHolds: to the next day's start,
 * doubling from the fourth in a row). PREP reads the free word all the same: only a look the rung still wants on it
 * (villagemove.ts lureState `look`: the word too old by the trip, no unemployed adult a day on) waits for the morning,
 * not walked out to again the same day after each part look.
 */
export function partHolds(site: Pick<VillageSite, 'partial'>, now: number, tod?: number): boolean {
  const p = site.partial;
  if (!p || !fin(p.at)) return false;
  return lureWaitHolds({ at: p.at, kind: 'wait', why: 'not all of it seen yet', unseen: true, n: fin(p.n) ? p.n : 1 }, now, tod);
}

// ------------------------------------------------------------------------------------------------ the judge

/** A box on the ground (inclusive). */
export interface Area { x1: number; z1: number; x2: number; z2: number; y1: number; y2: number }

/** What a look round a village found, for the judge. */
export interface VillageLook {
  /** the bells, beds and job sites the scans saw round it (foreign.marks) */
  bells: Pos[];
  beds: Pos[];
  jobs: { name: string; at: Pos }[];
  /** the creatures seen round it (villagers, wandering traders, players...) */
  seen: Seen[];
  /** the villagers' ids found penned in (pennedIn) */
  penned: ReadonlySet<number>;
  /** the markers' kinds in the village's area and MARKERS_NEAR round it, and how much of it the scans have seen */
  kinds: Record<string, number>;
  /**
   * of those, the ominous banners, by kind (the bridge reads their patterns): no player's mark (judgeVillage, the user's
   * word of Nov 17). None: an older jar, which tells no banner apart, and every banner is a mark
   */
  ominous?: Record<string, number>;
  looked: { chunks: number; of: number };
  /** others' builds as the bridge knows them (foreign.zones), those near the village with all they are built of */
  zones: readonly LookZone[];
  /** the players remembered (and those in this look) */
  players: readonly { x: number; z: number; at: number }[];
  /** the world spawn (status.spawn) */
  spawn?: { x: number; z: number };
  /**
   * what the look could not read (the bridge's builds of others, the world spawn): the judge waits rather than take a
   * call that did not answer for "none there"
   */
  unread?: string[];
  /**
   * the walk round the village was ended by the run's time (lookVillage's `enough`: the day's clock or the run's budget)
   * with chunks of it unseen and a viewpoint still to walk to: what it did not see, it had no time to (the lure's look
   * writes no wait for it: villagemove.ts lookRun). Not set where it saw all of it, its viewpoints ran out, or only
   * those by a pillager outpost were left
   */
  cut?: true;
}

/**
 * A build of others as the look saw it: the bridge's zone, and for one near the village every marker in its box read
 * (foreign.marks: the zone names only its six commonest kinds), with how many of them are ominous banners. Not read
 * (or read short of its markers: chunks since unloaded), it is no village's outbuilding and no outpost.
 */
export type LookZone = Zone & { all?: Record<string, number>; ominous?: number };

/** The judge's word on a village. */
export type Verdict =
  /** `notes`: what once made a village someone's and no longer decides (version 4): a player seen, a marker, a build, a pen */
  | { kind: 'free'; why: string; area: Area; own: Zone[]; candidates: Seen[]; villagers: number; outposts: Zone[]; notes: string[] }
  | { kind: 'theirs'; why: string; area?: Area; rule: TheirsRule }
  /** `unseen`: the wait is only for what the look did not see (not all of it, its bell): judgeOnWhole */
  | { kind: 'wait'; why: string; area?: Area; unseen?: true }
  | { kind: 'none'; why: string };

/** The village's area (pure): the box round its bell, beds, job sites and villagers, grown by AREA_GROW. */
export function villageArea(look: Pick<VillageLook, 'bells' | 'beds' | 'jobs' | 'seen'>): Area | undefined {
  return boxRound([...look.bells, ...look.beds, ...look.jobs.map(j => j.at), ...look.seen.filter(e => e.name === 'villager' && isPos(e.position)).map(e => e.position!)]);
}

/** The box round some points, grown by AREA_GROW (pure), or undefined for none. */
function boxRound(ps: readonly Pos[]): Area | undefined {
  if (!ps.length) return undefined;
  const xs = ps.map(p => Math.floor(p.x)), zs = ps.map(p => Math.floor(p.z)), ys = ps.map(p => Math.floor(p.y));
  return {
    x1: Math.min(...xs) - AREA_GROW, z1: Math.min(...zs) - AREA_GROW, x2: Math.max(...xs) + AREA_GROW, z2: Math.max(...zs) + AREA_GROW,
    y1: Math.min(...ys) - AREA_GROW, y2: Math.max(...ys) + AREA_GROW
  };
}

const dist3 = (a: Pos, b: Pos) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/**
 * The village's own marks (pure): its bells, and the beds and job sites chained to them, each within CHAIN of a bell or
 * of a mark already chained, and within VILLAGE_REACH of a bell. A village's houses stand a few blocks apart and its
 * outer ones still chain in; a player's house beside it, its bed and barrel farther than CHAIN from every one of the
 * village's own, does not (else its bed made it one of the village's houses, and the village free).
 */
export function coreMarks(look: Pick<VillageLook, 'bells' | 'beds' | 'jobs'>): Pos[] {
  const core: Pos[] = [...look.bells];
  let left = [...look.beds, ...look.jobs.map(j => j.at)].filter(m => look.bells.some(b => dist3(b, m) <= VILLAGE_REACH));
  for (let grew = true; grew;) {
    grew = false;
    const next: Pos[] = [];
    for (const m of left) {
      if (core.some(c => dist3(c, m) <= CHAIN)) { core.push(m); grew = true; } else next.push(m);
    }
    left = next;
  }
  return core;
}

/** How far a point is from an area, across the ground (0 inside). */
export const offArea = (a: Pick<Area, 'x1' | 'z1' | 'x2' | 'z2'>, p: { x: number; z: number }) => Math.hypot(Math.max(0, a.x1 - p.x, p.x - a.x2), Math.max(0, a.z1 - p.z, p.z - a.z2));
/** How far a zone is from an area, across the ground (0 where they meet). */
const zoneOff = (a: Area, z: Zone) => Math.hypot(Math.max(0, a.x1 - z.x2, z.x1 - a.x2), Math.max(0, a.z1 - z.z2, z.z1 - a.z2));
const at = (p: { x: number; y?: number; z: number }) => `(${Math.floor(p.x)}, ${p.y === undefined ? '' : `${Math.floor(p.y)}, `}${Math.floor(p.z)})`;
const list = (k: Record<string, number>) => Object.entries(k).map(([n, c]) => `${n} x${c}`).join(', ');

/** A zone's markers read whole (pure): every one the bridge counted in it (`markers`), and some. */
function readWhole(z: LookZone): z is LookZone & { all: Record<string, number> } {
  if (!z.all) return false;
  const n = Object.values(z.all).reduce((a, b) => a + (fin(b) ? b : 0), 0);
  return n > 0 && (!fin(z.markers) || n >= z.markers);
}

/** A build of nothing but what a natural village is built of (pure): no chest, sign, banner or player's block in it. */
export const villageMade = (z: LookZone): boolean => readWhole(z) && Object.entries(z.all).every(([n, c]) => !(c > 0) || VILLAGE_MADE.has(n));

/**
 * A pillager outpost (pure): an ominous banner in it, nothing in it but what the game builds an outpost of, and no
 * banner in it but ominous ones. One with a player's block or banner in it is someone's (a raid farm), another build.
 */
export function outpostMade(z: LookZone): boolean {
  if (!readWhole(z) || !fin(z.ominous) || z.ominous <= 0) return false;
  const banners = Object.entries(z.all).filter(([n]) => BANNER.test(n)).reduce((a, [, c]) => a + (fin(c) ? c : 0), 0);
  return banners <= z.ominous && Object.entries(z.all).every(([n, c]) => !(c > 0) || OUTPOST_MADE.has(n));
}

/**
 * The courtesy judge (pure), since version 4 (the user's word of Nov 20: "The nearby village is indeed available. The
 * bot doesn't need to be this careful. A player utilizing it should know to give them some distance"). A whole village
 * is someone's (`theirs`, left alone for good) only when it lies within SPAWN_CLEAR of the world spawn, or USED_VILLAGERS
 * or more of its villagers are named, traded with (above the first level, or with trade xp: only a player's trades give
 * it, a village makes every one at level 1 with none), on a lead or riding something: a trading setup in use. What once
 * made it someone's no longer decides, and is noted in the free verdict's word (`notes`): a player seen within
 * PLAYER_CLEAR of its area, ever; a player-only marker in it or within MARKERS_NEAR (an ominous banner is not even
 * that: the user's word of Nov 17); another build of others within ZONES_NEAR of it (its own houses, the surface zones
 * within OWN_NEAR of its bell or a bed or job site chained to it (coreMarks), and its outbuildings, village-made builds
 * that meet its area within CHAIN of those marks, are not); a villager penned in. Then `wait` (looked at again later):
 * its bell not seen, a call that did not answer, not all of it seen by the scans yet, illagers about (within
 * OUTPOST_CLEAR of it), or fewer than VILLAGE_MIN villagers in it (the box round its own marks, grown by AREA_GROW: one
 * by a player's house beside it is not the village's). `none`: no bell, bed, job site or villager seen there at all.
 * Else `free`, with the villagers that may be taken (unemployed adults in it: no baby, nitwit, nor one employed, by a
 * job site block, named, on a lead, riding, penned in, traded with, or by a pillager outpost (outpostMade: danger, kept
 * OUTPOST_CLEAR off by the move, villagemove.ts)), its own zones (the way home leaves those out of its FROM_ZONES rule)
 * and the outposts by it. A player by the bot or the village at move time is the move's own look (villagemove.ts
 * playerNow): no move that run, the village still free.
 */
export function judgeVillage(look: VillageLook): Verdict {
  const villagers = look.seen.filter(e => e.name === 'villager' && isPos(e.position));
  const area = villageArea(look);
  if (!area || (!look.bells.length && !look.beds.length && !look.jobs.length && !villagers.length)) return { kind: 'none', why: 'no bell, bed, job site or villager there' };
  const wait = (why: string, unseen?: true): Verdict => ({ kind: 'wait', why, area, ...(unseen ? { unseen } : {}) });
  const said = theirsOf(look, area, villagers);
  if (said.theirs) return said.theirs;
  const notes = said.notes;
  // its own builds: those by its bell and the marks chained to it (without its bell seen, nothing tells them apart)
  if (!look.bells.length) return wait('its bell not seen yet (every village has one at its meeting point)', true);
  const builds = buildsBy(look, area, notes);
  if (look.unread?.length) return wait(`${look.unread.join(' and ')} not read`);
  if (look.looked.chunks < look.looked.of) return wait(`not all of it seen yet (${look.looked.chunks} of ${look.looked.of} chunks)`, true);
  const danger = illagersBy(look, area);
  if (danger) return wait(danger);
  const inner = boxRound(builds.core)!;
  const ours = villagers.filter(e => offArea(inner, e.position!) === 0);
  if (ours.length < VILLAGE_MIN) return wait(`${ours.length} villager(s) seen${ours.length < villagers.length ? ` in it (${villagers.length - ours.length} more round it)` : ''}, ${VILLAGE_MIN} or more wanted`);
  return freeWith(look, area, ours, builds, notes);
}

/**
 * The judge on a move day whose look saw only part of the village (pure): `whole`, the area of a free word of today's
 * judge given on a look that saw it whole, a few hours ago (railshome.ts FRESH_FREE). The judge's own word first: a
 * village someone's on what this look saw (the spawn, two villagers used) stays someone's, and any wait but the unseen
 * (not all of it seen, its bell not seen) stays a wait. Else what can change in hours is judged from this look alone:
 * illagers by it (a wait), and the villagers it saw in the area seen whole, the unemployed adults among them the ones to
 * take (as the judge picks them). Free, with that area joined to this look's.
 */
export function judgeOnWhole(look: VillageLook, whole: { x1: number; z1: number; x2: number; z2: number }): Verdict {
  const v = judgeVillage(look);
  if (v.kind !== 'wait' || !v.unseen || look.unread?.length || !v.area) return v;
  const a = v.area;
  const area: Area = { x1: Math.min(a.x1, whole.x1), z1: Math.min(a.z1, whole.z1), x2: Math.max(a.x2, whole.x2), z2: Math.max(a.z2, whole.z2), y1: a.y1, y2: a.y2 };
  const villagers = look.seen.filter(e => e.name === 'villager' && isPos(e.position));
  const said = theirsOf(look, area, villagers);
  if (said.theirs) return said.theirs;
  const builds = buildsBy(look, area, said.notes);
  const danger = illagersBy(look, area);
  if (danger) return { kind: 'wait', why: danger, area };
  const ours = villagers.filter(e => offArea(whole, e.position!) === 0);
  return freeWith(look, area, ours, builds, said.notes);
}

/** The judge's rules of someone's (pure): the spawn, a trading setup in use; and what no longer decides, noted. */
function theirsOf(look: VillageLook, area: Area, villagers: readonly Seen[]): { theirs?: Verdict; notes: string[] } {
  const theirs = (why: string, rule: TheirsRule): { theirs: Verdict; notes: string[] } => ({ theirs: { kind: 'theirs', why, area, rule }, notes: [] });
  if (look.spawn) {
    const d = offArea(area, look.spawn);
    if (d < SPAWN_CLEAR) return theirs(`within ${SPAWN_CLEAR} of the world spawn (${Math.round(d)} off)`, 'spawn');
  }
  // a trading setup in use: villagers a player named, traded with, put on a lead or seated
  const used = villagers.map(e => ({ e, how: usedHow(e) })).filter(x => x.how);
  if (used.length >= USED_VILLAGERS) {
    return theirs(`${used.length} villagers used by a player: ${used.slice(0, 3).map(x => `${at(x.e.position!)} ${x.how}`).join(', ')}${used.length > 3 ? ', ...' : ''}`, 'villager');
  }
  // what no longer decides, noted
  const notes: string[] = [];
  const player = look.players.map(p => ({ p, d: offArea(area, p) })).filter(x => x.d < PLAYER_CLEAR).sort((a, b) => a.d - b.d)[0];
  if (player) notes.push(`a player was seen ${Math.round(player.d)} from it, at ${at(player.p)} (${clock(player.p.at)})`);
  // (an ominous banner is no player's mark (the user's word of Nov 17): taken off its kind's count first. No word of
  // them at all: an older jar, which tells none apart, and every banner is a mark)
  const ominous = (n: string) => (look.ominous && BANNER.test(n) && fin(look.ominous[n]) ? Math.max(0, look.ominous[n]) : 0);
  const marks = Object.fromEntries(Object.entries(look.kinds).map(([n, c]) => [n, c - ominous(n)] as const).filter(([n, c]) => c > 0 && PLAYER_ONLY.test(n)));
  if (Object.keys(marks).length) notes.push(`a player's marks within ${MARKERS_NEAR}: ${list(marks)}`);
  if (used.length) notes.push(`a villager ${at(used[0].e.position!)} ${used[0].how} (not taken)`);
  return { notes };
}

interface Builds { core: Pos[]; own: Zone[]; outposts: Zone[] }

/** The builds round the village (pure): its own (houses by its marks, outbuildings), the outposts, another build noted. */
function buildsBy(look: VillageLook, area: Area, notes: string[]): Builds {
  const core = coreMarks(look);
  const surface = look.zones.filter(z => z.surface ?? true);
  const houses = surface.filter(z => core.some(m => zoneDistance(m, z) <= OWN_NEAR));
  const rest = surface.filter(z => !houses.includes(z));
  const outposts = rest.filter(outpostMade);
  // (its outbuildings: in its area, near its own marks, village-made)
  const byMarks = (z: LookZone) => zoneOff(area, z) === 0 && core.some(m => zoneDistance(m, z) <= CHAIN);
  const outbuildings = rest.filter(z => !outposts.includes(z) && byMarks(z) && villageMade(z));
  const own = [...houses, ...outbuildings];
  // (an outpost within ZONES_NEAR is another build too: the game never puts one there, so one that near is a player's)
  const other = rest.filter(z => !own.includes(z)).map(z => ({ z, d: zoneOff(area, z) })).filter(x => x.d < ZONES_NEAR).sort((a, b) => a.d - b.d)[0];
  if (other) notes.push(`another build ${Math.round(other.d)} from it (x ${other.z.x1}..${other.z.x2}, z ${other.z.z1}..${other.z.z2}${other.z.sample ? `, ${other.z.sample}` : ''})`);
  return { core, own, outposts };
}

/** Danger, not courtesy (pure): illagers by it now, an outpost's or a patrol's, and the move waits for another day. Said, or undefined. */
function illagersBy(look: VillageLook, area: Area): string | undefined {
  const illagers = look.seen.filter(e => ILLAGER.test(e.name) && isPos(e.position) && offArea(area, e.position) < OUTPOST_CLEAR);
  return illagers.length ? `${illagers.length} illager(s) about (a ${illagers[0].name} at ${at(illagers[0].position!)}): no move by pillagers` : undefined;
}

/** The free word (pure): of `ours`, the villagers that may be taken, and why. */
function freeWith(look: VillageLook, area: Area, ours: Seen[], b: Builds, notes: string[]): Verdict {
  const { own, outposts } = b;
  const counts = { employed: 0, babies: 0, nitwits: 0, byJob: 0, used: 0, penned: 0, byOutpost: 0 };
  const candidates = ours.filter(e => {
    if (e.baby) { counts.babies++; return false; }
    if (e.profession === 'nitwit') { counts.nitwits++; return false; }
    if (e.profession !== 'none') { counts.employed++; return false; }
    if (usedHow(e)) { counts.used++; return false; }
    if (look.penned.has(e.id)) { counts.penned++; return false; }
    if (byJobSite(e, look.jobs)) { counts.byJob++; return false; }
    if (outposts.some(z => zoneDistance(e.position!, z) < OUTPOST_CLEAR)) { counts.byOutpost++; return false; }
    return true;
  });
  const words = { byJob: 'by a job site', byOutpost: 'by a pillager outpost', used: 'used by a player', penned: 'penned in' } as Record<string, string>;
  const said = Object.entries(counts).filter(([, n]) => n).map(([k, n]) => `${n} ${words[k] ?? k}`).join(', ');
  const near = outposts.map(z => ({ z, d: zoneOff(area, z) })).sort((a, b) => a.d - b.d)[0];
  const danger = near ? `; a pillager outpost ${Math.round(near.d)} from it (x ${near.z.x1}..${near.z.x2}, z ${near.z.z1}..${near.z.z2}): kept ${OUTPOST_CLEAR} off` : '';
  return {
    kind: 'free', area, own, candidates, villagers: ours.length, outposts, notes,
    why: `${ours.length} villagers, ${candidates.length} unemployed adult(s) to take${said ? ` (${said})` : ''}${danger}${notes.length ? `; noted: ${notes.join('; ')}` : ''}`
  };
}

/**
 * How a player has used a villager (pure), or '' for none: named, riding something, on a lead, or traded with (above the
 * first level, or with trade xp, where the look reports it: 26.3 keeps a villager's xp off the client, the level is synced).
 */
export function usedHow(e: Pick<Seen, 'named' | 'customName' | 'vehicle' | 'leashed' | 'level' | 'xp'>): string {
  if (e.named) return `is named${e.customName ? ` (${e.customName})` : ''}`;
  if (e.vehicle) return `rides a ${e.vehicle}`;
  if (e.leashed) return 'is on a lead';
  if (fin(e.level) && e.level > 1) return `is at level ${e.level}`;
  if (fin(e.xp) && e.xp > 0) return `has ${e.xp} trade xp`;
  return '';
}

/** An unemployed villager this near a job site block may be taking the job (pure). */
export function byJobSite(e: Pick<Seen, 'position'>, jobs: readonly { at: Pos }[]): boolean {
  const p = e.position;
  return !!p && jobs.some(j => Math.abs(j.at.x + 0.5 - p.x) <= JOB_NEAR + 0.5 && Math.abs(j.at.z + 0.5 - p.z) <= JOB_NEAR + 0.5 && Math.abs(j.at.y - p.y) <= 2);
}

/**
 * Penned in (pure): from where a villager stands, the cells it could walk to (a step up or down at most; through doors,
 * which villagers open, but not a fence gate, which they cannot), within the box read round it: fewer than PENNED_ROOM is
 * a pen, a trading hall's cell, a cage. `block(x, y, z)`: the state there (null: not read, taken as a wall).
 */
export function pennedIn(block: (x: number, y: number, z: number) => string | null | undefined, feet: Pos, reach = 6, room = PENNED_ROOM): boolean {
  const id = (s: string | null | undefined) => (s ?? '').replace(/^minecraft:/, '').replace(/\[.*$/, '');
  const pass = (x: number, y: number, z: number) => {
    const s = block(x, y, z);
    if (s === null || s === undefined) return false;
    if (/_door$/.test(id(s))) return true;
    return cellOf(s).kind === 'open';
  };
  // something to stand on: not air (nor a fence or a wall: 1.5 high, no mob stands on top of one)
  const floor = (x: number, y: number, z: number) => {
    const s = block(x, y, z);
    if (s === null || s === undefined) return false;
    const c = cellOf(s);
    return c.kind === 'water' || (c.kind === 'solid' && c.top <= 1);
  };
  const stand = (x: number, y: number, z: number) => pass(x, y, z) && pass(x, y + 1, z) && floor(x, y - 1, z);
  const start = { x: Math.floor(feet.x), y: Math.floor(feet.y), z: Math.floor(feet.z) };
  const seen = new Set<string>([`${start.x},${start.y},${start.z}`]);
  const queue = [start];
  while (queue.length && seen.size < room) {
    const c = queue.shift()!;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = c.x + dx, z = c.z + dz;
      if (Math.abs(x - start.x) > reach || Math.abs(z - start.z) > reach) continue;
      for (const dy of [0, 1, -1]) {
        const y = c.y + dy;
        // (a step up needs the room over its head where it stands too)
        if (dy === 1 && !pass(c.x, c.y + 2, c.z)) continue;
        if (!stand(x, y, z)) continue;
        const k = `${x},${y},${z}`;
        if (!seen.has(k)) { seen.add(k); queue.push({ x, y, z }); }
        break;
      }
    }
  }
  return seen.size < room;
}

// ------------------------------------------------------------------------------------------------ the status

/**
 * brain-status, `Villagers:`: the switch; the hall and the villagers in it (as last counted); the villages known, and
 * how each was judged (`far`: a free one too far from home for a day's move, villagemove.ts tooFarFrom); the last move;
 * `chores`: the hall chores' part, given by the caller (hallchores.ts hallChoresText: this file stays out of its imports).
 */
export function villagersLine(world: WorldMemory, now: number, far?: (site: VillageSite) => boolean, chores = ''): string {
  const v = peekVillages(world);
  const hall = world.zones?.hall?.[0];
  const lure = lureOn(world);
  const ago = (t: number) => { const m = Math.round((now - t) / MINUTE); return m < 1 ? 'just now' : m < 120 ? `${m} min ago` : `${Math.round(m / 60)} h ago`; };
  const hallText = !hall ? 'no villager hall yet'
    : `the hall at (${hall.x}, ${hall.y}, ${hall.z}): ${v.hall ? `${v.hall.count} of ${HALL_WANTS} villagers (counted ${ago(v.hall.at)})` : `not counted yet (${HALL_WANTS} wanted)`}`;
  // (under the lure the boat's words are not its, and its own wait on a village is: its last trip there came to nothing)
  const waiting = (s: VillageSite) => { const w = fetchWait(s.fetch); return w > 0 && now - s.fetch!.at < w; };
  const kinds = v.sites.map(s => (!lure && s.noBoat && now - s.noBoat.at < NO_BOAT_WAIT ? 'no boat way'
    : lure && s.judged?.kind === 'free' && waiting(s) ? `free, waiting (${s.fetch!.kind})`
      : s.judged?.kind === 'free' && far?.(s) ? (lure ? 'free but too far for one morning (needs the relay)' : 'free but too far for a day\'s move') : s.judged?.kind ?? 'not judged'));
  const tally = [...new Set(kinds)].map(k => `${kinds.filter(x => x === k).length} ${k}`).join(', ');
  const theirs = v.sites.filter(s => s.judged?.kind === 'theirs').map(s => `(${s.x}, ${s.z}): ${s.judged!.why}${rejudge(s) ? ' (to be judged again: an older word)' : ''}`).slice(0, 2);
  // (A2: with none that a lure could go to, said: the searches go on out to the range, and a world with no usable
  // village at all is the cure's (S5, with brewing))
  const usable = !lure || v.sites.some(s => s.judged?.kind === 'free' && !far?.(s));
  const cure = '(the searches go on; none at all: the cure route, which needs brewing)';
  const none = usable ? '' : v.sites.length ? `; no usable village known within ${VILLAGE_RANGE} ${cure}` : ` ${cure}`;
  const villages = (v.sites.length ? `${v.sites.length} village(s) known (${tally})${theirs.length ? `; someone's: ${theirs.join('; ')}` : ''}` : 'no village known') + none;
  // (the rails fallback's last dry run, from a village the boat found no way home from)
  const dry = v.sites.find(s => s.rails && typeof s.rails.text === 'string' && fin(s.rails.at) && now - s.rails.at < NO_BOAT_WAIT);
  const rails = dry ? `; rails from (${dry.x}, ${dry.z}) ${dry.rails!.ok ? `planned (a dry run, nothing laid): ${dry.rails!.text}` : `not planned: ${dry.rails!.text}`}` : '';
  const open = v.open?.length ? `; ${v.open.length} block(s) of the hall or the fence still open` : '';
  const boat = v.boat ? `; its boat left at ${at(v.boat.at)}` : '';
  const last = v.last ? `; last move ${clock(v.last.at)}: ${v.last.text}` : '';
  // (a search the day cut short, to go on from there)
  const searched = Object.entries(v.searched ?? {}).map(([b, q]) => `${b} to ${q.out}`);
  const half = searched.length ? `; searched part way (out of ${VILLAGE_RANGE}): ${searched.join(', ')}` : '';
  // (the chores in the hall, once it has been looked into: its adults and babies, the librarian, the emeralds)
  return `Villagers: moves ${movesOn(world) ? 'on' : 'off'}${lure ? ', method lure' : ''}; ${hallText}${chores}; ${villages}${lure ? '' : rails}${open}${boat}${half}${last}`;
}
