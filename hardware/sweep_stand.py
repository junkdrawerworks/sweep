"""The Sweep stand: a plate that the RPLIDAR A1M8 screws onto, with a captive 1/4"-20 nut so it sits on any camera
tripod, and an apron that holds the lidar's USB adapter board with two zip ties.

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
the hidmic model shows. LIDAR picks the version; the plugs go in from below through an opening under the sockets either
way, and a channel in the plate's top face carries the wires out from under the lidar to the apron.

The STLs are written upside down, the way they print: the plate's top face (the one the lidar stands on) on the
build plate, so it comes out flat, and the nut slot's roof is a short bridge. Upside down means turned over (a
rotation), never mirrored: a mirror image passes every other check but puts the cable opening on the wrong side of the
feet, and the first export was one. So before writing, each part is turned back over the way a hand would and must
have a hole under each foot, room for an M3 in each, and nothing under the sockets or the motor's plug beside them.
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
# the motor's own 2-pin plug, in its socket beside the 3-pin on the same board edge (Fig 5-2, to about 0.5 mm): it hangs
# as low as the cable's plugs, so the opening takes it in too
MOTOR_PLUG = {'2020': [(-26.8, -22.9, -22.7, -14.8)], '2014': []}[LIDAR]
OPEN_MARGIN = 2.5                  # opening round the sockets, so a plug can be pushed in and eased out
# the wires leave the plugs downward, turn, and run in a channel in the plate's top face out to the apron
CHANNEL = {'2020': (-28.5, -19.0), '2014': (-13.0, 13.5)}[LIDAR]   # x0, x1
CHANNEL_DEPTH = 3.0                # leaves 2 mm of plate under the wires

# ---- screws: from below, into the bottom of the lidar's feet ----
SCREW_CLEAR = 3.3                  # through hole: an M3 passes (it prints about 0.3 mm under), an M2.5 sits within 0.4
SCREW_LEN = 6.0                    # 6 mm screws
UNDER_HEAD = 2.5                   # plastic under each screw head: so each screw goes 3.5 mm into its foot
HEAD_D = 7.4                       # counterbore, wide enough for an M3 washer (7 mm) as a spacer if a screw is long

# ---- the tripod nut: 1/4"-20 hex, 7/16" (11.11 mm) across the flats, 7/32" (5.56 mm) thick ----
NUT_AF, NUT_T = 11.11 + 0.25, 5.56 + 0.8   # 0.8 mm of height: the slot's roof prints a layer or two low
NUT_AT = (-1.5, 0.0)               # under the turret, clear of the motor-side opening and the feet
TRIPOD_HOLE = 6.9                  # 1/4" (6.35 mm) screw, with room
FLOOR = 1.4                        # plastic between the tripod and the nut: a 5.5 mm camera screw gets 4.1 mm of thread
BOSS_D = 30.0
LAYER = 0.2                        # the floor's first two layers over the slot are cut so nothing prints over air

# ---- the plate ----
PLATE = (-50.0, 37.0, -36.0, 36.0)  # x0, x1, y0, y1 under the lidar
APRON = (-24.0, 24.0, 20.0, 84.0)   # beside it, for the USB adapter board
CORNER = 7.0
TIE = (2.4, 5.6)                   # zip-tie slot, for ties up to 4.8 mm wide (it prints about 0.3 mm short)
BOARD_TIES_X = 17.0                # two slots per tie, 34 mm apart: boards up to about 32 mm wide fit between
BOARD_TIES_Y = (52.0, 70.0)
CABLE_TIE_Y, CABLE_TIE_X = 80.0, 7.0   # one more tie around the USB cable, so a tug pulls the stand, not the board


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
    outline = rounded_rect(*PLATE, CORNER)
    if apron:
        outline = outline + rounded_rect(*APRON, CORNER)
    body = outline.extrude(thick).translate([0, 0, -thick])
    nx, ny = NUT_AT
    boss_bottom = -thick - FLOOR - NUT_T
    body = body + cyl(nx, ny, BOSS_D, boss_bottom, -thick + 0.01)
    cut = []
    for x, y in FEET:
        cut.append(cyl(x, y, SCREW_CLEAR, -thick - 1, 1))
        if counterbore:
            cut.append(cyl(x, y, HEAD_D, -thick - 1, -UNDER_HEAD))
    # the plugs come up into the sockets through the plate
    ox0, ox1, oy0, oy1 = opening()
    cut.append(box(ox0, ox1, oy0, oy1, -thick - 1, 1))
    if channel:
        # the wires turn out of the opening and run in the top face, out from under the lidar and onto the apron
        cx0, cx1 = CHANNEL
        z0 = -CHANNEL_DEPTH if CHANNEL_DEPTH < thick else -thick - 1
        cut.append(box(cx0, cx1, oy0, (APRON[2] + 24) if apron else PLATE[3] + 1, z0, 1))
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
        for sx in (-1, 1):
            cut.append(box(sx * CABLE_TIE_X - TIE[0] / 2, sx * CABLE_TIE_X + TIE[0] / 2, CABLE_TIE_Y - TIE[1] / 2, CABLE_TIE_Y + TIE[1] / 2, -thick - 1, 1))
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
    problems = [f'no hole under the foot at ({x:g}, {y:g})' for x, y in FEET if solid_at(used, x, y, z)]
    for x, y in FEET:
        ring = [(x + 1.4 * np.cos(t), y + 1.4 * np.sin(t)) for t in np.linspace(0, 2 * np.pi, 12, endpoint=False)]
        if any(solid_at(used, px, py, z) for px, py in ring):
            problems.append(f'an M3 would not pass the hole at ({x:g}, {y:g})')
    for i, (x0, x1, y0, y1) in enumerate(SOCKETS + MOTOR_PLUG, 1):
        under = [(x, y) for x in np.linspace(x0 + 0.3, x1 - 0.3, 4) for y in np.linspace(y0 + 0.3, y1 - 0.3, 6)]
        if any(solid_at(used, x, y, zz) for x, y in under for zz in (z, -2.4)):
            problems.append(f'plastic under {"socket " + str(i) if i <= len(SOCKETS) else "the motor plug"} (a mirror image?)')
    return problems


def write_stl(m, name, expect):
    mesh = m.to_mesh()
    tm = trimesh.Trimesh(vertices=np.asarray(mesh.vert_properties)[:, :3], faces=np.asarray(mesh.tri_verts), process=True)
    size = tm.extents
    problems = fit_problems(m)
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
    write_stl(full, 'sweep-stand.stl', (PLATE[1] - PLATE[0], APRON[3] - PLATE[2], thick + boss_h))
    # the fit test is the plate's frame at the thickness under the screw heads, so the same screws test the same reach
    test = printable(stand(thick=UNDER_HEAD, apron=False, counterbore=False, lighten=True, channel=False))
    write_stl(test, 'sweep-fit-test.stl', (PLATE[1] - PLATE[0], PLATE[3] - PLATE[2], UNDER_HEAD + boss_h))


if __name__ == '__main__':
    main()
