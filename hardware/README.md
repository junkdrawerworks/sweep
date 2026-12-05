# The Sweep stand

A plate that the RPLIDAR A1M8 screws onto, with a captive 1/4"-20 nut so it sits on any camera tripod at chest
height, and an apron that holds the lidar's USB adapter board with zip ties, so a tug on the USB cable pulls the
stand rather than the lidar's sockets.

<p align="center"><img src="stand.png" alt="The stand from above, with the plug opening near the motor-end holes and the lidar's two sockets marked in orange, the groove that carries the wires to the apron, and the apron's zip-tie slots; and from below, with the screw counterbores, the plug opening, and the round boss that holds the tripod nut" width="700"></p>

It's drawn for the current A1M8 (Slamtec's 2020 revision): a 3-pin and a 4-pin 1.25 mm socket on an exposed board
beside the motor, and the kit cable with 3-pin and 4-pin plugs at one end and a 7-pin at the other. The original A1M8
had one 7-pin socket under a cover on a long side; `LIDAR = '2014'` in the script draws the stand for that one.

- `sweep-fit-test.stl`: print this first (about 30 minutes on a Bambu P1S). It checks that the four holes line up
  with the lidar's feet, that both plugs fit through the opening, and that the nut slides into its slot and a tripod
  screw finds it. Its plate is 2.5 mm thick, the same as the plastic under each screw head on the stand, so the same
  screws go the same depth. It doesn't check the apron.
- `sweep-stand.stl`: the stand (under an hour).
- `sweep_stand.py`: makes both: `python3 hardware/sweep_stand.py` (needs `pip install manifold3d trimesh`).

**Printing.** PLA or PETG, the same for both parts, 0.2 mm layers, 3 walls, 20% infill, no supports. Leave each part
as it lands on the plate: the face the lidar stands on prints against the build plate, so it comes out flat, and the
nut slot's roof is a short bridge. Its first two layers are cut as a strip and a square so nothing prints over air.

**Parts.** 4 screws, 6 mm, socket or button head, for the lidar's four feet: M2.5 or M3. The thread isn't published
(sources say M2.5, M3 or 2-56), so try an M2 and an M3 by hand first, never forcing either: M2 loose and M3 won't
start means M2.5 (buy an assortment with 4, 5 and 6 mm in case the feet are shallow); M3 running in means M3. The
holes (3.3 mm) pass either. Two plain 1/4"-20 hex nuts, 7/16" across the flats and about 7/32" thick, not nylon-insert
locknuts (the fit test keeps the first, since a nut pushed into its slot may not come back out). 3 zip ties, 150 mm or
longer and about 3.6 mm wide (4.8 mm at most): two for the adapter board, one for the USB cable. A tripod whose screw
sticks up at least 4 mm (the floor under the nut is 1.4 mm, so that's two full turns).

**Putting it together.** With the lidar upside down on a towel, push the cable's 3-pin and 4-pin plugs into the two
sockets beside the motor and bend the wires over flat towards the long side the apron will be on (set the stand on
once without the plugs to see which side that is). Set the stand on it face down: the four feet on the four holes, the plugs in the opening, the wires in the groove that runs to the apron.
Screw it on. Slide the nut into the slot in the round boss with two of its flat sides against the slot's walls, so a
corner goes in first, and push it home until it's centred over the hole. Turn it over and plug the 7-pin plug and the
micro-USB cable into the adapter board. Lay the board on the apron, 7-pin end towards the lidar and about 8 mm short
of the first pair of slots, and zip-tie it down with each tie across bare board, not a socket. Tie the USB cable to
the slots at the end of the apron.

**What it's based on.** The feet's positions come from a model of the A1M8 (hidmic/airi-hw's
`RPLIDAR-A1M8-R1.stl`): four hex standoffs, 5 mm across the flats, at (-41.77, ±20) and (28.23, ±28) mm, which agree
with Slamtec's datasheet drawing (LD108 v3.0, Fig 5-2). The two sockets' positions are read off that drawing to about
0.3 mm; the opening also takes in the motor's own 2-pin plug beside them (read to about 0.5 mm), which hangs as low. Nobody has tried the stand on a real lidar yet; the fit test is there to find out cheaply. Stands printed
before 5 Dec 2026 were drawn for the original lidar and won't fit the current one.
