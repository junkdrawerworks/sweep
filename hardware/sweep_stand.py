"""The Sweep stand: a plate that the RPLIDAR A1M8 screws onto, with a captive 1/4"-20 nut so it sits on any camera
tripod, and an apron that holds the lidar's USB adapter board with two zip ties and the USB cable with a hook-and-loop
strap.

    python3 hardware/sweep_stand.py      writes hardware/sweep-stand.stl and hardware/sweep-fit-test.stl

Needs manifold3d and trimesh (pip install manifold3d trimesh). Each STL is written to a temporary file first and
only replaces the old one once the export has succeeded and the mesh checks out (one closed solid, the right size).

Coordinates are the lidar's own: the origin is the middle of the spinning turret, x runs along the lidar (its motor
end is -x), and z = 0 is the bottom of the lidar's four feet, which is the plate's top face. The feet are four hex
standoffs, 5 mm across the flats and 8 mm tall, with a 2.0 mm bore. Their positions, (-41.77, +-20) and
(28.23, +-28), come from a model of the A1M8 (hidmic/airi-hw, RPLIDAR-A1M8-R1.stl) and agree with Slamtec's own
drawing (56, 40 and 70 mm apart; datasheet LD108 v3.0, Fig 5-2). Their thread is less certain (sources say M2.5, 2-56
or M3), so the holes pass an M3 and the guide tries the kit's M2 and M3 before anything is ordered.

There are two versions of the A1M8 underneath. Slamtec's 2020 revision, the one sold since, has a 3-pin and a 4-pin
1.25 mm socket on an exposed board beside the motor (datasheet LD108 v3.0 Fig 5-2; kit manual LM108 v2.2), and its kit
adapter is the STC-A0317-R03 Mark has. The original had one 7-pin socket under a cover on the long side, which is what
the hidmic model shows. LIDAR picks the version. The plugs go into the sockets from below, before the stand goes on.
Slamtec's drawing puts the 2020's board 15 mm above the motor's end cap, and a PH1.25 plug stands 5.7 mm off its board,
so the plugs' backs should end about 9 to 13 mm above the feet's ends, clear of the plate: the opening under the sockets
is there in case a lidar's plugs sit lower (the guide's step 1.4 measures it). The wires curve down from the plugs into
a groove in the plate's top face, which gives them a low path beneath the board's capacitor (about 8 to 11 mm up,
beside the 4-pin socket); past it they leave the groove and cross the plate to the adapter board's 7-pin plug, under
the lidar's edge. The groove runs on out to the apron, where the board first sat, and costs nothing.

The STLs are written upside down, the way they print: the plate's top face (the one the lidar stands on) on the
build plate, so it comes out flat, and the nut slot's roof is a short bridge. Upside down means turned over (a
rotation), never mirrored: a mirror image passes every other check but puts the cable opening on the wrong side of the
feet, and the first export was one. So before writing, each part is turned back over the way a hand would and must
have the plate (not the boss) on top, a hole under each foot, room for an M3 in each, and nothing under the sockets or
the motor's plug beside them, down below the groove's floor.

The adapter board lies on the apron with its 7-pin end under the lidar's edge, 20 mm nearer the lidar than it first
was, so the strap can grip the USB cable itself, past the plug's moulded end, rather than the moulding. The board's size,
its sockets, the plug's moulding and the board's place are parameters below (estimates until the guide's step 1.4
measures them); the two board ties, the strap's slots and the apron's length follow from them. Before writing, the stand
must also have both board ties across bare board, clear of the board's two sockets, the strap's slots past the end of
the moulding, the board lying on plastic, and the board, its 7-pin plug and the moulding clear of the lidar's model.
"""
import os
import sys
import tempfile

import numpy as np
from manifold3d import CrossSection, Manifold, JoinType, OpType, set_circular_segments
import trimesh

set_circular_segments(96)
HERE = os.path.dirname(os.path.abspath(__file__))

# ---- the lidar (see the docstring) ----
LIDAR = '2020'                     # '2020': the current A1M8, two small sockets beside the motor; '2014': one 7-pin
FEET = [(-41.77, 20.0), (-41.77, -20.0), (28.23, 28.0), (28.23, -28.0)]
FOOT_AF = 5.0                      # hex standoffs, 5 mm across the flats
# x0, x1, y0, y1 of each socket under the lidar; every plug goes in from below
SOCKETS = {
    '2020': [(-26.0, -21.8, -13.0, -4.1),    # 3-pin, the motor (read off Slamtec's Fig 5-2 to about 0.3 mm)
             (-26.0, -21.8, -2.45, 7.7)],    # 4-pin, the scanner core
    '2014': [(-10.0, 10.5, 24.0, 30.0)],     # one 7-pin, from the hidmic model
}[LIDAR]
# the motor's own 2-pin plug, in its socket beside the 3-pin on the same board edge (Fig 5-2, to about 0.5 mm): if the
# cable's plugs sit low enough to need the opening, so does this one, so the opening takes it in too
MOTOR_PLUG = {'2020': [(-26.8, -22.9, -22.7, -14.8)], '2014': []}[LIDAR]
OPEN_MARGIN = 2.5                  # room round the sockets and plugs, should they sit low enough to reach the plate
# the wires leave the plugs downward and curve down into a groove in the plate's top face, as wide as the opening
# (x, see opening()), that runs from the opening out to the apron; past the lidar's edge it keeps a wall on its far side
CHANNEL_DEPTH = 3.0                # leaves 2 mm of plate under the wires
CHANNEL_WALL = 2.5                 # plastic beside the groove where it runs off the plate onto the apron

# ---- screws: from below, into the bottom of the lidar's feet ----
SCREW_CLEAR = 3.4                  # through hole: prints about 3.1 to 3.2 mm with no hole compensation, so an M3 passes
                                   # with 0.1 to 0.3 mm to spare, and an M2.5 sits within 0.4 mm
SCREW_LEN = 6.0                    # 6 mm screws
UNDER_HEAD = 2.5                   # plastic under each screw head: so an M3 goes 3.5 mm into its foot, and an M2.5 on
                                   # its 0.5 mm washer 3.0 mm
HEAD_D = 7.4                       # counterbore, wide enough for an M3 washer (7 mm). One goes under each M2.5 head: a
                                   # 4.5 mm head alone bears on a ring only about 0.6 mm wide round the printed hole

# ---- the tripod nut: 1/4"-20 hex, 7/16" (11.11 mm) across the flats, 7/32" (5.56 mm) thick ----
NUT_AF, NUT_T = 11.11 + 0.25, 5.56 + 0.8   # 0.8 mm of height: the slot's roof prints a layer or two low
NUT_AT = (-1.5, 0.0)               # under the turret, clear of the motor-side opening and the feet
TRIPOD_HOLE = 6.9                  # 1/4" (6.35 mm) screw, with room
FLOOR = 1.4                        # plastic between the tripod and the nut: a 5.5 mm camera screw gets 4.1 mm of thread
BOSS_D = 30.0
LAYER = 0.2                        # the floor's first two layers over the slot are cut so nothing prints over air; this is
                                   # drawn for 0.2 mm layers: slice at 0.2 or finer, not coarser (at 0.24 the strip vanishes)

# ---- the adapter board (STC-A0317-R03) and the USB plug: estimates until step 1.4 measures them ----
# Put the measured numbers here and run the script again: the board ties, the strap's slots and the apron's length
# follow, and the checks before writing say if anything no longer fits.
BOARD_W, BOARD_L = 18.5, 33.2      # across the apron and along it (Seeed's kit photo, scaled by the CP2102's 5 mm body)
BOARD_H = 5.2                      # underside to the top of the tallest part, the 7-pin socket: a 1.6 mm board and a
                                   # 1.25 mm right-angle socket about 3.4 to 3.6 mm tall, with the plug inside it
J6_LEN = 4.8                       # the 7-pin socket, at the board's lidar end, measured along the board
J2_LEN, J2_PAST = 5.9, 0.7         # the micro-USB socket at the far end, and how far it stands past the board's edge
PLUG7_W, PLUG7_PAST = 10.5, 4.0    # the 7-pin plug: its width (1.25 x 7 + 1.75), and how far its back, where the wires
                                   # leave, stands past the board's lidar end
MOULD_L = 15.0                     # the micro-USB plug's hard moulded end, behind its metal tip
MOULD_W, MOULD_H = 11.0, 8.0       # its width and height, rounded up (Molex's is 10.8 x 6.4)
BOARD_Y = {'2020': 24.0,           # the board's 7-pin end: 20 mm nearer the lidar than the first place (44), so about
           '2014': 44.0}[LIDAR]    # 11 mm of it is under the lidar's edge (the older lidar's own socket hangs there)
BOARD_END = BOARD_Y + BOARD_L      # the board's micro-USB end
MOULD_END = BOARD_END + J2_PAST + MOULD_L   # where the plug's moulding ends and the cable starts

# ---- what the board must clear: the lidar's underside, from the hidmic model in the stand's frame ----
LIDAR_FLOOR = 8.0                  # the model's flat underside, the older lidar's cover (8.0 to 8.05). The 2020 has no
                                   # cover, and Slamtec's drawing has nothing on its board lower than its capacitor, 9.6
                                   # to 11.5 mm up and off to the side, so the model's 8.0 is the lower, and the one used
LIDAR_BOX = (-61.4, 36.2, -35.9, 35.9)   # the model's outline (over the board, its edge is at y 34.6 to 35.8)
FOOT_H = 8.0                       # the feet stand 8 mm proud of the underside
MOTOR_BOSS = (-45.27, 0.0, 7.0, 3.65)    # the motor's end-cap boss: x, y, diameter, and its lowest z
OLD_SOCKET = {'2014': [(-9.77, 10.23, 24.6, 29.6, 2.05)], '2020': []}[LIDAR]   # x0, x1, y0, y1 and lowest z

# ---- the plate ----
PLATE = (-50.0, 37.0, -36.0, 36.0)  # x0, x1, y0, y1 under the lidar
CORNER = 7.0
BED = 256.0                        # the P1S's bed, 256 x 256 mm
TIE = (2.4, 5.6)                   # zip-tie slot, for ties up to 4.8 mm wide (it prints about 0.3 mm short)
TIE_CLEAR = 2.0                    # each tie's slot stops this far short of a socket, so a tie anywhere in its slot, or
                                   # the board a millimetre or two off its place, still crosses bare board
BOARD_TIES_X = 17.0                # two slots per tie, 34 mm apart: boards up to about 32 mm wide fit between
BOARD_TIES_Y = (BOARD_Y + J6_LEN + TIE_CLEAR + TIE[1] / 2,              # just past the 7-pin socket (the first pair
                BOARD_END - J2_LEN - TIE_CLEAR - TIE[1] / 2)            # is partly under the lidar's edge), and just
                                                                        # short of the micro-USB socket
STRAP_SIZE = (13.0, 2.0)           # the widest hook-and-loop strap it takes (12 to 13 mm), and its thickness
STRAP = (STRAP_SIZE[1] + 1.2, STRAP_SIZE[0] + 1.0)   # its slot, x by y: room for the slot printing about 0.3 mm short
                                                    # and for the hooks catching on the way through
STRAP_X = 7.0                      # two slots, 14 mm apart, with the USB cable between them
STRAP_CLEAR = 2.0                  # the strap's slots start this far past the end of the plug's moulding
STRAP_Y = MOULD_END + STRAP_CLEAR + STRAP[1] / 2
END_WALL = 2.5                     # plastic past the strap's slots, to the apron's end
APRON = (-24.0, 24.0, 20.0, round(STRAP_Y + STRAP[1] / 2 + END_WALL, 1))   # beside the plate, for the board: it ends
                                                                             # just past the strap's slots


def rounded_rect(x0, x1, y0, y1, r):
    return CrossSection.square([x1 - x0 - 2 * r, y1 - y0 - 2 * r]).translate([x0 + r, y0 + r]).offset(r, JoinType.Round)


def box(x0, x1, y0, y1, z0, z1):
    return Manifold.cube([x1 - x0, y1 - y0, z1 - z0]).translate([x0, y0, z0])


def cyl(x, y, d, z0, z1):
    return Manifold.cylinder(z1 - z0, d / 2).translate([x, y, z0])


def hexagon(af):
    """A hexagon with flats facing +-x (so it slides along y), af across the flats."""
    return CrossSection.circle(af / np.sqrt(3), 6).rotate(30)


def opening():
    """x0, x1, y0, y1 of the opening under the sockets and the motor's plug."""
    under = SOCKETS + MOTOR_PLUG
    x0 = min(s[0] for s in under) - OPEN_MARGIN
    x1 = max(s[1] for s in under) + OPEN_MARGIN
    y0 = min(s[2] for s in under) - OPEN_MARGIN
    y1 = max(s[3] for s in under) + OPEN_MARGIN
    return x0, x1, y0, y1


def stand(thick=5.0, apron=True, counterbore=True, lighten=False, channel=True):
    ox0, ox1, oy0, oy1 = opening()
    groove_end = APRON[2] + 24
    outline = rounded_rect(*PLATE, CORNER)
    if apron:
        outline = outline + rounded_rect(*APRON, CORNER)
        if channel and ox0 - CHANNEL_WALL < APRON[0]:
            # where the groove leaves the plate, it would hang out past the apron's edge: give it a wall to its end
            outline = outline + rounded_rect(ox0 - CHANNEL_WALL, APRON[0] + CORNER, PLATE[3] - CORNER,
                                             groove_end + CHANNEL_WALL, 2.0)
    body = outline.extrude(thick).translate([0, 0, -thick])
    nx, ny = NUT_AT
    boss_bottom = -thick - FLOOR - NUT_T
    body = body + cyl(nx, ny, BOSS_D, boss_bottom, -thick + 0.01)
    cut = []
    for x, y in FEET:
        cut.append(cyl(x, y, SCREW_CLEAR, -thick - 1, 1))
        if counterbore:
            cut.append(cyl(x, y, HEAD_D, -thick - 1, -UNDER_HEAD))
    # the opening under the sockets: room for the plugs, should they sit low enough to reach the plate
    cut.append(box(ox0, ox1, oy0, oy1, -thick - 1, 1))
    if channel:
        # the wires' low path: along the top face from the opening, out from under the lidar and onto the apron
        z0 = -CHANNEL_DEPTH if CHANNEL_DEPTH < thick else -thick - 1
        cut.append(box(ox0, ox1, oy0, groove_end if apron else PLATE[3] + 1, z0, 1))
    # the tripod screw: up through the floor, the nut, the plate, and on into the gap under the lidar
    cut.append(cyl(nx, ny, TRIPOD_HOLE, boss_bottom - 1, 1))
    # the nut slides in from the boss's side (-y) and sits over the hole
    nut = hexagon(NUT_AF)
    slot = CrossSection.batch_hull([nut.translate([nx, ny]), nut.translate([nx, ny - BOSS_D])])
    top = boss_bottom + FLOOR                                 # the floor's top face, under the nut
    cut.append(slot.extrude(NUT_T).translate([0, 0, top]))
    # printed upside down, the floor is the slot's roof. Its first layer is a strip across the slot instead of a circle,
    # its second a square, so each layer bridges onto the one before and no wall loop prints over air
    h = TRIPOD_HOLE / 2
    cut.append(box(nx - NUT_AF / 2, nx + NUT_AF / 2, ny - h, ny + h, top - LAYER, top + 0.01))
    cut.append(box(nx - h, nx + h, ny - h, ny + h, top - 2 * LAYER, top - LAYER + 0.01))
    if apron:
        for ty in BOARD_TIES_Y:
            for sx in (-1, 1):
                cut.append(box(sx * BOARD_TIES_X - TIE[0] / 2, sx * BOARD_TIES_X + TIE[0] / 2, ty - TIE[1] / 2, ty + TIE[1] / 2, -thick - 1, 1))
        # the strap's two slots, past the plug's moulding, so it grips the cable itself
        for sx in (-1, 1):
            cut.append(box(sx * STRAP_X - STRAP[0] / 2, sx * STRAP_X + STRAP[0] / 2, STRAP_Y - STRAP[1] / 2, STRAP_Y + STRAP[1] / 2, -thick - 1, 1))
    if lighten:
        # the fit test only needs the feet, the socket and the nut: open the middle up to print faster
        keep = 7.5
        hole = CrossSection.hull_points([[x, y] for x, y in FEET]).offset(-keep, JoinType.Round)
        hole = hole - CrossSection.circle(BOSS_D / 2 + 4).translate([nx, ny])
        hole = hole - rounded_rect(ox0 - keep, ox1 + keep, oy0 - keep, oy1 + keep, keep)
        hole = hole.offset(-1.5, JoinType.Round).offset(1.5, JoinType.Round)   # drop slivers too small to print
        cut.append(hole.extrude(thick + 2).translate([0, 0, -thick - 1]))
    return body - Manifold.batch_boolean(cut, OpType.Add)


def printable(m):
    """Upside down, as it prints: turned over about x, (x, y, z) -> (x, -y, -z), so the lidar's face is on the build
    plate, then moved to sit at z = 0. A rotation: a mirror would print the part left-handed."""
    flipped = m.rotate([180, 0, 0])
    lo = flipped.bounding_box()
    return flipped.translate([0, 0, -lo[2]])


def solid_at(m, x, y, z):
    return (m ^ Manifold.cube([0.3, 0.3, 0.3], True).translate([x, y, z])).volume() > 1e-6


def fit_problems(printed):
    """Turn the printed part back over, the way a hand would, and check it takes the lidar: a hole under each of the
    four feet, nothing under any socket, and room for an M3 in every screw hole."""
    used = printed.rotate([180, 0, 0])
    used = used.translate([0, 0, -used.bounding_box()[5]])  # the lidar's face up, at z = 0
    z = -1.0                                                 # inside the plate, just under that face
    problems = []
    # the lidar's face must be the one on the build plate: turned back over, the plate is on top, not the boss. A part
    # exported the right way up and mirrored would otherwise pass the probes below, which would then sit in the boss
    if not all(solid_at(used, x, y, -0.5) for x, y in ((33.0, 0.0), (-46.0, 0.0), (0.0, -32.0))):
        problems.append('the lidar\'s face isn\'t on the build plate (exported the right way up, or a mirror image?)')
    problems += [f'no hole under the foot at ({x:g}, {y:g})' for x, y in FEET if solid_at(used, x, y, z)]
    for x, y in FEET:
        ring = [(x + 1.4 * np.cos(t), y + 1.4 * np.sin(t)) for t in np.linspace(0, 2 * np.pi, 12, endpoint=False)]
        if any(solid_at(used, px, py, z) for px, py in ring):
            problems.append(f'an M3 would not pass the hole at ({x:g}, {y:g})')
    for i, (x0, x1, y0, y1) in enumerate(SOCKETS + MOTOR_PLUG, 1):
        under = [(x, y) for x in np.linspace(x0 + 0.3, x1 - 0.3, 4) for y in np.linspace(y0 + 0.3, y1 - 0.3, 6)]
        # -4.0 is below the groove's floor: a mirror image's groove runs under the sockets and would hide them above it
        if any(solid_at(used, x, y, zz) for x, y in under for zz in (z, -2.4, -4.0)):
            problems.append(f'plastic under {"socket " + str(i) if i <= len(SOCKETS) else "the motor plug"} (a mirror image?)')
    return problems


def lidar_keepout():
    """The room the lidar takes over the stand, from the hidmic model: its four feet, its underside from LIDAR_FLOOR up
    over its outline, the motor's end-cap boss, and on the older lidar its 7-pin socket."""
    parts = [hexagon(FOOT_AF).extrude(FOOT_H + 0.1).translate([x, y, 0]) for x, y in FEET]
    parts.append(box(*LIDAR_BOX, LIDAR_FLOOR, 60))
    bx, by, bd, bz = MOTOR_BOSS
    parts.append(cyl(bx, by, bd, bz, LIDAR_FLOOR + 0.1))
    parts += [box(x0, x1, y0, y1, z0, LIDAR_FLOOR + 0.1) for x0, x1, y0, y1, z0 in OLD_SOCKET]
    return Manifold.batch_boolean(parts, OpType.Add)


def board_solid():
    """The adapter board with its parts, the 7-pin plug at its lidar end, and the micro-USB plug's moulding at the
    other, as boxes standing on the apron."""
    half = BOARD_W / 2
    return Manifold.batch_boolean([
        box(-half, half, BOARD_Y, BOARD_END, 0, BOARD_H),
        box(-PLUG7_W / 2, PLUG7_W / 2, BOARD_Y - PLUG7_PAST, BOARD_Y + J6_LEN, 0, BOARD_H),
        box(-MOULD_W / 2, MOULD_W / 2, BOARD_END + J2_PAST, MOULD_END, 0, MOULD_H),
    ], OpType.Add)


def open_runs(section, x, y0, y1):
    """The y ranges where a line at x, from y0 to y1, crosses no plastic in a cross-section: the slots it passes."""
    line = CrossSection.square([0.2, y1 - y0]).translate([x - 0.1, y0])
    return sorted((g.bounds()[1], g.bounds()[3]) for g in (line - section).decompose() if g.area() > 1e-6)


def board_problems(printed):
    """Turn the printed stand back over and check the board's place on it: two board ties, each wherever it sits in its
    slots crossing bare board between the board's two sockets; the strap's slots past the end of the plug's moulding;
    the board lying on plastic; and the board, its 7-pin plug and the moulding clear of the lidar."""
    used = printed.rotate([180, 0, 0])
    used = used.translate([0, 0, -used.bounding_box()[5]])
    mid, top = used.slice(-2.5), used.slice(-0.3)
    problems = []
    bare = (BOARD_Y + J6_LEN, BOARD_END - J2_LEN)       # between the 7-pin socket and the micro-USB socket
    if BOARD_TIES_X - TIE[0] / 2 < BOARD_W / 2 + 0.5:
        problems.append(f'the board ties\' slots are under the board ({BOARD_W:g} mm wide)')
    for sx in (-1, 1):
        runs = open_runs(mid, sx * BOARD_TIES_X, PLATE[2] + 0.5, APRON[3] - 0.5)
        if len(runs) != 2:
            problems.append(f'{len(runs)} board-tie slots at x {sx * BOARD_TIES_X:g}, not 2')
        for y0, y1 in runs:
            if y0 < bare[0] - 1e-3 or y1 > bare[1] + 1e-3:
                problems.append(f'a board tie misses bare board: its slot runs y {y0:.1f} to {y1:.1f}, the board is bare '
                                f'from {bare[0]:.1f} to {bare[1]:.1f}')
        runs = open_runs(mid, sx * STRAP_X, BOARD_END, APRON[3] - 0.5)
        if len(runs) != 1:
            problems.append(f'{len(runs)} strap slots at x {sx * STRAP_X:g}, not 1')
        for y0, y1 in runs:
            if y0 < MOULD_END:
                problems.append(f'the strap lands on the plug\'s moulding: its slot starts at y {y0:.1f}, the moulding '
                                f'ends at {MOULD_END:.1f}')
            if y1 - y0 < STRAP_SIZE[0] + 0.6:
                problems.append(f'the strap slot is {y1 - y0:.1f} mm long, too short for a {STRAP_SIZE[0]:g} mm strap')
    footprint = CrossSection.square([BOARD_W, BOARD_L]).translate([-BOARD_W / 2, BOARD_Y])
    if (footprint - top).area() > 0.5:
        problems.append(f'the board overhangs the plastic by {(footprint - top).area():.1f} mm2')
    hit = (board_solid() ^ lidar_keepout()).volume()
    if hit > 1e-3:
        problems.append(f'the board, its 7-pin plug or the moulding runs into the lidar ({hit:.1f} mm3)')
    return problems


def write_stl(m, name, expect, board=False):
    mesh = m.to_mesh()
    tm = trimesh.Trimesh(vertices=np.asarray(mesh.vert_properties)[:, :3], faces=np.asarray(mesh.tri_verts), process=True)
    size = tm.extents
    problems = fit_problems(m) + (board_problems(m) if board else [])
    if size[0] > BED or size[1] > BED:
        problems.append(f'{size[0]:.0f} x {size[1]:.0f} mm is larger than the P1S\'s bed')
    if not tm.is_watertight:
        problems.append('not watertight')
    if len(tm.split(only_watertight=False)) != 1:
        problems.append('more than one piece')
    if tm.volume <= 0:
        problems.append('no volume')
    for got, want, axis in zip(size, expect, 'xyz'):
        if abs(got - want) > 0.05:
            problems.append(f'{axis} is {got:.2f} mm, expected {want:.2f}')
    if problems:
        sys.exit(f'{name}: not written: {", ".join(problems)}')
    path = os.path.join(HERE, name)
    fd, tmp = tempfile.mkstemp(suffix='.stl', dir=HERE)
    os.close(fd)
    try:
        tm.export(tmp)
        check = trimesh.load(tmp)
        if not check.is_watertight or abs(check.volume - tm.volume) > 1e-3 * tm.volume:
            sys.exit(f'{name}: the exported file does not read back the same; not written')
        os.replace(tmp, path)
        os.chmod(path, 0o644)
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)
    print(f'{name}: {size[0]:.1f} x {size[1]:.1f} x {size[2]:.1f} mm, {tm.volume / 1000:.1f} cm3, {len(tm.faces)} triangles')
    return tm


def main():
    thick = 5.0
    full = printable(stand(thick=thick))
    boss_h = FLOOR + NUT_T
    write_stl(full, 'sweep-stand.stl', (PLATE[1] - PLATE[0], APRON[3] - PLATE[2], thick + boss_h), board=True)
    # the fit test is the plate's frame at the thickness under the screw heads, so the same screws test the same reach
    test = printable(stand(thick=UNDER_HEAD, apron=False, counterbore=False, lighten=True, channel=False))
    write_stl(test, 'sweep-fit-test.stl', (PLATE[1] - PLATE[0], PLATE[3] - PLATE[2], UNDER_HEAD + boss_h))


if __name__ == '__main__':
    main()
