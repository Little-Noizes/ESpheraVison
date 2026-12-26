# Offline tests for the maths

These tests build the plug-in's core (`audio_plugins/_ESpheraVision_/core`) and
the Spatial_Audio_Framework on their own and feed them synthetic signals. They
need no ZM-1, camera, Reaper or JUCE, so they run on Linux, in a cloud session
and in GitHub Actions.

They do not replace the tests on the real rig. They catch mistakes in the maths
before a build reaches the rig.

## Run

The tests run automatically on GitHub for every pull request, on Linux and on
Windows. To run them yourself on Linux (Ubuntu shown):

```
sudo apt-get install git cmake ninja-build gcc libopenblas-dev liblapacke-dev
git clone --recursive https://github.com/Little-Noizes/ESpheraVison.git
cd ESpheraVison
cmake -S tests -B build-tests -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build build-tests
ctest --test-dir build-tests --output-on-failure
```

To see the numbers a test prints, run it directly, for example
`./build-tests/test_orientation`.

## What each test shows

| Test | What it checks | Expected |
|---|---|---|
| `test_orientation` | A plane wave from front, mic's right, mic's left, behind, above and an oblique direction lands at the right place on the map. Run for PWD (Ideal and Zylia presets) and MVDR (Zylia preset). | 18 of 18 within 5 deg |
| `test_zylia_bands` | The analysis order the "Zylia" preset uses in each frequency band. | 1st order below 420 Hz, 2nd to 1.2 kHz, 3rd to 3.5 kHz, 2nd to 3.7 kHz, nothing above |
| `test_grid_stats` | The spacing of the scan grid. | 812 points, 6.0 to 8.4 deg apart, worst-case snap error 4.8 deg |
| `core_unmodified` | The four core files copied from SAF are still an untouched copy of its `powermap` example. Still true in Phase 2a, which adds a file beside them and changes none of them. | all four files unchanged |
| `test_map_scale` | Phase 2a. The lowest and highest values behind the 0 to 1 map (`core/esv_map_scale.c`), which the Quest view uses for its background limit: they are given with every map, belong to the map handed out, follow the sound level, and add up as powers do. | twice the pressure reads +6.02 dB (PWD and MVDR). A source as loud as an even background reads 12.2 dB over it in its own direction (a 3rd order beam should give 12.3). 13 of 13 checks |
| `test_background_limit` | Phase 2a. The whole background rule of the Quest page, copied here and tried on maps the core really makes, with the plug-in's default settings: 10 s listen, limit = loudest background + 3 dB, then a quiet room, then a source. PWD (Ideal and Zylia presets), MVDR and MUSIC. Made-up sound field: an even background and one source, no room. | quiet room opens on 0 of 100 maps in every mode. A source as loud as the background shows on 100 of 100, within 10 deg of where it is. 13 of 13 checks. Takes about 35 s |
| `test_stream` | The map stream to the Quest helper (Phase 6a Step 2, `stream/esv_stream.c`): the packet layout byte for byte against a fixed example that the helper's and the page's tests also use, a full map sent over the loopback network arriving unchanged, no harm when nothing is listening, and the off switch. From Phase 2a also the scale that goes with the map, and that a scale which is not a number or is upside down is sent as not given. Needs no SAF. | 24 of 24 checks |

## Reading the results

- **Direction convention:** azimuth is positive to the left, so the mic's right
  is -90 deg. Elevation is positive up. This matches the live check on the rig.
- **Peak errors of 2 to 4 deg in `test_orientation` are expected.** The signal is
  a perfect plane wave with no noise, so the error is the scan grid alone: the
  displayed peak sits at or next to one of 812 grid points. The roadmap pass
  mark is 5 deg, which is why a finer grid is planned from Phase 2.
- **If every MVDR case fails with the peak at (-180, -90)** and LAPACK prints
  `On entry to CPOSV parameter number 1 had an illegal value`, the SAF fix has
  not been applied. See `patches/README.md`.

## Recorded result, 21 Dec 2026

- Ubuntu 24.04, gcc 13.3, OpenBLAS 0.3.26, LAPACKE 3.12.0, SAF 1.3.5 (`18fd5ab`):
  4 of 4 tests pass.
- Windows Server 2022 (GitHub build machine), Visual Studio 2022, OpenBLAS
  0.3.34 built statically with its C version of LAPACK (the library the plug-in
  links): 4 of 4 tests pass. `test_orientation` 18 of 18, MVDR included.

## Recorded result, 26 Dec 2026 (Phase 2a)

- Ubuntu 24.04, gcc 13.3, same libraries: 7 of 7 tests pass (the five above, `test_map_scale`
  13 of 13 and `test_background_limit` 13 of 13).

## Not covered yet

- MUSIC and Min-Norm modes.
- Real recordings. Once the test takes exist as 16-channel ambiX files they
  can be run through the core here (roadmap section 6).
- Anything in the plug-in window or the camera.
