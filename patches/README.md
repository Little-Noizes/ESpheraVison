# Fixes carried for third-party code

## `saf_lapacke_uplo_fix.patch`: MVDR map blank with OpenBLAS

**Applies to:** Spatial_Audio_Framework (SAF), file
`framework/modules/saf_utilities/saf_utility_veclib.c`. Found in SAF commit
`18fd5ab` (v1.3.5), the commit SPARTA pins.

**Symptom:** with `SAF_PERFORMANCE_LIB=SAF_USE_OPEN_BLAS_AND_LAPACKE`, the MVDR
map is blank (all cells equal) and LAPACK prints, once per frame:

```
 ** On entry to CPOSV  parameter number  1 had an illegal value
```

**Cause:** four LAPACKE calls pass the CBLAS constant `CblasUpper` (an integer,
121) where LAPACKE expects the character `'U'`. LAPACK rejects the argument and
SAF returns zeros.

| Line (SAF 1.3.5) | SAF routine | LAPACKE call |
|---|---|---|
| 3398 | `utility_sslslv` | `LAPACKE_sposv_work` |
| 3500 | `utility_cslslv` | `LAPACKE_cposv_work` |
| 4152 | `utility_schol` | `LAPACKE_spotrf_work` |
| 4240 | `utility_cchol` | `LAPACKE_cpotrf_work` |

MVDR (`generateMVDRmap`, `saf_sh.c` line 1731) and CroPaC (line 1824) both use
`utility_cslslv`.

**Not affected:** builds with Intel MKL, which take a different code path. The
SPARTA installer builds are MKL builds, so the installed PowerMap is fine.

**Fix:** pass `'U'` (and `LAPACK_COL_MAJOR`, which has the same value as
`CblasColMajor`, for clarity).

**Evidence (21 Dec 2026, Ubuntu 24.04, OpenBLAS 0.3.26, LAPACKE 3.12.0):**
`tests/test_orientation.c`, MVDR with the Zylia preset, six directions.
Before the fix: 0 of 6 pass, peak stuck at the first map cell. After: 6 of 6.
PWD results are the same before and after.

**How it is applied:** not with `git apply`. `cmake/EsvPatchSaf.cmake` makes the
same four replacements as plain text when CMake configures the project, because
the SAF sources have mixed line endings and patch files are fragile on Windows.
The `.patch` file here is the readable record of the change, and the form to
send to the SAF authors.

**Side effect:** after configuring, `git status` shows
`SDKs/Spatial_Audio_Framework` as modified. That is expected. Do not commit the
submodule in that state.

**To do:** report to the SAF authors. Remove this fix when SAF includes it
(`EsvPatchSaf.cmake` stops with a clear error if the SAF text changes).
