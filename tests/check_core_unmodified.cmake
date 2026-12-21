# Phase 0 check: the plug-in's core is still the SAF "powermap" example.
#
# Compares each file in audio_plugins/_ESpheraVision_/core with the file it was
# copied from in the SAF submodule. The only difference allowed is the two
# #include lines that point at the renamed files. Line endings are ignored.
#
# Run by CTest (see tests/CMakeLists.txt), or by hand:
#   cmake -DESV_SAF_DIR=SDKs/Spatial_Audio_Framework \
#         -DESV_CORE_DIR=audio_plugins/_ESpheraVision_/core \
#         -P tests/check_core_unmodified.cmake

set(pairs
    "examples/include/powermap.h|esv_powermap.h"
    "examples/src/powermap/powermap.c|esv_powermap.c"
    "examples/src/powermap/powermap_internal.h|esv_powermap_internal.h"
    "examples/src/powermap/powermap_internal.c|esv_powermap_internal.c"
)

set(n_bad 0)
foreach(pair ${pairs})
    string(REPLACE "|" ";" parts "${pair}")
    list(GET parts 0 saf_rel)
    list(GET parts 1 esv_name)

    file(READ "${ESV_SAF_DIR}/${saf_rel}" saf_txt)
    file(READ "${ESV_CORE_DIR}/${esv_name}" esv_txt)

    # what the copy is allowed to change
    string(REPLACE "#include \"powermap.h\"" "#include \"esv_powermap.h\"" saf_txt "${saf_txt}")
    string(REPLACE "#include \"powermap_internal.h\"" "#include \"esv_powermap_internal.h\"" saf_txt "${saf_txt}")

    # ignore line-ending differences
    string(REPLACE "\r" "" saf_txt "${saf_txt}")
    string(REPLACE "\r" "" esv_txt "${esv_txt}")

    if(saf_txt STREQUAL esv_txt)
        message(STATUS "unchanged: ${esv_name}  (= SAF ${saf_rel})")
    else()
        message(STATUS "DIFFERS:   ${esv_name}  (vs SAF ${saf_rel})")
        math(EXPR n_bad "${n_bad} + 1")
    endif()
endforeach()

if(n_bad GREATER 0)
    message(FATAL_ERROR
        "${n_bad} core file(s) differ from the SAF powermap example. "
        "In Phase 0 the maths must be unchanged. If this is Phase 2 or later, "
        "remove the core_unmodified test and list the changes in the pull request.")
endif()
message(STATUS "Core is an unmodified copy of the SAF powermap example.")
