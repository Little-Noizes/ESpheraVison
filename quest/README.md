# ESpheraVision: Quest see-through viewer

Roadmap Phase 6a (the Quest 3 see-through overlay, proof of concept). This folder holds
a static web page with no build step, and a small helper program for the live map.

| Step | What | State |
|---|---|---|
| 1 | Registration test page: place the ZM-1 in the room from three touched points, draw test spots on the wall, read the error against taped marks | built. **Dry run on a real Quest 3, 26 Dec 2026** (below). The measured run at 1.5 m with a tape measure is still to do |
| 2 | Live map from the plug-in, through a small helper program on the computer | **built and tested with an emulated headset, 26 Dec 2026. Not yet tried on the rig** |
| 3 | Castro's judgement in the headset | not started |
| 6b | Whole room: the map on every wall, the floor and the ceiling, from the headset's scan of the room | built and tested with an emulated headset, 27 Dec 2026 (page and helper 0.4.0). **Worked on the headset in Castro's studio the same day** (reported in the chat, not measured). Section "The whole room" below |
| 16 | The first question (one wall or 360 room), the noise test (on, off, on), and from 0.5.1 the second question (no test, or the noise test) | **built and tested with an emulated headset, 27 and 28 Dec 2026 (page and helper 0.5.1). On the headset, 28 Dec: the noise test is not a one-person method, see the 0.5.1 section.** Earlier note: built and tested with an emulated headset, 27 Dec 2026 (page and helper 0.5.0). Not yet tried on a headset.** Section "One wall, and the noise test" below |

Kept unchanged on GitHub, to go back to (the plug-in is 0.3.0 in all of them, so only the
`QuestHelper` folder differs):

- branch `backup/working-2026-12-27`: page and helper 0.3.1, front wall only, the build
  that first worked on the rig on 27 Dec 2026;
- branch `phase-6b-whole-room`: page and helper 0.4.0, the whole room, the build that
  worked in the studio on 27 Dec 2026.

Public page: https://little-noizes.github.io/ESpheraVison/ (served from the `gh-pages`
branch, which holds a copy of this folder without the tests and the helper). It still
shows the Step 1 page of 24 Dec 2026 until it is republished. The live map does not need
it: the helper serves its own copy of the page.

User steps for the live map: [docs/ESpheraVision/QUEST-LIVE-MAP.txt](../docs/ESpheraVision/QUEST-LIVE-MAP.txt).

## How the page works

The Quest browser's see-through mode (WebXR `immersive-ar`) shows the room through the
headset's cameras and lets a web page draw on top. The page draws on a transparent
background and never receives the camera picture.

The map from the plug-in is a set of directions seen from the mic. The person wearing
the headset stands somewhere else, so the page has to know where the mic is. It gets
that from three touched points:

1. the top of the ZM-1 (the mic's centre is taken 5 cm below it, option `?r=`);
2. mark C on the wall, straight ahead of the mic's red dot;
3. any other point on the same wall, about 1 m to one side (at least 0.3 m).

From those it works out the mic position, the way it faces and the wall plane.

- **Registration test (Step 1):** four fixed map directions are drawn where a line from
  the mic in that direction meets the wall.
- **Live map (Step 2):** every point of the wall is coloured by the map value in the
  direction from the mic to that point. The hotspot therefore stays on the wall as the
  viewer walks about. A white cross marks the hotspot centre, with a ring at the pass
  mark (5 degrees). A small globe on the mic shows the whole map.

Assumptions: the mic stands upright, and the wall is flat and vertical.

Direction convention (same as the plug-in, `tests/README.md`): azimuth positive to the
mic's left, elevation positive up, 0 deg azimuth is the red dot.

## How the live map gets to the headset

```
ESpheraVision window in Reaper          about 7 maps a second
  > UDP datagram to 127.0.0.1:28500     this computer only (stream/esv_stream.c)
  > helper program (helper/)            https page + WebSocket on the local network
  > Quest browser, see-through mode     this folder's page
```

- The plug-in window sends the same finished map it draws: 200 x 100 cells over the
  full sphere, values 0 to 1 sent as one byte each. Nothing is sent from the audio
  thread. If the helper is not running, the datagrams go nowhere.
- The helper is needed because the Quest browser only starts see-through mode on a page
  loaded over https. It makes its own certificate on first run (kept in the user's
  settings folder), so the browser warns once: Advanced, then Proceed.
- The helper also answers plain http on port 8080 and forwards to https on 8443, so
  only numbers have to be typed in the headset: `192.168.1.23:8080`.
- The helper takes maps from this computer only (it listens on 127.0.0.1). It serves the
  page files and the map stream to the local network. No audio, nothing recorded.

### Packet from the plug-in (version 1)

Little-endian. Full description in `audio_plugins/_ESpheraVision_/stream/esv_stream.h`.
Plug-in 0.3.0 sends a 48-byte header. Plug-in 0.2.0 sent the first 32 bytes only (no
scale). The helper and the page read both: they find the map from the header size field.

| Offset | Size | Field |
|---|---|---|
| 0 | 4 | `ESVM` |
| 4 | 2 | version, 1 |
| 6 | 2 | header size, 48 (32 from plug-in 0.2.0) |
| 8 | 4 | frame counter |
| 12 | 2 + 2 | width, height |
| 16 | 4 + 4 | horizontal and vertical field of view, degrees (float) |
| 24 | 1 | encoding, 1 = one byte per cell |
| 25 | 1 | map mode (1 PWD, 2 MVDR, 4 MUSIC, 6 Min-Norm) |
| 26 | 2 | source id, tells two plug-in windows apart |
| 28 | 4 | map size in bytes |
| 32 | 4 + 4 | scale: the map values that byte 0 and byte 255 stand for (float) |
| 40 | 4 | flags, bit 0 = the scale is given |
| 44 | 4 | spare, 0 |
| 48 | | the map: row 0 is the lowest elevation, column 0 is azimuth -180 |

The scale undoes the plug-in's stretch of every map to 0 to 1:
`value = min + byte / 255 * (max - min)`. For PWD and MVDR the value is a power in the
plug-in's own units (not calibrated), so two values compare in decibels.

The helper puts 24 bytes in front before passing it on: `ESVH`, version, header size,
the time it received the map (ms, float64), and a count. The page uses that time, and a
small clock exchange with the helper, to show how old each map is when it arrives.

One fixed example packet is checked byte for byte in all three places that handle it:
`tests/test_stream.c` (the plug-in's code), `helper/test_helper.py` and
`tests/stream.test.mjs` (the page).

## Result on the real headset, 26 Dec 2026 (Step 1, dry run)

Castro, Meta Quest 3, hands only (the controllers' batteries were flat), in a crowded
room, so the mic stood about 0.5 m from the wall and A4 sheets stood in for a tape measure.

| Check | Result |
|---|---|
| Page loads in the Quest browser, see-through mode starts | yes |
| Blue dot follows the right index fingertip | yes, while the hand is in view of the headset |
| Panel readable and out of the way | yes |
| Spots stay on the wall when stepping sideways | yes |
| Side spots at the right distance (0.31 m at 0.53 m from the wall) | first go about 0.40 m, later goes one A4 length (0.30 m): correct to about 1 cm |
| Page's own readings (distance from the touched point to the drawn spot) | 0.2, 0.1 and 0.2 cm |

What it changed in the page (version 0.2.0):

- **Pinch with the other hand.** The 10 cm error on the first go went away when the
  confirming pinch was made with the left hand. A pinch with the measuring hand moves
  the fingertip. The page now says so, and it takes the point where the blue dot was
  last held still before the press, not its position at the press (`stablePoint` in
  `geometry.js`, with a test that reproduces the drag).
- Holding a pinch now has to last 2 s to start again (it was 1.5 s, and the page said 2).
- Typing the page address in the headset was slow and error-prone (the hyphen and the
  capitals). For the live map only numbers are typed.

Not yet shown: the 4 cm gate at 1.5 m against taped marks set out with a tape measure.

## Result on the real headset, 26 Dec 2026 (Step 2, first live run)

Castro, Meta Quest 3, hands only, home desktop running Reaper, ESpheraVision 0.2.0 and the
helper. Not a measured run: no tape measure and no walk test yet.

| Check | Result |
|---|---|
| Headset reaches the helper's page over Wi-Fi, certificate warning accepted | yes |
| Page offers Start live map and Start registration test | yes |
| Live map appears after the three points | yes ("it kinda works") |
| Direction of the hotspot | correct |
| Picture steady | no: "image keeps jumping" |
| Instruction panel readable | no: it sat to the left and stayed out of view when the head turned |
| Set-up steps clear | no: "a bit flimsy" |

What it changed in the page (version 0.2.1):

- **The panel is now straight ahead**, 16 degrees above the middle of the view, 0.7 m away,
  and follows the head (`panelTarget` and `panelStep` in `geometry.js`). It stays put for
  head movements under 10 degrees so the words do not swim. Before, it sat 32 degrees to
  one side and only moved once it was 37 degrees further off, so it could be 69 degrees
  from where the head pointed. Options `?pup=` and `?pdist=` move it.
- **The steps are written as numbered actions, hand by hand**, in Castro's words: right
  index finger on the point and keep it there, one quick pinch with the left hand, keep
  still until the panel shows the next step.
- **The page now shows that it has taken a point**: the dot on the fingertip turns green
  when it has been held still, the panel shows "Point 1 taken" across the top, and the
  headset gives a short tone (`?beep=0` turns it off; never during the live map).
- **A point taken while the hand is moving is refused** in the three set-up steps, with
  the reason on the panel. After two refusals in a row the next press is taken with a
  warning, so a hand the headset cannot track steadily does not block the set-up.
- The live panel says that the viewer can walk around and that only the mic must stay put.

Version 0.2.2, same day: the automatic test of 0.2.1 failed once on GitHub's slower machine
at "held still, the dot turns green". Cause: the held-still rule needs positions covering
90 ms inside a 150 ms window. One slow frame, or frames about 80 ms or more than 150 ms
apart, leave too few positions, so the dot could flick back to blue although the hand had
not moved. Now the window is three frames long when frames are slow (150 ms otherwise),
and once green the dot stays green until it has moved 6 mm. On the headset's normal 72
frames a second nothing changes.

The jumping picture is a separate matter: the map is scaled to its own loudest point each
frame, so a quiet room still shows a brightest spot that wanders. That is fixed by the
background limit in version 0.3.0, next section.

## The background limit (roadmap Phase 2a, page, helper and plug-in 0.3.0)

Asked for by Castro after the first live run: listen for 10 seconds to define the
background, ignore anything below it, and show colours only for sound above it.

How it works:

1. **The plug-in sends the scale of its map.** The core stretches every map to 0 to 1 and
   keeps the lowest and highest values it used. `core/esv_map_scale.c` reads those two
   numbers and the stream sends them with the map. The four files copied from SAF are
   not changed, and the test that proves it still runs.
2. **The page turns each map back into levels** (`mapLevels` in `stream.js`) and averages
   them over 0.25 s, in decibels (`smoothLevels`), so a loud sound that stops leaves no
   long ghost.
3. **Listening.** One pinch after the three points. Listening starts 1 second later, so the
   pinch and the tail of a test sound that has just been switched off are not in it, and
   lasts 10 seconds. For every direction the page keeps the average level and the loudest
   level (`Background`).
4. **The limit.** A direction counts only if its level is above its loudest background plus
   3 dB. Fewer than 20 map cells over the limit counts as nothing. What is drawn is the
   level less the average background, scaled to the largest excess in the map
   (`gateLevels`). For PWD that is the map of what has been added to the room since the
   listen, so a steady background source drops out and a quieter new one still shows.
5. **The panel** reads how far the loudest spot is above the background, in decibels, for
   PWD and MVDR. With nothing over the limit it says so and the wall is clear.

Holding a pinch in the live map: 2 seconds goes back to the background step, 4 seconds
takes the three points again. The panel says which while the press is held.

What has been tried, and on what:

| Tried on | Result |
|---|---|
| The plug-in's real maths, PWD: twice the sound pressure | reads +6.02 dB (`tests/test_map_scale.c`) |
| The same, a source as loud as an even background from all round | reads 12.2 dB over the background in its direction. A 3rd order beam should give 12.3 |
| The whole rule on maps from the real maths, plug-in default settings, 7 maps a second, 10 s listen, then 15 s of the same kind of background | opened on 0 of 100 maps, in PWD, MVDR and MUSIC (`tests/test_background_limit.c`) |
| The same with a source as loud as the background, and one 6 dB quieter | shown on 100 of 100 maps, loudest excess within 10 degrees of the source every time |
| The same with a source 12 dB quieter (3 dB over the background in PWD) | hidden in PWD and MVDR, as the 3 dB limit says. MUSIC showed it on 63 of 100 maps |
| Made-up maps in the page's own tests: quiet room for a minute, sources at 10, 20 and 40 dB, a steady fan 15 dB up with a new source 7 dB below it | quiet room never opens, sources read their level within 1 dB and sit within 0.6 degrees, the fan drops out and the new source shows (`tests/stream.test.mjs`) |
| The page in the emulated headset, maps sent through the helper the way the plug-in sends them | background step offered, counted down and set, nothing drawn with the source off, source read as 20 dB over with it on (`tests/run_browser_tests.py`) |

All of that is on made-up sound fields: an even background and one source, no room. On
steady noise the real maths' map wanders only 0.2 to 0.5 dB, so a 3 dB limit is generous
there. A real room is not steady. **Whether 3 dB is the right limit in a real room is not
known until it is tried on the rig.** `?gate=` changes it.

### First try on the rig, 26 Dec 2026: "No map arriving" (helper and page 0.3.1)

Castro, version 0.3.0, at the background step: the panel said no map was arriving, while
the PowerMap and ESpheraVision windows in Reaper both showed their maps. So the page was
connected to the helper, and the map was being lost somewhere between the plug-in window
and the page. Which link it was is not known at the time of writing: it depends on what
the helper window showed.

Two real faults were found by reading the code, and both are fixed in 0.3.1 whether or
not either was the cause on the day:

- **A click in the helper's window could stop the map.** On Windows a click inside a
  console window starts "select" mode, and Windows then holds up whatever the program
  prints until Enter or Esc is pressed. The helper printed its messages straight from the
  thread that takes the plug-in's maps, so that thread stopped at its next message (within
  30 seconds). The page stayed connected and showed "No map arriving". Shown by test: with
  the window held up, 0 of 8 maps got through the old way, 8 of 8 now
  (`HeldUpWindowTests` in `helper/test_helper.py`). Now messages go through a queue to a
  printing thread of their own, and the helper switches the click-to-pause mode off for its
  window when it starts.
- **A dead connection was not noticed.** If the headset slept or dropped off the Wi-Fi for
  a moment, the browser could keep showing the connection as open for minutes. The page now
  treats 6 seconds of silence from the helper as a dead link (the helper answers a ping
  every 2 seconds and sends its state every second) and connects again by itself. The
  background that was set is kept.

Also new: the panel says which link is broken. "The helper on the computer is getting none
from the plug-in" points at Reaper. "The computer has the map, but it is not reaching the
headset" points at the network.

The plug-in is unchanged (0.3.0). Only the `QuestHelper` folder needs replacing.

## The whole room (roadmap Phase 6b, page and helper 0.4.0)

Castro, 27 Dec 2026, after the first working run: sources were easy to see on the front
wall only, and he asked for the whole room. Up to 0.3 the map was drawn on the one wall
taken by touch. A source anywhere else showed only on the small globe on the mic.

What the page does now (live map only):

1. **Asks the headset for its scan of the room.** WebXR `plane-detection`, asked for as
   an optional extra when see-through starts, so the session starts with or without it.
   On the Quest the planes are the walls, floor, ceiling and furniture from the headset's
   own room set-up, each a flat polygon with a label. `room.js` turns each into a surface.
   Walls, floor and ceiling are used. Furniture, doors and windows are left out.
2. **Room step, before the three points.** If planes arrive, the panel says what was
   found and goes straight on. If none arrive in 3 seconds and the headset can be asked
   to scan (`XRSession.initiateRoomCapture`, a Quest addition), the panel offers it: one
   pinch to scan, or hold 2 seconds to carry on without. The scan is read again every
   half second, so a scan that arrives late, or changes, is picked up while running.
3. **Draws the map on every surface.** Same shader as before: each point of a surface is
   coloured by the map value in the direction from the mic to that point. So nothing
   about the map itself has changed, only what it is painted on.
4. **Puts the hotspot on the first surface the loudest direction meets**, turned to lie
   flat on it, with a thin beam from the mic to it. The panel names the surface: the
   front wall in tape measure terms as before, otherwise for example "on the wall on the
   mic's left, 1.40 m above floor, 2.8 m from the mic".
5. **Checks a touched point by angle.** The angle at the mic between the touched point
   and the hotspot is the pass mark (5 degrees), wherever the point is. The distance is
   along the surface if the point is within 30 cm of it, otherwise the distance from the
   point to the beam. So a loudspeaker on a stand can be checked.
6. **With no scan** the known surfaces are the wall taken by touch and the floor (the
   headset gives heights above the floor). Both are used out to 3 m from the mic, and a
   dome of 3 m round the mic takes every other direction. The three make one closed
   shape, a ball round the mic sliced by the wall and the floor, so a hotspot crossing
   from wall to dome does not jump or double. The radius grows by itself if the mic is
   more than 2 m from the wall or the floor (1.5 times the larger).
7. **With part of a scan** (a wall missing), the dome fills the gap. It is kept off the
   scanned surfaces by a list of which directions meet one, worked out to 1 degree.

The one thing to keep in mind: **the mic knows direction, not distance.** The surfaces
give the spot a place. A source standing clear of the walls is drawn on the wall behind
it, and lines up with it only when seen from near the mic. The beam is there to show the
whole line.

Options: `?room=0` (do not ask for the scan), `?dome=0` (no dome), `?domer=3` (dome
radius, metres), `?beam=0` (no beam), `?simroom` with `?sim` (preview with a made-up
scan). `?room=0&dome=0` gives the front wall only, 5 m by 3 m, as up to 0.3.

What has and has not been checked:

- Checked on a computer: the surface maths (`tests/room.test.mjs`), the picture itself in
  the desktop preview with a made-up room (red where the source is, on each of the six
  surfaces and on the dome, and at the join of wall and dome), and the whole path in
  Meta's headset emulator with a scan handed over the way a headset does it (planes with
  a pose, a polygon and a label, a table among them).
- **Not checked: a real Quest.** Unknowns: what labels the real browser gives its planes
  (the page accepts `wall`, `floor`, `ceiling` and the Quest's longer wall names, and the
  results text lists whatever it was given), how soon the scan arrives after see-through
  starts, whether the scan question is shown, and whether the view keeps up with the
  whole room drawn (one extra full-view layer of a cheap shader).

Limits: the page does not work out what the mic can see, so in a room that is not a plain
box a hotspot can also show on a wall hidden from the mic. Reflections off walls show as
weaker spots on those walls, which is true to the sound field but can be read as a second
source.

How this differs from the roadmap's Phase 2 plan, and what is left of Phase 2:

- The limit is applied in the headset page. The plug-in's own window is unchanged.
- The background is kept as map values, direction by direction, in the map mode in use.
  The roadmap plans to keep it as the covariance per frequency band inside the plug-in,
  which would survive a change of map mode or EQ. Here any change in the plug-in window
  means listening again.
- The decision uses the map on the screen, not always the PWD level (roadmap S4). In PWD
  and MVDR that is a level. In MUSIC it is not.
- Levels are relative. Calibration to dB SPL (roadmap D7) is not done.

## The second question: no test, or the noise test (page and helper 0.5.1, 28 Dec 2026)

Castro, 28 Dec 2026, on the headset with 0.5.0, working alone, the source in another room:

1. The noise test "does not work for 1 person". To switch the noise he had to take the
   headset off and leave the room, and on return "the location of the mic within the VR
   headset is way off". Cause: the page keeps the mic and the wall as plain coordinates in
   the headset's own tracking frame (`local-floor`). It uses no anchors and does not listen
   for the frame being reset, so when tracking is lost and found again nothing ties those
   points to the room. Second fault: taking the three points again threw the noise test
   away (`restart()` clears it), although the test's result is per direction from the mic
   and does not depend on the headset. Neither is fixed in 0.5.1. See "Next" below.
2. He then asked to map with no test at all. In 0.5.0 that took two holds of 2 seconds: one
   at the noise test (background only), one at the background step (carry on without).
   On the headset: "it kept saying noise on off (with noise on) and nothing in the live
   map". Most likely cause: a held hand pinch let go, or lost by the hand tracking, before
   2 seconds is a quick pinch, and a quick pinch at the noise test starts the listen. With
   the noise on through all three listens the test finds no difference, and the live map
   is then limited to what is above the "noise off" level, which is nothing. Not proven:
   what the panel showed at each step was not recorded.
   Replayed in the emulated headset the same day (`/tmp` script, now section 11 of the page
   tests): with both holds at 2.3 s the page does reach the live map with no limit and draws
   the hotspot on the source. A hold let go at 1.5 s starts the listen. So the steps given
   were right and too fragile. The path had no test of its own before this.

What 0.5.1 changes, in `app.js` only:

- After the three points, a second question, "Use the noise test?", answered like the first
  one by which hand pinches: LEFT = no test, RIGHT = the noise test. Any press is an answer,
  however long it is held (`holdAction` returns null there), so nothing depends on timing.
- No test (`noLimit()`): any limit is forgotten, the live map starts at once and always
  shows its loudest spot. With one wall it is still kept to the wall, and something
  stronger from off the wall is still reported. The map mode is free, so the "not PWD"
  warning is not shown.
- In the live map a hold of 2 s now goes back to this question (it went to the noise
  test). The right hand there gives "Noise test, again" as before.
- Address: `?limit=off` (no question, no limit), `?limit=test` (no question, the noise test,
  as 0.5.0). `?limit=bg` as before. The desktop preview has no hands, so it takes the test.
- The two holds of 0.5.0 still work.

Tried, 28 Dec 2026, cloud session: maths 59 of 59, helper 23 of 23, page 236 of 236 (the
215 of 0.5.0 and 21 new: the second question, no test with a press held 2.6 s on purpose,
one wall kept, MUSIC with no warning, off the wall still reported, back to the question,
the early-released hold, the two holds of 0.5.0, and `limit=off`). Not tried on a headset.

With no test a spot on its own proves nothing, because one is always drawn. For a wall or
a mullion: stand the mic so that the suspect is not straight ahead (an evenly leaking wall
puts the spot at the nearest point), move the mic and register again (a real leak stays
put), and seal the gap (the spot should move or weaken).

Next, not built: (a) the noise switched by the page itself, through a "source" page that
any phone or computer by the loudspeaker opens from the helper, so that one person can run
the noise test without leaving the room; (b) the three points held as WebXR anchors, with
a warning when the headset's frame is reset; (c) the noise test kept through a new
registration.

## One wall, and the noise test (roadmap section 16, page and helper 0.5.0)

Castro, 27 Dec 2026, after two runs with 0.4.0 on the headset:

1. Studio, mic in the middle, loudspeakers at the front left and right and on the floor to
   either side: "the app works perfect".
2. Corridor outside the studio, looking for leakage through the studio door: "a bit
   underwhelming". The door attenuates so well that the sound through it was close to
   the corridor's background, and the app "does not know where to look".

He asked for a first question (360 room, or one wall only, where only sound from the
front counts) and for a background step that plays the noise, gets its level, gets the
background, and gets the level again, so that the range between the two is known.

### Why the door showed nothing

The background limit of 0.3 (above) draws a direction only if it is 3 dB over the loudest
level that direction reached in the 10 second listen, judged on a quarter-second average.
Sound as loud as the background raises the level by 3 dB, so anything at or under the
background is hidden by design.

### The first question

`ask` is the first state of a live session: "What do you want to map?", with the two
answers side by side on the panel. A pinch (or trigger) with the LEFT hand answers ONE
WALL, with the RIGHT hand 360 ROOM. The hand is the answer because the page already
gets a `select` event from each hand, which is the gesture that has worked on the
headset since 26 Dec. Holding a pinch for 2 seconds during the three points goes back to
the question. `?view=wall` or `?view=room` answers it in the address.

- **360 room**: as 0.4.0.
- **One wall**: the room scan is not used and there is no dome. The one surface is the
  wall taken by touch, `?wallw=5` m wide and `?wallh=3` m high. `room.js mapMask` works
  out which cells of the plug-in's map look at that wall (2,846 of 20,000 for a mic
  1.5 m from it). Everything after that is kept to those cells: the hotspot search, the
  scale of the colours (the largest excess on the wall is full red, whatever is louder
  elsewhere), and the noise test's verdict. What is above the limit off the wall is
  counted on its own, and when it is the stronger (twice the excess, or the wall has
  nothing) the panel says so and gives its direction.

One wall is a mask, not a filter. Sound that reaches the mic from the wall's directions
by another route is still drawn, and the reflection of the leak off the wall behind the
mic is still there: it is reported as "off the wall", not removed. Removing it is the
direct-sound window of roadmap Phase 4.

### The noise test

`stream.js OnOffTest`. Three listens of `?onoff=10` seconds: noise ON, noise OFF, noise
ON again. Each starts on a pinch, 1 second after it, so the person can take as long as
they need to switch the noise in between. The maps go in as they come (levels as power,
no running average), each listen cut into four pieces.

For every direction:

| Quantity | What |
|---|---|
| on, off | average level with the noise on (both listens) and off |
| D = on - off | for PWD, the power the noise adds in that direction |
| scatter | how much the average of one piece of a listen (2.5 s) differs from its neighbours, as a fraction of that listen's own level, all three listens pooled |
| repeat | ON against ON again, as a fraction of their level |
| uncertainty of D | from the scatter (as it averages down over a listen) and half the repeat |

A direction is "found" if D is more than `?k=4` times its own uncertainty, and no
direction is taken to be steadier than the typical one. At least 20 found cells make a
result. Everything comes from the measurement itself: nothing about how steady a room is
has been assumed.

Why ON, OFF, ON and not ON, OFF: a background that drifts steadily through the test
cancels out of (ON + ON again) / 2 - OFF; the two ON listens show how well the
measurement repeats; and the test ends with the noise on, which is what the live map
wants. It is also the order Castro wrote down.

What it reports: the **range** at the strongest found spot (noise on against noise off,
dB), where that puts the noise against the background (range 3 dB = equal, 1 dB = 6 dB
under, 0.5 dB = 9 dB under), how well ON and ON again agree there, and the smallest
range the test could have seen. If nothing is found, that last figure is the result.
If the room was louder in the OFF listen than in the ON listens, the panel asks whether
the noise was on and off the right way round.

### The live map after a noise test

Still live. The reference is the noise-off level, direction by direction. A direction
is drawn when the live level is above it by more than `k` times how far the two can be
expected to differ when nothing has changed (`OnOffTest.liveNoise`, `reference`). That
has three parts, all from the test's own scatter: the unsteadiness of the live average
for the averaging time in use; the uncertainty of the noise-off level itself, which is
only a 10 second average; and what the two ON listens disagreed by. The second part
does not shrink with a longer live average, so past about 4 seconds more averaging buys
little: to see less, the listens have to be longer (`?onoff=20`).

The scatter that counts for the live map is the background's. All three listens give
the steadier figure for it, but never more than twice what the OFF listen alone shows,
so that a test noise that is itself unsteady does not raise the limit.

Traceability note, 27 Dec 2026, loud noise that is not steady. As first written the
scatter was pooled in absolute terms. A sound's level wanders in proportion to how loud
it is, so a loud test noise scatters far more, in absolute terms, than the background it
is compared with. With steady noise that only made the test think it saw less well. With
a loop that moves from speaker to speaker (as used in the studio on 27 Dec) a trial gave
"range 19 dB" at a point between two speakers, an averaging time of 8 s, and a live
limit 24 dB up in each speaker's own direction, so the speakers themselves were never
drawn. Found by trying that case before the build went out, not by a test. The scatter
is now a fraction of each listen's own level, the repeat likewise, and the case is in
the tests and in the trial table.

Traceability note, 27 Dec 2026, the empty room. As first written the limit left out the second part.
The page tests showed it: after a test with the noise on and off the wrong way round, a
faint spot sat off the wall and stayed there, in a made-up room with nothing in it. A
trial of 100 empty rooms then drew something in 4 of them (90 of 30,000 maps) even with
the part put in, because the scatter itself is only roughly known from twelve pieces of
a listen. So for the live map no direction is taken to be steadier than three quarters
of all directions (`liveFloor`; the test's own verdict uses the middle one). That gives
3 of 100 and 28 maps, and costs a little at the edge: a 0.5 dB spot shows on 58 % of
the maps where it showed on 66 %. Asking for five times the unsteadiness instead of
four gives 0 of 100, but then a 0.5 dB spot shows on only 17 % of the maps, so four was
kept (`?k=5` to try it). `node tests/noise-test-trials.mjs --compare` prints the four cases.

The averaging time is picked by the page (`autoTau`): the shortest of 0.25, 0.5, 1, 2, 4
and 8 seconds at which the found spot stands twice clear of the limit. On the made-up
sound fields: a range of 20, 6 or 3 dB gives 0.25 s, 2 dB mostly 0.5 s, 1 dB mostly 4 s
(1 to 8), 0.5 dB 8 s. Nothing found gives 8 s. `?smooth=` sets it by hand. Above half a second the
average is of power, not of decibels (`smoothLevels`, fourth argument), because an
average of decibels reads low on a level that wanders, by about the size of the
differences being looked for.

The live average starts as the test's own "noise on" average, so the first picture is
the result of the test, and the live map carries on from it. After a gap in the maps a
long average starts afresh as a plain average of what has come so far, and the limit is
wider until it has filled (`gateLevels`, `widen`).

Once a second the page compares the live level with the noise-off level in the
directions where the test found nothing (`medianRatio`). If the background as a whole
has moved by a quarter of what the test found, the panel says by how much and asks for
the test again.

The background-only step of 0.3 is still there, for noise that cannot be switched off:
hold a pinch for 2 seconds at the noise test. `?limit=bg` goes straight to it, as 0.4
did. Whichever of the two was done last sets the limit.

Map mode: the noise test runs in PWD and MVDR only (the modes whose map is a level),
and it was tried in PWD. From 0.5 the page, the question, the test step and the live
panel all say so when the plug-in is not in PWD.

### What has and has not been checked

Checked on a computer (numbers from the made-up sound fields of `demoLevels`: an even
background that wanders by about 0.6 dB from map to map, one source, 7 maps a second,
10 second listens):

| Case | Result |
|---|---|
| Source giving a range of 20, 6, 3, 2 and 1 dB | found in 20 of 20 tests each, within 2.2 deg. The range read, averaged over the 20, is within 0.03 dB of the true one |
| Range 0.5 dB (9 dB under the background) | found in 14 of 20 |
| Range 0.3 and 0.2 dB | found in 2 of 20 and 1 of 20: under what a 10 s test can see (0.4 dB) |
| No source | nothing found in 60 of 60 |
| No source, background rising 1 dB or 3 dB through the test, or jumping 1 dB up or down after the first listen | nothing found in 60 of 60 each. The limit the test reports rises to 1.2 to 2.8 dB |
| 2 dB range with the background rising 1 dB | found 20 of 20, range read 1.7 to 2.0 dB |
| 1 dB range with the background rising 1 dB | not found (0 of 20): the two ON listens disagree by as much as the range |
| 1 dB range next to a steady fan 15 dB up | found 20 of 20 at the source, within 5 deg |
| Live map after a 20, 3, 1 and 0.5 dB test (averaging 0.25, 0.25, 4 and 8 s) | the spot shows on 300, 300, 300 and 287 of 300 maps, within 2.3 deg; noise off: first clear after 0.6, 0.1, 4.9 and 4.9 s, and nothing shown again once the average had settled (400 maps) |
| Live map in a room with no source, after a test that found nothing, 300 maps a test | 360 room: something drawn in 3 of 100 tests, on 28 of 30,000 maps. One wall: 1 of 100 tests, 1 map, and "off the wall" raised in 3 of 100. With 3 s listens, one wall: 0 of 100, and "off the wall" in 2 of 100 |
| Loud noise in the room, 25 dB over the background: steady, wandering 3 dB either way from map to map, and a loop that moves from speaker to speaker every 3 s | found at a loudspeaker each time (range 25, 26 and 22 dB), averaging 0.25 s, live limit 1 to 2 dB over the background in the speaker's own direction, live hotspot on a loudspeaker on 210 of 210 maps |

This table is printed by `node tests/noise-test-trials.mjs` (seeded, so it prints the
same every time). The automatic tests in `tests/stream.test.mjs` hold the same kinds of
case to pass marks, with fewer trials. The page tests run the
whole path in the desktop preview and in the emulated headset: the question by hand,
the three listens by presses, a 1 dB source on one wall read back from the picture, a
loud source off the wall, on and off the wrong way round, MUSIC, and a 1.5 dB source
and a background that moves, through the helper.

**Not checked: anything real.** No headset, no microphone, no room. In particular:

- How steady the plug-in's PWD map is on real steady noise. Everything adapts to it,
  but the listen time, `k` and the averaging steps were chosen on made-up fields.
- The map reaches the page as 255 steps between its quietest and its loudest direction.
  With one loud source in the map the quiet directions are coarse: a source 24 dB above
  the quietest direction makes one step as big as that direction's whole level. For a
  weak leak with nothing loud in the map (the door test) the steps are fine. A weak leak
  measured while something much louder is in the map is not: that needs the map sent in
  decibels or as numbers, which is part of roadmap Phase 2.
- A real background is not an even wander. Footsteps, traffic and the person in the
  headset are bursts from one direction. A burst during a listen raises the scatter and
  so the limit. It is not rejected.
- The person stands near the mic and is part of the sound field. Moving between the
  listens changes it.
- Whether a pinch with each hand is read reliably as the answer to the question.
- Whether the panel's wording is clear without help.

## Files

| File | What |
|---|---|
| `index.html` | the page and the written steps |
| `app.js` | see-through session, blue dot, panel, drawing, live map, results |
| `geometry.js` | the registration maths, no 3D library, tested on its own |
| `stream.js` | reading the map messages, finding the hotspot, the clock exchange, the background limit, and the noise on / off test. No 3D library, tested on its own |
| `room.js` | the surfaces of the room: from the headset's scan, or the touched wall, floor and dome without one, and which map cells look at one wall. No 3D library, tested on its own |
| `helper/esv_quest_helper.py` | the helper program. Python 3.9 or newer, needs the `cryptography` package |
| `helper/test_helper.py` | 23 tests of the helper |
| `helper/collect_licences.py`, `helper/THIRD-PARTY.txt` | used when the helper is packed for Windows |
| `vendor/three/` | three.js 0.160.0 (MIT), copied in so the page needs no other site and works on a site with no internet |
| `tests/geometry.test.mjs`, `tests/stream.test.mjs`, `tests/room.test.mjs` | 59 maths checks, run with Node |
| `tests/noise-test-trials.mjs` | not an automatic test: prints the table of trials of the noise test in this file, so that its figures can be made again |
| `tests/run_browser_tests.py` | 215 page checks in Chrome: previews, an emulated Quest 3 with controllers and with hands, the panel's place in view, the background step, a dead connection, the live map end to end through the helper, the whole room with a made-up scan, with an emulated scan, and with none, and (from 0.5) the first question, the noise test and one wall, in the preview, by hand in the emulated headset and through the helper |

## Run the helper

Packed program (no Python needed): the automatic Windows build attaches it to every run
as the `QuestHelper` folder, next to the plug-in. Double-click
`ESpheraVisionQuestHelper.exe`.

From the source:

```
python -m pip install cryptography
python quest/helper/esv_quest_helper.py            # waits for the plug-in
python quest/helper/esv_quest_helper.py --demo     # made-up moving hotspot, no plug-in
python quest/helper/esv_quest_helper.py --selftest # checks itself and exits
```

Options: `--https-port 8443`, `--http-port 8080` (`-1` for none), `--udp-port 28500`
(must match the plug-in, environment variable `ESV_STREAM_PORT`), `--bind`, `--page-dir`,
`--cert-dir`, `--verbose`.

## Tests

```
cd quest
npm test                              # geometry and stream maths, needs Node 18 or newer
npm install                           # fetches Meta's IWER headset emulator, test only
pip install playwright cryptography
python3 helper/test_helper.py
python3 tests/run_browser_tests.py --chrome /usr/bin/google-chrome
```

All three run automatically on GitHub for every pull request (job "Quest page tests").
The helper's tests also run on Windows, and the packed helper runs its self test there.

Recorded result, 26 Dec 2026, Linux cloud session, Node 22.24, Python 3.13, Chrome
(headless, software rendering), IWER 2.10.0: maths 21 of 21, helper 17 of 17, page 61 of 61.
Same day on GitHub: the same three on Linux, the helper's 17 tests on Windows Server
2022, the packed helper's self test 4 of 4, and the plug-in's stream test 20 of 20 built
with Visual Studio.

Recorded result, 26 Dec 2026, evening, same cloud session, versions 0.2.1 then 0.3.0:
maths 33 of 33, helper 20 of 20, page 100 of 100 (0.3.1: helper 22 of 22, page 103 of
103), and on the plug-in's side the stream
test 24 of 24, the map scale test 13 of 13 and the background limit test 13 of 13.

Recorded result, 27 Dec 2026, same cloud session, page and helper 0.4.0 (whole room):
maths 45 of 45, helper 23 of 23, helper self test 5 of 5 (new: every file the page loads
is in the package), page 147 of 147. The plug-in is unchanged.

Recorded result, 27 Dec 2026, evening, same cloud session, page and helper 0.5.0 (one
wall and the noise test): maths 59 of 59, helper 23 of 23, helper self test 5 of 5, page
215 of 215 (the 147 of 0.4.0, run with `view=room&limit=bg` in the address so that they
check the 0.4 flow unchanged, and 68 new). The plug-in is unchanged.

Recorded result, 28 Dec 2026, same kind of cloud session, page and helper 0.5.1 (the second
question): maths 59 of 59, helper 23 of 23, page 236 of 236 (215 and 21 new). The plug-in
is unchanged.

Traceability note on the page tests of 0.5.0. The first full run failed in the new
end-to-end section: the three points were not taken. That section then ran while the page
of the older end-to-end section was still open in a second emulated headset, and with two
headsets drawn by software at once the frames were too far apart for a point to be seen
as held still. It was a fault of the test, not of the page: the section now runs first,
on its own.

The first run on GitHub (52085045772) then failed one check of 215: "nothing is drawn on
the wall" read a faint blue where it expected bare wall. The point it looked at follows
the hotspot, and that time it landed on one of the faint grid lines the page draws on
the wall every 0.5 m. Also a fault of the test: the point now keeps 2.5 cm clear of the
lines.

What the tests prove:

- Step 1, as before: the page starts a see-through session, takes points from controllers
  and from hands, refuses bad points with a reason, puts the spots where a tape measure
  says, reads check distances correctly, restarts on a long press and lists the results.
- The plug-in's packet, the helper and the page agree on the format, byte for byte.
- A map sent to the helper the way the plug-in sends it reaches the page in the emulated
  headset unchanged, at the rate it was sent.
- The hotspot is drawn on the wall where a tape measure puts that direction, read back
  from the picture itself: red at the hotspot, green 10 degrees away, nothing 50 degrees away.
- The hotspot centre is found to 0.03 degrees on a smooth made-up lobe, although the map
  cells are 1.8 degrees apart.
- The hotspot follows when the source moves. When the maps stop, the page says so and
  hides the marker. When the helper is closed, the page keeps running and reconnects.
- Another website cannot read the map stream, and the helper serves nothing but the page files.

What they do not prove, and the rig has to show:

- that the Quest browser accepts the helper's certificate and reaches the computer on
  the Wi-Fi in use;
- the real map: the made-up lobe is smooth, and the plug-in's map is built from an 812-point
  scan grid, so the real hotspot centre can sit up to about 5 degrees off (roadmap F8);
- the lag from sound to picture. The page measures the helper-to-headset part only;
- no audio dropouts in Reaper over 30 minutes, and Reaper carrying on when the helper closes;
- how the colours read against a real wall, and whether the globe on the mic helps or distracts;
- the Windows firewall and "unsigned program" prompts on the E-LAB laptop.

## Options

Add to the page address: `?probe=left` (measure with the left hand), `?r=0.05` (top of
mic to its centre, metres), `?tol=0.04` (registration test pass radius, metres),
`?pass=5` (live map pass mark, degrees), `?floor=0.7` (live map: values below this are
not drawn), `?alpha=0.8` (how solid the colours are), `?globe=0` (no globe on the mic),
`?tip=0.02` (move the controller's blue dot forward along its pointing ray, metres),
`?pup=16` (panel: degrees above the middle of the view, negative for below), `?pdist=0.7`
(panel: metres from the head), `?beep=0` (no tone when a point is taken),
`?bg=10` (background: seconds to listen), `?gate=3` (background: decibels over the loudest
background before a direction is drawn), `?smooth=0.25` (background: seconds of averaging
before comparing, 0 for none),
`?sim` (preview with made-up points, no headset), `?demo` (live map with a hotspot made
up by the page, no helper; `?demo=20,10` fixes it at 20 deg left, 10 deg up;
`?demodb=1` makes it 1 dB over the made-up background), `?test`
(registration test first, even when the helper is there).
From 0.5: `?view=wall` or `?view=room` (no first question), `?limit=bg` (straight to the
background-only step after the three points, as in 0.4), `?onoff=10` (noise test: seconds
for each listen), `?k=4` (noise test and the live map after it: how many times the
uncertainty a difference must be), `?wallw=5` and `?wallh=3` (one wall: width and height
in metres of what is drawn on). `?smooth=` also sets the averaging time after a noise
test, which the page otherwise picks.

## Known limits

- Registration is redone each time see-through mode starts. Saving it between sessions
  (anchors) comes later.
- Whole room (0.4.0): walls, floor and ceiling from the headset's scan. Worked on the
  headset in the studio on 27 Dec 2026, not measured. No account is taken of what the mic
  can and cannot see. See "The whole room".
- One wall and the noise test (0.5.0): not yet tried on a headset, and tried on made-up
  sound fields only. One wall is a mask on directions, not a filter on reflections. The
  map adds up all the frequencies the plug-in uses. See "One wall, and the noise test".
- The limits live in the page, not the plug-in. Levels are relative, not dB SPL.
- With a plug-in older than 0.3.0, or if the background step is skipped, the map is the
  plug-in's 0 to 1 picture: there is always a brightest spot, even in a quiet room.
- The averaging of levels in the page (0.25 s) adds to the lag. Judge the 200 ms lag gate
  with `?smooth=0`, or count the averaging in.
- The plug-in window must be open for maps to be sent.
- Colours run blue, green, yellow, red from low to high, with only the upper
  part of the range drawn. The plug-in's own window uses a different colour scale
  (yellow is high) and a logarithmic step before colouring, so the two pictures do not
  look the same, although they come from the same numbers.

## Licence

GPL v3 or later, the same as the rest of the project's own code. three.js is MIT
(`vendor/three/LICENSE`).
