#!/usr/bin/env python3
"""
Tests for the Quest helper (esv_quest_helper.py). No plug-in, no headset, no browser.

Run:   python3 quest/helper/test_helper.py        (needs: pip install cryptography)

They start the helper on this computer only, on ports chosen by the system, send it
maps the way the plug-in does, and read them back the way the page does.
"""
import base64
import http.client
import json
import math
import os
import socket
import ssl
import struct
import sys
import tempfile
import threading
import time
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import esv_quest_helper as H  # noqa: E402

# The fixed example packet. Keep it in step with GOLDEN in tests/test_stream.c (the plug-in's
# own builder is checked against the same bytes) and with quest/tests/stream.test.mjs.
GOLDEN_PACKET = bytes.fromhex(
    "4553564d" "0100" "3000" "07000000" "0400" "0200" "0000b443" "00003443" "01" "01" "3412" "08000000"
    "0000003f" "00000040" "01000000" "00000000"
    "004080ff00ff00ff")
# The same example as plug-in 0.2.0 sent it: 32-byte header, no scale. Must still be accepted.
GOLDEN_PACKET_020 = bytes.fromhex(
    "4553564d" "0100" "2000" "07000000" "0400" "0200" "0000b443" "00003443" "01" "01" "3412" "08000000"
    "004080ff00ff00ff")


def recv_ws(sock, buf, want, timeout=5.0):
    """Reads WebSocket frames until one with opcode `want` arrives. Returns its payload."""
    sock.settimeout(0.25)
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        frame = H.ws_take_frame(buf)
        if frame is not None:
            if frame[0] == want:
                return frame[1]
            continue
        try:
            data = sock.recv(65536)
        except (socket.timeout, TimeoutError):
            continue
        if not data:
            return None
        buf += data
    return None


def read_bytes(path):
    with open(path, "rb") as f:
        return f.read()


def masked_text(text):
    """A text frame as a browser sends it (masked)."""
    payload = text.encode("utf-8")
    mask = os.urandom(4)
    body = bytes(b ^ mask[i & 3] for i, b in enumerate(payload))
    assert len(payload) < 126
    return bytes([0x81, 0x80 | len(payload)]) + mask + body


class PacketTests(unittest.TestCase):
    def test_builder_matches_the_fixed_example(self):
        values = [0.0, 0.25, 0.5, 1.0, -1.0, 2.0, float("nan"), 0.999]
        self.assertEqual(H.build_plugin_packet(values, 4, 2, 360.0, 180.0, mode=1, frame=7, source=0x1234, scale=(0.5, 2.0)),
                         GOLDEN_PACKET)
        self.assertEqual(H.build_plugin_packet(values, 4, 2, 360.0, 180.0, mode=1, frame=7, source=0x1234, old_header=True),
                         GOLDEN_PACKET_020)

    def test_parser_reads_the_fixed_example(self):
        info = H.parse_plugin_packet(GOLDEN_PACKET)
        self.assertEqual((info["frame"], info["width"], info["height"], info["mode"], info["source"]), (7, 4, 2, 1, 0x1234))
        self.assertEqual((info["hfov"], info["vfov"], info["header"]), (360.0, 180.0, 48))
        self.assertEqual(info["scale"], (0.5, 2.0))

    def test_parser_still_reads_a_map_from_plugin_0_2_0(self):
        info = H.parse_plugin_packet(GOLDEN_PACKET_020)
        self.assertEqual((info["frame"], info["width"], info["height"], info["mode"], info["source"]), (7, 4, 2, 1, 0x1234))
        self.assertEqual(info["header"], 32)
        self.assertIsNone(info["scale"])

    def test_scale_not_given_or_not_usable_reads_as_none(self):
        g = GOLDEN_PACKET
        cases = {
            "flag clear": g[:40] + struct.pack("<I", 0) + g[44:],
            "not a number": g[:32] + struct.pack("<f", float("nan")) + g[36:],
            "infinite": g[:36] + struct.pack("<f", float("inf")) + g[40:],
            "upside down": g[:32] + struct.pack("<ff", 3.0, 2.0) + g[40:],
        }
        for name, data in cases.items():
            info = H.parse_plugin_packet(data)
            self.assertIsNotNone(info, name)
            self.assertIsNone(info["scale"], name)
        values = [0.0, 0.25, 0.5, 1.0, -1.0, 2.0, float("nan"), 0.999]
        built = H.build_plugin_packet(values, 4, 2, 360.0, 180.0, mode=1, frame=7, source=0x1234)
        self.assertEqual(built[:32], g[:32])
        self.assertEqual(built[32:48], bytes(16))
        self.assertEqual(built[48:], g[48:])

    def test_demo_map_carries_levels(self):
        demo = H.DemoMap(seed=3)
        quiet = H.parse_plugin_packet(demo.packet(0.0, (20.0, 10.0), source_db=None))
        loud = H.parse_plugin_packet(demo.packet(0.0, (20.0, 10.0), source_db=20.0))
        self.assertIsNotNone(quiet["scale"])
        self.assertIsNotNone(loud["scale"])
        # 20 dB over the background in the source's direction: the top of the scale is about 100 times the background
        ratio = loud["scale"][1] / H.DemoMap.BACKGROUND
        self.assertTrue(80.0 < ratio < 125.0, ratio)
        self.assertTrue(quiet["scale"][1] / H.DemoMap.BACKGROUND < 1.5)
        old = H.parse_plugin_packet(demo.packet(0.0, old_header=True))
        self.assertIsNone(old["scale"])
        self.assertEqual(old["header"], 32)

    def test_parser_refuses_bad_packets(self):
        g = GOLDEN_PACKET
        bad = {
            "empty": b"",
            "short": g[:20],
            "wrong name": b"XXXX" + g[4:],
            "wrong version": g[:4] + struct.pack("<H", 2) + g[6:],
            "one byte missing": g[:-1],
            "one byte extra": g + b"\x00",
            "size does not match": g[:28] + struct.pack("<I", 9) + g[32:],
            "no columns": g[:12] + struct.pack("<H", 0) + g[14:],
            "unknown encoding": g[:24] + b"\x02" + g[25:],
            "field of view not a number": g[:16] + struct.pack("<f", float("nan")) + g[20:],
        }
        for name, data in bad.items():
            self.assertIsNone(H.parse_plugin_packet(data), name)

    def test_page_message_layout(self):
        msg = H.wrap_for_page(GOLDEN_PACKET, 1234567.5, 42)
        self.assertEqual(msg[:4], b"ESVH")
        version, size, t, count, spare = struct.unpack_from("<HHdII", msg, 4)
        self.assertEqual((version, size, t, count, spare), (1, 24, 1234567.5, 42, 0))
        self.assertEqual(msg[24:], GOLDEN_PACKET)

    def test_websocket_frames_round_trip(self):
        for n in (0, 1, 125, 126, 65535, 65536, 20056):
            payload = bytes((i * 31) % 256 for i in range(n))
            buf = bytearray(H.ws_frame(0x2, payload))
            self.assertEqual(H.ws_take_frame(buf), (0x2, payload))
            self.assertEqual(len(buf), 0)
        buf = bytearray(masked_text('{"type":"ping","t0":1}'))
        self.assertEqual(H.ws_take_frame(buf), (0x1, b'{"type":"ping","t0":1}'))
        part = bytearray(H.ws_frame(0x2, b"x" * 300)[:100])
        self.assertIsNone(H.ws_take_frame(part))            # an incomplete frame is left alone
        self.assertEqual(len(part), 100)

    def test_websocket_accept_value(self):
        # the worked example in RFC 6455, section 1.3
        self.assertEqual(H.ws_accept("dGhlIHNhbXBsZSBub25jZQ=="), "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=")

    def test_demo_map_peaks_where_it_says(self):
        demo = H.DemoMap()
        for az, el in ((0.0, 0.0), (20.0, 10.0), (-30.6, -5.4)):
            packet = demo.packet(0.0, (az, el))
            self.assertIsNotNone(H.parse_plugin_packet(packet))
            cells = packet[48:]
            i = max(range(len(cells)), key=cells.__getitem__)
            row, col = divmod(i, 200)
            self.assertLessEqual(abs((-180.0 + col * 1.8) - az), 1.8, (az, el))
            self.assertLessEqual(abs((-90.0 + row * 1.8) - el), 1.8, (az, el))
            self.assertEqual(cells[i], 255)
        az, el = H.DemoMap.direction_at(4.0)
        self.assertAlmostEqual(az, 25.0, places=6)
        self.assertEqual(el, 5.0)


class HelperTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.h = H.Helper(udp_port=0, https_port=0, http_port=0, bind="127.0.0.1",
                         cert_dir=cls.tmp.name, quiet=True).start()
        cls.ctx = H.client_context(cls.h.cert_path)
        cls.host = f"127.0.0.1:{cls.h.https_port}"

    @classmethod
    def tearDownClass(cls):
        cls.h.stop()
        cls.tmp.cleanup()

    def get(self, path):
        c = http.client.HTTPSConnection("127.0.0.1", self.h.https_port, context=self.ctx, timeout=5)
        try:
            c.request("GET", path)
            r = c.getresponse()
            return r.status, r.getheader("Content-Type"), r.read()
        finally:
            c.close()

    def open_ws(self, origin=None):
        raw = socket.create_connection(("127.0.0.1", self.h.https_port), timeout=5)
        s = self.ctx.wrap_socket(raw, server_hostname="127.0.0.1")
        key = base64.b64encode(os.urandom(16)).decode()
        origin = origin if origin is not None else "https://" + self.host
        s.sendall((f"GET /ws HTTP/1.1\r\nHost: {self.host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                   f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\nOrigin: {origin}\r\n\r\n").encode())
        head = b""
        while b"\r\n\r\n" not in head:
            chunk = s.recv(1)
            if not chunk:
                break
            head += chunk
        return s, head, key

    def send_map(self, packet):
        u = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            u.sendto(packet, ("127.0.0.1", self.h.udp_port))
        finally:
            u.close()

    def test_page_files_are_served(self):
        status, ctype, body = self.get("/")
        self.assertEqual(status, 200)
        self.assertIn("text/html", ctype)
        self.assertIn(b"ESpheraVision", body)
        self.assertIn(b'<meta name="esv-helper" content="' + H.VERSION.encode() + b'">', body)   # the page looks for this
        for path, kind in (("/app.js", "javascript"), ("/geometry.js", "javascript"), ("/stream.js", "javascript"), ("/room.js", "javascript"),
                           ("/vendor/three/three.module.min.js", "javascript")):
            status, ctype, body = self.get(path)
            self.assertEqual(status, 200, path)
            self.assertIn(kind, ctype, path)
            self.assertGreater(len(body), 100, path)

    def test_self_test_passes_and_says_so(self):
        # The packed program is checked on the build machine by its exit code, so the code must be 0
        # when every check passes. (0.4.0 added a check and at first still expected four: GitHub run 51961213948.)
        import contextlib, io
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = H.selftest()
        self.assertEqual(code, 0, out.getvalue())
        self.assertIn(f"{H.SELFTEST_CHECKS} of {H.SELFTEST_CHECKS} checks passed", out.getvalue())
        self.assertNotIn("FAIL", out.getvalue())

    def test_other_files_are_not_served(self):
        for path in ("/helper/esv_quest_helper.py", "/tests/run_browser_tests.py", "/node_modules/iwer/package.json",
                     "/../helper/esv_quest_helper.py", "/%2e%2e/README.md", "/README.md", "/.gitignore",
                     "/vendor/three/LICENSE", "/nothing.html", "/app.js/"):
            status, _, body = self.get(path)
            self.assertEqual(status, 404, path)
            self.assertNotIn(b"import ", body, path)

    def test_status_address(self):
        status, ctype, body = self.get("/status.json")
        st = json.loads(body)
        self.assertEqual(status, 200)
        self.assertTrue(st["esvHelper"])
        self.assertEqual(st["helper"], H.VERSION)

    def test_plain_http_forwards_to_https(self):
        c = http.client.HTTPConnection("127.0.0.1", self.h.http_port, timeout=5)
        try:
            c.request("GET", "/anything")
            r = c.getresponse()
            r.read()
            self.assertEqual(r.status, 302)
            self.assertEqual(r.getheader("Location"), f"https://127.0.0.1:{self.h.https_port}/")
        finally:
            c.close()
        # a strange Host line must not end up in the reply
        s = socket.create_connection(("127.0.0.1", self.h.http_port), timeout=5)
        try:
            s.sendall(b"GET / HTTP/1.1\r\nHost: evil.example/x y\r\nConnection: close\r\n\r\n")
            data = b""
            while True:
                chunk = s.recv(4096)
                if not chunk:
                    break
                data += chunk
        finally:
            s.close()
        self.assertIn(b" 302 ", data)
        self.assertNotIn(b"evil.example", data)

    def test_map_reaches_the_page_unchanged(self):
        s, head, key = self.open_ws()
        try:
            self.assertIn(b" 101 ", head)
            self.assertIn(H.ws_accept(key).encode(), head)
            buf = bytearray()
            values = bytes((i * 13) % 256 for i in range(200 * 100))
            packet = H.build_plugin_packet(values, 200, 100, frame=3, source=0x0101)
            before = H.now_ms()
            got = None
            for _ in range(20):
                self.send_map(packet)
                got = recv_ws(s, buf, 0x2, timeout=0.5)
                if got is not None:
                    break
            self.assertIsNotNone(got, "no map arrived")
            self.assertEqual(got[:4], b"ESVH")
            version, size, t, count, _ = struct.unpack_from("<HHdII", got, 4)
            self.assertEqual((version, size), (1, 24))
            self.assertGreaterEqual(t, before - 1.0)
            self.assertLessEqual(t, H.now_ms() + 1.0)
            self.assertGreaterEqual(count, 1)
            self.assertEqual(got[24:], packet)
        finally:
            s.close()

    def test_bad_datagrams_are_ignored(self):
        s, head, _ = self.open_ws()
        try:
            buf = bytearray()
            bad_before = self.h.bad_packets
            self.send_map(b"hello")
            self.send_map(GOLDEN_PACKET[:-1])
            good = H.build_plugin_packet(bytes(8), 4, 2, frame=99, source=0x0202)
            got = None
            for _ in range(20):
                self.send_map(good)
                got = recv_ws(s, buf, 0x2, timeout=0.5)
                if got is not None:
                    break
            self.assertIsNotNone(got)
            self.assertEqual(got[24:], good)
            self.assertGreaterEqual(self.h.bad_packets, bad_before + 2)
        finally:
            s.close()

    def test_status_and_clock_messages(self):
        s, head, _ = self.open_ws()
        try:
            buf = bytearray()
            text = recv_ws(s, buf, 0x1, timeout=3.0)
            self.assertIsNotNone(text, "no status message")
            st = json.loads(text)
            self.assertEqual(st["type"], "status")
            self.assertGreaterEqual(st["pages"], 1)
            t0 = 123456.25
            s.sendall(masked_text(json.dumps({"type": "ping", "t0": t0})))
            pong = None
            end = time.monotonic() + 3.0
            while time.monotonic() < end and pong is None:
                text = recv_ws(s, buf, 0x1, timeout=1.0)
                if text and json.loads(text).get("type") == "pong":
                    pong = json.loads(text)
            self.assertIsNotNone(pong, "no reply to the clock message")
            self.assertEqual(pong["t0"], t0)
            self.assertLess(abs(pong["ts"] - H.now_ms()), 2000.0)
        finally:
            s.close()

    def test_another_website_cannot_read_the_stream(self):
        s, head, _ = self.open_ws(origin="https://example.com")
        try:
            self.assertIn(b" 403 ", head)
        finally:
            s.close()
        status, _, _ = self.get("/ws")                      # an ordinary page request to the stream address
        self.assertEqual(status, 400)

    def test_certificate_is_reused_until_the_address_changes(self):
        with tempfile.TemporaryDirectory() as d:
            c1, k1, made1 = H.ensure_certificate(d, ["192.168.1.20"])
            first = read_bytes(c1)
            c2, k2, made2 = H.ensure_certificate(d, ["192.168.1.20"])
            self.assertTrue(made1)
            self.assertFalse(made2)
            self.assertEqual(read_bytes(c2), first)
            c3, k3, made3 = H.ensure_certificate(d, ["10.0.0.7"])
            self.assertTrue(made3)
            self.assertNotEqual(read_bytes(c3), first)
            from cryptography import x509
            cert = x509.load_pem_x509_certificate(read_bytes(c3))
            san = cert.extensions.get_extension_for_class(x509.SubjectAlternativeName).value
            self.assertEqual({str(a) for a in san.get_values_for_type(x509.IPAddress)}, {"127.0.0.1", "10.0.0.7"})
            self.assertNotIn(b"PRIVATE KEY", read_bytes(c3))


class DemoModeTests(unittest.TestCase):
    def test_demo_sends_maps_with_no_plugin(self):
        with tempfile.TemporaryDirectory() as d:
            h = H.Helper(udp_port=0, https_port=0, http_port=None, bind="127.0.0.1", cert_dir=d,
                         demo=True, quiet=True).start()
            try:
                self.assertIsNone(h.http_port)
                ctx = H.client_context(h.cert_path)
                raw = socket.create_connection(("127.0.0.1", h.https_port), timeout=5)
                s = ctx.wrap_socket(raw, server_hostname="127.0.0.1")
                key = base64.b64encode(os.urandom(16)).decode()
                s.sendall((f"GET /ws HTTP/1.1\r\nHost: 127.0.0.1:{h.https_port}\r\nUpgrade: websocket\r\n"
                           f"Connection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n").encode())
                head = b""
                while b"\r\n\r\n" not in head:
                    head += s.recv(1)
                buf = bytearray()
                frames = []
                t0 = time.monotonic()
                while len(frames) < 4 and time.monotonic() - t0 < 6.0:
                    got = recv_ws(s, buf, 0x2, timeout=2.0)
                    if got is not None:
                        frames.append(got)
                s.close()
                self.assertEqual(len(frames), 4, "the demo did not send four maps in six seconds")
                for f in frames:
                    info = H.parse_plugin_packet(f[24:])
                    self.assertEqual((info["width"], info["height"], info["source"]), (200, 100, 0xDE30))
                    cells = f[24 + 48:]
                    i = max(range(len(cells)), key=cells.__getitem__)
                    row, col = divmod(i, 200)
                    self.assertLessEqual(abs(-180.0 + col * 1.8), 27.0)          # the sweep is +/-25 deg
                    self.assertLessEqual(abs((-90.0 + row * 1.8) - 5.0), 1.8)
                self.assertTrue(h.hub.status()["demo"])
            finally:
                h.stop()


class HeldUpWindowTests(unittest.TestCase):
    """
    On Windows a click inside the helper's window starts "select" mode, and Windows then holds up
    whatever the program prints. Reported 26 Dec 2026: "No map arriving" in the headset while the
    plug-in was running. The map must keep flowing whatever the window does.
    """

    class StuckWindow:
        """Stands in for a window that takes nothing: write() waits until released."""
        def __init__(self):
            self.release = threading.Event()
            self.waiting = threading.Event()
        def write(self, text):
            self.waiting.set()
            self.release.wait()
            return len(text)
        def flush(self):
            self.release.wait()

    def setUp(self):
        H.log_flush()
        self.tmp = tempfile.TemporaryDirectory()
        self.real_stdout = sys.stdout
        self.window = self.StuckWindow()
        sys.stdout = self.window

    def tearDown(self):
        self.window.release.set()
        H.log_flush()
        sys.stdout = self.real_stdout
        self.tmp.cleanup()

    def test_log_never_waits_for_the_window(self):
        t0 = time.monotonic()
        for k in range(2000):                      # more lines than the queue holds
            H.log(f"line {k}")
        self.assertLess(time.monotonic() - t0, 1.0, "log() must return at once even when the window takes nothing")
        self.assertTrue(self.window.waiting.wait(2.0), "the printing thread should be the one that is waiting")

    def test_maps_keep_flowing_while_the_window_is_held_up(self):
        h = H.Helper(udp_port=0, https_port=0, http_port=0, bind="127.0.0.1", cert_dir=self.tmp.name, quiet=False).start()
        try:
            ctx = H.client_context(h.cert_path)
            raw = socket.create_connection(("127.0.0.1", h.https_port), timeout=5)
            s = ctx.wrap_socket(raw, server_hostname="127.0.0.1")
            key = base64.b64encode(os.urandom(16)).decode()
            host = f"127.0.0.1:{h.https_port}"
            s.sendall((f"GET /ws HTTP/1.1\r\nHost: {host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                       f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\nOrigin: https://{host}\r\n\r\n").encode())
            head = b""
            while b"\r\n\r\n" not in head:
                head += s.recv(1)
            self.assertIn(b" 101 ", head)
            buf = bytearray()
            u = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            got = 0
            try:
                for k in range(8):                 # the helper has things to say after the first map: with the
                    values = [((i + k) % 256) / 255.0 for i in range(200 * 100)]   # window stuck it must not wait
                    packet = H.build_plugin_packet(values, 200, 100, frame=k + 1, source=0x77, scale=(1e-4, 2e-3))
                    u.sendto(packet, ("127.0.0.1", h.udp_port))
                    payload = recv_ws(s, buf, 0x2, timeout=3.0)
                    if payload is not None and payload[24:] == packet:
                        got += 1
                    time.sleep(0.05)
            finally:
                u.close()
                s.close()
            self.assertTrue(self.window.waiting.is_set(), "the window really was held up during the test")
            self.assertEqual(got, 8, "every map must reach the page although the window takes no text")
        finally:
            h.stop()


if __name__ == "__main__":
    unittest.main(verbosity=2)
