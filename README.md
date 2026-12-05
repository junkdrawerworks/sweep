# Sweep

**Use it: [sweep.junkdrawer.works](https://sweep.junkdrawer.works/)**

**A measured floor plan from one spin of a lidar.** Plug a Slamtec RPLIDAR A1 into your phone or computer, stand it in the middle of a room and tap Capture. A few seconds later Sweep draws the walls with every length marked, finds the doorways and openings, and gives you the plan as an image, a drawing or a CAD file, or every room on one printable sheet. No lidar? The sample rooms show the whole thing with a simulated one.

<p align="center">
  <img src="docs/phone-live.png" alt="The live view: an L-shaped kitchen seen from above, with the outline Sweep would draw over the lidar's dots, solid where seen and dashed where guessed, 74% of the walls seen; below, the walls' distances front, back, left and right, and the widths through the lidar on yellow tape, 16 feet 1 and 20 feet 0" width="250">
  &nbsp;
  <img src="docs/phone-plan.png" alt="The plan of an L-shaped kitchen, 20 feet 0 by 16 feet 1, 267 square feet, with every wall dimensioned, a doorway and a glass door marked as openings, and the fridge hatched in a corner" width="250">
  &nbsp;
  <img src="docs/phone-rooms.png" alt="The list of saved rooms, each with a small outline: Bedroom, Living room and Kitchen with their sizes and areas, 733 square feet of floor inside the walls, buttons for a sheet of all rooms and a link to all rooms, and the rooms to measure, three of five ticked off" width="250">
  &nbsp;
  <img src="docs/phone-sheet.png" alt="The sheet: the three rooms drawn at one eighth of an inch to the foot on a Letter page, each named with its size, walls dimensioned, a table of sizes and areas with the total, and Print and PDF buttons" width="250">
</p>

## How it works

- **Connecting.** Chrome or Edge on a computer reach the lidar's USB adapter through Web Serial. Chrome on Android
  doesn't list USB adapters under Web Serial, so there Sweep drives the adapter's CP2102 chip itself over WebUSB, with
  the requests Silicon Labs documents. iPhones, iPads and Firefox can't reach USB devices; the sample rooms work
  anywhere.
- **A look.** The lidar spins about six times a second and measures 2,000 points a second. A look lasts a few seconds,
  15 to 20 turns. During the countdown, get below the beam or out of the room.
- **Express scan (Settings, off by default, untested on a real lidar).** The A1's express scan sends about 4,000 points
  a second over the same link, packed 32 to an 84-byte capsule. Sweep checks the firmware first (express scan came in
  1.17), asks the lidar which scan modes it has where the firmware can say (1.24 on) and picks one whose capsules it
  reads (legacy, or dense). If there isn't one, if the lidar doesn't start it, or if its capsules keep failing their
  checks, Sweep goes back to the standard scan and says why; the lidar's details say whether it's in use. Each
  express turn counts as two passes for the plan, so a surface that only returns now and then (glass) isn't kept
  any more easily than on the standard scan.
- **A second look.** Anything close to the lidar, usually you, hides part of the room. Sweep says how many degrees
  were blocked; move to the other side, tap Second look, and it combines the two. If the lidar turned a little in
  between (the stand on its tripod screw, a tug on the cable), Sweep turns the second look back to fit the first; if
  it turned too far for that (past about 4 degrees), the plan says the looks didn't line up, and you capture again.
- **The plan.** Sweep keeps the surfaces that stayed put from turn to turn, fits straight lines to them and squares
  them up. It sorts the lines into walls, furniture standing in front of a wall, and things seen through a doorway,
  then joins the walls at their corners. Walls it had to infer are dashed. Openings (doorways, archways, glass) are
  marked with their width, and furniture is hatched. Rooms adds up the rooms' floor areas inside their walls; that
  isn't a house's square footage, which is measured to the outside walls and takes in halls, stairs and the walls.
- **Before you capture.** The live view draws the outline Sweep would draw from the last second of turns, solid where
  it sees a wall and dashed where it's guessing, with the share of the walls seen, so you can move the tripod before
  you capture rather than after. It's worked out about once a second in a worker and pauses during a capture.
- **Measure across the room.** Like a laser measure with both ends: the distance to the wall ahead, behind, left and
  right, and the width through the lidar, square to the walls however the lidar is turned. It reads the walls of that
  same preview, so furniture in front of a wall or a room seen through a doorway doesn't pass for the wall; a wall it
  had to guess shows a dash rather than a wrong number. Hold keeps the figures.
- **Hands-off.** A tone and a buzz (on phones) when each look starts and when it's done, and a low tone if it fails, so
  you can leave the room: Start after 10 s gives you the time. Settings switches the sound and buzz off.
- **Room by room.** Type the house's rooms once under Rooms to measure. Each capture takes the next name, saving ticks
  it off and says what's next, and Next room goes straight back to the lidar. Plug in an adapter Chrome has been allowed
  to use before and Sweep connects to it without a tap.
- **Checking it against a tape.** Tap a wall and type what your tape measure says. Sweep works out the correction and
  applies it to every room.
- **Materials.** Under each plan: flooring with an allowance for waste, baseboard, and wall area at the ceiling height
  you type, with Copy the figures. Sweep can't tell a door from a window, so every opening is left out of the
  baseboard, and out of the walls full height.
- **Exports.** The image (PNG) and drawing (SVG) carry the measurements. The CAD file is DXF (R12, millimetres) with
  layers `OUTLINE`, `WALLS`, `INFERRED`, `OPENINGS` and `OBJECTS`: in OpenSCAD,
  `linear_extrude(2400) import("kitchen.dxf", layer="OUTLINE");` gives you the room.
- **The sheet.** Every saved room on one Letter or A4 page at one usual scale (1/8″ = 1′, 1:75 and so on), so a small
  bedroom looks small beside a big kitchen, each with its size and its walls dimensioned, a table of sizes and the
  total, optionally with materials. Print it (the sheet alone, at full size: a tape along the top shows whether it
  printed at 100%) or save it as a PDF, which Sweep writes itself in Helvetica with no library.
- **Rooms on another device.** Link puts a plan's drawing (outline, openings, furniture, name and units, not what the
  lidar saw) in the link itself, after the `#`, which browsers never send to a server: about 180 characters a room.
  Opening it shows the rooms read-only with Save to my rooms; a room saved that way can be viewed, exported and put on
  a sheet, but not re-planned or checked against a tape. Share a backup sends the whole backup through a phone's share
  sheet as a text file, and Restore reads it.
- No account and no server. Rooms and settings stay in your browser, and Settings backs them up to a file. It works
  offline and installs to a phone's home screen.

## How well it measures

In the simulator, which assumes a range noise of about 2 mm plus 0.4% of the distance and models dropouts at glancing
angles, glass, and a person standing beside the lidar, the three sample rooms come out within 6 mm overall and within
2 cm wall by wall, with openings within 7 cm. Over 84 random placements of the lidar, 77 were within 4 cm and 2% of the
true size; the rest were spots where a corner of the room couldn't be seen at all (inside the leg of the L, behind
the fridge) or a single look with the person in the way. With the noise at the datasheet's worst, 1% of the distance,
74 of the 84 were.

With the express scan in the simulator (`node tools/accuracy.mjs --express`), the sample rooms come out within 2 mm
overall, 1 cm wall by wall and 8 cm on openings, and 73 of the 84 random placements were within 4 cm and 2%. Over
four sets of placements (336 in all) the express and standard scans got the same share right (302 and 305), so the
difference at 73 and 77 is the luck of the placements. Walls come out a little closer; openings about the same,
since the plan works degree by degree whatever the density.

**Nothing has been measured with a real lidar yet.** The first real rooms, checked against a tape, will say how close
it gets. Settings has the distance correction for that.

## The lidar

An RPLIDAR A1M8 with the USB adapter board it comes with (the board has a CP2102 chip and a micro-USB socket), a
micro-USB data cable, and for a phone a USB-C (or micro-USB) OTG adapter. Stand it at about chest height, above the
furniture: `hardware/` has a printable stand that puts it on a camera tripod.

## Running it

It's a static site: plain HTML, CSS and JavaScript, with no build step.

```sh
npx serve .                   # or any static file server, then open the printed address
npm test                      # unit tests, then uses it in Chromium through the real page (needs Playwright)
node tools/screenshots.mjs    # redraws docs/*.png and og.png
node tools/make-icons.mjs     # redraws the PNG icons from icon.svg
node tools/accuracy.mjs       # the plan against the sample rooms' true sizes; --express for the express scan
npm install && npm run build # dist/sweep.html: the whole app in one file (it runs the sample rooms)
```

To put it online with GitHub Pages: **Settings → Pages → Build and deployment → Deploy from a branch**, then pick
`main` and `/ (root)`. The `CNAME` file serves it at sweep.junkdrawer.works.

### Files

- `js/protocol.js`: the RPLIDAR byte protocol: commands, answer descriptors, measurements, and a streaming parser
  that finds its step again when a byte goes missing.
- `js/express.js`: the express scan: requests with a payload (EXPRESS_SCAN, GET_LIDAR_CONF), the legacy and dense
  capsules, and placing each capsule's samples between its start angle and the next one's, integer for integer as
  Slamtec's SDK does.
- `js/transports.js`: Web Serial, WebUSB (Sweep's own CP2102 driver) and the simulated lidar, all with one shape.
- `js/lidar.js`: talks to the lidar: device info, health, scanning, the motor (DTR on the A1's adapter stops it, on
  versions of the adapter that let it).
- `js/capture.js`: measurements into turns of the lidar, turns into looks, looks into storage.
- `js/plan.js`: looks into a floor plan: steady surfaces, straight lines, walls and corners, openings, furniture.
- `js/geom.js`: the geometry those use.
- `js/sim.js`: the simulated lidar and the three sample rooms. It answers the express scan too, with capsules made
  from the same room, and can pretend to older firmware.
- `js/render.js`: the plan as SVG, and the live view on a canvas, with the preview and Across over it.
- `js/export.js`: the image, drawing, DXF and backups. `js/units.js`: feet and inches or metres. `js/store.js`:
  rooms and settings in localStorage.
- `js/preview.js` and `js/preview-worker.js`: the outline from the last second of turns, in a worker.
  `js/across.js`: the walls' distances read off it.
- `js/cues.js`: the tone and the buzz. `js/materials.js`: flooring, baseboard and wall area.
- `js/sheet.js`: the one-page sheet, laid out once and drawn as SVG or PDF. `js/pdf.js`: the PDF writer.
- `js/shape.js`: a plan's drawing on its own, and plan links.
- `js/app.js`: the screens.
- `scripts/build.mjs`: bundles everything into one HTML file with esbuild. That copy runs the sample rooms; a framed
  page can't reach USB or start downloads, so it points at the site for those.
- `hardware/`: the tripod stand for the A1M8 (STLs, and the Python script that makes them).
- `test/unit/`: the protocol, the express scan's capsules (built by hand, with a lost byte, a bad checksum and the
  turn past 360 degrees) and its fallbacks, the CP2102 setup, the plan against the sample rooms' true sizes, units, DXF and
  storage, and the app itself on a stand-in page (`dom.mjs`) when things go wrong: a lidar in protection stop, a scan
  that stops mid-look, a full browser, the page hidden with the lidar running; the PDF's structure, the sheet's layout,
  plan links (and damaged ones), Across against the sample rooms' true sizes from random spots, the preview, the cues,
  the house list and plugging in (`node --test`). `test/e2e.mjs`: the whole app in Chromium, including a stand-in CP2102
  on WebUSB and a stand-in serial port on Web Serial, the sheet printed and saved as a PDF, and plan links opened.
- `fonts/`: Barlow and Barlow Semi Condensed (SIL Open Font License), served from here so nothing loads from
  elsewhere. `tools/fix-prime.py` narrows their prime (′), which they draw half an em wide.
- `sw.js`: keeps a copy for using offline, and opens from it when the connection isn't answering. `FILES` in it is a
  fingerprint of the files it keeps: change one and `npm test` says what to set it to, so a release never leaves the
  copy half old.

Sweep isn't made by or connected with Slamtec. RPLIDAR is their name for their lidars.
