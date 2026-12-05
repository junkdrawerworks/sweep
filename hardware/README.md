# The Sweep stand

A plate that the RPLIDAR A1M8 screws onto, with a captive 1/4"-20 nut so it sits on any camera tripod at chest
height, and an apron that holds the lidar's USB adapter board with zip ties, so a tug on the USB cable pulls the
stand rather than the lidar's sockets.

<p align="center"><img src="stand.png" alt="The stand from above, with the plug opening near the motor-end holes and the lidar's two sockets marked in orange, the groove that carries the wires to the apron, and the apron's zip-tie slots; and from below, with the screw counterbores, the plug opening, and the round boss that holds the tripod nut" width="700"></p>

It's drawn for the current A1M8 (Slamtec's 2020 revision): a 3-pin and a 4-pin 1.25 mm socket on an exposed board
beside the motor, and the kit cable with 3-pin and 4-pin plugs at one end and a 7-pin at the other. The original A1M8
had one 7-pin socket under a cover on a long side; `LIDAR = '2014'` in the script draws the stand for that one.

- `sweep-fit-test.stl`: print this first (about 30 minutes on a Bambu P1S). It checks that the four holes line up
  with the lidar's feet, that the plugs sit clear of the plastic, and that the nut slides into its slot and a tripod
  screw finds it. Its plate is 2.5 mm thick, the same as the plastic under each screw head on the stand, so the same
  screws go the same depth. It doesn't check the apron.
- `sweep-stand.stl`: the stand (under an hour).
- `sweep_stand.py`: makes both: `python3 hardware/sweep_stand.py` (needs `pip install manifold3d trimesh`).

**Printing.** PLA or PETG, the same for both parts, 0.2 mm layers (finer is fine, not coarser), 3 walls, 20% infill,
no supports. Leave each part as it lands on the plate: the face the lidar stands on prints against the build plate, so
it comes out flat, and the nut slot's roof is a short bridge. Its first two layers are cut as a strip and a square so
nothing prints over air; they're drawn one 0.2 mm layer each, so at 0.24 mm the strip vanishes and loops hang in the
air again.

**Parts.** 4 screws, 6 mm, socket or button head, for the lidar's four feet: M2.5 or M3. The thread isn't published
(sources say M2.5, M3 or 2-56), so try an M2 and an M3 by hand first, never forcing either: M2 loose and M3 won't
start means M2.5 (buy an assortment with 5 and 6 mm in case the feet are shallow); M3 running in means M3. The holes
are drawn 3.4 mm and print about 3.1 to 3.2 mm on a Bambu with no hole compensation, so either passes with room to
spare. If an M3 still binds in the plastic, run a 3.2 mm drill bit through by hand, or reprint with X-Y hole
compensation (about 0.1 mm for PETG, 0.05 mm for PLA). An M2.5 goes in on a flat washer, an M3 one (3.2 × 7 × 0.5 mm,
which the counterbore takes) or an M2.5 one: its 4.5 mm head alone would bear on a ring of plastic only about 0.6 mm
wide round the hole and could crush it when snugged. On its washer a 6 mm M2.5 goes 3.0 mm into a foot; a 6 mm M3,
with no washer, 3.5 mm. Two plain 1/4"-20 hex nuts, 7/16" across the flats and about 7/32" thick, not nylon-insert
locknuts (the fit test keeps the first, since a nut pushed into its slot may not come back out). 3 zip ties, 150 mm or
longer and about 3.6 mm wide (4.8 mm at most): two for the adapter board, one for the USB cable. A tripod whose screw
sticks up at least 4.5 mm: the floor under the nut is 1.4 mm and the nut's countersink takes up to 0.4 mm, so that
leaves two full turns. Tighten the tripod screw by hand only.

**Putting it together.** With the lidar upside down on a towel, push the cable's 3-pin and 4-pin plugs into the two
sockets beside the motor before anything goes on it. Lead their wires towards the long side the apron goes on (the
4-pin's end of the row, away from the motor's own 2-pin plug) in a gentle curve, not folded at the plug, so they pass
above the round capacitor beside the 4-pin socket and reach the level of the feet's ends. Set the stand on it face
down: the four feet on the four holes, the plugs over the opening, the wires lying in the groove where it leaves the
lidar's edge. Check it sits on all four feet without rocking and nothing presses on a wire, then screw it on (M2.5s on their
washers) and snug the screws, no more. Slide
the nut into the slot in the round boss with two of its flat sides against the slot's walls, so a corner goes in
first, and push it home until it's centred over the hole. Turn it over (easiest on the tripod, or with the apron out
over a table's edge so the ties can pass under it) and plug the 7-pin plug and the micro-USB cable into the adapter
board. Lay the board on the apron, 7-pin end towards the lidar and about 8 mm short of the first pair of slots, and
zip-tie it down with each tie across bare board, not a socket. Tie the USB cable to the slots at the end of the apron:
as drawn, that tie lands on the micro-USB plug's moulded end rather than the cable and holds it by friction alone (a
gentle tug goes to the stand, a hard one to the board's socket), which is fine for now.

**What it's based on.** The feet's positions come from a model of the A1M8 (hidmic/airi-hw's
`RPLIDAR-A1M8-R1.stl`): four hex standoffs, 5 mm across the flats, at (-41.77, ±20) and (28.23, ±28) mm, which agree
with Slamtec's datasheet drawing (LD108 v3.0, Fig 5-2). The two sockets' positions are read off that drawing to about
0.3 mm. The same drawing puts the board 15 mm above the motor's end cap, and a PH1.25 plug stands 5.7 mm off its board
when mated, so the plugs' backs should end about 9 to 13 mm above the feet, clear of the plate. The opening under them,
which also takes in the motor's own 2-pin plug (read to about 0.5 mm), is there in case a lidar's plugs sit lower; the
guide's step 1.4 measures it. The groove gives the wires a low path out under the board's capacitor, which hangs about
8 to 11 mm above the feet beside the 4-pin socket. From the plugs, down the groove and across the apron to the board's
7-pin socket, the lidar's cable needs at least about 100 mm, plug end to plug end, on its longer branch. Nobody has
tried the stand on a real lidar yet; the fit test is there to find out cheaply. Stands printed before 5 Dec 2026 were
drawn for the original lidar and won't fit the current one.
