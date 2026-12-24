# ESpheraVision: Quest see-through viewer

Roadmap Phase 6a (the Quest 3 see-through overlay, proof of concept). This folder is a
static web page. It has no build step and needs no server-side code.

| Step | What | State |
|---|---|---|
| 1 | Registration test page: place the ZM-1 in the room from three touched points, draw test spots on the wall, read the error against taped marks | built, tested with an emulated headset, **not yet tried on a real Quest 3** |
| 2 | Live map from the plug-in, through a small helper program on the laptop | not started |
| 3 | Castro's judgement in the headset | not started |

Live page: https://little-noizes.github.io/ESpheraVison/ (served from the `gh-pages`
branch, which holds a copy of this folder without the tests).

## What Step 1 does

The Quest browser's see-through mode (WebXR `immersive-ar`) shows the room through the
headset's cameras and lets a web page draw on top. The page draws on a transparent
background and never receives the camera picture.

The map from the plug-in is a set of directions seen from the mic. The person wearing
the headset stands somewhere else, so the page has to know where the mic is. It gets
that from three touched points:

1. the top of the ZM-1 (the mic's centre is taken 5 cm below it, option `?r=`);
2. mark C on the wall, straight ahead of the mic's red dot;
3. any other point on the same wall, about 1 m to one side.

From those it works out the mic position, the way it faces and the wall plane. Each
map direction is then drawn where a line from the mic in that direction meets the
wall. The spot stays on the wall as the viewer walks about.

Assumptions: the mic stands upright, and the wall is flat and vertical.

Direction convention (same as the plug-in, `tests/README.md`): azimuth positive to the
mic's left, elevation positive up, 0 deg azimuth is the red dot.

## How to run the test on the headset

The page itself carries the steps. Short version:

1. Mic 1.5 m from a flat wall, red dot facing the wall, square to it.
2. Tape marks: C straight ahead at the height of the middle of the mic, L and R
   0.87 m either side of C, U 0.55 m above C (for other distances d: d x 0.577 and d x 0.364).
3. Open the live page in the Meta Quest browser, press **Start see-through**.
4. Put the blue dot on the mic top, mark C, then the wall to one side, confirming each
   with a trigger pull or a pinch.
5. Put the blue dot on each taped mark and confirm. The panel shows the miss in cm.
6. Leave see-through mode. The results are listed on the page, with a Copy button.

Gate (roadmap 13.5): each taped mark within 4 cm of its spot, and the spots stay put
as the viewer walks 2 m to each side.

## Files

| File | What |
|---|---|
| `index.html` | the page and the written steps |
| `app.js` | see-through session, blue dot, panel, drawing, results |
| `geometry.js` | the registration maths, no 3D library, tested on its own |
| `vendor/three/` | three.js 0.160.0 (MIT), copied in so the page needs no other site and can later be served on a site with no internet |
| `tests/geometry.test.mjs` | 8 maths checks, run with Node |
| `tests/run_browser_tests.py` | 30 page checks in Chrome: preview, then an emulated Quest 3 with controllers and with hands |

## Tests

```
cd quest
npm test                 # geometry, needs Node 18 or newer
npm install              # fetches Meta's IWER headset emulator, test only
pip install playwright
python3 tests/run_browser_tests.py --chrome /usr/bin/google-chrome
```

Both run automatically on GitHub for every pull request (job "Quest page tests").

Recorded result, 24 Dec 2026, Linux cloud session, Node 22.24, Chrome (headless,
software rendering), IWER 2.10.0: geometry 8 of 8, page 30 of 30.

What the tests prove: the page starts a see-through session, takes points from
controllers and from hands, refuses bad points with a reason, puts the spots where a
tape measure says (0.87 m and 0.55 m at 1.5 m), reads check distances correctly,
restarts on a long press and lists the results after the session ends.

What they do not prove, and the real headset has to show:

- how accurately the Quest tracks a fingertip or a controller against a tape measure;
- where the blue dot sits on the real controller;
- how well the see-through picture lines up with what is drawn;
- that the panel is readable and out of the way;
- whether the headset's boundary gets in the way near the wall.

## Options

Add to the page address: `?probe=left` (measure with the left hand), `?r=0.05` (top of
mic to its centre, metres), `?tol=0.04` (pass radius, metres), `?tip=0.02` (move the
controller's blue dot forward along its pointing ray, metres), `?sim` (preview with
made-up points, no headset).

## Known limits of Step 1

- Registration is redone each time see-through mode starts. Saving it between sessions
  (anchors) comes later.
- One flat vertical wall only. Floor, ceiling and other walls come with the full viewer (6b).
- No sound map yet. The spots are fixed test directions.

## Licence

GPL v3 or later, the same as the rest of the project's own code. three.js is MIT
(`vendor/three/LICENSE`).
