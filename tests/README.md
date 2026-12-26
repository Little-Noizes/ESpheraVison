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
| `core_unmodified` | Phase 0 only: the core is still an untouched copy of SAF's `powermap` example. | all four files unchanged |
| `test_stream` | The map stream to the Quest helper (Phase 6a Step 2, `stream/esv_stream.c`): the packet layout byte for byte against a fixed example that the helper's and the page's tests also use, a full map sent over the loopback network arriving unchanged, no harm when nothing is listening, and the off switch. Needs no SAF. | 20 of 20 checks |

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

## Not covered yet

- MUSIC and Min-Norm modes.
- Real recordings. Once the test takes exist as 16-channel ambiX files they
  can be run through the core here (roadmap section 6).
- Anything in the plug-in window or the camera.
