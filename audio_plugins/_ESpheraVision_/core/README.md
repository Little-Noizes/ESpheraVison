# ESpheraVision core (the maths)

These four files are a copy of the `powermap` example from the
Spatial_Audio_Framework (SAF), by Leo McCormack, ISC licence. The copyright and
permission notices at the top of each file must stay.

| File here | Copied from (SAF commit `18fd5ab`, v1.3.5) |
|---|---|
| `esv_powermap.h` | `examples/include/powermap.h` |
| `esv_powermap.c` | `examples/src/powermap/powermap.c` |
| `esv_powermap_internal.h` | `examples/src/powermap/powermap_internal.h` |
| `esv_powermap_internal.c` | `examples/src/powermap/powermap_internal.c` |

## Why a copy

SPARTA PowerMap links SAF's own copy of this code, which lives in a git
submodule that belongs to the SAF authors. Roadmap Phases 2 to 4 change this
code (absolute levels, background gate, diffuseness mask, direct-sound window),
so the plug-in needs a copy it owns.

## State in Phase 0

Identical to SAF except for the `#include` lines, which point at the renamed
files. The function names are still `powermap_...`. The test
`tests/check_core_unmodified.cmake` proves this on every build.

From Phase 2 that test is removed and every change to these files is listed in
the pull request.

The files still include SAF's `examples/include/_common.h` for the shared enums
(`MIC_PRESETS`, `HFOV_OPTIONS` and so on).
