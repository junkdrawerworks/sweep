# The Sweep stand

A plate that the RPLIDAR A1M8 screws onto, with a captive 1/4"-20 nut so it sits on any camera tripod at chest
height, and an apron that holds the lidar's USB adapter board with two zip ties and the USB cable with a hook-and-loop
strap, so a tug on the cable pulls the stand rather than the board's or the lidar's sockets.

<p align="center"><img src="stand.png" alt="The stand from above, with the plug opening near the motor-end holes and the lidar's two sockets marked in orange, the groove that carries the wires out under the lidar, the adapter board's place in green between two pairs of zip-tie slots, and two wider strap slots at the apron's end; and from below, with the screw counterbores, the plug opening, and the round boss that holds the tripod nut" width="700"></p>

It's drawn for the current A1M8 (Slamtec's 2020 revision): a 3-pin and a 4-pin 1.25 mm socket on an exposed board
beside the motor, and the kit cable with 3-pin and 4-pin plugs at one end and a 7-pin at the other. The original A1M8
had one 7-pin socket under a cover on a long side; `LIDAR = '2014'` in the script draws the stand for that one.

- `sweep-fit-test.stl`: print this first (about 30 minutes on a Bambu P1S). It checks that the four holes line up
  with the lidar's feet, that the plugs sit clear of the plastic, and that the nut slides into its slot and a tripod
  screw finds it. Its plate is 2.5 mm thick, the same as the plastic under each screw head on the stand, so the same
  screws go the same depth. It doesn't check the apron.
- `sweep-stand.stl`: the stand, 87 × 127.4 mm (under an hour).
- `sweep_stand.py`: makes both: `python3 hardware/sweep_stand.py` (needs `pip install manifold3d trimesh`). The
  adapter board's size, its sockets, the USB plug's moulding and the board's place are parameters at the top
  (estimates until the guide's step 1.4 measures them); the board ties, the strap's slots and the apron's length
  follow from them.
- `sweep-cradle.stl`, optional: a phone cradle that clips onto the apron's end, 85 × 65 × 167 mm (about 1¼ hours,
  60 g). See below.
- `sweep_cradle.py`: makes it, `python3 hardware/sweep_cradle.py`, from the stand script's numbers, so run that one
  first if the stand changes.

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
locknuts (the fit test keeps the first, since a nut pushed into its slot may not come back out). 2 zip ties, 150 mm or
longer and about 3.6 mm wide (4.8 mm at most), for the adapter board. A hook-and-loop strap 12 to 13 mm wide and about
20 cm long, from a cheap pack or a cable organiser, for the USB cable. A tripod whose screw
sticks up at least 4.5 mm: the floor under the nut is 1.4 mm and the nut's countersink takes up to 0.4 mm, so that
leaves two full turns. Tighten the tripod screw by hand only.

**Putting it together.** With the lidar upside down on a towel, push the cable's 3-pin and 4-pin plugs into the two
sockets beside the motor before anything goes on it. Lead their wires towards the long side the apron goes on (the
4-pin's end of the row, away from the motor's own 2-pin plug) in a gentle curve, not folded at the plug, so they pass
above the round capacitor beside the 4-pin socket and reach the level of the feet's ends. Set the stand on it face
down: the four feet on the four holes, the plugs over the opening, the wires lying in the groove under the capacitor,
then out of it and across the plate so the cable's 7-pin end comes out from under the middle of the lidar's apron-side
edge. Check it sits on all four feet without rocking and nothing presses on a wire, then screw it on (M2.5s on their
washers) and snug the screws, no more. Slide the nut into the slot in the round boss with two of its flat sides against
the slot's walls, so a corner goes in first, and push it home until it's centred over the hole. Turn it over (easiest
on the tripod, or with the apron out over a table's edge so the ties can pass under it) and plug the 7-pin plug and the
micro-USB cable into the adapter board. Lay the board on the apron, 7-pin end towards the lidar, and slide it in under
the lidar's edge until the micro-USB plug's moulded end stops about 2 mm short of the two wide slots at the apron's end:
about 11 mm of the board is then under the lidar. Zip-tie it down at the two pairs of narrow slots (the first sits at
the lidar's edge); each tie crosses bare board, clear of both sockets. Thread the strap down through one wide slot,
under the apron, up through the other and back over the USB cable onto itself: it grips the cable just past the plug's
moulding, so a tug goes to the stand, and it opens to swap the laptop's cable for the Pixel's.

**What it's based on.** The feet's positions come from a model of the A1M8 (hidmic/airi-hw's
`RPLIDAR-A1M8-R1.stl`): four hex standoffs, 5 mm across the flats, at (-41.77, ±20) and (28.23, ±28) mm, which agree
with Slamtec's datasheet drawing (LD108 v3.0, Fig 5-2). The two sockets' positions are read off that drawing to about
0.3 mm. The same drawing puts the board 15 mm above the motor's end cap, and a PH1.25 plug stands 5.7 mm off its board
when mated, so the plugs' backs should end about 9 to 13 mm above the feet, clear of the plate. The opening under them,
which also takes in the motor's own 2-pin plug (read to about 0.5 mm), is there in case a lidar's plugs sit lower; the
guide's step 1.4 measures it. The groove gives the wires a low path under the board's capacitor, which hangs about
8 to 11 mm above the feet beside the 4-pin socket. From the plugs, along the groove and across the plate to the
board's 7-pin plug, the lidar's cable needs at least about 80 mm, plug end to plug end, on its longer branch. Under the
lidar's edge, where the board's 7-pin end and plug sit (5.2 mm tall as estimated), the lidar model's underside is
8.0 mm up; the current lidar has no cover there and sits higher. The adapter board's size (about 18.5 × 33.2 mm) is
read from a photo and the plug's moulding (15 mm) is an estimate: the script places the ties and the strap from them
and refuses to write a stand whose ties would cross a socket, whose strap would land on the moulding, or whose board
would run into the lidar. Step 1.4 measures them, and the stand gets re-exported. Nobody has
tried the stand on a real lidar yet; the fit test is there to find out cheaply. Stands printed before 5 Dec 2026 were
drawn for the original lidar and won't fit the current one.

**The phone cradle (optional).** For measuring with the Pixel: it holds the phone on the tripod, so you can step out of
the room during a look instead of crouching beside the lidar with the phone on its short cable. It slides straight onto
the apron's end until the end stops against its head. Two stiff top jaws lie on the apron's top face, one each side of
the strap's slots and 3 mm or more clear of them; a 1.6 mm plate passes under the apron, 4.5 mm below it so the strap
fits between, and two short ridges on its tip, one each side of the strap's run under the apron, stand 0.15 mm into
the apron's underside as drawn (about 0.25 to 0.35 mm once printed), so it goes on and off with the strap closed. The
plate bends to let them by, which is the grip: a firm push on, a firm pull off. The head wraps the apron's
two rounded corners, so it can't slide sideways. Below it a back plate leans back 6°, and the phone rests on it screen
out, its bottom edge in a cup with a front lip, side lips and a notch in the floor, open to the front, for the USB-C plug
and cable. The phone's top sits 1 mm below the plate's top face and the jaws 2.4 mm above it; the beam is 34 mm or more
up, at the turret, so nothing comes near it. The cable runs from the board under the strap, over the apron's end into a
groove in the head, down behind the cradle and round under the cup to the plug: about 26 cm taut, end to end, so buy a
30 cm USB-C to micro-USB cable. Print it as it lands, standing on its side: every slope is 45° or steeper, so no
supports and no bridges, and the jaws and the grip plate bend along their layers. PLA (PETG grips more lightly), 0.2 mm
layers, 3 walls, 20%. Turn the tripod so the apron points between two legs, and level the head again with the phone in.
It's drawn for a Pixel 11 Pro in a typical case, about 77 × 160 × 12.5 mm, an estimate: `PHONE_W`, `PHONE_L` and
`PHONE_T` at the top of the script take the measured size (the guide's step 1.4), and the checks say if it no longer
fits. Before writing, the script turns the part back over and sets it on the stand as `sweep_stand.py` draws it: it
must touch the stand only at the ridges, stop at the apron's end, rest on the apron, not slide sideways, slide on and
off past the closed strap, keep clear of the strap and its slots, the board's ties, the cable's path, the board, the lidar and a 60 mm tripod head; the phone must
fit the cup and stay in it with its plug clear and its top below the plate; the cable must reach; and, sliced layer by
layer as it prints, nothing may overhang more than 45°. Nobody has printed it yet: the grip on the apron is the part to
try first.
