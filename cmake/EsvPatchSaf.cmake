# E-LAB fix for the Spatial_Audio_Framework (SAF) submodule.
#
# What it fixes
#   With SAF_PERFORMANCE_LIB=SAF_USE_OPEN_BLAS_AND_LAPACKE, four LAPACKE calls
#   in framework/modules/saf_utilities/saf_utility_veclib.c pass the CBLAS
#   constant CblasUpper where LAPACKE expects the character 'U'. LAPACK then
#   rejects the call ("On entry to CPOSV parameter number 1 had an illegal
#   value") and returns zeros. The MVDR map comes out blank.
#   Routines affected: utility_sslslv, utility_cslslv, utility_schol,
#   utility_cchol. Builds that use Intel MKL are not affected.
#   Found and tested 21 Dec 2026 against SAF commit 18fd5ab (v1.3.5).
#   Record and test evidence: patches/README.md
#
# How it works
#   Plain text replacement at configure time, done only if needed. It does not
#   use `git apply`, because the SAF sources have mixed CRLF / LF line endings
#   and a patch file is fragile on Windows checkouts.
#   The submodule's working copy is changed, so `git status` shows
#   SDKs/Spatial_Audio_Framework as modified. That is expected. Do not commit
#   the submodule in that state.
#
# If SAF is updated and the text is no longer found, configuration stops with
# an error instead of silently building a plug-in with a blank MVDR map.

function(esv_patch_saf saf_dir)
    set(veclib "${saf_dir}/framework/modules/saf_utilities/saf_utility_veclib.c")
    if(NOT EXISTS "${veclib}")
        message(FATAL_ERROR
            "ESpheraVision: SAF source not found at\n  ${veclib}\n"
            "Fetch the submodules first:  git submodule update --init --recursive")
    endif()

    file(READ "${veclib}" src)
    set(n_fixed 0)
    set(n_already 0)
    foreach(fn sposv cposv spotrf cpotrf)
        set(bad  "LAPACKE_${fn}_work(CblasColMajor, CblasUpper,")
        set(good "LAPACKE_${fn}_work(LAPACK_COL_MAJOR, 'U',")
        string(FIND "${src}" "${bad}"  i_bad)
        string(FIND "${src}" "${good}" i_good)
        if(NOT i_bad EQUAL -1)
            string(REPLACE "${bad}" "${good}" src "${src}")
            math(EXPR n_fixed "${n_fixed} + 1")
        elseif(NOT i_good EQUAL -1)
            math(EXPR n_already "${n_already} + 1")
        else()
            message(FATAL_ERROR
                "ESpheraVision: cannot find the LAPACKE_${fn}_work call in\n  ${veclib}\n"
                "SAF has probably changed. Check whether the fix in "
                "patches/saf_lapacke_uplo_fix.patch is still needed, then update "
                "cmake/EsvPatchSaf.cmake.")
        endif()
    endforeach()

    if(n_fixed GREATER 0)
        file(WRITE "${veclib}" "${src}")
        message(STATUS "ESpheraVision: SAF LAPACKE fix applied (${n_fixed} call(s) changed, ${n_already} already fixed)")
    else()
        message(STATUS "ESpheraVision: SAF LAPACKE fix already in place")
    endif()
endfunction()
