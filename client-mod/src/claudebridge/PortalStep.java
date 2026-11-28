package claudebridge;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.function.Function;

/**
 * The step out of a portal (portal.enter): the cell to walk to once through, and the cell beside it to stand in a
 * moment before going in again. No Minecraft type in here: Portal.java reads the level's cells (Portal.cell) and walks
 * with the keys, this file only chooses, so a scratch check can hold it rule by rule.
 *
 * A portal comes as its bottom row (the cells a walk goes into and out from, by the feet) and its two sides, across its
 * plane (north and south of one along x, west and east of one along z). A cell to stand in has a floor under it and its
 * feet and head open: no fence, wall, portal, lava, fire or anything else with a collision or a trap in either (Cell).
 *
 * Why a cell one out too (live Nov 28 19:41Z): the fence ring round its home portal (blueprints.ts portalRing, x -564
 * to -555, z 2145 to 2149, round portal blocks at x -560 to -559, y 64 to 65, z 2147) has its fence lines exactly two
 * out of the portal's plane on both sides, where the step out looked. Back from the Nether through it, portal.enter
 * said "did not step out: no safe side", and the bot stood on in the portal it had come out of. The cells one out
 * (z 2146 and 2148, stone at y 62, a drop of 1 off the obsidian sill) were open all along. Portal.java stands the bot
 * in a cell one out near its middle, so its box is clear of the portal's cell.
 */
final class PortalStep {
    private PortalStep() { }

    /**
     * A cell, as the step out judges it (Portal.cell): OPEN, no collision and no trap in it; FLOOR, a sturdy top; and
     * OTHER for the rest, a fence, a wall or a shut gate among them (no sturdy top: checked against the 26.3 jar).
     */
    enum Cell { OPEN, FLOOR, LAVA_FIRE, PORTAL, OTHER }

    /** A cell's position (by the feet, for a cell to stand in). */
    record At(int x, int y, int z) {
        At up(int n) { return new At(x, y + n, z); }

        /** The cell one out toward a side, `dy` up (down when negative). */
        At toward(Side s, int dy) { return new At(x + s.dx(), y + dy, z + s.dz()); }
    }

    /** A way out of a portal, across its plane: a block along x or along z. */
    record Side(int dx, int dz) { }

    /** Where a step out goes: through `via` (one out) to `to` (two out), on that side; a cell one out is both. */
    record Out(At via, At to, Side side) { }

    /** A plain step's rise, in the order tried: level, a block down, a block up. */
    private static final int[] PLAIN = {0, -1, 1};

    /**
     * The farthest the cell one out may lie under the portal's bottom: 2 (a fall of 3 or less does a player no harm);
     * up, a block at most, as any step.
     */
    static final int MAX_DROP = 2;

    /** The cell one out's rise, in the order tried: level, a drop of 1, a block up, a drop of 2. */
    private static final int[] ONE_OUT = {0, -1, 1, -2};

    static boolean passable(Cell c) { return c == Cell.OPEN || c == Cell.PORTAL; }

    /** A cell to stand in: a floor under it, its feet and head open (not in a portal). */
    static boolean standable(Function<At, Cell> cell, At feet) {
        return cell.apply(feet.up(-1)) == Cell.FLOOR && cell.apply(feet) == Cell.OPEN && cell.apply(feet.up(1)) == Cell.OPEN;
    }

    /** One walking step from `a` to `b` (feet): a block up or down at most, with head room for the jump or the drop. */
    static boolean step(Function<At, Cell> cell, At a, At b) {
        return step(cell, a, b, 1);
    }

    /**
     * The same, down by up to `maxDrop`: the body goes out over the lower cell at the height it stands at, so the cells
     * over that cell's head up to the height of the head it has (2 cells for a drop of 2) are open too.
     */
    static boolean step(Function<At, Cell> cell, At a, At b, int maxDrop) {
        int dy = b.y() - a.y();
        if (dy > 1 || dy < -maxDrop || !standable(cell, b)) return false;
        if (dy == 1) return passable(cell.apply(a.up(2)));
        for (int y = b.y() + 2; y <= a.y() + 1; y++) if (!passable(cell.apply(new At(b.x(), y, b.z())))) return false;
        return true;
    }

    /** No lava or fire within 1 of the cell's feet and head. */
    static boolean safe(Function<At, Cell> cell, At feet) {
        for (int dx = -1; dx <= 1; dx++) for (int dz = -1; dz <= 1; dz++) for (int dy = -1; dy <= 2; dy++) {
            if (cell.apply(new At(feet.x() + dx, feet.y() + dy, feet.z() + dz)) == Cell.LAVA_FIRE) return false;
        }
        return true;
    }

    /** The bottom row, the cell nearest the bot first (as it stood, on a tie). */
    static List<At> nearestFirst(List<At> bottom, double fromX, double fromZ) {
        List<At> cols = new ArrayList<>(bottom);
        cols.sort(Comparator.comparingDouble(b -> Math.hypot(b.x() + 0.5 - fromX, b.z() + 0.5 - fromZ)));
        return cols;
    }

    /**
     * Where to step out of a portal just arrived in. Two blocks out across its plane from a bottom cell (the one nearest
     * the bot first), on a floor with two open cells over it, no lava or fire within 1, by a walk of plain steps (a block
     * up or down): the preferred side first, then the other. Neither side has one: one block out, on the same terms but
     * for a drop of up to MAX_DROP off the portal's bottom (room over the cell for the body to go out over it), the
     * preferred side first again. The cells two out come first on both sides, so a portal the old rule stepped out of
     * still steps out where it did. Null: no such cell on either side: stand still.
     */
    static Out stepOut(List<At> bottom, Side[] sides, double fromX, double fromZ, Function<At, Cell> cell, Side prefer) {
        List<At> cols = nearestFirst(bottom, fromX, fromZ);
        Side[] order = sides[1].equals(prefer) ? new Side[]{sides[1], sides[0]} : sides;
        for (Side side : order) {
            for (At p : cols) {
                for (int dy1 : PLAIN) {
                    At via = p.toward(side, dy1);
                    if (!step(cell, p, via)) continue;
                    for (int dy2 : PLAIN) {
                        At to = via.toward(side, dy2);
                        if (step(cell, via, to) && safe(cell, to)) return new Out(via, to, side);
                    }
                }
            }
        }
        // two out shut on both sides (a fence line there: the ring round its home portal, Nov 28): one out
        for (Side side : order) {
            for (At p : cols) {
                for (int dy : ONE_OUT) {
                    At to = p.toward(side, dy);
                    if (step(cell, p, to, MAX_DROP) && safe(cell, to)) return new Out(to, to, side);
                }
            }
        }
        return null;
    }

    /**
     * Out of a portal only to go in again (portal.enter started in it): a cell a step out across its plane from a bottom
     * cell (the one nearest the bot first) to stand in for a moment (`via`), and that bottom cell to walk out from (`to`).
     * Fire or lava beside it is no bar here, only in it (standable): the body stands in the cell's middle, and staying
     * in the portal can never take the bot through. Null: no cell beside it at all.
     *
     * Nov 20: fire on the netherrack by its Nether portal (one beside the east column, two a step out of the west's)
     * left stepOut no cell, and the bot stood in the portal 20 s a try, stranded down there for good.
     */
    static Out stepAside(List<At> bottom, Side[] sides, double fromX, double fromZ, Function<At, Cell> cell) {
        for (At p : nearestFirst(bottom, fromX, fromZ)) {
            for (Side side : sides) {
                for (int dy : PLAIN) {
                    At via = p.toward(side, dy);
                    if (step(cell, p, via)) return new Out(via, p, side);
                }
            }
        }
        return null;
    }
}
