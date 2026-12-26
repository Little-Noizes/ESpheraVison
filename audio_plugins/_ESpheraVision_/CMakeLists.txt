cmake_minimum_required(VERSION 3.15)

# ESpheraVision: E-LAB acoustic camera plug-in for the ZYLIA ZM-1.
# Derived from SPARTA PowerMap v1.5.3 (audio_plugins/_SPARTA_powermap_).
# Phase 0: same window and same maths as PowerMap. Only the name, IDs, version,
# About box and build set-up differ. See docs/ESpheraVision/README.md.
# Phase 6a Step 2 (version 0.2.0): the window also sends the finished map to the
# Quest helper on the same computer (stream/). The maths is unchanged.
# Phase 2a (version 0.3.0): the lowest and highest values behind each 0..1 map are sent
# with it (core/esv_map_scale.c reads them). The maths is still unchanged.
project(espheravision VERSION 0.3.0)
message(STATUS "  ${PROJECT_NAME}")

# SPARTA copies every plug-in into the system plug-in folder after the build,
# which needs admin rights on Windows. Off by default here: copy the built
# .vst3 by hand, or switch this on when building from an admin prompt.
option(ESV_COPY_PLUGIN_AFTER_BUILD "Copy the built plug-in into the system plug-in folder" OFF)

# ---------------------------------------------------------------------------
# The maths: our own copy of the SAF "powermap" example (see core/README.md).
# SPARTA PowerMap links SAF's copy (saf_example_powermap). We keep our own so
# that later phases can change it without touching the SAF submodule.
# ---------------------------------------------------------------------------
add_library(esv_core STATIC
    ${CMAKE_CURRENT_SOURCE_DIR}/core/esv_powermap.h
    ${CMAKE_CURRENT_SOURCE_DIR}/core/esv_powermap.c
    ${CMAKE_CURRENT_SOURCE_DIR}/core/esv_powermap_internal.h
    ${CMAKE_CURRENT_SOURCE_DIR}/core/esv_powermap_internal.c
    # E-LAB's own, Phase 2a: reads the scale the core used for the 0..1 map. Changes nothing above.
    ${CMAKE_CURRENT_SOURCE_DIR}/core/esv_map_scale.h
    ${CMAKE_CURRENT_SOURCE_DIR}/core/esv_map_scale.c
)
target_link_libraries(esv_core PRIVATE saf)
target_include_directories(esv_core
PUBLIC
    ${CMAKE_CURRENT_SOURCE_DIR}/core
    # for SAF's examples/include/_common.h only (shared enums such as MIC_PRESETS)
    ${CMAKE_CURRENT_SOURCE_DIR}/../../SDKs/Spatial_Audio_Framework/examples/include
)

# ---------------------------------------------------------------------------
# The map stream (Phase 6a Step 2): sends the finished display map to the Quest
# helper on the same computer. Plain C, no JUCE, no SAF. See stream/esv_stream.h.
# ---------------------------------------------------------------------------
add_library(esv_stream STATIC
    ${CMAKE_CURRENT_SOURCE_DIR}/stream/esv_stream.h
    ${CMAKE_CURRENT_SOURCE_DIR}/stream/esv_stream.c
)
target_include_directories(esv_stream PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/stream)
if(WIN32)
    target_link_libraries(esv_stream PUBLIC ws2_32)
endif()

# ---------------------------------------------------------------------------
# The plug-in
# New name, manufacturer code and plug-in code (roadmap D6), so it installs
# next to SPARTA PowerMap with no clash. Do not change the two codes once
# Reaper projects have been saved with the plug-in: hosts use them to find it.
# ---------------------------------------------------------------------------
juce_add_plugin(${PROJECT_NAME}
    VERSION                     "${PROJECT_VERSION}"
    COMPANY_NAME                "E-LAB"
    COMPANY_WEBSITE             "https://github.com/Little-Noizes/ESpheraVison"
    IS_SYNTH                    FALSE
    NEEDS_MIDI_INPUT            FALSE
    NEEDS_MIDI_OUTPUT           FALSE
    IS_MIDI_EFFECT              FALSE
    EDITOR_WANTS_KEYBOARD_FOCUS FALSE
    COPY_PLUGIN_AFTER_BUILD     ${ESV_COPY_PLUGIN_AFTER_BUILD}
    PLUGIN_MANUFACTURER_CODE    Elab
    PLUGIN_CODE                 Esv1
    FORMATS                     ${BUILD_PLUGIN_FORMATS}      # ( VST AAX Unity VST3 AU AUv3 Standalone )
    PRODUCT_NAME                "ESpheraVision"
    LV2URI                      "http://ELAB.${PROJECT_NAME}.${PROJECT_VERSION}"
    CAMERA_PERMISSION_ENABLED   TRUE
    CAMERA_PERMISSION_TEXT      "This app requires access to the Camera to show the picture behind the acoustic map"
    VST3_CATEGORIES             Spatial
    AAX_CATEGORY                SoundField
    DISABLE_AAX_MULTI_MONO      TRUE
)

# Generates "JuceHeader.h", and adds its path to the include paths of the target
juce_generate_juce_header(${PROJECT_NAME})

# Add plugin source files
target_sources(${PROJECT_NAME}
PRIVATE
    ${CMAKE_CURRENT_SOURCE_DIR}/src/PluginEditor.h
    ${CMAKE_CURRENT_SOURCE_DIR}/src/PluginProcessor.h
    ${CMAKE_CURRENT_SOURCE_DIR}/src/PluginEditor.cpp
    ${CMAKE_CURRENT_SOURCE_DIR}/src/PluginProcessor.cpp
    ${CMAKE_CURRENT_SOURCE_DIR}/src/overlay.h
    ${CMAKE_CURRENT_SOURCE_DIR}/src/overlay.cpp
    ${CMAKE_CURRENT_SOURCE_DIR}/src/log2dSlider.h
    ${CMAKE_CURRENT_SOURCE_DIR}/src/log2dSlider.cpp
)

# Add any extra JUCE-specific pre-processor definitions (same as PowerMap)
target_compile_definitions(${PROJECT_NAME}
PUBLIC
    JUCE_USE_CAMERA=1
    JUCE_WEB_BROWSER=0
    JUCE_USE_CURL=0
    JUCE_VST3_CAN_REPLACE_VST2=0
    JucePlugin_AAXDisableDefaultSettingsChunks=1
)

# Link with our core, and the required juce modules
target_link_libraries(${PROJECT_NAME}
PRIVATE
    esv_core
    esv_stream
    GUI_fonts
    juce::juce_recommended_config_flags
    juce::juce_recommended_lto_flags
    juce::juce_audio_plugin_client
    juce::juce_audio_utils
    juce::juce_video
)

# The JUCE OpenGL module seems to have some issues on Linux...
if(UNIX AND NOT APPLE)
    message(STATUS "    (juce_opengl module disabled)")
    target_compile_definitions(${PROJECT_NAME}
    PUBLIC
        PLUGIN_EDITOR_DISABLE_OPENGL=1
    )
else()
    target_link_libraries(${PROJECT_NAME}
    PRIVATE
        juce::juce_opengl
    )
endif()
