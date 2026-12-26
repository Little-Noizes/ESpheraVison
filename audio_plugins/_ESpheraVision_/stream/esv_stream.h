/*
 * ESpheraVision map stream (roadmap Phase 6a, Step 2; scale added in Phase 2a).
 *
 * Sends the finished display map to a program on the same computer, one UDP
 * datagram per map, so that the Quest helper (quest/helper) can pass it on to
 * the headset. Written for E-LAB, 26 Dec 2026. GPL v3 or later.
 *
 * Design rules
 *   - Local only. Packets go to 127.0.0.1. Nothing leaves the computer from here.
 *   - Never blocks and never fails loudly. If nothing is listening, the packets
 *     are dropped by the operating system and the plug-in carries on.
 *   - Not called from the audio thread. The plug-in window's timer calls it.
 *   - Leaves the host's process as it found it, with one exception on Windows: networking is
 *     started once (WSAStartup) and never shut down from here.
 *   - No JUCE and no SAF, so the offline tests can build it on Linux and Windows.
 *
 * Packet, version 1. All numbers little-endian. 48-byte header, then the map.
 * (Plug-in 0.2.0 sent a 32-byte header: the same fields up to offset 32, no scale.
 * A reader must use the header size field to find the payload, and must treat a
 * header shorter than 48 bytes as "no scale given".)
 *
 *   offset size type     field
 *        0    4 char[4]  "ESVM"
 *        4    2 uint16   version (1)
 *        6    2 uint16   header size in bytes (48)
 *        8    4 uint32   frame counter, starts at 1, per stream object
 *       12    2 uint16   width  (map columns)
 *       14    2 uint16   height (map rows)
 *       16    4 float32  horizontal field of view, degrees (360 for the full sphere)
 *       20    4 float32  vertical field of view, degrees (180 for the full sphere)
 *       24    1 uint8    encoding (1 = one byte per cell, 0..255 for map values 0..1)
 *       25    1 uint8    map mode (the plug-in's own number for PWD, MVDR and so on, 0 = not given)
 *       26    2 uint16   source id (random per stream object, tells two plug-in instances apart)
 *       28    4 uint32   payload size in bytes (width x height)
 *       32    4 float32  scale: the map value that byte 0 stands for
 *       36    4 float32  scale: the map value that byte 255 stands for
 *       40    4 uint32   flags. Bit 0 = the scale is given. Other bits 0.
 *       44    4 uint32   spare, 0
 *       48    .          payload
 *
 * The scale (Phase 2a). The map in the payload is the plug-in's 0 to 1 picture: every map is
 * stretched so that its lowest value is 0 and its highest is 1. With the scale a reader can
 * undo that:  value = scaleMin + (byte / 255) * (scaleMax - scaleMin).
 * For PWD and MVDR the value is a power in the plug-in's own units (not calibrated), so two
 * values compare in decibels as 10*log10(a/b). See core/esv_map_scale.h.
 *
 * Payload layout (the same as the plug-in's display map):
 *   cell (row, col) is at index row * width + col
 *   col 0  is azimuth  -hfov/2, and azimuth rises with col  (positive = the mic's left)
 *   row 0  is elevation -vfov/2, and elevation rises with row (positive = up)
 *   so cell (row, col) is the direction
 *       azimuth   = -hfov/2 + col * hfov / width
 *       elevation = -vfov/2 + row * vfov / height
 */
#ifndef ESV_STREAM_H
#define ESV_STREAM_H

#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

#define ESV_STREAM_VERSION        1
#define ESV_STREAM_HEADER_BYTES   48
#define ESV_STREAM_HEADER_BYTES_V020  32   /* what plug-in 0.2.0 sent: no scale */
#define ESV_STREAM_FLAG_SCALE     1u
#define ESV_STREAM_DEFAULT_PORT   28500
#define ESV_STREAM_MAX_CELLS      60000   /* keeps one map inside one UDP datagram */
#define ESV_STREAM_ENCODING_U8    1

typedef struct esv_stream esv_stream;

/*
 * Fills buf with one packet. Returns the packet size in bytes, or 0 if the map
 * does not fit (bad size, or bufBytes too small). Values are clamped to 0..1,
 * and a value that is not a number is sent as 0.
 *
 * scale: NULL if not known, otherwise two numbers, the map values that 0 and 1 stand for.
 * A scale that is not finite, or upside down, is sent as "not given".
 */
size_t esv_stream_build_packet(unsigned char* buf, size_t bufBytes,
                               const float* map, int width, int height,
                               float hfovDeg, float vfovDeg,
                               int mapMode, unsigned int frameCounter, unsigned int sourceId,
                               const float* scale);

/*
 * Opens a stream to 127.0.0.1 on the given port.
 *   port > 0  : use that port
 *   port == 0 : use the environment variable ESV_STREAM_PORT if it is set, otherwise
 *               ESV_STREAM_DEFAULT_PORT. ESV_STREAM_PORT=0 switches the stream off.
 * Returns NULL only if memory runs out. A stream that is switched off, or whose
 * socket could not be opened, is still returned: sending on it does nothing.
 */
esv_stream* esv_stream_create(int port);

/* Closes the stream. Safe to call with NULL. */
void esv_stream_destroy(esv_stream* s);

/*
 * Sends one map. Returns the number of bytes handed to the operating system,
 * 0 if nothing was sent (stream off, map too large), or -1 if the send failed.
 * A failed send is retried with a fresh socket on the next call.
 */
int esv_stream_send_map(esv_stream* s, const float* map, int width, int height,
                        float hfovDeg, float vfovDeg, int mapMode, const float* scale);

/* The port in use, or 0 if the stream is switched off. */
int esv_stream_port(const esv_stream* s);

/* Maps sent since the stream was opened. */
unsigned int esv_stream_frames_sent(const esv_stream* s);

#ifdef __cplusplus
}
#endif

#endif /* ESV_STREAM_H */
