"""The Sweep phone cradle: it clips onto the end of the stand's apron and holds the Pixel by its bottom edge, screen out,
so the phone rides on the tripod with the lidar and a look can be taken with nobody in the room.

    python3 hardware/sweep_cradle.py      writes hardware/sweep-cradle.stl

Needs manifold3d and trimesh, like sweep_stand.py, and takes that script's numbers: the apron's end and corners, the
strap's slots, the adapter board, the micro-USB plug's moulding, the lidar and the tripod nut. If the stand changes, run
that script first, then this one. The STL is written to a temporary file first and only replaces the old one once the
export has succeeded and every check below has passed.

Coordinates are the stand's (see sweep_stand.py): the origin is the middle of the lidar's turret, x across the apron,
the apron running out along +y to its end at y = APRON[3], and z = 0 the plate's top face, so the apron is z -5 to 0.

On the apron. The cradle slides straight onto the apron's end until the end meets its head, the positive stop. Two stiff
top jaws lie on the apron's top face, one each side of the strap and its slots, and carry the phone. Under the apron a
thin plate reaches back GRIP_L (24 mm as drawn), low enough to pass under the strap, with a ridge on its tip each side
of the strap that stands PINCH above the apron's underside: the plate bends to let the ridges by, and its spring is the
grip, firm but off by hand. The ridge's middle is cut away round the strap's run under the apron (the ridges travel
24 mm under the apron on the way on, right through where the strap runs), so the cradle goes on and off with the strap
closed. The head wraps a little way round the apron's two rounded corners, so the cradle can't slide sideways, and a
groove down the middle of the head takes the USB cable over the apron's end.

The phone. A back plate hangs from the head, leaning back LEAN from vertical. The phone rests on it, screen out, with
its bottom edge in a cup: a floor, a front lip and a side lip at each end. A notch in the floor, open to the front, lets
the USB-C plug and its cable through, so the phone goes in with the cable already plugged in. The cable runs from the
board, under the strap, over the apron's end into the groove, down behind the back plate and round under the cup to the
plug. The phone's size is a parameter, an estimate (a Pixel 11 Pro in a typical case) until the guide's step 1.4
measures it.

Out of the beam. The beam leaves the turret, which stands TURRET_Z above the plate's top face in the lidar model
(hidmic/airi-hw's RPLIDAR-A1M8-R1.stl, moved into this frame). The cradle rises no higher than its top jaws, JAW_T above
the plate's top face, and the phone's highest corner is PHONE_TOP, just below it; both are outside the lidar's
footprint, and the checks hold them under the lidar's underside (LIDAR_FLOOR) and the plate's top face.

How it prints: on its side, turned so x, across the phone, points up: (x, y, z) -> (y, z, x), a rotation (a cyclic swap
of the axes), never a mirror. Most of it is then the same outline layer after layer. The few things that change across
the phone (the top jaws' inner ends, the wraps round the corners, the cable groove, the plug notch and the side lips'
reliefs) are cut at 45 degrees or steeper, so every layer stands on the one below: no supports, not even a bridge. The
jaws and the plate under the apron bend along the layers, not across them.

Before writing, the part is turned back over the way a hand would and set on the apron as sweep_stand.py draws it. It
must touch the stand only where the ridges pinch, stop at the apron's end, rest on the apron's top face, not slide
sideways, keep clear of the strap and its slots, the board's zip ties, the cable's path, the adapter board, the lidar
and a 60 mm tripod head, and slide on and off without meeting the strap's run under the apron. The phone must fit the cup, stay in it, take the USB-C plug through the notch and rise no
higher than the plate; the cable to buy must reach with some to spare; and, sliced as it prints, no layer may overhang
the one below by more than 45 degrees.
"""
import math
import os
import sys
import tempfile

import numpy as np
from manifold3d import CrossSection, FillRule, Manifold, JoinType, OpType
import trimesh

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import sweep_stand as st            # noqa: E402  the stand's own numbers

# ---- the phone in its case: an estimate until the guide's step 1.4 measures it ----
PHONE_W, PHONE_L, PHONE_T = 77.0, 160.0, 12.5   # width, length, and thickness at the thickest point (the camera bar):
                                                # a Pixel 11 Pro in a typical case, estimated, not measured
PORT_T = 0.45                      # the USB-C port's middle, as a share of that thickness from the back (estimate)
PLUG_W, PLUG_T = 12.4, 6.5         # the USB-C plug's moulded body, at most (the USB-C spec's limit is 12.35 x 6.5)
PLUG_OUT = 18.0                    # how far that body stands out below the case (typical)
PLUG_LEN = 26.0                    # the USB-C plug end to end, its metal tip included (typical)
MICRO_LEN = st.MOULD_L + 6.0       # the micro-USB plug end to end: its moulding and the metal tip in the board
CABLE = 300.0                      # the USB-C to micro-USB cable to buy, end to end
CABLE_SLACK = 15.0                 # what it must have to spare over the path, pulled taut

# ---- the cradle ----
LEAN = 6.0                         # the phone leans back this far from vertical, onto the back plate
PHONE_TOP = -1.0                   # the phone's highest corner, below the plate's top face
PLATE_T = 2.5                      # the back plate
FLOOR_T = 3.0                      # the cup's floor
LIP_T, LIP_H = 2.5, 12.0           # the front lip's thickness, and the lips' height above the floor
LIP_HOLD = 5.0                     # lifted this far, the phone must still be held by the lips
SIDE_T = 3.0                       # the side lips
SIDE_CLR = 1.0                     # room beside the phone, each side
FRONT_CLR = 1.0                    # room in front of the phone, to the front lip
NOTCH = 8.0                        # half the plug notch's width at the back plate; it widens at 45 degrees to the front

# ---- the clip on the apron's end ----
APRON_T = 5.0                      # the apron's thickness (checked against the stand)
JAW_T, JAW_L = 2.4, 13.0           # the top jaws: thickness, and how far they reach in over the apron
JAW_CLEAR = 3.0                    # the top jaws keep this far from the strap's slots
HEAD_T = 7.5                       # the head, from the apron's end to the back plate's front face, at its top
GROOVE_W, GROOVE_D = 5.0, 5.0      # the cable groove down the head: its width at the bottom (the sides open out at 45
                                   # degrees), and its depth
WRAP_CLR, WRAP_D = 0.25, 4.5       # the wraps round the apron's corners: room, and how far back past the end they reach
STRAP_ROOM = 4.5                   # under the apron, room for the strap: two turns of it (2 * STRAP_SIZE[1]) and 0.5 mm
GRIP_T = 1.6                       # the plate under the apron
RIDGE_CLEAR = 4.5                  # the ridges on its tip stop this far short of the strap's slots (so the plate reaches
                                   # 24 mm back from the apron's end as drawn)
PINCH = 0.15                       # the ridges on its tip stand this far above the apron's underside: the grip. A printed
                                   # gap comes out about 0.1 to 0.2 mm small, so expect 0.25 to 0.35 mm of squeeze
RIDGE_W, RIDGE_CH = 3.0, 1.2       # the ridge's width, and the 45-degree lead-in on both its edges
RIDGE_SIDE = 2.0                   # the ridge's middle is cut away to this far past the strap slots' outer edges, its
                                   # sides rising at 45 degrees, so the strap's run under the apron passes between the two
                                   # ridges as the cradle slides on and off
LAYER = 0.2                        # the layer height the overhang check slices at
TRIPOD_HEAD = 60.0                 # the tripod head under the boss: 60 mm across, taken any way round
TURRET_Z = (34.05, 53.55)          # the turret's bottom and top in the lidar model: the beam is between them

# ---- derived ----
E = st.APRON[3]                    # the apron's end
AX, R = st.APRON[1], st.CORNER     # the apron's half-width and its corners' radius
X_L = PHONE_W / 2 + SIDE_CLR       # the side lips' inner faces
X_OUT = max(X_L + SIDE_T, AX + 8.0)
T_C = PHONE_T + FRONT_CLR          # the cup, back plate to front lip
SLOT_X1 = st.STRAP_X + st.STRAP[0] / 2                    # the strap slots' outer edge
SLOT_Y0, SLOT_Y1 = st.STRAP_Y - st.STRAP[1] / 2, st.STRAP_Y + st.STRAP[1] / 2
# the top jaws' inner ends run at 45 degrees (so they print) and pass JAW_CLEAR from the strap slots' outer far corners
X_IN = math.ceil((SLOT_X1 + SLOT_Y1 - E + JAW_CLEAR * math.sqrt(2)) * 10) / 10
RIDGE_X0 = SLOT_X1 + RIDGE_SIDE    # where each ridge starts, rising out of the plate at 45 degrees
Z_GRIP = -APRON_T - STRAP_ROOM     # the plate under the apron: its top face
Z_LOW = Z_GRIP - GRIP_T            # and its underside, the bottom of the head
Y_TIP = SLOT_Y0 - RIDGE_CLEAR - RIDGE_W                   # its tip, where the ridges are
GRIP_L = E - Y_TIP
SIN, COS, TAN = (f(math.radians(LEAN)) for f in (math.sin, math.cos, math.tan))


def y_front(z):
    """The back plate's front face, where the phone's back rests: E + HEAD_T at the top of the head, leaning out below."""
    return E + HEAD_T + (JAW_T - z) * TAN


# the phone's frame (x, t, u): t out of the back plate's front face, u up it, from the phone's top back corner
Q_Z = PHONE_TOP - PHONE_T * SIN
Q_Y = y_front(Q_Z)


def poly(points):
    """A simple polygon, either way round."""
    return CrossSection([[(float(a), float(b)) for a, b in points]], FillRule.NonZero)


def prism_x(points_yz, x0, x1):
    """A polygon in the y-z plane, run along x from x0 to x1."""
    m = poly(points_yz).extrude(x1 - x0)                      # (y, z, x - x0)
    return m.transform(np.array([[0, 0, 1, x0], [1, 0, 0, 0], [0, 1, 0, 0]], dtype=float))


def prism_z(points_xy, z0, z1):
    """A polygon in the x-y plane, run along z from z0 to z1."""
    return poly(points_xy).extrude(z1 - z0).translate([0, 0, z0])


def box(x0, x1, y0, y1, z0, z1):
    return Manifold.cube([x1 - x0, y1 - y0, z1 - z0]).translate([x0, y0, z0])


def mirror_x(m):
    return m.mirror([1, 0, 0])


def phone_frame(m):
    """From the phone's frame (x, t, u) into the stand's: lean back by LEAN (a rotation), then to the phone's corner."""
    return m.rotate([LEAN, 0, 0]).translate([0, Q_Y, Q_Z])


def from_phone_frame(x, t, u):
    return x, Q_Y + t * COS - u * SIN, Q_Z + t * SIN + u * COS


def phone():
    """The phone in its case, as a box, resting on the back plate and the cup's floor."""
    return phone_frame(box(-PHONE_W / 2, PHONE_W / 2, 0, PHONE_T, -PHONE_L, 0))


def plug(t_mid, dx=0.0):
    """The USB-C plug's moulded body below the phone's bottom edge, its middle t_mid out from the phone's back."""
    return phone_frame(box(dx - PLUG_W / 2, dx + PLUG_W / 2, t_mid - PLUG_T / 2, t_mid + PLUG_T / 2,
                           -PHONE_L - PLUG_OUT, -PHONE_L))


def notch():
    """The plug notch, in the phone's frame: through the floor, 2 * NOTCH wide at the back plate and widening at 45
    degrees to the front; through the front lip it also widens at 45 degrees as it rises, so what's left of the lip grows
    out of the floor rather than hanging off its inner edge."""
    tn, top = T_C + LIP_T + 1, LIP_H + 1
    floor = prism_z([(-NOTCH, 0), (NOTCH, 0), (NOTCH + tn, tn), (-NOTCH - tn, tn)], -PHONE_L - FLOOR_T - 1, -PHONE_L)
    lip = Manifold.hull_points([(s * (NOTCH + t + w), t, -PHONE_L + w) for s in (-1, 1) for t in (0, tn) for w in (0, top)])
    return floor + lip


def cup():
    """The back plate and the cup, in the phone's frame: the phone's back on t = 0, its bottom edge on u = -PHONE_L."""
    u_top = (JAW_T - Q_Z) / COS                              # the plate's top front edge level with the top of the head
    add = [box(-X_OUT, X_OUT, -PLATE_T, 0, -PHONE_L - FLOOR_T, u_top),                         # the back plate
           box(-X_OUT, X_OUT, -PLATE_T, T_C + LIP_T, -PHONE_L - FLOOR_T, -PHONE_L),            # the floor
           box(-X_OUT, X_OUT, T_C, T_C + LIP_T, -PHONE_L - FLOOR_T, -PHONE_L + LIP_H)]         # the front lip
    for s in (-1, 1):                                                                          # the side lips
        x0, x1 = sorted((s * X_L, s * X_OUT))
        add.append(box(x0, x1, -PLATE_T, T_C + LIP_T, -PHONE_L - FLOOR_T, -PHONE_L + LIP_H))
    # each side lip touches the phone at its back and its front, and is cut away between them at 45 degrees
    rel = prism_z([(X_L - 0.5, 0), (X_L, 0), (X_L + T_C / 2, T_C / 2), (X_L, T_C), (X_L - 0.5, T_C)],
                  -PHONE_L, -PHONE_L + LIP_H + 1)
    return Manifold.batch_boolean(add, OpType.Add) - Manifold.batch_boolean([notch(), rel, mirror_x(rel)], OpType.Add)


def wrap_outline():
    """Where the head wraps round the apron's +x corner, seen from above: just outside the corner's arc (WRAP_CLR off it)
    for as long as the arc runs at 45 degrees or less, then on at 45 degrees, at most WRAP_D back from the end."""
    cx, cy, r = AX - R, E - R, R + WRAP_CLR
    pts = [(cx + r * math.cos(math.radians(a)), cy + r * math.sin(math.radians(a))) for a in np.linspace(90, 45, 24)]
    x45, y45 = pts[-1]
    back = E - WRAP_D
    return pts + [(x45 + y45 - back, back), (X_OUT, back), (X_OUT, E + 1), (cx, E + 1)]


def clip(pinch=PINCH):
    """The head and its jaws on the apron's end, in the stand's frame."""
    add = []
    # the head, from the apron's end into the back plate (which makes its front face), full width
    add.append(prism_x([(E, Z_LOW), (y_front(Z_LOW) - 0.5, Z_LOW), (y_front(JAW_T) - 0.5, JAW_T), (E, JAW_T)],
                       -X_OUT, X_OUT))
    # the top jaws, one each side of the strap, their inner ends at 45 degrees and a lead-in under their tips
    jaw = prism_x([(E + 0.5, 0), (E - JAW_L + 1.5, 0), (E - JAW_L, 0.8), (E - JAW_L, JAW_T), (E + 0.5, JAW_T)],
                  X_IN - 0.5, X_OUT)
    jaw = jaw ^ prism_z([(X_IN - 0.5, E + 1), (X_IN - 0.5, E + 0.5), (X_IN + JAW_L + 1, E - JAW_L - 1),
                         (X_OUT + 1, E - JAW_L - 1), (X_OUT + 1, E + 1)], -1, JAW_T + 1)
    add += [jaw, mirror_x(jaw)]
    # the wraps round the apron's corners, from the plate under the apron up to the top jaws
    wrap = prism_z(wrap_outline(), Z_GRIP - 0.01, 0.01)
    add += [wrap, mirror_x(wrap)]
    # the plate under the apron, below the strap, and a ridge across its tip, with a lead-in either way
    add.append(prism_x([(Y_TIP, Z_GRIP), (E + 0.5, Z_GRIP), (E + 0.5, Z_LOW), (Y_TIP, Z_LOW)], -X_OUT, X_OUT))
    zt = -APRON_T + pinch
    ridge = prism_x([(Y_TIP, Z_GRIP - 0.01), (Y_TIP + RIDGE_W, Z_GRIP - 0.01), (Y_TIP + RIDGE_W, zt - RIDGE_CH),
                     (Y_TIP + RIDGE_W - RIDGE_CH, zt), (Y_TIP + RIDGE_CH, zt), (Y_TIP, zt - RIDGE_CH)], -X_OUT, X_OUT)
    # its middle cut away round the strap's run under the apron, the cut's sides at 45 degrees so each ridge's inner end
    # grows out of the plate layer by layer as it prints: two ridges, one each side of the strap
    h = zt - Z_GRIP + 1
    gap = Manifold.hull_points([(s * (RIDGE_X0 + w), y, Z_GRIP + w) for s in (-1, 1) for w in (0, h)
                                for y in (Y_TIP - 1, Y_TIP + RIDGE_W + 1)])
    add.append(ridge - gap)
    return Manifold.batch_boolean(add, OpType.Add)


def cradle(pinch=PINCH):
    """The cradle as it's used, in the stand's frame."""
    hw = GROOVE_W / 2
    groove = prism_z([(-hw, E + GROOVE_D), (hw, E + GROOVE_D), (hw + GROOVE_D + 1, E - 1), (-hw - GROOVE_D - 1, E - 1)],
                     Z_LOW - 1, JAW_T + 1)
    return (phone_frame(cup()) + clip(pinch)) - groove


# ---- as it prints ----
ROT = np.array([[0, 1, 0], [0, 0, 1], [1, 0, 0]], dtype=float)   # (x, y, z) -> (y, z, x): a rotation, det +1


def printable(used):
    """On its side, as it prints: (x, y, z) -> (y, z, x), x's lowest point down on the build plate, roughly centred."""
    b = used.bounding_box()
    off = [-round((b[1] + b[4]) / 2), -round((b[2] + b[5]) / 2), -b[0]]
    return used.transform(np.hstack([ROT, np.array(off, dtype=float)[:, None]]))


def turned_back(printed):
    """The printed part turned back the way a hand would (the inverse rotation) and set on the apron as drawn: centred
    across it, the plate under the apron reaching GRIP_L back from the end, and the top of the head JAW_T up."""
    m = printed.transform(np.hstack([ROT.T, np.zeros((3, 1))]))
    b = m.bounding_box()
    return m.translate([-(b[0] + b[3]) / 2, Y_TIP - b[1], JAW_T - b[5]])


def use_from_print():
    """The 4 x 4 matrix (row-major) that takes the STL as written back into the stand's frame, for the figures."""
    printed = printable(cradle())
    m = printed.transform(np.hstack([ROT.T, np.zeros((3, 1))]))
    b = m.bounding_box()
    shift = [-(b[0] + b[3]) / 2, Y_TIP - b[1], JAW_T - b[5]]
    return np.vstack([np.hstack([ROT.T, np.array(shift)[:, None]]), [0, 0, 0, 1]])


# ---- the checks before writing ----
def solid_at(m, x, y, z):
    return (m ^ Manifold.cube([0.3, 0.3, 0.3], True).translate([x, y, z])).volume() > 1e-6


def vol(m):
    return 0.0 if m.is_empty() else m.volume()


def the_stand():
    """The stand as sweep_stand.py draws it, lidar's face up, and a check that its apron is where this script expects."""
    s = st.stand(thick=APRON_T)
    problems = []
    for x in (-20.0, 0.0, 20.0):
        if not (solid_at(s, x, E - 1.5, -0.3) and solid_at(s, x, E - 1.5, -APRON_T + 0.3) and
                not solid_at(s, x, E - 1.5, 0.3) and not solid_at(s, x, E - 1.5, -APRON_T - 0.3) and
                not solid_at(s, x, E + 0.3, -2.5)):
            problems.append(f'the stand\'s apron isn\'t {APRON_T:g} mm thick and ending at y {E:g} (at x {x:g})')
    return s, problems


def fit_problems(printed):
    """Turn the printed cradle back over and check it on the stand, round the phone and against the tripod."""
    used = turned_back(printed)
    loose = turned_back(printable(cradle(pinch=0.0)))         # the same cradle without the pinch
    stand, problems = the_stand()
    hit = vol(loose ^ stand)
    if hit > 1e-3:
        problems.append(f'without the pinch it still runs into the stand ({hit:.2f} mm3)')
    grip = used ^ stand
    ridge = box(-AX - 1, AX + 1, Y_TIP - 1e-3, Y_TIP + RIDGE_W + 1e-3, -APRON_T - 1e-3, -APRON_T + PINCH + 1e-3)
    if vol(grip ^ ridge) < 1e-3:
        problems.append('the ridges don\'t reach the apron\'s underside: no grip')
    if vol(grip - ridge) > 1e-3:
        problems.append(f'it runs into the stand somewhere other than the ridges ({vol(grip - ridge):.2f} mm3)')
    # the positive stop: pushed 0.2 mm further on, the head meets the apron's end face
    if vol(loose.translate([0, -0.2, 0]) ^ stand ^ box(-AX, AX, E - 0.25, E, -APRON_T + 0.1, -0.1)) < 0.5:
        problems.append('nothing stops it at the apron\'s end')
    # it rests on the apron: 0.2 mm lower, the top jaws meet its top face
    if vol(loose.translate([0, 0, -0.2]) ^ stand ^ box(-AX, AX, E - JAW_L, E, -0.25, 0)) < 0.5:
        problems.append('the top jaws don\'t rest on the apron\'s top face')
    # it can't slide sideways: a little either way, a wrap meets one of the apron's corners
    for s in (-1, 1):
        moved = loose.translate([s * (WRAP_CLR + 0.3), 0, 0])
        if vol(moved ^ stand ^ box(-AX - 1, AX + 1, E - R, E, -APRON_T, 0)) < 0.01:
            problems.append(f'nothing stops it sliding {"+" if s > 0 else "-"}x along the apron\'s end')
    # the strap: its two slots and JAW_CLEAR round them (as far as the apron's end), and two turns of it (round a 4 mm
    # cable on top) through, under and over the apron between them
    slot = CrossSection.square([st.STRAP[0], st.STRAP[1]]).translate([st.STRAP_X - st.STRAP[0] / 2, SLOT_Y0])
    near = (slot + slot.mirror([1, 0])).offset(JAW_CLEAR, JoinType.Round) ^ CrossSection.square([4 * AX, E]).translate([-2 * AX, 0])
    turns = 2 * st.STRAP_SIZE[1]
    strap = (near.extrude(APRON_T + 2 * turns + 4).translate([0, 0, -APRON_T - turns]) +
             box(-SLOT_X1 - 2, SLOT_X1 + 2, SLOT_Y0, SLOT_Y1, -APRON_T - turns, turns + 4))
    hit = vol(used ^ strap)
    if hit > 1e-3:
        problems.append(f'it runs into the strap or comes within {JAW_CLEAR:g} mm of its slots ({hit:.2f} mm3)')
    # on the way on and off: slid back out along +y, as far as the ridges travel under the apron and on past its end, it
    # never meets the closed strap's run under the apron (two turns, between the slots' outer edges)
    run = box(-SLOT_X1, SLOT_X1, SLOT_Y0, SLOT_Y1, -APRON_T - turns, -APRON_T)
    for d in np.arange(0.5, GRIP_L + 1.0, 0.5):
        hit = vol(used.translate([0, d, 0]) ^ run)
        if hit > 1e-3:
            problems.append(f'sliding on or off, {d:g} mm short of home, it runs into the strap under the apron ({hit:.1f} mm3)')
            break
    # the board's two zip ties: their slots and JAW_CLEAR round them, a tie's head below the apron and its loop above
    ties = [CrossSection.square([st.TIE[0], st.TIE[1]]).translate([sx * st.BOARD_TIES_X - st.TIE[0] / 2, ty - st.TIE[1] / 2])
            for ty in st.BOARD_TIES_Y for sx in (-1, 1)]
    ties = CrossSection.batch_boolean(ties, OpType.Add).offset(JAW_CLEAR, JoinType.Round)
    if vol(used ^ ties.extrude(APRON_T + 16).translate([0, 0, -APRON_T - 8])) > 1e-3:
        problems.append(f'it comes within {JAW_CLEAR:g} mm of the board\'s zip ties')
    # the cable: a 4 mm one along the apron's top from the plug's moulding to the end, then down the groove and out below
    cable = box(-2, 2, st.MOULD_END, E + 0.3, 0, 4) + box(-2, 2, E + 0.3, E + 4.3, Z_LOW - 10, 4)
    hit = vol(used ^ cable)
    if hit > 1e-3:
        problems.append(f'it\'s in the cable\'s path ({hit:.2f} mm3)')
    if not all(solid_at(used, 0, E + GROOVE_D + 0.5, z) for z in (JAW_T - 0.5, -APRON_T / 2, Z_LOW + 0.5)):
        problems.append('the cable groove cuts through the head into the phone\'s side')
    if vol(used ^ st.board_solid()) > 1e-3:
        problems.append('it runs into the adapter board, its 7-pin plug or the USB plug\'s moulding')
    if vol(used ^ st.lidar_keepout()) > 1e-3:
        problems.append('it runs into the lidar')
    top = used.bounding_box()[5]
    if top > st.LIDAR_FLOOR:
        problems.append(f'it stands {top:.1f} mm above the plate, higher than the lidar\'s underside')
    # the tripod head under the boss, any way round, and a centre column under that
    nx, ny = st.NUT_AT
    boss = -APRON_T - st.FLOOR - st.NUT_T
    tripod = (Manifold.cylinder(80, TRIPOD_HEAD / math.sqrt(2)).translate([nx, ny, boss - 80]) +
              Manifold.cylinder(500, 15).translate([nx, ny, boss - 580]))
    ph = phone()
    for name, m in (('the cradle', used), ('the phone', ph)):
        if vol(m ^ tripod) > 1e-3:
            problems.append(f'{name} runs into a {TRIPOD_HEAD:g} mm tripod head or its centre column')
    # the phone: it fits the cup, rests on the floor and the back plate, and the lips hold it there
    if vol(ph ^ used) > 1e-3:
        problems.append(f'the phone doesn\'t fit the cup ({vol(ph ^ used):.2f} mm3)')
    if ph.bounding_box()[5] > 1e-6:
        problems.append(f'the phone rises {ph.bounding_box()[5]:.1f} mm above the plate\'s top face')
    for what, (dx, dt, du), need in (('rest on the cup\'s floor', (0, 0, -0.2), 1.0),
                                     ('rest on the back plate', (0, -0.2, 0), 1.0),
                                     ('stay between the side lips', (SIDE_CLR + 1.0, 0, LIP_HOLD), 0.01),
                                     ('stay behind the front lip', (0, FRONT_CLR + 0.3, LIP_HOLD), 0.5)):
        moved = phone_frame(box(-PHONE_W / 2 + dx, PHONE_W / 2 + dx, dt, PHONE_T + dt, -PHONE_L + du, du))
        if vol(moved ^ used) < need:
            problems.append(f'the phone doesn\'t {what}')
    # the plug goes down through the notch wherever the port is, with the phone at either side of its room
    for t_mid in (PLUG_T / 2 + 1.0, PHONE_T - PLUG_T / 2 - 1.0):
        for dx in (-SIDE_CLR - 1.0, SIDE_CLR + 1.0):
            if vol(plug(t_mid, dx) ^ used) > 1e-3:
                problems.append(f'the USB-C plug hits the cup (port {t_mid:.1f} mm out, phone {dx:+.1f} mm across)')
    need = cable_needed()
    if need + CABLE_SLACK > CABLE:
        problems.append(f'a {CABLE / 10:g} cm cable is short: the path takes about {need:.0f} mm end to end')
    return problems


def cable_needed():
    """The USB-C to micro-USB cable, end to end, pulled taut along its path: out of the micro-USB plug's moulding, along
    the apron's top under the strap, over the end into the groove and down it, straight to the back plate's bottom edge,
    round under the cup and up into the USB-C plug, plus both plugs. An estimate: the plugs' sizes are typical."""
    pts = [(st.MOULD_END, 3.0), (E - 1.0, 1.75), (E + 2.0, -1.0), (E + 2.5, Z_LOW)]
    port = PHONE_T * PORT_T
    for t, u in ((-PLATE_T - 1.75, -PHONE_L - FLOOR_T - 1.75), (port, -PHONE_L - PLUG_OUT - 6.0), (port, -PHONE_L - PLUG_OUT)):
        pts.append(from_phone_frame(0, t, u)[1:])
    return sum(math.dist(a, b) for a, b in zip(pts, pts[1:])) + MICRO_LEN + PLUG_LEN


def overhang_problems(printed):
    """Slice it as it prints, a layer at a time: each layer must stand on the one below grown by one layer's height, a
    45-degree overhang at most, so nothing needs supports and nothing bridges."""
    top = printed.bounding_box()[5]
    first = printed.slice(LAYER / 2)
    prev, worst, at, k = first, 0.0, 0.0, 1
    while (k + 0.5) * LAYER + 0.013 < top:
        z = (k + 0.5) * LAYER + 0.013                     # off the round numbers, so no slice lies in a face
        cur = printed.slice(z)
        a = (cur - prev.offset(LAYER + 0.03, JoinType.Round)).area()
        if a > worst:
            worst, at = a, z
        prev, k = cur, k + 1
    problems = []
    if worst > 0.05:
        problems.append(f'{worst:.2f} mm2 would print over air {at:.1f} mm up: it needs supports')
    if first.area() < 400:
        problems.append(f'only {first.area():.0f} mm2 on the build plate')
    return problems


def expected_size():
    """The size drawn, as it prints: the stand's y, z and x."""
    front = from_phone_frame(0, T_C + LIP_T, -PHONE_L - FLOOR_T)[1]
    low = min(from_phone_frame(0, t, -PHONE_L - FLOOR_T)[2] for t in (-PLATE_T, T_C + LIP_T))
    return front - min(Y_TIP, E - JAW_L), JAW_T - low, 2 * X_OUT


def write_stl(m, name, expect):
    mesh = m.to_mesh()
    tm = trimesh.Trimesh(vertices=np.asarray(mesh.vert_properties)[:, :3], faces=np.asarray(mesh.tri_verts), process=True)
    size = tm.extents
    problems = fit_problems(m) + overhang_problems(m)
    if max(size) > st.BED:
        problems.append(f'{size[0]:.0f} x {size[1]:.0f} x {size[2]:.0f} mm doesn\'t fit the P1S')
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
    print(f'{name}: {size[0]:.1f} x {size[1]:.1f} x {size[2]:.1f} mm as it prints, {tm.volume / 1000:.1f} cm3, '
          f'{len(tm.faces)} triangles; for a phone {PHONE_W:g} x {PHONE_L:g} x {PHONE_T:g} mm (estimated), its top '
          f'{-PHONE_TOP:g} mm under the plate; the cable needs about {cable_needed():.0f} mm of {CABLE:.0f}')
    return tm


def main():
    write_stl(printable(cradle()), 'sweep-cradle.stl', expected_size())


if __name__ == '__main__':
    main()
