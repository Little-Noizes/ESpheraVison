/*
 * ESpheraVision offline test: the map stream (roadmap Phase 6a, Step 2).
 *
 * Checks audio_plugins/_ESpheraVision_/stream/esv_stream.c with no plug-in host:
 *   1. the packet layout, byte for byte, against a fixed example that the Quest
 *      helper's own tests also use (quest/helper/test_helper.py, GOLDEN_PACKET);
 *   2. a full-size map (200 x 100) fits in one packet;
 *   3. a map sent over the loopback network arrives unchanged;
 *   4. sending with nothing listening does no harm, and the stream still works after;
 *   5. a stream that is switched off sends nothing.
 *
 * Written for E-LAB, 26 Dec 2026. GPL v3 or later.
 */
#ifndef _CRT_SECURE_NO_WARNINGS
# define _CRT_SECURE_NO_WARNINGS
#endif

#include "esv_stream.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifdef _WIN32
# include <winsock2.h>
# include <ws2tcpip.h>
  typedef SOCKET test_socket;
# define TEST_BAD_SOCKET INVALID_SOCKET
# define test_close closesocket
  typedef int test_socklen;
#else
# include <unistd.h>
# include <sys/types.h>
# include <sys/socket.h>
# include <sys/select.h>
# include <netinet/in.h>
# include <arpa/inet.h>
  typedef int test_socket;
# define TEST_BAD_SOCKET (-1)
# define test_close close
  typedef socklen_t test_socklen;
#endif

static int nChecks = 0, nBad = 0;

static void check(int cond, const char* label)
{
    nChecks++;
    if (!cond) nBad++;
    printf("  %s  %s\n", cond ? "PASS" : "FAIL", label);
}

/* The fixed example. Keep it in step with GOLDEN_PACKET in quest/helper/test_helper.py
 * and quest/tests/stream.test.mjs. */
static const unsigned char GOLDEN[56] = {
    0x45, 0x53, 0x56, 0x4d,  0x01, 0x00,  0x30, 0x00,      /* "ESVM", version 1, header 48 */
    0x07, 0x00, 0x00, 0x00,                                /* frame 7 */
    0x04, 0x00,  0x02, 0x00,                               /* 4 wide, 2 high */
    0x00, 0x00, 0xb4, 0x43,                                /* 360.0 */
    0x00, 0x00, 0x34, 0x43,                                /* 180.0 */
    0x01,  0x01,  0x34, 0x12,                              /* encoding 1, map mode 1, source 0x1234 */
    0x08, 0x00, 0x00, 0x00,                                /* 8 bytes of map */
    0x00, 0x00, 0x00, 0x3f,                                /* scale: byte 0 stands for 0.5 */
    0x00, 0x00, 0x00, 0x40,                                /* scale: byte 255 stands for 2.0 */
    0x01, 0x00, 0x00, 0x00,                                /* flags: the scale is given */
    0x00, 0x00, 0x00, 0x00,                                /* spare */
    0x00, 0x40, 0x80, 0xff, 0x00, 0xff, 0x00, 0xff
};

/* A receiving socket on 127.0.0.1 with a port chosen by the system. */
static test_socket open_receiver(int* port)
{
    struct sockaddr_in a;
    test_socklen len = (test_socklen)sizeof(a);
    test_socket r = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
    if (r == TEST_BAD_SOCKET) return r;
    memset(&a, 0, sizeof(a));
    a.sin_family = AF_INET;
    a.sin_addr.s_addr = htonl(0x7f000001u);
    a.sin_port = 0;
    if (bind(r, (struct sockaddr*)&a, sizeof(a)) != 0) { test_close(r); return TEST_BAD_SOCKET; }
    if (getsockname(r, (struct sockaddr*)&a, &len) != 0) { test_close(r); return TEST_BAD_SOCKET; }
    *port = (int)ntohs(a.sin_port);
    return r;
}

/* Waits up to two seconds for one datagram. Returns its size, or -1. */
static int receive_one(test_socket r, unsigned char* buf, int bufBytes)
{
    fd_set set;
    struct timeval tv;
    FD_ZERO(&set);
    FD_SET(r, &set);
    tv.tv_sec = 2;
    tv.tv_usec = 0;
    if (select((int)r + 1, &set, NULL, NULL, &tv) <= 0)
        return -1;
    return (int)recv(r, (char*)buf, bufBytes, 0);
}

int main(void)
{
    static float map[200 * 100];
    static unsigned char packet[ESV_STREAM_HEADER_BYTES + ESV_STREAM_MAX_CELLS];
    static unsigned char expected[ESV_STREAM_HEADER_BYTES + ESV_STREAM_MAX_CELLS];
    static unsigned char got[ESV_STREAM_HEADER_BYTES + ESV_STREAM_MAX_CELLS + 16];
    size_t n;
    int i;

#ifdef _WIN32
    WSADATA wsa;
    if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) { printf("WSAStartup failed\n"); return 2; }
#endif

    printf("Packet layout\n");
    {
        float example[8];   /* not "small": the Windows headers define that word */
        example[0] = 0.0f; example[1] = 0.25f; example[2] = 0.5f; example[3] = 1.0f;
        example[4] = -1.0f; example[5] = 2.0f; example[6] = (float)NAN; example[7] = 0.999f;
        float exampleScale[2];
        float bad[2];
        exampleScale[0] = 0.5f; exampleScale[1] = 2.0f;
        n = esv_stream_build_packet(packet, sizeof(packet), example, 4, 2, 360.0f, 180.0f, 1, 7u, 0x1234u, exampleScale);
        check(n == sizeof(GOLDEN), "example packet is 56 bytes (48-byte header, 8 map bytes)");
        check(n == sizeof(GOLDEN) && memcmp(packet, GOLDEN, sizeof(GOLDEN)) == 0,
              "example packet matches the fixed bytes (values clamp to 0..1, not-a-number goes to 0)");
        if (n == sizeof(GOLDEN) && memcmp(packet, GOLDEN, sizeof(GOLDEN)) != 0) {
            printf("    got: ");
            for (i = 0; i < (int)sizeof(GOLDEN); i++) printf("%02x", packet[i]);
            printf("\n");
        }
        /* no scale known: same packet, scale fields zero and the flag clear */
        n = esv_stream_build_packet(packet, sizeof(packet), example, 4, 2, 360.0f, 180.0f, 1, 7u, 0x1234u, NULL);
        {
            int zero = 1;
            for (i = 32; i < 48; i++) if (packet[i] != 0) zero = 0;
            check(n == sizeof(GOLDEN) && zero && memcmp(packet, GOLDEN, 32) == 0 && memcmp(packet + 48, GOLDEN + 48, 8) == 0,
                  "with no scale known, the flag is clear and the rest of the packet is the same");
        }
        bad[0] = (float)NAN; bad[1] = 2.0f;
        n = esv_stream_build_packet(packet, sizeof(packet), example, 4, 2, 360.0f, 180.0f, 1, 7u, 0x1234u, bad);
        check(n == sizeof(GOLDEN) && packet[40] == 0, "a scale that is not a number is sent as not given");
        bad[0] = 3.0f; bad[1] = 2.0f;
        n = esv_stream_build_packet(packet, sizeof(packet), example, 4, 2, 360.0f, 180.0f, 1, 7u, 0x1234u, bad);
        check(n == sizeof(GOLDEN) && packet[40] == 0, "a scale that is upside down is sent as not given");
        bad[0] = 0.0f; bad[1] = (float)INFINITY;
        n = esv_stream_build_packet(packet, sizeof(packet), example, 4, 2, 360.0f, 180.0f, 1, 7u, 0x1234u, bad);
        check(n == sizeof(GOLDEN) && packet[40] == 0, "an infinite scale is sent as not given");
    }

    for (i = 0; i < 200 * 100; i++)
        map[i] = (float)(i % 256) / 255.0f;
    n = esv_stream_build_packet(packet, sizeof(packet), map, 200, 100, 360.0f, 180.0f, 2, 1u, 9u, NULL);
    check(n == 48 + 20000, "full display map (200 x 100) gives a 20,048-byte packet");
    check(packet[48] == 0 && packet[48 + 255] == 255 && packet[48 + 256] == 0 && packet[48 + 19999] == (19999 % 256),
          "map bytes are in the same order as the plug-in's map");
    check(esv_stream_build_packet(packet, 100, map, 200, 100, 360.0f, 180.0f, 2, 1u, 9u, NULL) == 0,
          "a buffer that is too small is refused");
    check(esv_stream_build_packet(packet, sizeof(packet), map, 400, 200, 360.0f, 180.0f, 2, 1u, 9u, NULL) == 0,
          "a map too large for one datagram is refused");
    check(esv_stream_build_packet(packet, sizeof(packet), map, 0, 100, 360.0f, 180.0f, 2, 1u, 9u, NULL) == 0,
          "a map with no columns is refused");

    printf("Loopback\n");
    {
        int port = 0, got_n, sent;
        float loopScale[2] = { 1.5e-4f, 3.25e-2f };
        test_socket r = open_receiver(&port);
        esv_stream* s;
        check(r != TEST_BAD_SOCKET && port > 0, "receiver opened on 127.0.0.1");
        s = esv_stream_create(port);
        check(s != NULL && esv_stream_port(s) == port, "stream opened to that port");
        sent = esv_stream_send_map(s, map, 200, 100, 360.0f, 180.0f, 2, loopScale);
        check(sent == 48 + 20000, "one map handed to the system in one datagram");
        got_n = receive_one(r, got, (int)sizeof(got));
        check(got_n == 48 + 20000, "the datagram arrives whole");
        /* same content as the builder gives, apart from the source id, which is random */
        n = esv_stream_build_packet(expected, sizeof(expected), map, 200, 100, 360.0f, 180.0f, 2, 1u,
                                    (unsigned int)got[26] | ((unsigned int)got[27] << 8), loopScale);
        check(got_n == (int)n && memcmp(got, expected, n) == 0, "it arrives unchanged, scale included");
        check(got[26] != 0 || got[27] != 0, "the source id is not zero");

        sent = esv_stream_send_map(s, map, 200, 100, 360.0f, 180.0f, 2, NULL);
        got_n = receive_one(r, got, (int)sizeof(got));
        check(sent > 0 && got_n == 48 + 20000 && got[8] == 2 && esv_stream_frames_sent(s) == 2,
              "the frame counter goes up by one per map");

        /* nothing listening: close the receiver and keep sending */
        test_close(r);
        for (i = 0; i < 50; i++)
            esv_stream_send_map(s, map, 200, 100, 360.0f, 180.0f, 2, NULL);
        check(1, "50 maps sent with nothing listening, no crash");
        esv_stream_destroy(s);

        /* a new receiver and a new stream still work after that */
        r = open_receiver(&port);
        s = esv_stream_create(port);
        sent = -1; got_n = -1;
        for (i = 0; i < 3 && got_n < 0; i++) {       /* a failed send reopens the socket, so allow a retry */
            sent = esv_stream_send_map(s, map, 200, 100, 360.0f, 180.0f, 2, NULL);
            if (sent > 0) got_n = receive_one(r, got, (int)sizeof(got));
        }
        check(got_n == 48 + 20000, "a fresh stream delivers again afterwards");
        esv_stream_destroy(s);
        if (r != TEST_BAD_SOCKET) test_close(r);
    }

    printf("Switched off\n");
    {
        esv_stream* s;
#ifdef _WIN32
        _putenv("ESV_STREAM_PORT=0");
#else
        setenv("ESV_STREAM_PORT", "0", 1);
#endif
        s = esv_stream_create(0);
        check(s != NULL && esv_stream_port(s) == 0, "ESV_STREAM_PORT=0 switches the stream off");
        check(esv_stream_send_map(s, map, 200, 100, 360.0f, 180.0f, 2, NULL) == 0 && esv_stream_frames_sent(s) == 0,
              "a stream that is off sends nothing");
        esv_stream_destroy(s);
#ifdef _WIN32
        _putenv("ESV_STREAM_PORT=");
#else
        unsetenv("ESV_STREAM_PORT");
#endif
        s = esv_stream_create(0);
        check(s != NULL && esv_stream_port(s) == ESV_STREAM_DEFAULT_PORT, "the default port is 28500");
        esv_stream_destroy(s);
        esv_stream_destroy(NULL);
        check(1, "closing a stream that was never opened is safe");
    }

#ifdef _WIN32
    WSACleanup();
#endif
    printf("\n%d of %d checks passed\n", nChecks - nBad, nChecks);
    return nBad ? 1 : 0;
}
