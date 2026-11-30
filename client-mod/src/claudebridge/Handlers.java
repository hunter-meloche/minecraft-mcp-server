package claudebridge;

import baritone.api.IBaritone;
import baritone.api.pathing.goals.GoalBlock;
import baritone.api.pathing.goals.GoalNear;
import baritone.api.utils.BlockOptionalMetaLookup;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import net.minecraft.client.Minecraft;
import net.minecraft.client.player.LocalPlayer;
import net.minecraft.core.BlockPos;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.LivingEntity;
import net.minecraft.world.entity.player.Inventory;
import net.minecraft.world.level.LightLayer;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.state.properties.Property;
import net.minecraft.network.chat.Component;
import net.minecraft.world.phys.Vec3;

import java.io.File;
import java.util.Comparator;
import java.util.List;
import java.util.Map;

import static claudebridge.Json.*;

/** The bridge methods. Each one runs on the game thread unless registered otherwise. */
public final class Handlers {
    private Handlers() { }

    static LocalPlayer player() {
        LocalPlayer p = Minecraft.getInstance().player;
        if (p == null) throw new IllegalStateException("not in a world");
        return p;
    }

    public static void register(BridgeServer s) {
        s.register("ping", false, (p, c) -> obj("pong", true));

        s.register("status", true, (p, c) -> {
            Minecraft mc = Minecraft.getInstance();
            LocalPlayer pl = mc.player;
            JsonObject r = new JsonObject();
            r.addProperty("username", mc.getUser().getName());
            r.addProperty("inWorld", pl != null && mc.level != null);
            var screen = mc.gui.screen();
            r.addProperty("screen", screen == null ? null : screen.getClass().getSimpleName());
            if (pl == null || mc.level == null) {
                JsonObject off = Reconnect.summary(); // off the server: why, and whether it rejoins by itself
                if (off != null) r.add("disconnected", off);
                return r;
            }
            r.add("position", pos(pl.position()));
            r.add("block", pos(pl.blockPosition()));
            r.addProperty("yaw", round(pl.getYRot()));
            r.addProperty("pitch", round(pl.getXRot()));
            r.addProperty("health", round(pl.getHealth()));
            r.addProperty("food", pl.getFoodData().getFoodLevel());
            r.addProperty("saturation", round(pl.getFoodData().getSaturationLevel()));
            r.addProperty("air", Math.max(0, pl.getAirSupply()) / 15); // 0..20 like mineflayer's oxygenLevel
            r.addProperty("underWater", pl.isUnderWater());
            r.addProperty("inLava", pl.isInLava());
            // burning (synced from the server: a fire resistance potion stops the hurt, not the flames), and the effects
            // on the bot, which the server sends the player itself: name, amplifier (0 is level I), seconds left (-1 for
            // one that never runs out)
            r.addProperty("onFire", pl.isOnFire());
            JsonArray effects = new JsonArray();
            for (var e : pl.getActiveEffects()) {
                effects.add(obj("name", Names.strip(e.getEffect().getRegisteredName()), "amplifier", e.getAmplifier(),
                    "seconds", e.isInfiniteDuration() ? -1 : e.getDuration() / 20));
            }
            r.add("effects", effects);
            r.addProperty("dimension", Names.strip(mc.level.dimension().identifier().toString()));
            r.addProperty("gameMode", mc.gameMode == null ? null : mc.gameMode.getPlayerMode().name().toLowerCase());
            r.addProperty("difficulty", mc.level.getLevelData().getDifficulty().getSerializedName());
            r.addProperty("timeOfDay", Math.floorMod(mc.level.getOverworldClockTime(), 24000L));
            r.addProperty("sleeping", pl.isSleeping());
            r.addProperty("onGround", pl.onGround());
            r.addProperty("destroying", mc.gameMode != null && mc.gameMode.isDestroying());
            r.addProperty("raining", mc.level.isRaining());
            r.addProperty("thundering", mc.level.isThundering());
            r.addProperty("xpLevel", pl.experienceLevel);
            mc.level.getBiome(pl.blockPosition()).unwrapKey().ifPresent(k -> r.addProperty("biome", Names.strip(k.identifier().toString())));
            JsonArray boxed = Guardian.boxedIn(mc);
            if (boxed != null) r.add("boxedIn", boxed);
            r.addProperty("hashedSeed", hashedSeed(mc));
            r.addProperty("protectedCount", Protection.count());
            // whether Node has sent what the bot built and its home zone (none is an answer too): until both, nothing
            // round it can be told apart as someone else's, and the build scanner waits
            r.addProperty("protectSynced", Protection.positionsSynced());
            r.addProperty("zoneSynced", Protection.zoneSynced());
            // (both for the dimension the bot is in: through a portal they read false until Node sends that one's)
            // in a nether portal's blocks (the server counts its time there), and whether Node has said which are its own
            r.addProperty("inPortal", Portal.inside(pl));
            r.addProperty("ownPortalsSynced", Portal.ownSynced());
            // in a boat or a minecart: which, its seat (0 in front) and whether the bot steers it (null on foot)
            r.add("riding", Vehicle.riding(pl));
            // the world spawn (non-ops can't build within the server's spawn protection round it), and others' builds
            r.add("spawn", pos(mc.level.getRespawnData().pos()));
            r.add("foreign", Foreign.summary(pl.blockPosition()));
            r.addProperty("windowMinimized", mc.getWindow().isIconified());
            r.addProperty("mouseGrabbed", mc.mouseHandler.isMouseGrabbed());
            IBaritone b = Processes.baritone();
            r.addProperty("process", Processes.active());
            Object goal = b.getPathingBehavior().getGoal();
            r.addProperty("goal", goal == null ? null : goal.toString());
            return r;
        });

        s.register("inventory", true, (p, c) -> {
            LocalPlayer pl = player();
            var inv = pl.getInventory();
            JsonArray items = new JsonArray();
            // 26.x: indices 36-42 are the worn equipment (feet, legs, chest, head, off-hand, body, saddle), so they are listed too
            for (int i = 0; i < inv.getContainerSize(); i++) {
                var st = inv.getItem(i);
                if (st.isEmpty()) continue;
                items.add(withDetail(obj("slot", i, "name", Names.item(st), "count", st.getCount()), st));
            }
            // the same worn items by name, so Node needn't know the index mapping
            JsonArray armor = new JsonArray();
            String[] worn = {"feet", "legs", "chest", "head", "offhand"};
            for (int k = 0; k < worn.length; k++) {
                var st = inv.getItem(Inventory.INVENTORY_SIZE + k);
                if (st.isEmpty()) continue;
                armor.add(withDetail(obj("slot", worn[k], "name", Names.item(st), "count", st.getCount()), st));
            }
            var held = pl.getMainHandItem();
            return obj("items", items, "armor", armor, "selectedSlot", inv.getSelectedSlot(),
                "held", held.isEmpty() ? null : obj("name", Names.item(held), "count", held.getCount()));
        });

        s.register("screen", true, (p, c) -> {
            var screen = Minecraft.getInstance().gui.screen();
            if (screen == null) return obj("screen", null);
            StringBuilder texts = new StringBuilder();
            for (Class<?> k = screen.getClass(); k != null && k != Object.class; k = k.getSuperclass()) {
                for (var f : k.getDeclaredFields()) {
                    try {
                        f.setAccessible(true);
                        Object v = f.get(screen);
                        if (v instanceof Component comp) texts.append(f.getName()).append('=').append(comp.getString()).append(" | ");
                        else if (v instanceof Record rec) {
                            for (var rc : rec.getClass().getRecordComponents()) {
                                Object rv = rc.getAccessor().invoke(rec);
                                if (rv instanceof Component comp) texts.append(f.getName()).append('.').append(rc.getName()).append('=').append(comp.getString()).append(" | ");
                            }
                        }
                    } catch (Exception ignored) { }
                }
            }
            return obj("screen", screen.getClass().getName(), "title", screen.getTitle().getString(), "texts", texts.toString());
        });

        s.register("chat.send", true, (p, c) -> {
            String text = required(p, "text");
            if (text.startsWith("/")) player().connection.sendCommand(text.substring(1));
            else player().connection.sendChat(text);
            return obj("ok", true);
        });

        s.register("baritone.command", true, (p, c) -> obj("ok", Processes.baritone().getCommandManager().execute(required(p, "command"))));

        s.register("world.block", true, (p, c) -> {
            Minecraft mc = Minecraft.getInstance();
            if (mc.level == null) throw new IllegalStateException("not in a world");
            BlockPos at = blockPos(p);
            if (!mc.level.isLoaded(at)) return obj("loaded", false);
            BlockState st = mc.level.getBlockState(at);
            JsonObject props = new JsonObject();
            for (Property<?> prop : st.getProperties()) props.addProperty(prop.getName(), valueName(st, prop));
            return obj("loaded", true, "name", Names.block(st), "properties", props);
        });

        // every block in a box, as "name[prop=value,...]" in x-fastest, then z, then y order (the schematic's order); null if unloaded
        s.register("world.region", true, (p, c) -> {
            Minecraft mc = Minecraft.getInstance();
            if (mc.level == null) throw new IllegalStateException("not in a world");
            BlockPos o = blockPos(p);
            int w = intParam(p, "width", 1), h = intParam(p, "height", 1), l = intParam(p, "length", 1);
            if ((long) w * h * l > 65_536) throw new IllegalArgumentException("region too large (max 65536 blocks)");
            JsonArray out = new JsonArray();
            for (int y = 0; y < h; y++) for (int z = 0; z < l; z++) for (int x = 0; x < w; x++) {
                BlockPos at = o.offset(x, y, z);
                if (!mc.level.isLoaded(at)) { out.add((String) null); continue; }
                BlockState st = mc.level.getBlockState(at);
                StringBuilder sb = new StringBuilder(Names.block(st));
                if (!st.getProperties().isEmpty()) {
                    sb.append('[');
                    boolean first = true;
                    for (Property<?> prop : st.getProperties()) {
                        if (!first) sb.append(',');
                        sb.append(prop.getName()).append('=').append(valueName(st, prop));
                        first = false;
                    }
                    sb.append(']');
                }
                out.add(sb.toString());
            }
            return obj("blocks", out);
        });

        // block and sky light (0-15) over a box, in world.region's order (x fastest, then z, then y); -1 where unloaded
        s.register("world.light", true, (p, c) -> {
            Minecraft mc = Minecraft.getInstance();
            if (mc.level == null) throw new IllegalStateException("not in a world");
            BlockPos o = blockPos(p);
            int w = intParam(p, "width", 1), h = intParam(p, "height", 1), l = intParam(p, "length", 1);
            if ((long) w * h * l > 65_536) throw new IllegalArgumentException("region too large (max 65536 blocks)");
            JsonArray block = new JsonArray(), sky = new JsonArray();
            for (int y = 0; y < h; y++) for (int z = 0; z < l; z++) for (int x = 0; x < w; x++) {
                BlockPos at = o.offset(x, y, z);
                boolean loaded = mc.level.isLoaded(at);
                block.add(loaded ? mc.level.getBrightness(LightLayer.BLOCK, at) : -1);
                sky.add(loaded ? mc.level.getBrightness(LightLayer.SKY, at) : -1);
            }
            return obj("block", block, "sky", sky);
        });

        s.register("world.findBlocks", true, (p, c) -> {
            Minecraft mc = Minecraft.getInstance();
            LocalPlayer pl = player();
            String name = required(p, "block").replace("minecraft:", "");
            int maxDistance = Math.min(intParam(p, "maxDistance", 32), 128);
            int count = Math.min(intParam(p, "count", 1), 256);
            // openAbove: only blocks with air right above (surface water, not an aquifer's: underground water filled
            // the nearest 256 and hid the lake), with a bigger scan budget since most hits are thrown away
            boolean openAbove = p.has("openAbove") && p.get("openAbove").getAsBoolean();
            // away: only blocks at least awayMin (horizontally) from (awayX, awayZ): outside the home zone, where the
            // nearest 512 stone were all inside it once the yard grew
            int awayMin = intParam(p, "awayMin", 0);
            int awayX = intParam(p, "awayX", 0), awayZ = intParam(p, "awayZ", 0);
            // or at least awayMin outside a rectangle (the yard): awayX1, awayZ1, awayX2, awayZ2
            boolean awayRect = p.has("awayX1");
            int ax1 = intParam(p, "awayX1", 0), az1 = intParam(p, "awayZ1", 0), ax2 = intParam(p, "awayX2", 0), az2 = intParam(p, "awayZ2", 0);
            // yMin/yMax: only blocks in that height band (lava and water at the ground level: a cave's hundreds of
            // sources under the yard filled the nearest 256 and hid the lake and the pools)
            boolean band = p.has("yMin") || p.has("yMax");
            int yMin = intParam(p, "yMin", Integer.MIN_VALUE), yMax = intParam(p, "yMax", Integer.MAX_VALUE);
            List<BlockPos> found = baritone.api.BaritoneAPI.getProvider().getWorldScanner().scanChunkRadius(
                Processes.baritone().getPlayerContext(), new BlockOptionalMetaLookup(name), openAbove || awayMin > 0 || band ? 65536 : 4096, -1, (maxDistance >> 4) + 1);
            Vec3 eye = pl.position();
            JsonArray out = new JsonArray();
            found.stream()
                .filter(bp -> Vec3.atCenterOf(bp).distanceTo(eye) <= maxDistance)
                .filter(bp -> bp.getY() >= yMin && bp.getY() <= yMax)
                .filter(bp -> awayMin <= 0 || (awayRect
                    ? Math.max(Math.max(ax1 - bp.getX(), bp.getX() - ax2), Math.max(az1 - bp.getZ(), bp.getZ() - az2)) >= awayMin
                    : Math.hypot(bp.getX() - awayX, bp.getZ() - awayZ) >= awayMin))
                .filter(bp -> !openAbove || mc.level.getBlockState(bp.above()).isAir())
                .sorted(Comparator.comparingDouble(bp -> Vec3.atCenterOf(bp).distanceTo(eye)))
                .limit(count)
                .forEach(bp -> out.add(pos(bp)));
            return obj("block", name, "positions", out);
        });

        s.register("world.entities", true, (p, c) -> {
            Minecraft mc = Minecraft.getInstance();
            LocalPlayer pl = player();
            double maxDistance = numParam(p, "maxDistance", 32);
            String type = strParam(p, "type", null);
            JsonArray out = new JsonArray();
            java.util.ArrayList<Entity> list = new java.util.ArrayList<>();
            for (Entity e : mc.level.entitiesForRendering()) {
                if (e == pl || e.distanceTo(pl) > maxDistance) continue;
                if (type != null && !Names.entity(e).equals(type)) continue;
                list.add(e);
            }
            list.sort(Comparator.comparingDouble(e -> e.distanceTo(pl)));
            for (Entity e : list) {
                // the uuid is the server's own (the add-entity packet carries it) and outlives what the id does not: an
                // unload, a rejoin, days. A villager the bot leads home is one villager by it, however often it goes
                // out of sight on the way (the fetch, Nov 24: until now only vehicles said theirs)
                JsonObject o = obj("id", e.getId(), "uuid", e.getStringUUID(), "name", Names.entity(e), "category", e.getType().getCategory().getName(),
                    "position", pos(e.position()), "distance", round(e.distanceTo(pl)), "height", round(e.getBbHeight()));
                if (e instanceof LivingEntity le) {
                    o.addProperty("health", round(le.getHealth()));
                    // abed (the sleeping pose is synced): a villager asleep takes no lure, and the hall's gate is not
                    // opened onto one that is awake. Only said when true
                    if (le.isSleeping()) o.addProperty("sleeping", true);
                    // synced (AgeableMob's DATA_BABY_ID, so a hoglin's; zombies' and piglins' own flags; a brute never is)
                    o.addProperty("baby", le.isBaby());
                    // what it holds (the server sends a mob's hands on any change, and on sight): a piglin holds the gold
                    // it admires in the off hand, a brute its golden axe, a crossbow piglin its crossbow
                    if (!le.getMainHandItem().isEmpty()) o.addProperty("mainhand", Names.item(le.getMainHandItem()));
                    if (!le.getOffhandItem().isEmpty()) o.addProperty("offhand", Names.item(le.getOffhandItem()));
                }
                // after someone: the synced aggressive flag (a piglin's, brute's or hoglin's attack target; an enderman's
                // stare), see Nether.angry. Their anger itself (ANGRY_AT) stays on the server.
                if (e instanceof net.minecraft.world.entity.Mob) o.addProperty("aggressive", Nether.angry(e));
                // a piglin with a loved item in the off hand: admiring it (its ~6 s), taking no more gold meanwhile
                if (e instanceof net.minecraft.world.entity.monster.piglin.Piglin pg) o.addProperty("admiring", Nether.admiring(pg.getOffhandItem()));
                // someone's: named, tamed, on a lead, riding something, or in someone else's build (a friend's pen): the
                // brain leaves those be
                marks(o, e, pl);
                // a villager's job, level and biome type; a wandering trader's `merchant` alone
                Merchant.describe(o, e);
                // a boat's or minecart's riders (front seat first), and whether it is the bot's own (vehicle.place's)
                Vehicle.describe(o, e);
                if (Foreign.inZone(e.blockPosition())) o.addProperty("foreign", true);
                double nb = Foreign.nearest(e.blockPosition());
                if (!Double.isInfinite(nb)) o.addProperty("buildDistance", round(nb));
                // sheared and colour are synced entity data. Whether an animal is in love is not: the client only gets a
                // one-off heart burst (entity event 18) and its own inLove counter stays 0, so it is left out.
                if (e instanceof net.minecraft.world.entity.animal.sheep.Sheep sheep) {
                    o.addProperty("sheared", sheep.isSheared());
                    o.addProperty("color", sheep.getColor().getSerializedName());
                }
                if (e instanceof net.minecraft.world.entity.item.ItemEntity ie && !ie.getItem().isEmpty()) {
                    o.addProperty("item", Names.item(ie.getItem()));
                    o.addProperty("count", ie.getItem().getCount());
                }
                // a projectile's motion as the client has it, blocks a tick (none yet for one just fired): the brain
                // tells a ghast's fireball coming at the bot from one going elsewhere (P3b's ghast rule)
                if (e instanceof net.minecraft.world.entity.projectile.Projectile) o.add("motion", pos(e.getDeltaMovement()));
                out.add(o);
            }
            return obj("entities", out);
        });

        s.register("goto", true, (p, c) -> {
            LocalPlayer pl = player();
            BlockPos target = blockPos(p);
            int range = intParam(p, "range", 1);
            int timeoutTicks = intParam(p, "timeoutMs", 180_000) / 50;
            long seq = Events.baritoneLogSeq();
            // away: at least `away` blocks from the point (step out of a cell to place a block there)
            int awayFrom = intParam(p, "away", 0);
            // xz: any height at that x/z (long trips over land the bot hasn't seen, where the ground height is unknown)
            boolean xz = p.has("xz") && p.get("xz").getAsBoolean();
            // careful: walk only, breaking and placing nothing (the build job's tidy rounds: Baritone's builder walked
            // into reach of scaffold by breaking the homestead's fences and walls and pillaring up on new scaffold)
            boolean careful = p.has("careful") && p.get("careful").getAsBoolean();
            java.util.concurrent.atomic.AtomicBoolean ended = new java.util.concurrent.atomic.AtomicBoolean(false);
            Runnable end = () -> { if (careful && ended.compareAndSet(false, true)) Careful.end(); };
            if (careful) {
                Careful.begin();
                Ticker.add(m -> { if (!c.isDone()) return false; end.run(); return true; }); // ended any way at all
            }
            Processes.baritone().getCustomGoalProcess().setGoalAndPath(xz ? new baritone.api.pathing.goals.GoalXZ(target.getX(), target.getZ())
                : awayFrom > 0 ? new baritone.api.pathing.goals.GoalRunAway(awayFrom, target)
                : range <= 0 ? new GoalBlock(target) : new GoalNear(target, range));
            Processes.watch(c, seq, timeoutTicks, reason -> {
                end.run();
                LocalPlayer now = Minecraft.getInstance().player;
                BlockPos at = now == null ? pl.blockPosition() : now.blockPosition();
                double away = xz ? Math.hypot(at.getX() - target.getX(), at.getZ() - target.getZ()) : Math.sqrt(at.distSqr(target));
                if (xz) return obj("arrived", away <= Math.max(range, 2) + 0.01, "at", pos(at), "distance", round(away));
                return obj("arrived", awayFrom > 0 ? away >= awayFrom - 0.01 : away <= Math.max(range, 0) + 0.01 || (range <= 0 && at.equals(target)),
                    "at", pos(at), "distance", round(away));
            });
            return BridgeServer.LATER;
        });

        s.register("mine", true, (p, c) -> {
            String block = required(p, "block").replace("minecraft:", "");
            int count = intParam(p, "count", 1);
            int timeoutTicks = intParam(p, "timeoutMs", 300_000) / 50;
            Map<String, Integer> before = Processes.inventoryCounts(Minecraft.getInstance());
            long seq = Events.baritoneLogSeq();
            // several names at once ("iron_ore,deepslate_iron_ore"); counted together, as Baritone does
            String[] names = java.util.Arrays.stream(block.split(",")).map(String::trim).filter(n -> !n.isEmpty()).toArray(String[]::new);
            for (String n : names) {
                String why = Interact.cannotHarvest(new baritone.api.utils.BlockOptionalMeta(n).getBlock().defaultBlockState());
                if (why != null) throw new IllegalStateException(why);
            }
            // what we came to mine can't be on the avoid list (berry bushes are: "Unable to find any path")
            var avoid = baritone.api.BaritoneAPI.getSettings().blocksToAvoid;
            List<net.minecraft.world.level.block.Block> avoidBefore = new java.util.ArrayList<>(avoid.value);
            List<net.minecraft.world.level.block.Block> avoidNow = new java.util.ArrayList<>(avoid.value);
            for (String n : names) avoidNow.remove(new baritone.api.utils.BlockOptionalMeta(n).getBlock());
            avoid.value = avoidNow;
            // no target below minY (the surface rung's coal: Protection.mineFloor). And no exploring under one: with every
            // ore it knows of below the floor, Baritone's miner explores (exploreForBlocks) by running away toward its
            // legitMineYLevel, -59, the very depth the floor keeps it from. Live Nov 30 a surface run so walked from the
            // yard down to (-434, -54, 2041) in 98 s, water over its head, and the round was lost. Off, it says "No
            // locations ... known" and the run is dry at once.
            Protection.mineFloor = p.has("minY") ? p.get("minY").getAsInt() : Integer.MIN_VALUE;
            var explore = baritone.api.BaritoneAPI.getSettings().exploreForBlocks;
            boolean exploreBefore = explore.value;
            if (Protection.mineFloor != Integer.MIN_VALUE) explore.value = false;
            Processes.baritone().getMineProcess().mineByName(count, names);
            // Baritone counts a block's drops from its loot table and misses some (a berry bush's berries: it harvested
            // 78 when asked for 12). Also stop once the inventory holds `count` of the block's own item (the same "have
            // count" rule Baritone uses).
            List<String> own = java.util.Arrays.stream(names)
                .map(n -> Names.item(new net.minecraft.world.item.ItemStack(new baritone.api.utils.BlockOptionalMeta(n).getBlock().asItem()))).toList();
            Processes.watch(c, seq, timeoutTicks,
                () -> { var inv = Processes.inventoryCounts(Minecraft.getInstance()); return own.stream().mapToInt(n -> inv.getOrDefault(n, 0)).sum() >= count; },
                reason -> {
                    avoid.value = avoidBefore;
                    Protection.mineFloor = Integer.MIN_VALUE;
                    explore.value = exploreBefore;
                    return obj("gained", Processes.gained(before, Processes.inventoryCounts(Minecraft.getInstance())),
                        "at", pos(Minecraft.getInstance().player.blockPosition()));
                });
            return BridgeServer.LATER;
        });

        // harvest ripe crops and berry bushes around the bot without destroying them, and replant (Baritone's farm process)
        s.register("farm", true, (p, c) -> {
            int range = intParam(p, "range", 32);
            int timeoutTicks = intParam(p, "timeoutMs", 120_000) / 50;
            Map<String, Integer> before = Processes.inventoryCounts(Minecraft.getInstance());
            long seq = Events.baritoneLogSeq();
            var avoid = baritone.api.BaritoneAPI.getSettings().blocksToAvoid;
            List<net.minecraft.world.level.block.Block> avoidBefore = new java.util.ArrayList<>(avoid.value);
            avoid.value = new java.util.ArrayList<>(avoidBefore);
            avoid.value.remove(net.minecraft.world.level.block.Blocks.SWEET_BERRY_BUSH); // farming walks up to them
            String seed = strParam(p, "seed", null);
            if (seed != null) Interact.seedFirst(seed);
            Processes.baritone().getFarmProcess().farm(range, player().blockPosition());
            Processes.watch(c, seq, timeoutTicks, reason -> {
                avoid.value = avoidBefore;
                return obj("gained", Processes.gained(before, Processes.inventoryCounts(Minecraft.getInstance())),
                    "at", pos(Minecraft.getInstance().player.blockPosition()));
            });
            return BridgeServer.LATER;
        });

        s.register("build", true, (p, c) -> {
            File file = new File(required(p, "file"));
            if (!file.isFile()) throw new IllegalArgumentException("no schematic file at " + file);
            BlockPos origin = blockPos(p);
            int timeoutTicks = intParam(p, "timeoutMs", 600_000) / 50;
            Map<String, Integer> before = Processes.inventoryCounts(Minecraft.getInstance());
            long seq = Events.baritoneLogSeq();
            boolean loaded = Processes.baritone().getBuilderProcess().build(file.getName(), file, origin);
            if (!loaded) throw new IllegalStateException("Baritone could not load the schematic " + file.getName());
            // the builder replaces wrong blocks inside its own box (furniture excepted); keepProtection (the build
            // jobs, which dig first) keeps everything the bot built unbreakable, so it can't cut its way to a cell
            boolean keep = p.has("keepProtection") && p.get("keepProtection").getAsBoolean();
            // allow (with keepProtection): a narrow lift for the whole build, only these kinds breakable (level-area's
            // cuts: the tile's natural blocks). Lifted whole, Baritone walked out of the storage house through its
            // north wall on its way to a strip north of the fence, twice, rather than round to the door on the south
            List<net.minecraft.world.level.block.Block> allow = new java.util.ArrayList<>();
            if (keep && p.has("allow")) {
                List<String> names = new java.util.ArrayList<>();
                for (var e : p.getAsJsonArray("allow")) names.add(e.getAsString());
                allow = Protection.named(names);
                for (var b : allow) Protection.allowOnly(b);
                Protection.refresh();
            }
            final List<net.minecraft.world.level.block.Block> allowed = allow;
            if (!keep) Protection.suspend(null);
            Processes.watch(c, seq, timeoutTicks, reason -> {
                if (!keep) Protection.resume(null);
                if (!allowed.isEmpty()) { for (var b : allowed) Protection.endAllowOnly(b); Protection.refresh(); }
                Map<String, Integer> after = Processes.inventoryCounts(Minecraft.getInstance());
                Map<String, Integer> used = Processes.gained(after, before); // what went down
                return obj("used", used, "at", pos(Minecraft.getInstance().player.blockPosition()));
            });
            return BridgeServer.LATER;
        });

        s.register("cancel", true, (p, c) -> {
            Processes.cancels++;
            return obj("cancelled", Processes.baritone().getPathingBehavior().cancelEverything());
        });
    }

    /** The world's hashed seed (what the login packet carries; the mineflayer backend keys its build protection by it). */
    private static String hashedSeed(Minecraft mc) {
        try {
            java.lang.reflect.Field f = net.minecraft.world.level.biome.BiomeManager.class.getDeclaredField("biomeZoomSeed");
            f.setAccessible(true);
            return Long.toString(f.getLong(mc.level.getBiomeManager()));
        } catch (ReflectiveOperationException | RuntimeException e) {
            return null;
        }
    }

    /** Adds damage/maxDamage for tools and armour, so Node can tell a nearly broken one before it breaks. */
    static JsonObject withDamage(JsonObject o, net.minecraft.world.item.ItemStack st) {
        if (st.isDamageableItem()) {
            o.addProperty("damage", st.getDamageValue());
            o.addProperty("maxDamage", st.getMaxDamage());
        }
        if (st.isEnchanted()) o.addProperty("enchanted", true);
        return o;
    }

    /** A custom name is cut to this many characters (a book's worth of name tag would not help the brain). */
    static final int NAME_MAX = 64;

    /**
     * The marks of someone's on an entity, as the client has them (checked against the 26.3 jar), added only when set:
     * `named` and its `customName` (synced entity data); `tamed`; `leashed` and `leashedTo` ("me" for the bot's own lead,
     * else the holder's entity name: "player", "leash_knot" for a fence post, "wandering_trader" for its llamas); and
     * `vehicle` with `vehicleId`, what it rides (a boat, a minecart: the passengers packet). The lead is read through
     * getLeashHolder: the client gets only the holder's id (ClientboundSetEntityLinkPacket) and isLeashed() stays false
     * until something asks for the holder (the renderer does, for what it draws).
     */
    static void marks(JsonObject o, Entity e, Entity self) {
        if (e.hasCustomName()) {
            o.addProperty("named", true);
            String name = e.getCustomName().getString();
            o.addProperty("customName", name.length() > NAME_MAX ? name.substring(0, NAME_MAX) : name);
        }
        if ((e instanceof net.minecraft.world.entity.TamableAnimal t && t.isTame())
            || (e instanceof net.minecraft.world.entity.animal.equine.AbstractHorse h && h.isTamed())) o.addProperty("tamed", true);
        Entity holder = e instanceof net.minecraft.world.entity.Leashable l ? l.getLeashHolder() : null;
        if (holder != null) {
            o.addProperty("leashed", true);
            o.addProperty("leashedTo", holder == self ? "me" : Names.entity(holder));
        }
        Entity vehicle = e.getVehicle();
        if (vehicle != null) {
            o.addProperty("vehicle", Names.entity(vehicle));
            o.addProperty("vehicleId", vehicle.getId());
        }
    }

    /**
     * withDamage, plus what tells two stacks of one name apart: the enchantments (an enchanted book's are the ones it
     * stores: `enchanted` alone said only yes or no, and every book reads no), the potion contents (a potion, a splash
     * or lingering one, a tipped arrow: they all share four names), and the anvil's repair cost once it has one.
     */
    static JsonObject withDetail(JsonObject o, net.minecraft.world.item.ItemStack st) {
        withDamage(o, st);
        JsonArray en = Enchanting.enchantments(st);
        if (!en.isEmpty()) o.add("enchantments", en);
        var potion = st.get(net.minecraft.core.component.DataComponents.POTION_CONTENTS);
        if (potion != null) potion.potion().ifPresent(h -> o.addProperty("potion", Names.strip(h.getRegisteredName())));
        int repairCost = st.getOrDefault(net.minecraft.core.component.DataComponents.REPAIR_COST, 0);
        if (repairCost > 0) o.addProperty("repairCost", repairCost);
        return o;
    }

    @SuppressWarnings({"unchecked", "rawtypes"})
    static String valueName(BlockState st, Property prop) {
        return prop.getName(st.getValue(prop));
    }
}
