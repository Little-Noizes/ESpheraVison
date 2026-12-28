# ESpheraVision: build, install and status

E-LAB acoustic camera plug-in for the ZYLIA ZM-1. VST3, Windows 64-bit, used in
Reaper. Derived from SPARTA PowerMap v1.5.3.

The plan, decisions and test gates are in the project roadmap
(`P00000-AC-AcousticCamera-Roadmap-RPT[1].md`, kept in the E-LAB Claude project,
not in this repository). This page covers what is in the repository and how to
build it.

## 1. Status

Phase 0, build and baseline. Started 21 Dec 2026. Gate signed off by Castro on
26 Dec 2026 on the home desktop, with one known issue carried (below).

Phase 6a (Quest 3 see-through overlay, proof of concept) is in `quest/`: see
[quest/README.md](../../quest/README.md). Step 2, the live map, adds a map
stream to the plug-in (version 0.2.0) and a helper program. User steps:
[QUEST-LIVE-MAP.txt](QUEST-LIVE-MAP.txt).

Phase 2a (version 0.3.0, 26 Dec 2026): the background limit for the headset view.
The plug-in sends the lowest and highest values behind each 0 to 1 map, and the
headset page listens to the room for 10 seconds and then draws only what is above
that background. The maths in `core/` is unchanged. What it is, what was tried and
what is left of the roadmap's Phase 2 is in
[quest/README.md](../../quest/README.md#the-background-limit-roadmap-phase-2a-page-helper-and-plug-in-030).

Phase 6b, whole room (27 Dec 2026, headset page and helper 0.4.0, plug-in unchanged at
0.3.0): the headset page draws the map on every wall, the floor and the ceiling, taken
from the headset's own scan of the room, instead of on one wall. Built and tested with
an emulated headset, and it worked on the headset in Castro's studio the same day
(reported in the chat, not measured). See
[quest/README.md](../../quest/README.md#the-whole-room-roadmap-phase-6b-page-and-helper-040).

Page and helper 0.5.1 (28 Dec 2026, plug-in unchanged at 0.3.0): a second question after
the three points, left hand = no test (the live map at once, always its loudest spot),
right hand = the noise test. Built after the headset run of 28 Dec 2026, where the noise
test turned out not to be a one-person method and the two holds that skipped it were read
as quick pinches. Details in `quest/README.md` and `QUEST-LIVE-MAP.txt`.

Roadmap section 16, one wall and the noise test (27 Dec 2026, headset page and helper
0.5.0, plug-in unchanged at 0.3.0). After the first door test, where the sound through
a studio door was too close to the corridor's background to show: the headset first asks
whether to map one wall or the 360 room, and a noise test (noise on, off, on again)
measures how far the test noise stands above the background and sets the live map's
limit and averaging time from it. Built and tested on made-up sound fields and with an
emulated headset. Not yet tried on a headset. See
[quest/README.md](../../quest/README.md#one-wall-and-the-noise-test-roadmap-section-16-page-and-helper-050).

Kept unchanged, to go back to: branch `backup/working-2026-12-27` (page and helper
0.3.1, the build that first worked on the rig) and branch `phase-6b-whole-room` (page
and helper 0.4.0, the build that worked in the studio). The plug-in is 0.3.0 in all,
so only the `QuestHelper` folder differs.

| Phase 0 item | State |
|---|---|
| SPARTA brought in with its full history (`main`) | done |
| Submodule addresses changed to HTTPS, so `git clone --recursive` works without a GitHub SSH key | done |
| New plug-in folder, name, IDs, version, About box with licence notice and source link | done in code, not yet seen running |
| Own copy of the maths, unchanged from PowerMap | done, proven by a test |
| Fix for the blank MVDR map with OpenBLAS | done, tested on Linux |
| Offline tests for the maths, run automatically on Linux | done |
| Automatic Windows build of the VST3, with OpenBLAS linked in statically | done. First green build 21 Dec 2026 |
| Plug-in loads in a test host (pluginval, strictness 5: open, window, audio at 44.1 to 96 kHz, state, VST3 validator) | done on the build server, 21 Dec 2026. This is not Reaper and not the rig |
| Offline maths tests pass in the Windows build as well, linked against the plug-in's own OpenBLAS (MVDR included) | done on the build server, 21 Dec 2026 |
| Loads in Reaper next to the installed SPARTA | done, 26 Dec 2026, home desktop, build 0.1.0. Title, About box and layout correct. **Known issue:** Reaper crashes when PowerMap and ESpheraVision are loaded in the same process. Fine with ESpheraVision set to "Run as > Separate process" |
| Same map as the installed PowerMap | done live, 26 Dec 2026: a talking phone swept round the mic, both plug-ins side by side, PWD, MVDR and MUSIC (1 source). The maps moved together. Not yet done on a recorded noise take with screenshots |
| Four orientation checks: front, right, above, behind | done, 26 Dec 2026, PWD, live |
| CPU load compared with the installed PowerMap | done, 26 Dec 2026: Reaper track FX CPU about 1.6% with PowerMap, about 3% with ESpheraVision (run as a separate process) |

The last four rows are the Phase 0 gate. Castro signed it off on 26 Dec 2026.

Load test finding, 26 Dec 2026 (version 0.2.0, on the build server):
- The second automatic build of the live map branch crashed in pluginval at the
  end of its last test. The build before it, of the same plug-in code, had passed.
- Repeating the load test 21 times each gave: ESpheraVision 20 passed and one
  heap corruption at the same place, ESpheraVision with the stream switched off
  21 passed, stock PowerMap from the same build 21 passed. So 2 failures in 23
  runs with the stream on, none in 42 without.
- The stream's memory handling was read through and found in bounds. What it did
  to the whole process was to start Windows networking when a plug-in window
  opened and shut it down again (WSACleanup) when the window closed. It now
  starts it once and leaves it running.
- 41 runs each after that change: 41, 41 and 41 passed. That fits the shutdown
  being the cause. It does not prove it: at the earlier rate, 41 clean runs would
  happen by chance about one time in fifty.
- The automatic build now repeats the load test 11 times and fails if
  ESpheraVision fails any of them.
- Whether this has anything to do with the Reaper crash below is not known. That
  crash was seen with version 0.1.0, which has no stream.

Open after the gate:
- The same-process crash with PowerMap. Not yet investigated. Wanted: the
  Windows crash record (Event Viewer > Windows Logs > Application, the
  "Application Error" entry for reaper.exe names the faulting module).
- The same-map check on a recorded steady-noise take (T3), with screenshots.

## 2. Names and IDs

| Item | Value |
|---|---|
| Plug-in name | ESpheraVision |
| Shown in Reaper as | VST3: ESpheraVision (E-LAB) |
| Manufacturer code | `Elab` |
| Plug-in code | `Esv1` |
| Version | 0.3.0 (0.1.0 was the Phase 0 build, 0.2.0 added the map stream) |
| CMake target | `espheravision_VST3` |
| Repository | `Little-Noizes/ESpheraVison` (the repository name is missing an "i") |

Hosts find a saved plug-in by the two codes. The display name can change later.
The codes must not, or saved Reaper projects stop finding the plug-in.

## 3. Get a build without compiling

Every push builds the plug-in on GitHub.

1. Open the repository's **Actions** tab and pick the latest run with a green tick.
2. At the bottom of the run page, download `ESpheraVision-VST3-Windows-...`.
3. Unzip it and follow `INSTALL.txt` (also in this folder).

## 4. Get the code

```
git clone --recursive https://github.com/Little-Noizes/ESpheraVison.git
```

`--recursive` also downloads JUCE and the Spatial_Audio_Framework (SAF), which
are git submodules under `SDKs/`. If you forgot it:

```
git submodule update --init --recursive
```

## 5. Offline tests (Linux or a cloud session)

See [tests/README.md](../../tests/README.md). Short version:

```
sudo apt-get install ninja-build libopenblas-dev liblapacke-dev
cmake -S tests -B build-tests -G Ninja
cmake --build build-tests
ctest --test-dir build-tests --output-on-failure
```

## 6. Build on Windows

These are the steps the automatic build runs
(`.github/workflows/esv-ci.yml`). They work on GitHub's Windows Server 2022
build machine (first green build 21 Dec 2026, OpenBLAS built in about 8 minutes,
plug-in in about 2). As of that date they have not been repeated by hand on an
E-LAB machine.

Needs:
- Visual Studio 2022 with the "Desktop development with C++" workload, including
  "C++ CMake tools for Windows".
- Git for Windows.
- CMake 3.22 or newer (JUCE 8 needs it; the one inside Visual Studio 2022 is fine).

Run everything from "x64 Native Tools Command Prompt for VS 2022", in the
repository folder.

**Step 1. Build OpenBLAS once** (static library, about 15 to 30 minutes):

```
git clone --depth 1 --branch v0.3.34 https://github.com/OpenMathLib/OpenBLAS.git deps\openblas-src
cmake -S deps\openblas-src -B deps\openblas-build -G "Visual Studio 17 2022" -A x64 ^
  -DBUILD_STATIC_LIBS=ON -DBUILD_SHARED_LIBS=OFF ^
  -DBUILD_TESTING=OFF -DBUILD_BENCHMARKS=OFF -DBUILD_LAPACK_DEPRECATED=OFF ^
  -DUSE_THREAD=0 -DUSE_LOCKING=ON ^
  -DCMAKE_INSTALL_PREFIX=%CD%/deps/openblas
cmake --build deps\openblas-build --config Release --parallel
cmake --install deps\openblas-build --config Release
```

Why these options:
- Static, so the plug-in is one self-contained folder with no extra DLL for
  Reaper to find.
- No Fortran compiler is needed. OpenBLAS then builds its C version of LAPACK.
- `USE_THREAD=0`: OpenBLAS must not start its own threads inside the audio
  callback. `USE_LOCKING=ON` keeps it safe when several plug-in instances call it.
- Built with Visual Studio's compiler, OpenBLAS uses its plain C routines, not
  the hand-tuned ones. The matrices here are small (16 channels), but the CPU
  load must be compared with the installed PowerMap on the rig.
- Speed, measured 21 Dec 2026. On Linux (system OpenBLAS, 2-core cloud machine)
  the core needs about 5% of one CPU core at 48 kHz with about seven map updates
  a second, which is what the plug-in window asks for (140 ms timer). The same
  test suite took about four times longer on GitHub's Windows machine with this
  OpenBLAS (50 s against 12 s). Different machines, so this is a rough guide
  only. If the load in Reaper is too high, the next steps are to build OpenBLAS
  with clang-cl (hand-tuned routines) and to switch on `SAF_ENABLE_SIMD`.

**Step 2. Build the plug-in:**

```
cmake -S . -B build -G "Visual Studio 17 2022" -A x64 ^
  -DBUILD_PLUGIN_FORMAT_VST2=OFF -DBUILD_PLUGIN_FORMAT_VST3=ON ^
  -DSAF_PERFORMANCE_LIB=SAF_USE_OPEN_BLAS_AND_LAPACKE ^
  -DOPENBLAS_LIBRARY=%CD%/deps/openblas/lib/openblas.lib ^
  -DLAPACKE_LIBRARY=%CD%/deps/openblas/lib/openblas.lib ^
  -DOPENBLAS_HEADER_PATH=%CD%/deps/openblas/include/openblas ^
  -DLAPACKE_HEADER_PATH=%CD%/deps/openblas/include/openblas
cmake --build build --config Release --target espheravision_VST3 --parallel
```

The result is the folder
`build\audio_plugins\_ESpheraVision_\espheravision_artefacts\Release\VST3\ESpheraVision.vst3`.
Install it as in `INSTALL.txt`.

Notes:
- SPARTA builds VST2 by default and expects Intel MKL on Windows. The options
  above switch both.
- If the `.lib` or header folder has a different name on your machine, search
  `deps\openblas` for `*.lib` and `lapacke.h` and use those paths.
- To build stock PowerMap as well, for comparison, add `--target sparta_powermap_VST3`.
- Add `-DESV_COPY_PLUGIN_AFTER_BUILD=ON` to copy the plug-in into the system
  VST3 folder after each build. The prompt must then run as administrator.

## 7. What changed from SPARTA

| File or folder | Change |
|---|---|
| `.gitmodules` | Submodule addresses from SSH to HTTPS |
| `CMakeLists.txt` | Calls the SAF fix before SAF is configured |
| `audio_plugins/CMakeLists.txt` | Adds the ESpheraVision folder |
| `audio_plugins/_ESpheraVision_/src/` | Copy of PowerMap's window and wrapper. Changed: title, About button, source link, include names |
| `audio_plugins/_ESpheraVision_/core/` | Copy of SAF's `powermap` example. Changed: include names only |
| `cmake/EsvPatchSaf.cmake`, `patches/` | SAF fix (see `patches/README.md`) |
| `audio_plugins/_ESpheraVision_/stream/` | New in 0.2.0. Sends the finished display map to the Quest helper on the same computer, one UDP datagram per map. Plain C, no JUCE, no SAF. Called from the window's timer, never from the audio thread |
| `audio_plugins/_ESpheraVision_/src/PluginEditor.*` | 0.2.0: opens the stream, sends each map after it is drawn, and reports the stream in the About box |
| `audio_plugins/_ESpheraVision_/core/esv_map_scale.*` | New in 0.3.0, E-LAB's own. Reads the lowest and highest values the core used for the latest 0 to 1 map. Changes nothing in the four copied files |
| `audio_plugins/_ESpheraVision_/stream/`, `src/PluginEditor.*` | 0.3.0: those two values are sent with each map (header 48 bytes, was 32) |
| `quest/` | New. The Quest see-through web page and its helper program (`quest/README.md`) |
| `tests/` | New |
| `.github/workflows/esv-ci.yml` | New |
| `README.md`, `.gitignore`, `docs/ESpheraVision/` | New header, two ignore lines, these pages |

Nothing in SPARTA's own plug-ins was changed.

## 8. Keeping up with SPARTA

`main` started as SPARTA `master` at commit `5c728f7` (13 Jan 2026). To bring in
later SPARTA changes:

```
git remote add upstream https://github.com/leomccormack/SPARTA.git
git fetch upstream
git merge upstream/master
```

After a merge that moves the SAF submodule, rerun the offline tests. The
`core_unmodified` test (Phase 0) and the SAF fix both stop with a clear message
if SAF has changed underneath them.

## Licences

| Part | Licence |
|---|---|
| E-LAB's additions in this repository | GNU GPL v3 |
| SPARTA (plug-in window and wrapper code) | GNU GPL v3 |
| Spatial_Audio_Framework core modules and the `powermap` example | ISC |
| JUCE 8.0.12 | GNU AGPL v3 (or a commercial JUCE licence, which E-LAB does not hold) |
| VST3 SDK bundled with JUCE 8.0.12 | MIT |
| OpenBLAS (linked into the Windows build) | BSD 3-Clause |

Because the built plug-in contains JUCE 8 under the AGPL v3, the plug-in as a
whole has to meet the AGPL v3 terms as well as the GPL v3. Both need the source
code to be offered to whoever receives the plug-in, which this public repository
does. The About box in the plug-in states the licences and links here.

SAF's two GPL v2 modules (`saf_tracker`, `saf_hades`) are optional and are not
used.

This is E-LAB's reading of the licence files, recorded on 21 Dec 2026. It is not
legal advice.
