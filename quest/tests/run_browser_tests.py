#!/usr/bin/env python3
"""
Browser tests for the Quest see-through page, with no headset.

  1. Desktop preview (index.html?sim): the page loads, draws, and reports no errors.
  2. Emulated Quest 3 (Meta's IWER emulator): the real see-through code path is run:
     session start, controller registration, checks, hold-to-restart, then hands.
  3. Live map, desktop preview with a made-up hotspot: the hotspot is drawn at the right
     place on the wall, read back from the picture itself. Background limit: with the source
     off, or too quiet, nothing is drawn.
  4. Live map, emulated Quest 3 with a made-up hotspot: registration, the background step,
     hotspot, checks, and what holding a press does.
  5. Live map end to end: the helper program is started, maps are sent to it the way the
     plug-in sends them, and the page in the emulated headset must show them, background
     step included.
  6. The same with maps as plug-in 0.2.0 sent them (no levels): no background step, and the
     page says why.
  7. Whole room (roadmap Phase 6b), desktop preview with a made-up scan of a room: the hotspot
     is drawn on the side wall, the ceiling, the floor and the wall behind, read back from the
     picture. Without a scan: on the front wall and the floor, and on a dome for every other
     direction, the three joining up with no step.
  8. Whole room, emulated Quest 3 with a room scan given the way a headset gives it (walls,
     floor, ceiling and a table): the page uses the scan, leaves the table out, checks a
     loudspeaker standing clear of the walls, and copes when the scan changes.
  9. Whole room, emulated Quest 3 with no scan: the page offers to scan the room, and carries
     on without one when asked to or when the headset refuses.
 10. One wall and the noise test (roadmap section 16), desktop preview: a made-up source 1 dB
     over the background (6 dB under it) is found by the on / off / on test and drawn on the
     wall, read back from the picture. A louder source off the wall is not drawn, and the page
     says where it is.
 11. The two questions and the noise test, emulated Quest 3: left hand = one wall, right hand =
     360 room; then left hand = no test (the live map at once, always its loudest spot), right
     hand = the noise test; the three listens, each started by a press; the result; what
     holding a press does; on and off the wrong way round; a map mode that is not PWD. Also
     the two holds of 0.5.0 that gave "no test" (noise test, then background step), which had
     no test of their own until they failed on the headset on 28 Dec 2026.
 12. One wall and the noise test end to end through the helper, with a weak source, and a
     background that has moved since the test.

Sections 3 to 9 run the page as it was up to 0.4 (360 room, background step straight after the
three points) by putting view=room and limit=bg in the address.

These tests prove the page logic. They do not prove tracking accuracy or how the
see-through picture lines up: that is what the test on the real headset is for.

Set-up, once:
    cd quest && npm install            (fetches the emulator, a test-only dependency)
    pip install playwright cryptography   (plus a Chrome or Chromium on the machine)
Run:
    python3 quest/tests/run_browser_tests.py [--chrome /path/to/chrome] [--shots DIR]
"""
import argparse, functools, http.server, json, math, os, socket, sys, tempfile, threading, time

from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
QUEST = os.path.dirname(HERE)
sys.path.insert(0, os.path.join(QUEST, "helper"))
import esv_quest_helper as helper_program  # noqa: E402
IWER = os.path.join(QUEST, "node_modules", "iwer", "build", "iwer.min.js")


def serve(root):
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a, **k):
            pass
    handler = functools.partial(Quiet, directory=root)
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, f"http://127.0.0.1:{srv.server_address[1]}"


class Checker:
    def __init__(self):
        self.n = 0
        self.bad = 0

    def ok(self, cond, label, detail=""):
        self.n += 1
        if not cond:
            self.bad += 1
        print(f"  {'PASS' if cond else 'FAIL'}  {label}{('  ' + detail) if detail else ''}")


def near(a, b, tol):
    return a is not None and abs(a - b) <= tol


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--chrome", default=os.environ.get("CHROME", "/usr/bin/google-chrome"))
    ap.add_argument("--shots", default=os.path.join(HERE, "out"))
    args = ap.parse_args()
    os.makedirs(args.shots, exist_ok=True)
    if not os.path.exists(IWER):
        sys.exit("Emulator not found. Run 'npm install' in the quest folder first.")

    srv, base = serve(QUEST)
    chk = Checker()
    with sync_playwright() as p:
        browser = p.chromium.launch(
            executable_path=args.chrome, headless=True,
            args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"])

        # ---------------------------------------------------------- 1. desktop preview
        print("Desktop preview")
        page = browser.new_page(viewport={"width": 1280, "height": 800})
        errors = []
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(base + "/index.html?sim")
        page.wait_for_function("window.__esv && window.__esv.state === 'show'", timeout=15000)
        page.wait_for_timeout(600)
        s = page.evaluate("({d: __esv.reg.dist, skew: __esv.reg.skewDeg, n: __esv.spots.length,"
                          " c: __esv.checks.map(c => ({d: c.d, pass: c.pass, id: c.nearest.id}))})")
        chk.ok(near(s["d"], 1.5, 1e-6), "mic to wall 1.5 m", f"{s['d']:.4f}")
        chk.ok(near(s["skew"], 0, 1e-6), "square to the wall")
        chk.ok(s["n"] == 4, "four test spots")
        chk.ok(s["c"][0]["id"] == "l" and s["c"][0]["pass"] and near(s["c"][0]["d"], 0.0229, 0.002),
               "check 1: about 2.3 cm from 30 deg left, PASS", f"{s['c'][0]['d'] * 100:.1f} cm")
        chk.ok(s["c"][1]["id"] == "r" and not s["c"][1]["pass"] and near(s["c"][1]["d"], 0.064, 0.002),
               "check 2: about 6.4 cm from 30 deg right, OVER", f"{s['c'][1]['d'] * 100:.1f} cm")
        page.screenshot(path=os.path.join(args.shots, "preview.png"))
        chk.ok(not errors, "no page errors", "; ".join(errors)[:300])
        page.close()

        # ------------------------------------------------- 2. emulated Quest 3, controllers
        print("Emulated Quest 3, controllers")
        ctx = browser.new_context(viewport={"width": 1280, "height": 800})
        ctx.add_init_script(path=IWER)
        ctx.add_init_script("""
            window.xrDevice = new IWER.XRDevice(IWER.metaQuest3);
            window.xrDevice.installRuntime({ forceInstall: true });
            window.xrDevice.position.set(0.4, 1.6, 1.0);
        """)
        page = ctx.new_page()
        errors = []
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(base + "/index.html")
        page.wait_for_function("!document.getElementById('start').disabled", timeout=15000)
        chk.ok(True, "page sees a see-through capable browser")
        page.click("#start")
        page.wait_for_function("window.__esv.state === 'micTop'", timeout=15000)
        chk.ok(True, "see-through session started, waiting for the mic point")
        mode = page.evaluate("xrDevice.activeSession ? xrDevice.activeSession.environmentBlendMode : null")
        chk.ok(mode == "alpha-blend", "session is see-through (alpha-blend)", str(mode))

        def touch(pos, hand="right", hold_ms=120):
            page.evaluate(f"xrDevice.controllers.{hand}.position.set({pos[0]}, {pos[1]}, {pos[2]})")
            page.wait_for_timeout(450)                     # let the 0.3 s average fill
            page.evaluate(f"xrDevice.controllers.{hand}.updateButtonValue('trigger', 1)")
            page.wait_for_timeout(hold_ms)
            page.evaluate(f"xrDevice.controllers.{hand}.updateButtonValue('trigger', 0)")
            page.wait_for_timeout(200)

        page.wait_for_function("window.__esv.probeKind !== 'none'", timeout=8000)
        kind = page.evaluate("__esv.probeKind")
        chk.ok(kind == "right controller", "blue dot is on the right controller", kind)

        # ---- the instruction panel: straight ahead, just above the middle of the view, and it follows
        def head(yaw_deg=0.0, pitch_deg=0.0):
            y, p_ = math.radians(yaw_deg) / 2, math.radians(pitch_deg) / 2     # yaw then pitch
            page.evaluate(f"xrDevice.quaternion.set({math.cos(y) * math.sin(p_)}, {math.sin(y) * math.cos(p_)},"
                          f" {-math.sin(y) * math.sin(p_)}, {math.cos(y) * math.cos(p_)})")

        def panel_ok(label, wait_ms=1500):
            page.wait_for_timeout(wait_ms)
            v = page.evaluate("__esv.panel")
            chk.ok(abs(v["side"]) < 2 and abs(v["up"] - 16) < 2 and abs(v["dist"] - 0.7) < 0.03, label,
                   f"{v['side']:+.1f} deg to the side, {v['up']:.1f} deg above the middle, {v['dist']:.2f} m away")

        panel_ok("panel is straight ahead, 16 deg above the middle of the view, 0.7 m away", 600)
        head(70)
        panel_ok("head turned 70 deg left: the panel comes round in front again")
        head(70, -40)
        panel_ok("looking 40 deg down (at the mic): the panel comes down with the view")
        head(-150, 10)
        panel_ok("head turned right round: the panel follows")
        head(-150 + 6, 10)
        page.wait_for_timeout(700)
        v = page.evaluate("__esv.panel")
        chk.ok(4 < v["side"] < 8 and not v["following"], "a small head movement leaves the panel where it is (words do not swim)",
               f"{v['side']:+.1f} deg to the side")
        head(0, 0)
        page.evaluate("xrDevice.position.set(1.4, 1.6, 2.0)")
        panel_ok("walking a metre away: the panel comes along")
        page.evaluate("xrDevice.position.set(0.4, 1.6, 1.0)")
        page.wait_for_timeout(900)
        page.screenshot(path=os.path.join(args.shots, "emulator-step1.png"))
        txt = page.evaluate("__esv.panelText")
        chk.ok("Step 1 of 3" in txt and "RIGHT controller" in txt and "Keep it there" in txt and "LEFT controller" in txt,
               "step 1 says which hand does what, and to keep it there", txt[:120])

        # ---- a point taken on the move is refused; a still one is taken and says so
        page.evaluate("window.__wiggle = setInterval(() => xrDevice.controllers.right.position.set("
                      "0.2 + 0.2 * Math.random(), 1.3 + 0.2 * Math.random(), -0.4), 25)")
        page.wait_for_timeout(1300)
        chk.ok(not page.evaluate("__esv.probeReady"), "while the hand moves the dot is not green")
        page.evaluate("xrDevice.controllers.right.updateButtonValue('trigger', 1)")
        page.wait_for_timeout(120)
        page.evaluate("xrDevice.controllers.right.updateButtonValue('trigger', 0)")
        page.wait_for_timeout(150)
        page.evaluate("clearInterval(window.__wiggle)")
        chk.ok(page.evaluate("__esv.state") == "micTop" and "Not taken" in page.evaluate("__esv.message")
               and page.evaluate("__esv.flash") == "Not taken",
               "a press while the hand is moving is refused, and the panel says why", page.evaluate("__esv.message"))
        page.evaluate("xrDevice.controllers.right.position.set(0.0, 1.55, 0.0)")
        try:
            page.wait_for_function("__esv.probeReady", timeout=3000)
            green = True
        except Exception:
            green = False
        chk.ok(green, "held still, the dot turns green", f"frames {page.evaluate('__esv.frameMs'):.0f} ms apart")
        page.wait_for_timeout(300)

        touch((0.0, 1.55, 0.0))
        chk.ok(page.evaluate("__esv.state") == "wallAhead", "mic point taken")
        chk.ok(page.evaluate("__esv.flash") == "Point 1 taken" and "Step 2 of 3" in page.evaluate("__esv.panelText"),
               "the panel says Point 1 taken and moves to step 2", page.evaluate("__esv.flash"))
        touch((0.0, 1.5, -1.5))
        chk.ok(page.evaluate("__esv.state") == "wallSecond", "straight-ahead point taken")
        touch((0.05, 1.2, -1.5))                           # too close to mark C: must be refused
        chk.ok(page.evaluate("__esv.state") == "wallSecond" and "0.3 m" in page.evaluate("__esv.message"),
               "second wall point too close is refused with a reason")
        touch((1.1, 1.0, -1.5))
        chk.ok(page.evaluate("__esv.state") == "show", "wall point taken, spots shown")
        r = page.evaluate("({d: __esv.reg.dist, skew: __esv.reg.skewDeg, h: __esv.reg.mic[1],"
                          " spots: __esv.spots.map(s => ({id: s.id, x: s.x, h: s.h}))})")
        chk.ok(near(r["d"], 1.5, 0.002), "mic to wall 1.5 m from the emulated touches", f"{r['d']:.4f}")
        chk.ok(near(r["skew"], 0, 0.1), "square to the wall", f"{r['skew']:.3f} deg")
        sp = {q["id"]: q for q in r["spots"]}
        chk.ok(near(sp["l"]["x"], -0.866, 0.003) and near(sp["r"]["x"], 0.866, 0.003),
               "30 deg spots 0.87 m either side of C", f"{sp['l']['x']:.3f}, {sp['r']['x']:.3f}")
        chk.ok(near(sp["u"]["h"] - sp["c"]["h"], 0.546, 0.003), "20 deg spot 0.55 m above C",
               f"{sp['u']['h'] - sp['c']['h']:.3f}")

        touch((-0.866, r["h"], -1.5))                      # exactly on the 30 deg left spot
        touch((0.866 + 0.06, r["h"], -1.5))                # 6 cm right of the 30 deg right spot
        c = page.evaluate("__esv.checks.map(c => ({id: c.nearest.id, d: c.d, pass: c.pass}))")
        chk.ok(len(c) == 2 and c[0]["id"] == "l" and c[0]["pass"] and c[0]["d"] < 0.003,
               "touching the 30 deg left spot reads under 0.3 cm, PASS", f"{c[0]['d'] * 100:.2f} cm")
        chk.ok(c[1]["id"] == "r" and not c[1]["pass"] and near(c[1]["d"], 0.06, 0.003),
               "touching 6 cm off reads 6 cm, OVER", f"{c[1]['d'] * 100:.2f} cm")
        page.evaluate("xrDevice.position.set(0.5, 1.6, 1.2)")
        page.wait_for_timeout(500)
        page.screenshot(path=os.path.join(args.shots, "emulator-controllers.png"))
        text = page.evaluate("__esv.resultsText()")
        chk.ok("Mic to wall: 1.5" in text and "Checks (2)" in text, "results text is filled in")

        # left trigger also confirms; the point still comes from the right controller
        page.evaluate("xrDevice.controllers.right.position.set(0.0, 2.046, -1.5)")
        page.wait_for_timeout(450)
        page.evaluate("xrDevice.controllers.left.updateButtonValue('trigger', 1)")
        page.wait_for_timeout(120)
        page.evaluate("xrDevice.controllers.left.updateButtonValue('trigger', 0)")
        page.wait_for_timeout(200)
        c = page.evaluate("__esv.checks.map(c => ({id: c.nearest.id, d: c.d}))")
        chk.ok(len(c) == 3 and c[2]["id"] == "u" and c[2]["d"] < 0.004,
               "left trigger confirms, point taken from the right controller", f"{c[-1]['d'] * 100:.2f} cm")

        # hold to start again
        touch((0.3, 1.2, -0.5), hold_ms=2300)
        chk.ok(page.evaluate("__esv.state") == "micTop" and page.evaluate("__esv.checks.length") == 0,
               "holding for 2.3 s starts again")

        # --------------------------------------------------- 3. emulated Quest 3, hands
        print("Emulated Quest 3, hands")
        page.evaluate("xrDevice.primaryInputMode = 'hand'")
        page.wait_for_function("window.__esv.probeKind.includes('fingertip')", timeout=8000)
        chk.ok(page.evaluate("__esv.probeKind") == "right fingertip", "blue dot moves to the right fingertip")

        def tip():
            return page.evaluate("""(() => { const s = xrDevice.activeSession; let out = null;
                for (const src of s.inputSources) if (src.hand && src.handedness === 'right') out = true; return out; })()""")
        chk.ok(tip() is True, "right hand is an input source")

        def pinch_left(right_hand_pos):
            page.evaluate(f"xrDevice.hands.right.position.set({right_hand_pos[0]}, {right_hand_pos[1]}, {right_hand_pos[2]})")
            page.wait_for_timeout(450)
            page.evaluate("xrDevice.hands.left.updatePinchValue(1)")
            page.wait_for_timeout(150)
            page.evaluate("xrDevice.hands.left.updatePinchValue(0)")
            page.wait_for_timeout(250)

        txt = page.evaluate("__esv.panelText")
        chk.ok("RIGHT index finger on the very top of the ZYLIA. Keep it there." in txt
               and "one quick pinch with your LEFT hand" in txt and "until this panel shows Step 2" in txt,
               "with hands, step 1 reads: right index finger on top, keep it there, pinch with the left, wait for step 2", txt[:140])
        pinch_left((0.0, 1.5, 0.0))
        chk.ok(page.evaluate("__esv.state") == "wallAhead", "left pinch confirms the mic point")
        pinch_left((0.0, 1.5, -1.5))
        pinch_left((1.0, 1.5, -1.5))
        st = page.evaluate("__esv.state")
        chk.ok(st == "show", "hands-only registration completes", st)
        if st == "show":
            d = page.evaluate("__esv.reg.dist")
            chk.ok(near(d, 1.5, 0.01), "mic to wall 1.5 m from fingertip touches", f"{d:.4f}")
        page.screenshot(path=os.path.join(args.shots, "emulator-hands.png"))

        # end the session: results must be on the page
        page.evaluate("xrDevice.activeSession.end()")
        page.wait_for_function("window.__esv.state === 'idle'", timeout=8000)
        shown = page.evaluate("document.getElementById('results').textContent")
        chk.ok("Mic to wall" in shown and not page.evaluate("document.getElementById('resultsWrap').hidden"),
               "results are listed on the page after leaving see-through")
        chk.ok(not errors, "no page errors", "; ".join(errors)[:400])

        # ------------------------------------------- 3. live map, desktop preview, made-up hotspot
        print("Live map, desktop preview (hotspot made up by the page at 20 deg left, 10 deg up)")
        page = browser.new_page(viewport={"width": 1280, "height": 800})
        errors = []
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(base + "/index.html?sim&demo=20,10&limit=bg")
        page.wait_for_function("window.__esv && __esv.state === 'bgListen'", timeout=15000)
        chk.ok(True, "after the three points the page listens to the background (2 s in the preview)")
        page.wait_for_function("window.__esv && __esv.state === 'live' && __esv.peak", timeout=15000)
        b = page.evaluate("__esv.background")
        chk.ok(b["set"] and b["maps"] >= 8, "background set from the listen", f"{b['maps']} maps")
        page.wait_for_timeout(1200)
        b = page.evaluate("__esv.background")
        chk.ok(b["open"] and b["overDb"] is not None and abs(b["overDb"] - 20) < 1.5,
               "made-up source reads 20 dB above the background", b["line"])
        # where a tape measure puts that direction: mic centre 1.5 m up, 1.5 m from the wall
        ex_x = -1.5 * math.tan(math.radians(20))                       # left of C is negative
        ex_h = 1.5 + (1.5 / math.cos(math.radians(20))) * math.tan(math.radians(10))
        pk = page.evaluate("({az: __esv.peak.az, el: __esv.peak.el, x: __esv.peak.x, h: __esv.peak.h})")
        chk.ok(page.evaluate("__esv.mode") == "live", "the page is in live map mode")
        chk.ok(near(pk["az"], 20, 0.3) and near(pk["el"], 10, 0.3), "hotspot direction 20 deg left, 10 deg up",
               f"{pk['az']:.2f}, {pk['el']:.2f}")
        chk.ok(near(pk["x"], ex_x, 0.01) and near(pk["h"], ex_h, 0.01),
               "hotspot on the wall where a tape measure says (0.55 m left of C, 1.78 m up)", f"x {pk['x']:.3f}, h {pk['h']:.3f}")
        chk.ok(page.evaluate("__esv.markerVisible"), "hotspot marker is shown")
        # the picture itself: red at the hotspot, green a little way off, bare wall far away
        z = -1.5 + 0.003
        red = page.evaluate(f"__esv.pixelAt([{ex_x + 0.03}, {ex_h + 0.03}, {z}])")
        chk.ok(red[0] > 180 and red[1] < 110 and red[2] < 90, "drawn red at the hotspot", str(red))
        off = 1.62 * math.tan(math.radians(10))                        # 10 deg from the hotspot, seen from the mic
        green = page.evaluate(f"__esv.pixelAt([{ex_x - off}, {ex_h + 0.02}, {z}])")
        chk.ok(green[1] > 140 and green[1] > green[0] + 40, "drawn green 10 deg away from it", str(green))
        bare = page.evaluate(f"__esv.pixelAt([0.8, 1.37, {z}])")
        chk.ok(abs(bare[0] - 58) < 25 and abs(bare[1] - 66) < 25 and abs(bare[2] - 77) < 25,
               "nothing drawn 50 deg away (bare wall)", str(bare))
        st = page.evaluate("__esv.stream")
        # The page makes these maps on a timer, 7 a second. On a machine that draws without a graphics card the
        # drawing holds the timer up (GitHub, whole room drawn: 3.7 a second), so the lower mark is a loose one.
        # The true rate, from the helper, is checked further down: 7.0 a second.
        chk.ok(st["demo"] and st["frames"] >= 3 and 1.5 < st["rate"] < 10, "made-up maps arrive, up to 7 a second",
               f"{st['frames']} maps, {st['rate']:.1f} a second, {page.evaluate('__esv.frameMs'):.0f} ms a frame")
        page.screenshot(path=os.path.join(args.shots, "live-preview.png"))

        # the background limit, read from the picture itself
        spot = f"[{ex_x + 0.1}, {ex_h + 0.1}, {z}]"
        page.evaluate("__esv.demo.on = false")                         # test sound off
        page.wait_for_timeout(1500)
        b = page.evaluate("__esv.background")
        px = page.evaluate(f"__esv.pixelAt({spot})")
        chk.ok(not b["open"] and "Nothing above the background" in b["line"], "source off: the page says nothing is above the background", b["line"])
        chk.ok(abs(px[0] - 58) < 25 and abs(px[1] - 66) < 25 and abs(px[2] - 77) < 25 and not page.evaluate("__esv.markerVisible"),
               "source off: nothing is drawn where the hotspot was, and the cross is gone", str(px))
        page.screenshot(path=os.path.join(args.shots, "live-preview-quiet.png"))
        page.evaluate("__esv.demo.db = 2; __esv.demo.on = true")       # a source only 2 dB over the background
        page.wait_for_timeout(1500)
        b = page.evaluate("__esv.background")
        chk.ok(not b["open"] and not page.evaluate("__esv.markerVisible"), "a source 2 dB over the background stays hidden", b["line"])
        page.evaluate("__esv.demo.db = 10")
        page.wait_for_function("__esv.background.open && __esv.markerVisible", timeout=5000)
        page.wait_for_timeout(1200)
        b = page.evaluate("__esv.background")
        pk = page.evaluate("({az: __esv.peak.az, el: __esv.peak.el})")
        px = page.evaluate(f"__esv.pixelAt([{ex_x + 0.03}, {ex_h + 0.03}, {z}])")
        chk.ok(b["open"] and abs(b["overDb"] - 10) < 1.5 and near(pk["az"], 20, 0.4) and near(pk["el"], 10, 0.4)
               and px[0] > 180 and px[1] < 110,
               "a source 10 dB over shows again, in the same place, and reads 10 dB", f"{b['line']} at {pk['az']:.2f}, {pk['el']:.2f}")
        chk.ok(not errors, "no page errors", "; ".join(errors)[:300])
        page.close()

        # ------------------------------------- 7. whole room, desktop preview, made-up room scan
        print("Whole room, desktop preview (made-up scan of a room 4.4 m x 4 m x 2.6 m)")
        page = browser.new_page(viewport={"width": 1280, "height": 800})
        errors = []
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(base + "/index.html?sim&simroom&demo=20,10&limit=bg")
        page.wait_for_function("window.__esv && __esv.state === 'live' && __esv.peak", timeout=20000)
        page.wait_for_timeout(1200)
        rm = page.evaluate("__esv.room")
        chk.ok(rm["scanned"] == 6 and rm["meshes"] == 6 and rm["surfaces"].count("wall") == 4 and "4 walls, floor, ceiling (headset scan)" in rm["line"],
               "the scan gives four walls, the floor and the ceiling, each drawn on", rm["line"])
        chk.ok(not rm["wallKept"] and rm["surfaces"].count("front wall") == 0 and rm["surfaces"].count("floor") == 1,
               "the wall taken by touch and the floor are not drawn twice: the scan has them")
        chk.ok(rm["share"] > 0.995 and not rm["dome"], "a closed room meets every direction, so there is no dome", f"{rm['share'] * 100:.1f} %")
        pk = page.evaluate("__esv.peak")
        fx = -1.52 * math.tan(math.radians(20))                        # the scanned front wall is 2 cm behind the touched one
        fh = 1.5 + (1.52 / math.cos(math.radians(20))) * math.tan(math.radians(10))
        chk.ok(pk["front"] and near(pk["x"], fx, 0.01) and near(pk["h"], fh, 0.01) and "left of C" in page.evaluate("__esv.hotspotLine"),
               "a hotspot on the front wall is still given in tape measure terms", page.evaluate("__esv.hotspotLine"))

        def source_at(az, el, cam, look):
            page.evaluate(f"__esv.demo.at = {{az: {az}, el: {el}}}")
            page.evaluate(f"__esv.lookFrom({list(cam)}, {list(look)})")
            page.wait_for_timeout(1700)
            return page.evaluate("__esv.peak"), page.evaluate("__esv.hotspotLine")

        def is_red(px):
            return px[0] > 180 and px[1] < 110 and px[2] < 90

        def is_bare(px):                                                # the preview's background
            return px[0] < 80 and px[1] < 90 and px[2] < 100 and abs(px[0] - px[1]) < 30

        # the mic is at (0, 1.5, 0) and faces -z: its left is -x
        pk, line = source_at(90, 0, (1.6, 1.7, 1.2), (-2.2, 1.4, 0))
        px = page.evaluate("__esv.pixelAt([-2.197, 1.53, 0.03])")
        chk.ok(pk["where"] == "wall" and not pk["front"] and near(pk["p"][0], -2.2, 0.01) and near(pk["p"][1], 1.5, 0.03) and near(pk["p"][2], 0, 0.03),
               "a source on the mic's left: the hotspot is on the left wall, level with the mic", str([round(v, 3) for v in pk["p"]]))
        chk.ok("the wall on the mic's left" in line and "2.2 m from the mic" in line, "the panel says which wall and how far", line)
        chk.ok(is_red(px) and page.evaluate("__esv.markerVisible") and page.evaluate("__esv.room.beam"),
               "drawn red on the left wall, with the cross and the beam from the mic", str(px))
        page.screenshot(path=os.path.join(args.shots, "room-left-wall.png"))
        px = page.evaluate(f"__esv.pixelAt([{fx + 0.03}, {fh + 0.03}, -1.517])")
        chk.ok(not is_red(px), "and no longer on the front wall", str(px))

        pk, line = source_at(-90, 0, (-1.6, 1.7, 1.2), (2.2, 1.4, 0))
        px = page.evaluate("__esv.pixelAt([2.197, 1.53, 0.03])")
        chk.ok(pk["where"] == "wall" and near(pk["p"][0], 2.2, 0.01) and near(pk["p"][2], 0, 0.03) and "the wall on the mic's right" in line and is_red(px),
               "a source on the mic's right: the hotspot is on the right wall, drawn red there", f"{line} {px}")

        pk, line = source_at(0, 70, (1.2, 0.6, 2.0), (0, 2.6, -0.4))
        cz = -1.1 / math.tan(math.radians(70))
        px = page.evaluate(f"__esv.pixelAt([0.03, 2.597, {cz + 0.03}])")
        chk.ok(pk["where"] == "ceiling" and near(pk["p"][1], 2.6, 0.001) and near(pk["p"][2], cz, 0.03) and "on the ceiling" in line and is_red(px),
               "a source overhead: the hotspot is on the ceiling, drawn red there", f"{line} {px}")

        pk, line = source_at(-45, -50, (-1.5, 2.2, 1.8), (0.89, 0, -0.89))
        g = 1.5 / math.tan(math.radians(50)) * math.sin(math.radians(45))
        px = page.evaluate(f"__esv.pixelAt([{g + 0.03}, 0.003, {-g + 0.03}])")
        chk.ok(pk["where"] == "floor" and near(pk["p"][0], g, 0.04) and near(pk["p"][2], -g, 0.04) and "on the floor" in line and is_red(px),
               "a source low down on the right: the hotspot is on the floor, drawn red there", f"{line} {px}")

        pk, line = source_at(180, 0, (1.4, 1.7, -1.0), (0, 1.5, 2.5))
        px = page.evaluate("__esv.pixelAt([0.03, 1.53, 2.497])")
        chk.ok(pk["where"] == "wall" and near(pk["p"][2], 2.5, 0.001) and near(pk["p"][0], 0, 0.05) and "the wall behind the mic" in line
               and "straight behind" in line and is_red(px), "a source behind the mic: the hotspot is on the back wall, drawn red there", f"{line} {px}")
        page.screenshot(path=os.path.join(args.shots, "room-back-wall.png"))

        # without a scan: the front wall as before, the floor, and a dome round the mic for every other direction
        page.evaluate("__esv.setRoom(null)")
        page.wait_for_timeout(1000)
        rm = page.evaluate("__esv.room")
        chk.ok(rm["scanned"] == 0 and rm["dome"] and rm["wallKept"] and rm["surfaces"] == ["front wall", "floor"]
               and "front wall, floor and dome (no room scan)" in rm["line"] and near(rm["reach"], 3.0, 1e-6) and 0.40 < rm["share"] < 0.52,
               "scan taken away: the front wall and the floor, out to 3 m, plus a dome of 3 m",
               f"{rm['line']}, wall and floor cover {rm['share'] * 100:.0f} % of directions")
        pk, line = source_at(180, 0, (1.6, 1.7, 0.6), (0, 1.5, 3.0))
        px = page.evaluate("__esv.pixelAt([0.02, 1.52, 3.0])")
        chk.ok(pk["where"] == "dome" and near(pk["range"], 3.0, 0.001) and near(pk["p"][2], 3.0, 0.01) and "on the dome" in line and is_red(px),
               "a source behind the mic now shows on the dome, 3 m out, drawn red there", f"{line} {px}")
        page.screenshot(path=os.path.join(args.shots, "room-dome.png"))
        # The wall, the floor and the dome join up. The front wall is 3 m from the mic at 60 deg to the side:
        # up to there the hotspot is on the wall, past it on the dome, and at the join both are the same place.
        cam = (0.0, 1.6, 0.6)
        for az, want, label in ((55, "wall", "55 deg left: still on the front wall"), (60, "join", "60 deg left: at the join"),
                                (65, "dome", "65 deg left: on the dome")):
            a = math.radians(az)
            wall_pt = (-1.5 * math.tan(a), 1.5, -1.5)
            dome_pt = (-3 * math.sin(a), 1.5, -3 * math.cos(a))
            exp = wall_pt if want != "dome" else dome_pt
            pk, line = source_at(az, 0, cam, exp)
            px = page.evaluate(f"__esv.pixelAt([{exp[0] + 0.02}, 1.53, {exp[2] + (0.0 if want == 'dome' else 0.003)}])")
            where_ok = (pk["front"] if want == "wall" else pk["where"] == "dome" if want == "dome" else True)
            dist = math.dist(pk["p"], exp)
            chk.ok(where_ok and dist < 0.05 and is_red(px), label + ", drawn red there",
                   f"{pk['where']}, {dist * 100:.1f} cm from where it should be, {px}")
        pk, line = source_at(0, -60, (1.0, 1.6, 1.0), (0, 0, -0.87))
        fz = -1.5 / math.tan(math.radians(60))
        px = page.evaluate(f"__esv.pixelAt([0.03, 0.003, {fz + 0.03}])")
        chk.ok(pk["where"] == "floor" and near(pk["p"][2], fz, 0.03) and near(pk["p"][1], 0, 0.001) and "on the floor" in line and is_red(px),
               "a source low down ahead shows on the floor, with no scan", f"{line} {px}")
        chk.ok(not errors, "no page errors", "; ".join(errors)[:300])
        page.close()

        def xr_context(**kw):
            c = browser.new_context(viewport={"width": 1280, "height": 800}, **kw)
            c.add_init_script(path=IWER)
            c.add_init_script("""
                window.xrDevice = new IWER.XRDevice(IWER.metaQuest3);
                window.xrDevice.installRuntime({ forceInstall: true });
                window.xrDevice.position.set(0.4, 1.6, 1.0);
            """)
            return c

        def register_with_controller(pg):
            def t(pos, hold_ms=120):
                pg.evaluate(f"xrDevice.controllers.right.position.set({pos[0]}, {pos[1]}, {pos[2]})")
                # Held still for longer than the page's longest held-still time (450 ms, on a slow machine)
                pg.wait_for_timeout(650)
                pg.evaluate("xrDevice.controllers.right.updateButtonValue('trigger', 1)")
                pg.wait_for_timeout(hold_ms)
                pg.evaluate("xrDevice.controllers.right.updateButtonValue('trigger', 0)")
                pg.wait_for_timeout(200)
            pg.wait_for_function("window.__esv.probeKind !== 'none'", timeout=8000)
            t((0.0, 1.55, 0.0))
            t((0.0, 1.5, -1.5))
            t((1.1, 1.0, -1.5))
            return t

        # ---------------------------------------- 4. live map, emulated Quest 3, made-up hotspot
        print("Live map, emulated Quest 3 (hotspot made up by the page)")
        ctx2 = xr_context()
        page = ctx2.new_page()
        errors = []
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(base + "/index.html?demo=20,10&bg=3&view=room&limit=bg")
        page.wait_for_function("!document.getElementById('startLive').disabled", timeout=15000)
        chk.ok(page.is_visible("#startLive"), "Start live map button is offered")
        page.click("#startLive")
        page.wait_for_function("window.__esv.state === 'micTop'", timeout=15000)
        touch2 = register_with_controller(page)

        def press(hold_ms=120):
            page.evaluate("xrDevice.controllers.left.updateButtonValue('trigger', 1)")
            page.wait_for_timeout(hold_ms)
            page.evaluate("xrDevice.controllers.left.updateButtonValue('trigger', 0)")
            page.wait_for_timeout(200)

        # ---- the background step
        txt = page.evaluate("__esv.panelText")
        chk.ok(page.evaluate("__esv.state") == "bgReady" and "Background noise" in txt and "test sound off" in txt
               and "3 second listen" in txt, "after the three points the panel asks for the background step", txt[:110])
        chk.ok(not page.evaluate("__esv.markerVisible") and page.evaluate("__esv.peak") is None,
               "no map is drawn before the background is taken")
        page.screenshot(path=os.path.join(args.shots, "background-ready.png"))
        t_press = time.monotonic()
        press()
        chk.ok(page.evaluate("__esv.state") == "bgListen", "one press starts the listen")
        # The listen ends 4 s after the press (1 s lead, 3 s listen). A picture can take a second or more on a
        # machine with no graphics card, so it is taken first and the wait is whatever is left of 2 s.
        page.screenshot(path=os.path.join(args.shots, "background-listening.png"))
        page.wait_for_timeout(max(0.0, 2000 - (time.monotonic() - t_press) * 1000))
        mid = page.evaluate("__esv.background.maps")
        chk.ok(page.evaluate("__esv.state") == "bgListen" and mid >= 3, "it is still listening half way, and counting maps", f"{mid} maps")
        press()
        chk.ok(page.evaluate("__esv.state") == "bgListen", "a press while listening does nothing")
        page.wait_for_function("__esv.state === 'live'", timeout=8000)
        b = page.evaluate("__esv.background")
        # at full speed 3 s gives about 21 maps. A test machine drawing without a graphics card gives fewer.
        # 8 is the fewest the page itself accepts for a 3 s listen.
        chk.ok(b["set"] and page.evaluate("__esv.flash") == "Background set" and 8 <= b["maps"] <= 26,
               "after 3 seconds the background is set and the panel says so", f"{b['maps']} maps")
        chk.ok(page.evaluate("__esv.state") == "live", "live map showing", page.evaluate("__esv.state"))
        page.wait_for_function("__esv.peak", timeout=5000)
        page.wait_for_timeout(900)
        pk = page.evaluate("({x: __esv.peak.x, h: __esv.peak.h})")
        chk.ok(near(pk["x"], ex_x, 0.01) and near(pk["h"], ex_h, 0.01), "hotspot on the wall where a tape measure says",
               f"x {pk['x']:.3f}, h {pk['h']:.3f}")
        touch2((ex_x, ex_h, -1.5))                                   # touch the hotspot itself
        touch2((ex_x + 0.25, ex_h, -1.5))                            # 25 cm to the right of it
        lc = page.evaluate("__esv.liveChecks.map(c => ({d: c.d, deg: c.deg, pass: c.pass}))")
        chk.ok(len(lc) == 2 and lc[0]["d"] < 0.01 and lc[0]["pass"], "touching the hotspot reads under 1 cm, PASS",
               f"{lc[0]['d'] * 100:.2f} cm" if lc else "no check")
        chk.ok(len(lc) == 2 and near(lc[1]["d"], 0.25, 0.01) and lc[1]["deg"] > 5 and not lc[1]["pass"],
               "touching 25 cm off reads 25 cm and more than 5 deg, OVER",
               f"{lc[1]['d'] * 100:.1f} cm, {lc[1]['deg']:.1f} deg" if len(lc) == 2 else "no check")
        text = page.evaluate("__esv.resultsText()")
        chk.ok("live map" in text and "Hotspot checks (2)" in text, "results text lists the hotspot checks")
        chk.ok("Background limit: set from a 3 s listen" in text and "dB above the background" in text,
               "results text records the background limit and the level over it")
        page.screenshot(path=os.path.join(args.shots, "live-emulator.png"))

        # ---- what holding a press does in the live map
        chk.ok(page.evaluate("[__esv.holdText(500), __esv.holdText(2500), __esv.holdText(4500)]")
               == ["", "listen to the background again", "take the three points again"],
               "holding: under 2 s nothing, 2 s the background again, 4 s the three points again")
        press(2300)
        txt = page.evaluate("__esv.panelText")
        chk.ok(page.evaluate("__esv.state") == "bgReady" and "Background noise, again" in txt and "keep the background you have" in txt,
               "holding for 2.3 s goes back to the background step", txt[:60])
        press(2300)
        b = page.evaluate("__esv.background")
        chk.ok(page.evaluate("__esv.state") == "live" and b["set"], "holding for 2.3 s there keeps the background and carries on")
        press(4300)
        chk.ok(page.evaluate("__esv.state") == "micTop" and not page.evaluate("__esv.background.set"),
               "holding for 4.3 s starts the three points again, and forgets the background")

        # ---- carrying on without a background
        touch2((0.0, 1.55, 0.0)); touch2((0.0, 1.5, -1.5)); touch2((1.1, 1.0, -1.5))
        chk.ok(page.evaluate("__esv.state") == "bgReady", "registered again: the background step is offered again")
        press(2300)
        page.wait_for_function("__esv.peak", timeout=5000)
        b = page.evaluate("__esv.background")
        chk.ok(page.evaluate("__esv.state") == "live" and not b["set"] and b["skipped"] and "No background limit" in b["line"],
               "holding for 2.3 s in the background step carries on without one, and the panel says so", b["line"])
        touch2((0.3, 1.2, -0.5), hold_ms=4300)
        chk.ok(page.evaluate("__esv.state") == "micTop", "holding for 4.3 s starts registration again")
        page.evaluate("xrDevice.activeSession.end()")
        page.wait_for_function("window.__esv.state === 'idle'", timeout=8000)
        chk.ok(not errors, "no page errors", "; ".join(errors)[:300])
        ctx2.close()

        # A room scan for the emulator, given the way a headset gives it: each plane has a place
        # and a turn (its own y axis is its normal) and its corners in its own x-z plane.
        # The room: 4.4 m wide, 4 m deep, 2.6 m high, front wall 2 cm behind the touched one. Plus a table.
        ROOM_SCAN = """
            class FakeRoom {
              constructor() { this.trackedPlanes = new Set(); this.trackedMeshes = new Set(); this._c = null; }
              get environmentCanvas() { if (!this._c) this._c = document.createElement('canvas'); return this._c; }
              render() {}
            }
            window.xrDevice.installSEM(FakeRoom);
            window.__planes = {};
            window.__addPlane = (name, label, pos, quat, halfX, halfZ) => {
              const pt = (x, z) => new DOMPointReadOnly(x, 0, z, 1);
              const poly = [pt(-halfX, -halfZ), pt(halfX, -halfZ), pt(halfX, halfZ), pt(-halfX, halfZ), pt(-halfX, -halfZ)];
              const plane = new IWER.NativePlane(new IWER.XRRigidTransform(
                { x: pos[0], y: pos[1], z: pos[2], w: 1 }, { x: quat[0], y: quat[1], z: quat[2], w: quat[3] }), poly, label);
              window.__planes[name] = plane;
              window.xrDevice.sem.trackedPlanes.add(plane);
            };
            window.__addRoom = () => {
              const h = Math.SQRT1_2;
              __addPlane('floor', 'floor', [0, 0, 0.49], [0, 0, 0, 1], 2.2, 2.01);
              __addPlane('ceiling', 'ceiling', [0, 2.6, 0.49], [1, 0, 0, 0], 2.2, 2.01);
              __addPlane('front', 'wall', [0, 1.3, -1.52], [h, 0, 0, h], 2.2, 1.3);
              __addPlane('back', 'wall', [0, 1.3, 2.5], [-h, 0, 0, h], 2.2, 1.3);
              __addPlane('left', 'wall', [-2.2, 1.3, 0.49], [0, 0, -h, h], 1.3, 2.01);
              __addPlane('right', 'wall', [2.2, 1.3, 0.49], [0, 0, h, h], 1.3, 2.01);
              __addPlane('table', 'table', [1.0, 0.75, 0.5], [0, 0, 0, 1], 0.6, 0.4);
            };
        """

        # ------------------------------------ 8. whole room, emulated Quest 3 with a room scan
        print("Whole room, emulated Quest 3 (room scan given as a headset gives it)")
        ctx_r = xr_context()
        ctx_r.add_init_script(ROOM_SCAN + "window.__addRoom();")
        page = ctx_r.new_page()
        errors = []
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(base + "/index.html?demo=20,10&bg=3&view=room&limit=bg")
        page.wait_for_function("!document.getElementById('startLive').disabled", timeout=15000)
        page.click("#startLive")
        t0 = time.monotonic()
        page.wait_for_function("window.__esv.state === 'micTop'", timeout=15000)
        waited = time.monotonic() - t0
        rm = page.evaluate("__esv.room")
        chk.ok(rm["feature"] and rm["seen"] == 7 and rm["scanned"] == 6,
               "the headset's scan is read: 7 planes, of which the 6 of the room are used and the table is left out",
               f"{rm['seen']} seen, {rm['scanned']} used")
        chk.ok(waited < 2.5 and "Room scan: 4 walls, floor, ceiling" in page.evaluate("__esv.flash"),
               "with a scan there the page goes straight on to the three points, and says what it found",
               f"{waited:.1f} s, '{page.evaluate('__esv.flash')}'")
        touch3 = register_with_controller(page)

        def press3(hold_ms=120):
            page.evaluate("xrDevice.controllers.left.updateButtonValue('trigger', 1)")
            page.wait_for_timeout(hold_ms)
            page.evaluate("xrDevice.controllers.left.updateButtonValue('trigger', 0)")
            page.wait_for_timeout(200)

        chk.ok(page.evaluate("__esv.state") == "bgReady", "after the three points: the background step, as before")
        press3()
        page.wait_for_function("__esv.state === 'live' && __esv.peak", timeout=15000)
        page.wait_for_timeout(1200)
        rm = page.evaluate("__esv.room")
        chk.ok(rm["meshes"] == 6 and not rm["dome"] and not rm["wallKept"] and rm["share"] > 0.995,
               "the map is drawn on the six scanned surfaces, with no dome and no second front wall", rm["line"])
        pk = page.evaluate("__esv.peak")
        chk.ok(pk["front"] and near(pk["az"], 20, 0.4) and near(pk["el"], 10, 0.4) and near(pk["p"][2], -1.52, 0.001),
               "hotspot on the scanned front wall, 20 deg left and 10 deg up", f"{pk['az']:.2f}, {pk['el']:.2f}, z {pk['p'][2]:.3f}")
        touch3((pk["p"][0], pk["p"][1], -1.5))                          # a finger on the real wall, 2 cm in front of the scanned one
        lc = page.evaluate("__esv.liveChecks.map(c => ({d: c.d, deg: c.deg, pass: c.pass, near: c.near, front: c.front, off: c.off}))")
        chk.ok(len(lc) == 1 and lc[0]["near"] and lc[0]["front"] and lc[0]["d"] < 0.01 and lc[0]["pass"] and near(lc[0]["off"], 0.02, 0.003),
               "touching the hotspot on the front wall reads under 1 cm, PASS", f"{lc[0]['d'] * 100:.2f} cm" if lc else "no check")

        # the source moves to the mic's left: the hotspot goes to the left wall
        page.evaluate("__esv.demo.at = {az: 90, el: 0}")
        page.wait_for_timeout(1700)
        pk = page.evaluate("__esv.peak")
        line = page.evaluate("__esv.hotspotLine")
        chk.ok(pk and pk["where"] == "wall" and not pk["front"] and near(pk["p"][0], -2.2, 0.001) and near(pk["p"][2], 0, 0.04)
               and "the wall on the mic's left" in line, "source on the left: hotspot on the scanned left wall", line)
        # a loudspeaker on a stand, 1 m from the mic, on the line to the hotspot: not on any wall
        touch3((-1.0, 1.5, 0.0))
        # and a point 10 degrees off that line
        touch3((-math.sin(math.radians(80)), 1.5, -math.cos(math.radians(80))))
        lc = page.evaluate("__esv.liveChecks.map(c => ({d: c.d, deg: c.deg, pass: c.pass, near: c.near, front: c.front, range: c.range}))")
        chk.ok(len(lc) == 3 and not lc[1]["near"] and lc[1]["deg"] < 1.0 and lc[1]["d"] < 0.02 and lc[1]["pass"] and near(lc[1]["range"], 1.0, 0.01),
               "a point 1 m from the mic on the line to the hotspot: under 1 deg, the beam passes within 2 cm, PASS",
               f"{lc[1]['deg']:.2f} deg, {lc[1]['d'] * 100:.1f} cm" if len(lc) == 3 else "no check")
        chk.ok(len(lc) == 3 and not lc[2]["near"] and near(lc[2]["deg"], 10, 0.8) and near(lc[2]["d"], math.sin(math.radians(10)), 0.015) and not lc[2]["pass"],
               "a point 10 deg off the line, 1 m out: reads 10 deg and 17 cm from the beam, OVER",
               f"{lc[2]['deg']:.2f} deg, {lc[2]['d'] * 100:.1f} cm" if len(lc) == 3 else "no check")
        text = page.evaluate("__esv.resultsText()")
        chk.ok("Drawn on: 4 walls, floor, ceiling (headset scan)" in text and "100 % of all directions" in text
               and "the line from the mic to the hotspot passes" in text and "Hotspot checks (3)" in text
               and "7 planes (ceiling 1, floor 1, table 1, wall 4)" in text,
               "results text says what the map was drawn on, what the headset's scan held, and lists the three checks")
        page.screenshot(path=os.path.join(args.shots, "room-emulator.png"))

        # the scan changes while running: the left wall goes
        page.evaluate("xrDevice.sem.trackedPlanes.delete(__planes.left)")
        page.wait_for_function("__esv.room.scanned === 5", timeout=5000)
        page.wait_for_timeout(1500)
        rm = page.evaluate("__esv.room")
        pk = page.evaluate("__esv.peak")
        chk.ok(rm["meshes"] == 5 and rm["dome"] and rm["share"] < 0.995 and pk and pk["where"] == "dome",
               "when a wall drops out of the scan the dome fills the gap, and the hotspot is shown on it",
               f"{rm['line']}; hotspot on {pk['where'] if pk else None}")
        page.evaluate("xrDevice.sem.trackedPlanes.add(__planes.left)")
        page.wait_for_function("__esv.room.scanned === 6 && !__esv.room.dome", timeout=5000)
        page.wait_for_timeout(1500)
        pk = page.evaluate("__esv.peak")
        chk.ok(pk and pk["where"] == "wall" and near(pk["p"][0], -2.2, 0.001), "and when the wall comes back the hotspot is on the wall again")
        # taking the three points again keeps the scan
        press3(4300)
        chk.ok(page.evaluate("__esv.state") == "micTop" and page.evaluate("__esv.room.scanned") == 6,
               "holding for 4.3 s takes the three points again, without asking for the room scan again")
        page.evaluate("xrDevice.activeSession.end()")
        page.wait_for_function("window.__esv.state === 'idle'", timeout=8000)
        chk.ok(not errors, "no page errors", "; ".join(errors)[:300])
        ctx_r.close()

        # ------------------------------------- 9. whole room, emulated Quest 3 with no scan yet
        print("Whole room, emulated Quest 3 (no scan of the room yet)")
        CAPTURE = """
            window.__capture = { asked: 0, mode: 'ok' };
            const patch = () => {
              if (!window.XRSession || XRSession.prototype.initiateRoomCapture) return;
              XRSession.prototype.initiateRoomCapture = function () {
                window.__capture.asked++;
                if (window.__capture.mode === 'refuse') return Promise.reject(new Error('not allowed'));
                setTimeout(() => window.__addRoom(), 700);          // the scan arrives a little later
                return Promise.resolve();
              };
            };
            patch();
        """
        ctx_n = xr_context()
        ctx_n.add_init_script(ROOM_SCAN + CAPTURE)
        page = ctx_n.new_page()
        errors = []
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: errors.append(str(e)))

        def start_live(query="demo=20,10&bg=3&view=room&limit=bg", with_room=False):
            page.goto(base + "/index.html?" + query)                    # a fresh page: the emulator starts with no scan
            page.wait_for_function("!document.getElementById('startLive').disabled", timeout=15000)
            if with_room:
                page.evaluate("__addRoom()")
            page.click("#startLive")

        start_live()
        page.wait_for_function("window.__esv.state === 'roomCheck'", timeout=8000)
        chk.ok("Looking for the room scan" in page.evaluate("__esv.panelText"), "first the page looks for a scan of the room")
        page.wait_for_function("window.__esv.state === 'roomAsk'", timeout=8000)
        txt = page.evaluate("__esv.panelText")
        chk.ok("No scan of this room" in txt and "To scan the room now" in txt and "carry on without a scan" in txt
               and page.evaluate("__esv.room.canCapture"), "no scan: the page offers to scan the room, or to carry on without", txt[:90])
        chk.ok(page.evaluate("__esv.holdText(2500)") == "carry on without a scan of the room", "holding for 2 s there means carry on without")
        press3()
        chk.ok(page.evaluate("__esv.state") == "roomWait" and page.evaluate("__capture.asked") == 1
               and "Scanning the room" in page.evaluate("__esv.panelText"), "one press asks the headset to scan the room, once")
        page.wait_for_function("window.__esv.state === 'micTop'", timeout=8000)
        chk.ok(page.evaluate("__esv.room.scanned") == 6 and "Room scan: 4 walls, floor, ceiling" in page.evaluate("__esv.flash"),
               "when the scan arrives the page carries on to the three points by itself")
        page.evaluate("xrDevice.activeSession.end()")
        page.wait_for_function("window.__esv.state === 'idle'", timeout=8000)

        # carrying on without a scan
        start_live()
        page.wait_for_function("window.__esv.state === 'roomAsk'", timeout=8000)
        press3(2300)
        chk.ok(page.evaluate("__esv.state") == "micTop" and page.evaluate("__capture.asked") == 0 and "No room scan" in page.evaluate("__esv.flash"),
               "holding for 2.3 s carries on without a scan, and the headset is not asked")
        register_with_controller(page)
        press3(2300)                                                    # no background step either
        page.wait_for_function("__esv.state === 'live' && __esv.peak", timeout=8000)
        rm = page.evaluate("__esv.room")
        text = page.evaluate("__esv.resultsText()")
        chk.ok(rm["dome"] and rm["wallKept"] and rm["scanned"] == 0 and "front wall, floor and dome (no room scan)" in rm["line"]
               and "No room scan: step skipped" in text and "dome of 3.0 m radius" in text,
               "without a scan: the front wall, the floor and the dome, and the results say why", rm["line"])
        page.evaluate("xrDevice.activeSession.end()")
        page.wait_for_function("window.__esv.state === 'idle'", timeout=8000)

        # the headset refuses to scan
        start_live()
        page.wait_for_function("window.__esv.state === 'roomAsk'", timeout=8000)
        page.evaluate("__capture.mode = 'refuse'")
        press3()
        page.wait_for_function("window.__esv.state === 'micTop'", timeout=5000)
        chk.ok("did not start a room scan (not allowed)" in page.evaluate("__esv.message"),
               "if the headset refuses the scan the page says so and carries on", page.evaluate("__esv.message"))
        page.evaluate("xrDevice.activeSession.end()")
        page.wait_for_function("window.__esv.state === 'idle'", timeout=8000)

        # turned off in the address: the page does not ask the headset for the scan at all
        start_live("demo=20,10&bg=3&room=0&dome=0&view=room&limit=bg", with_room=True)
        page.wait_for_function("window.__esv.state === 'micTop'", timeout=8000)
        register_with_controller(page)
        press3(2300)
        page.wait_for_function("__esv.state === 'live' && __esv.peak", timeout=8000)
        rm = page.evaluate("__esv.room")
        chk.ok(not rm["feature"] and rm["scanned"] == 0 and not rm["dome"] and rm["surfaces"] == ["front wall"] and rm["line"] == "front wall only",
               "?room=0&dome=0: the front wall only, as it was up to 0.3", rm["line"])
        page.evaluate("__esv.demo.at = {az: 150, el: 0}")
        page.wait_for_timeout(1700)
        chk.ok(page.evaluate("__esv.peak") is None and not page.evaluate("__esv.markerVisible")
               and "not on a known surface" in page.evaluate("__esv.hotspotLine"),
               "and a source behind the mic then has no hotspot, as before", page.evaluate("__esv.hotspotLine"))
        page.evaluate("xrDevice.activeSession.end()")
        page.wait_for_function("window.__esv.state === 'idle'", timeout=8000)
        chk.ok(not errors, "no page errors", "; ".join(errors)[:300])
        ctx_n.close()


        def save_panel(pg, name):
            import base64
            try:
                data = pg.evaluate("__esv.panelImage()").split(",", 1)[1]
                with open(os.path.join(args.shots, name), "wb") as f:
                    f.write(base64.b64decode(data))
            except Exception as err:                                    # a picture for the record only
                print(f"  (no panel picture {name}: {err})")

        def clear_of_grid(v):
            # The page draws a faint grid on the wall, a line every 0.5 m. A colour read on a line is
            # the line's, not the map's: on GitHub (run 52085045772) a point that follows the hotspot
            # landed on one. Move such a point 2.5 cm to the side of the line.
            line = round(v / 0.5) * 0.5
            return v if abs(v - line) >= 0.015 else line + (0.025 if v >= line else -0.025)

        def ang(az1, el1, az2, el2):
            a = (math.radians(az1), math.radians(el1)); b = (math.radians(az2), math.radians(el2))
            d = (math.cos(a[1]) * math.cos(b[1]) * math.cos(a[0] - b[0]) + math.sin(a[1]) * math.sin(b[1]))
            return math.degrees(math.acos(max(-1.0, min(1.0, d))))

        # ------------------------- 10. one wall and the noise test, desktop preview, weak source
        print("One wall and the noise test, desktop preview (made-up source 1 dB over the background: 6 dB under it)")
        page = browser.new_page(viewport={"width": 1280, "height": 800})
        errors = []
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(base + "/index.html?sim&demo=20,10&view=wall&demodb=1&onoff=6")
        page.wait_for_function("window.__esv && __esv.state === 'rangeListen' && __esv.range.phase === 0", timeout=15000)
        chk.ok(page.evaluate("__esv.view") == "wall" and "noise ON (1 of 3)" in page.evaluate("__esv.panelText"),
               "after the three points the preview starts the noise test: the listen with the noise on", page.evaluate("__esv.panelText"))
        rm = page.evaluate("__esv.room")
        chk.ok(rm["surfaces"] == ["front wall"] and not rm["dome"] and rm["line"].startswith("one wall, 5.0 m wide and 3.0 m high")
               and 0.18 < rm["share"] < 0.23, "one wall: the map is drawn on the touched wall only, 5 m by 3 m, with no dome", rm["line"])
        page.wait_for_function("__esv.state === 'rangeListen' && __esv.range.phase === 1", timeout=30000)
        chk.ok("noise OFF (2 of 3)" in page.evaluate("__esv.panelText"), "then the listen with the noise off")
        page.wait_for_function("__esv.state === 'live' && __esv.range.set", timeout=60000)
        r = page.evaluate("__esv.range")
        chk.ok(r["found"] and r["kind"] == "onoff" and abs(r["rangeDb"] - 1.0) < 0.4,
               "the test finds the source and reads its range: about 1 dB", f"{r['rangeDb']:.2f} dB from {r['maps']} maps")
        chk.ok(r["found"] and -9 < r["leakDb"] < -4, "which puts the noise about 6 dB under the background", f"{r['leakDb']:.1f} dB")
        chk.ok(r["found"] and ang(r["where"]["az"], r["where"]["el"], 20, 10) < 5, "at the right place on the wall",
               f"{r['where']['az']:.1f}, {r['where']['el']:.1f}" if r["found"] else "not found")
        chk.ok(r["auto"] and r["tau"] >= 1, "the page picks a long average for the live map by itself", f"{r['tau']} s")
        chk.ok(r["limitDb"] < 1.0 and abs(r["repeatDb"]) < 0.5, "and reports what it could see and how well ON and ON again agree",
               f"could see {r['limitDb']:.2f} dB, repeat {r['repeatDb']:+.2f} dB")
        chk.ok("Range" in page.evaluate("__esv.flash") or "Range only" in page.evaluate("__esv.message"), "the panel gives the range",
               f"{page.evaluate('__esv.flash')} | {page.evaluate('__esv.message')}")
        page.wait_for_function("__esv.peak && __esv.markerVisible", timeout=10000)
        page.wait_for_timeout(1500)
        b = page.evaluate("__esv.background")
        pk = page.evaluate("({az: __esv.peak.az, el: __esv.peak.el, front: __esv.peak.front, p: __esv.peak.p})")
        chk.ok(b["open"] and b["overDb"] is not None and 0.4 < b["overDb"] < 1.8 and "Noise test: range" in b["line"] and "averaging" in b["line"],
               "live: the spot reads about 1 dB above the background, and the panel gives the range and the averaging time", b["line"])
        chk.ok(pk["front"] and ang(pk["az"], pk["el"], 20, 10) < 5, "live: the hotspot is on the wall, at the source", f"{pk['az']:.1f}, {pk['el']:.1f}")
        spot = f"[{clear_of_grid(pk['p'][0] + 0.02)}, {clear_of_grid(pk['p'][1] + 0.02)}, {-1.5 + 0.003}]"
        px = page.evaluate(f"__esv.pixelAt({spot})")
        chk.ok(px[0] > 180 and px[1] < 110 and px[2] < 90, "drawn red on the wall at the hotspot: a source 6 dB under the background", str(px))
        chk.ok(page.evaluate("__esv.off") is None and not [w for w in page.evaluate("__esv.warnings") if "off the wall" in w],
               "nothing is reported off the wall")
        page.screenshot(path=os.path.join(args.shots, "wall-weak-source.png"))
        save_panel(page, "panel-wall-live.png")
        text = page.evaluate("__esv.resultsText()")
        chk.ok("View: one wall" in text and "Noise test (noise on, off, on again; 6 s each" in text and "under the background there" in text
               and "Noise test, off the wall: no difference found off the wall" in text and "picked by the page from the range" in text,
               "the results text records the view, the test and the averaging")

        # a loud source off the wall, behind the mic: not drawn, and the page says where it is
        page.evaluate("__esv.demo.at = {az: 150, el: 0}; __esv.demo.db = 20")
        page.wait_for_function("__esv.off && !__esv.background.open", timeout=60000)
        page.wait_for_timeout(800)
        off = page.evaluate("__esv.off")
        warn = " | ".join(page.evaluate("__esv.warnings"))
        chk.ok(ang(off["az"], off["el"], 150, 0) < 4 and off["db"] is not None and off["db"] > 10,
               "a loud source behind the mic is seen as off the wall", f"{off['az']:.0f}, {off['el']:.0f}, {off['db']:.1f} dB over")
        chk.ok("Stronger sound from off the wall: 1" in warn and "deg left, level" in warn and "above the background" in warn,
               "the panel says so, and where", warn[:120])
        px = page.evaluate(f"__esv.pixelAt({spot})")
        chk.ok(not page.evaluate("__esv.markerVisible") and page.evaluate("__esv.peak") is None and abs(px[0] - 58) < 25 and abs(px[1] - 66) < 25,
               "and nothing is drawn on the wall for it: no colours, no cross", f"{px} at {spot}")
        chk.ok("No hotspot on the wall" in page.evaluate("__esv.hotspotLine") or "Nothing above the background" in page.evaluate("__esv.background.line"),
               "the panel says there is nothing on the wall", page.evaluate("__esv.background.line"))
        save_panel(page, "panel-wall-off-wall.png")
        # back on the wall, loud
        page.evaluate("__esv.demo.at = {az: -30, el: 0}")
        page.wait_for_function("__esv.peak && __esv.markerVisible && !__esv.off", timeout=30000)
        page.wait_for_timeout(2500)
        pk = page.evaluate("({az: __esv.peak.az, el: __esv.peak.el})")
        chk.ok(ang(pk["az"], pk["el"], -30, 0) < 3, "a source back on the wall shows there again", f"{pk['az']:.1f}, {pk['el']:.1f}")
        chk.ok(not errors, "no page errors", "; ".join(errors)[:300])
        page.close()

        # ------------------- 11. the first question and the noise test, emulated Quest 3
        print("The first question and the noise test, emulated Quest 3")
        ctx_q = xr_context()
        ctx_q.add_init_script(ROOM_SCAN + "window.__addRoom();")
        page = ctx_q.new_page()
        errors = []
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(base + "/index.html?demo=20,10&onoff=3&bg=3")
        page.wait_for_function("!document.getElementById('startLive').disabled", timeout=15000)
        page.click("#startLive")
        page.wait_for_function("window.__esv.state === 'ask'", timeout=15000)
        txt = page.evaluate("__esv.panelText")
        chk.ok("What do you want to map?" in txt and "ONE WALL" in txt and "360 ROOM" in txt,
               "the first thing in the headset is the question: one wall or 360 room", txt[:60])
        page.wait_for_function("window.__esv.probeKind !== 'none'", timeout=8000)
        page.wait_for_timeout(300)
        txt = page.evaluate("__esv.panelText")
        chk.ok("Pull the LEFT trigger" in txt and "Pull the RIGHT trigger" in txt, "each answer says which hand gives it", txt[-150:])
        save_panel(page, "panel-question.png")
        page.screenshot(path=os.path.join(args.shots, "question.png"))

        def press_q(hand="left", hold_ms=120):
            page.evaluate(f"xrDevice.controllers.{hand}.updateButtonValue('trigger', 1)")
            page.wait_for_timeout(hold_ms)
            page.evaluate(f"xrDevice.controllers.{hand}.updateButtonValue('trigger', 0)")
            page.wait_for_timeout(200)

        press_q("left")
        chk.ok(page.evaluate("__esv.view") == "wall" and page.evaluate("__esv.state") == "micTop" and page.evaluate("__esv.flash") == "One wall",
               "left hand: one wall. Straight on to the three points, with no room scan step", page.evaluate("__esv.state"))
        txt = page.evaluate("__esv.panelText")
        chk.ok("Mapping one wall" in txt and "hold a pinch for 2 seconds" in txt, "step 1 says what is being mapped and how to change it", txt[-90:])
        chk.ok(page.evaluate("__esv.holdText(2500)").startswith("go back to the first question"), "holding for 2 s there goes back to the question")
        press_q("left", 2300)
        chk.ok(page.evaluate("__esv.state") == "ask", "and it does")
        press_q("right")
        page.wait_for_function("window.__esv.state === 'micTop'", timeout=8000)
        chk.ok(page.evaluate("__esv.view") == "room" and "Room scan: 4 walls, floor, ceiling" in page.evaluate("__esv.flash"),
               "right hand: 360 room, and the headset's room scan is used as before", page.evaluate("__esv.flash"))
        press_q("right", 2300)
        chk.ok(page.evaluate("__esv.state") == "ask", "back to the question again")
        press_q("left")
        touch_q = register_with_controller(page)

        # ---- the second question (0.5.1): no test, or the noise test
        txt = page.evaluate("__esv.panelText")
        chk.ok(page.evaluate("__esv.state") == "limitAsk" and "Use the noise test?" in txt and "NO TEST" in txt and "NOISE TEST" in txt
               and "Pull the LEFT trigger" in txt and "Pull the RIGHT trigger" in txt and "loudest spot on the wall" in txt,
               "after the three points the second question: no test, or the noise test", txt[:70])
        chk.ok(page.evaluate("[__esv.holdText(500), __esv.holdText(2500), __esv.holdText(4500)]") == ["", "", ""],
               "holding does nothing special there: any press is an answer")
        chk.ok(not page.evaluate("__esv.markerVisible") and page.evaluate("__esv.peak") is None, "no map is drawn before the answer")
        save_panel(page, "panel-second-question.png")
        # left hand, and held far too long on purpose: still "no test". This is the case that failed on the headset.
        press_q("left", 2600)
        page.wait_for_function("__esv.state === 'live' && __esv.peak && __esv.markerVisible", timeout=8000)
        b = page.evaluate("__esv.background")
        chk.ok(b["skipped"] and not b["set"] and not page.evaluate("__esv.range.set") and "No background limit" in b["line"]
               and page.evaluate("__esv.flash") == "No test: live map",
               "left hand, however long it is held: no test, the live map at once", b["line"])
        page.wait_for_timeout(900)
        pk = page.evaluate("({x: __esv.peak.x, h: __esv.peak.h, front: __esv.peak.front, az: __esv.peak.az, el: __esv.peak.el})")
        chk.ok(pk["front"] and ang(pk["az"], pk["el"], 20, 10) < 1.5, "one wall with no test: the hotspot is on the wall, on the source",
               f"{pk['az']:.1f}, {pk['el']:.1f}")
        rm = page.evaluate("__esv.room")
        chk.ok(rm["surfaces"] == ["front wall"] and page.evaluate("__esv.maskCells") > 2000, "and it is still one wall only", rm["line"])
        txt = page.evaluate("__esv.panelText")
        chk.ok("test or no test again" in txt and page.evaluate("__esv.holdText(2500)") == "choose again: no test, or the noise test",
               "the live panel says how to get back to the question", txt[-110:])
        # with no test any map mode will do: no warning about MUSIC
        page.evaluate("__esv.demo.mode = 4")
        page.wait_for_timeout(700)
        chk.ok(not any("Map mode" in w for w in page.evaluate("__esv.warnings")) and page.evaluate("__esv.peak") is not None,
               "with no test the map mode is free: MUSIC draws, and there is no warning", str(page.evaluate("__esv.warnings")))
        page.evaluate("__esv.demo.mode = 1")
        page.wait_for_timeout(500)
        save_panel(page, "panel-no-test-live.png")
        text = page.evaluate("__esv.resultsText()")
        chk.ok("Background limit: not used (no test and no background step" in text, "the results text says no limit was used")
        # a source off the wall, louder than anything on it: not drawn on the wall, and reported
        page.evaluate("__esv.demo.at = {az: 150, el: 0}")
        page.wait_for_function("__esv.off", timeout=8000)
        chk.ok(any("Stronger sound from off the wall" in w for w in page.evaluate("__esv.warnings")),
               "with no test, something stronger off the wall is still reported", str(page.evaluate("__esv.warnings"))[:90])
        page.evaluate("__esv.demo.at = {az: 20, el: 10}")
        page.wait_for_function("!__esv.off && __esv.peak", timeout=8000)
        # back to the question, then the noise test
        press_q("left", 2300)
        chk.ok(page.evaluate("__esv.state") == "limitAsk" and not page.evaluate("__esv.markerVisible"), "holding for 2.3 s in the live map goes back to the question")
        press_q("right")
        chk.ok(page.evaluate("__esv.state") == "rangeReady" and page.evaluate("__esv.flash") == "Noise test", "right hand: the noise test", page.evaluate("__esv.state"))
        # what went wrong on the headset: a hold let go early is a quick pinch, and a quick pinch starts the test
        press_q("left", 1500)
        chk.ok(page.evaluate("__esv.state") == "rangeListen", "a hold let go at 1.5 s is a quick pinch at the noise test: it starts the listen (what the headset did on 28 Dec)")
        press_q("left", 2300)
        chk.ok(page.evaluate("__esv.state") == "rangeReady" and "stopped" in page.evaluate("__esv.message"), "holding 2.3 s stops the test again")
        # the two holds that gave "no test" in 0.5.0 still do: 2 s at the noise test, 2 s at the background step
        press_q("left", 2300)
        chk.ok(page.evaluate("__esv.state") == "bgReady" and "Background noise" in page.evaluate("__esv.panelText"),
               "0.5.0's way still works. Hold 2.3 s at the noise test: the background step")
        press_q("left", 2300)
        page.wait_for_function("__esv.state === 'live' && __esv.peak && __esv.markerVisible", timeout=8000)
        b = page.evaluate("__esv.background")
        chk.ok(b["skipped"] and not b["set"], "and hold 2.3 s there: the live map with no limit, drawn on the wall", b["line"])
        press_q("left", 2300); press_q("right")
        chk.ok(page.evaluate("__esv.state") == "rangeReady", "back at the noise test, by way of the question")

        # ---- the noise test, by hand
        txt = page.evaluate("__esv.panelText")
        chk.ok(page.evaluate("__esv.state") == "rangeReady" and "Noise test: on, off, on" in txt and "Turn the test noise ON, on the far side of the wall" in txt
               and "3 seconds" in txt and "background only" in txt, "after the three points the panel offers the noise test", txt[:120])
        chk.ok(page.evaluate("[__esv.holdText(2500), __esv.holdText(4500)]") == ["background only, with no noise test", "take the three points again"],
               "holding there: 2 s for the background only, 4 s for the three points again")
        chk.ok(not page.evaluate("__esv.markerVisible") and page.evaluate("__esv.peak") is None, "no map is drawn before the test")
        save_panel(page, "panel-noise-test.png")
        # a map mode that is not PWD: the panel says so, and the test will not start in a mode that is not a level
        page.evaluate("__esv.demo.mode = 4")
        page.wait_for_function("__esv.modeNote !== ''", timeout=5000)
        chk.ok("Map mode is MUSIC, not PWD" in page.evaluate("__esv.panelText"), "plug-in not in PWD: the panel says so", page.evaluate("__esv.modeNote"))
        press_q("left")
        chk.ok(page.evaluate("__esv.state") == "rangeReady" and "set Map mode to PWD" in page.evaluate("__esv.message"),
               "and the noise test does not start in MUSIC", page.evaluate("__esv.message"))
        page.evaluate("__esv.demo.mode = 1")
        page.wait_for_function("__esv.modeNote === ''", timeout=5000)

        press_q("left")
        chk.ok(page.evaluate("__esv.state") == "rangeListen" and page.evaluate("__esv.range.phase") == 0
               and "Listening: noise ON (1 of 3)" in page.evaluate("__esv.panelText"), "one press starts the first listen: noise on")
        save_panel(page, "panel-noise-listening.png")
        press_q("left")
        chk.ok(page.evaluate("__esv.state") == "rangeListen", "a press while listening does nothing")
        page.wait_for_function("__esv.state === 'rangeWait'", timeout=10000)
        txt = page.evaluate("__esv.panelText")
        chk.ok(page.evaluate("__esv.range.phase") == 1 and "Now turn the noise OFF" in txt and "when it is off" in txt
               and page.evaluate("__esv.flash") == "Noise ON heard", "then the panel asks for the noise off, and waits for a press", txt[:60])
        save_panel(page, "panel-noise-off.png")
        page.wait_for_timeout(1500)
        chk.ok(page.evaluate("__esv.state") == "rangeWait", "it waits as long as it takes to switch the noise off")
        press_q("right")                                                # either hand
        chk.ok(page.evaluate("__esv.state") == "rangeListen" and "noise OFF (2 of 3)" in page.evaluate("__esv.panelText"), "a press starts the second listen: noise off")
        page.wait_for_function("__esv.state === 'rangeWait'", timeout=10000)
        txt = page.evaluate("__esv.panelText")
        chk.ok(page.evaluate("__esv.range.phase") == 2 and "Now turn the noise ON again" in txt and "Leave the noise on" in txt,
               "then for the noise on again", txt[:60])
        press_q("left")
        page.wait_for_function("__esv.state === 'live' && __esv.range.set", timeout=10000)
        r = page.evaluate("__esv.range")
        chk.ok(r["found"] and abs(r["rangeDb"] - 20) < 1.5 and r["tau"] == 0.25 and page.evaluate("__esv.flash").startswith("Range "),
               "after the third listen: range 20 dB, a quarter of a second of averaging, and the live map", f"{r['rangeDb']:.1f} dB, {r['maps']} maps, {r['tau']} s")
        page.wait_for_function("__esv.peak && __esv.markerVisible", timeout=5000)
        page.wait_for_timeout(900)
        pk = page.evaluate("({x: __esv.peak.x, h: __esv.peak.h, front: __esv.peak.front})")
        chk.ok(pk["front"] and near(pk["x"], ex_x, 0.02) and near(pk["h"], ex_h, 0.02), "hotspot on the wall where a tape measure says",
               f"x {pk['x']:.3f}, h {pk['h']:.3f}")
        rm = page.evaluate("__esv.room")
        chk.ok(rm["surfaces"] == ["front wall"] and rm["meshes"] == 1 and not rm["dome"] and page.evaluate("__esv.maskCells") > 2000,
               "one wall: drawn on the touched wall only, although the headset has a scan of the whole room", rm["line"])
        touch_q((ex_x, ex_h, -1.5))
        lc = page.evaluate("__esv.liveChecks.map(c => ({d: c.d, pass: c.pass}))")
        chk.ok(len(lc) == 1 and lc[0]["d"] < 0.02 and lc[0]["pass"], "touching the hotspot reads under 2 cm, PASS", f"{lc[0]['d'] * 100:.2f} cm" if lc else "no check")
        save_panel(page, "panel-noise-live.png")
        page.screenshot(path=os.path.join(args.shots, "wall-emulator.png"))
        text = page.evaluate("__esv.resultsText()")
        chk.ok("View: one wall" in text and "Noise test (noise on, off, on again; 3 s each" in text and "dB at its strongest on the wall" in text
               and "Hotspot checks (1)" in text, "results text records the view, the noise test and the check")

        # ---- test sound off: the wall clears. On again: it shows.
        page.evaluate("__esv.demo.on = false")
        page.wait_for_function("!__esv.background.open && !__esv.markerVisible", timeout=8000)
        chk.ok("Nothing above the background" in page.evaluate("__esv.background.line"), "noise off: the wall clears", page.evaluate("__esv.background.line"))
        page.evaluate("__esv.demo.on = true")
        page.wait_for_function("__esv.background.open && __esv.markerVisible", timeout=8000)

        # ---- what holding a press does after a noise test
        chk.ok(page.evaluate("[__esv.holdText(500), __esv.holdText(2500), __esv.holdText(4500)]")
               == ["", "choose again: no test, or the noise test", "take the three points again"],
               "holding in the live map: 2 s back to the second question, 4 s the three points again")
        press_q("left", 2300)
        chk.ok(page.evaluate("__esv.state") == "limitAsk" and page.evaluate("__esv.range.set"), "holding for 2.3 s goes back to the second question, and the test result is kept for now")
        press_q("right")
        txt = page.evaluate("__esv.panelText")
        chk.ok(page.evaluate("__esv.state") == "rangeReady" and "Noise test, again" in txt, "right hand there: the noise test again", txt[:40])
        press_q("left", 2300)
        txt = page.evaluate("__esv.panelText")
        chk.ok(page.evaluate("__esv.state") == "bgReady" and "keep the test result you have" in txt,
               "holding for 2.3 s there goes on to the background-only step, which offers to keep the test result", txt[:60])
        press_q("left", 2300)
        chk.ok(page.evaluate("__esv.state") == "live" and page.evaluate("__esv.range.kind") == "onoff", "holding for 2.3 s there keeps the test result and carries on")

        # ---- the background-only step still works, and takes the place of the test's limit
        press_q("left", 2300); press_q("right"); press_q("left", 2300)
        chk.ok(page.evaluate("__esv.state") == "bgReady", "back at the background-only step")
        page.evaluate("__esv.demo.on = false")
        press_q("left")
        page.wait_for_function("__esv.state === 'live' && __esv.background.set", timeout=10000)
        chk.ok(page.evaluate("__esv.range.kind") == "background" and not page.evaluate("__esv.range.set"),
               "a background listen replaces the noise test's limit")
        page.evaluate("__esv.demo.on = true")
        page.wait_for_function("__esv.background.open && __esv.markerVisible", timeout=8000)
        page.wait_for_timeout(800)
        chk.ok(abs(page.evaluate("__esv.background.overDb") - 20) < 1.5, "and the source reads 20 dB above it, as in 0.4", page.evaluate("__esv.background.line"))

        # ---- stopping a test part way keeps what was there
        press_q("left", 2300)
        press_q("right")
        press_q("left")
        chk.ok(page.evaluate("__esv.state") == "rangeListen", "a new noise test started")
        press_q("left", 2300)
        chk.ok(page.evaluate("__esv.state") == "rangeReady" and "Noise test stopped" in page.evaluate("__esv.message")
               and page.evaluate("__esv.range.kind") == "background", "holding for 2.3 s while it listens stops the test, and the limit in use is kept")

        # ---- on and off the wrong way round: nothing is found, and the panel says what it looks like
        page.evaluate("__esv.demo.auto = false; __esv.demo.on = false")
        press_q("left")
        page.wait_for_function("__esv.state === 'rangeWait'", timeout=10000)
        page.evaluate("__esv.demo.on = true")
        press_q("left")
        page.wait_for_function("__esv.state === 'rangeWait' && __esv.range.phase === 2", timeout=10000)
        page.evaluate("__esv.demo.on = false")
        press_q("left")
        page.wait_for_function("__esv.state === 'live' && __esv.range.set", timeout=10000)
        r = page.evaluate("__esv.range")
        chk.ok(not r["found"] and r["tau"] == 8 and page.evaluate("__esv.flash") == "No difference found"
               and "louder in the OFF listen" in page.evaluate("__esv.message"),
               "noise on and off the wrong way round: nothing found, and the panel asks whether the noise was on when asked", page.evaluate("__esv.message"))
        b = page.evaluate("__esv.background")
        chk.ok("Noise test: nothing found (it could see" in b["line"] and "averaging 8 s" in b["line"], "the live panel says nothing was found, and what the test could have seen", b["line"])
        text = page.evaluate("__esv.resultsText()")
        chk.ok("no difference found on the wall" in text and "the other way round" in text, "and so do the results")
        save_panel(page, "panel-noise-nothing.png")
        page.evaluate("__esv.demo.auto = true; __esv.demo.on = true")
        press_q("left", 4300)
        chk.ok(page.evaluate("__esv.state") == "micTop" and not page.evaluate("__esv.range.set"), "holding for 4.3 s starts the three points again, and forgets the test")
        page.evaluate("xrDevice.activeSession.end()")
        page.wait_for_function("window.__esv.state === 'idle'", timeout=8000)
        chk.ok(not errors, "no page errors", "; ".join(errors)[:300])
        ctx_q.close()

        # ---- limit=off in the address: no second question, the live map straight after the three points
        print("limit=off in the address, emulated Quest 3")
        ctx_o = xr_context()
        page = ctx_o.new_page()
        errors = []
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(base + "/index.html?demo=20,10&view=wall&limit=off")
        page.wait_for_function("!document.getElementById('startLive').disabled", timeout=15000)
        page.click("#startLive")
        page.wait_for_function("window.__esv.state === 'micTop'", timeout=15000)
        register_with_controller(page)
        page.wait_for_function("__esv.state === 'live' && __esv.peak && __esv.markerVisible", timeout=8000)
        page.wait_for_timeout(900)
        pk = page.evaluate("({az: __esv.peak.az, el: __esv.peak.el})")
        b = page.evaluate("__esv.background")
        chk.ok(b["skipped"] and ang(pk["az"], pk["el"], 20, 10) < 1.5,
               "limit=off: straight from the three points to the live map, hotspot on the source", f"{pk['az']:.1f}, {pk['el']:.1f}")
        chk.ok(page.evaluate("[__esv.holdText(2500), __esv.holdText(4500)]") == ["take the three points again", "take the three points again"]
               and "Mic moved?" in page.evaluate("__esv.panelText"), "there a hold means only: the three points again")
        chk.ok(not errors, "no page errors", "; ".join(errors)[:300])
        ctx_o.close()

        # -------------------------------------------- 5. live map end to end, through the helper
        print("Live map end to end: plug-in packets -> helper -> emulated Quest 3")
        with tempfile.TemporaryDirectory() as cert_dir:
            hp = helper_program.Helper(udp_port=0, https_port=0, http_port=0, bind="127.0.0.1",
                                       page_dir=QUEST, cert_dir=cert_dir, quiet=True).start()
            sending = threading.Event()
            stop_sender = threading.Event()
            direction = {"az": -25.0, "el": 0.0, "db": 20.0, "old": False, "bg": 1.0}

            def sender():
                demo = helper_program.DemoMap()
                u = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
                while not stop_sender.wait(0.14):
                    demo.BACKGROUND = helper_program.DemoMap.BACKGROUND * direction["bg"]    # the test can move the background
                    if sending.is_set():
                        u.sendto(demo.packet(0.0, (direction["az"], direction["el"]), source_db=direction["db"],
                                             old_header=direction["old"]), ("127.0.0.1", hp.udp_port))
                u.close()
            threading.Thread(target=sender, daemon=True).start()

            # ------------- 12. one wall and the noise test end to end, weak source, through the helper
            print("One wall and the noise test end to end: plug-in packets -> helper -> emulated Quest 3 (source 1.5 dB over the background)")
            ctx4 = xr_context(ignore_https_errors=True)
            page4 = ctx4.new_page()
            errors4 = []
            page4.on("console", lambda m: errors4.append(m.text) if m.type == "error" else None)
            page4.on("pageerror", lambda e: errors4.append(str(e)))
            # Run before section 5 so that two emulated headsets are never drawing at once: on a machine
            # with no graphics card that made the frames too slow for a point to be seen as held still.
            direction.update({"az": -25.0, "el": 0.0, "db": 1.5, "old": False, "bg": 1.0})
            sending.set()
            page4.goto(f"https://127.0.0.1:{hp.https_port}/?view=wall&limit=test&onoff=6")
            page4.wait_for_function("window.__esv && __esv.helperPresent && __esv.stream.fresh", timeout=15000)
            page4.click("#startLive")
            page4.wait_for_function("window.__esv.state === 'micTop'", timeout=15000)
            chk.ok(page4.evaluate("__esv.view") == "wall", "view=wall in the address: no question, one wall")
            register_with_controller(page4)
            chk.ok(page4.evaluate("__esv.state") == "rangeReady", "registration done, noise test offered")

            def press4(hold_ms=120):
                page4.evaluate("xrDevice.controllers.left.updateButtonValue('trigger', 1)")
                page4.wait_for_timeout(hold_ms)
                page4.evaluate("xrDevice.controllers.left.updateButtonValue('trigger', 0)")
                page4.wait_for_timeout(200)

            press4()                                                   # noise on
            page4.wait_for_function("__esv.state === 'rangeWait'", timeout=15000)
            direction["db"] = None                                     # the person switches the noise off, then presses
            page4.wait_for_timeout(500)
            press4()
            page4.wait_for_function("__esv.state === 'rangeWait' && __esv.range.phase === 2", timeout=15000)
            direction["db"] = 1.5                                      # on again, then a press
            page4.wait_for_timeout(500)
            press4()
            page4.wait_for_function("__esv.state === 'live' && __esv.range.set", timeout=15000)
            r = page4.evaluate("__esv.range")
            chk.ok(r["found"] and abs(r["rangeDb"] - 1.5) < 0.4 and min(r["maps"]) >= 25,
                   "the plug-in's maps through the helper: range 1.5 dB found (4 dB under the background)", f"{r['rangeDb']:.2f} dB, {r['maps']} maps")
            chk.ok(r["found"] and ang(r["where"]["az"], r["where"]["el"], -25, 0) < 5 and r["tau"] >= 0.5,
                   "at the source, and a longer average is picked for the live map", f"{r['where']['az']:.1f}, {r['where']['el']:.1f}; {r['tau']} s" if r["found"] else "")
            page4.wait_for_function("__esv.peak && __esv.markerVisible", timeout=8000)
            page4.wait_for_timeout(2000)
            pk = page4.evaluate("({az: __esv.peak.az, el: __esv.peak.el})")
            b = page4.evaluate("__esv.background")
            chk.ok(ang(pk["az"], pk["el"], -25, 0) < 5 and b["open"] and 0.7 < b["overDb"] < 2.4,
                   "live: the hotspot stays on the source and reads about 1.5 dB above the background", f"{pk['az']:.1f}, {pk['el']:.1f}; {b['line']}")
            chk.ok(page4.evaluate("__esv.range.driftWarning") is None and not [w for w in page4.evaluate("__esv.warnings") if "background has moved" in w],
                   "no warning while the background is as it was in the test", f"{page4.evaluate('__esv.range.driftDb')}")
            # noise off: the wall clears
            direction["db"] = None
            page4.wait_for_function("!__esv.background.open && !__esv.markerVisible", timeout=40000)
            chk.ok(True, "noise off: the wall clears")
            # the background rises by 1 dB after the test: the page says so, with the figure
            direction["bg"] = 10 ** 0.1
            page4.wait_for_function("__esv.range.driftWarning !== null", timeout=40000)
            page4.wait_for_timeout(4000)
            d = page4.evaluate("__esv.range.driftDb")
            warn = " | ".join(page4.evaluate("__esv.warnings"))
            chk.ok(abs(d - 1.0) < 0.3 and "The background has moved +" in warn and "test again" in warn,
                   "background up 1 dB since the test: the panel says so and asks for the test again", f"{d:+.2f} dB; {warn[:90]}")
            page4.screenshot(path=os.path.join(args.shots, "wall-helper.png"))
            save_panel(page4, "panel-background-moved.png")
            direction["bg"] = 1.0
            page4.evaluate("xrDevice.activeSession.end()")
            page4.wait_for_function("window.__esv.state === 'idle'", timeout=8000)
            chk.ok(not errors4, "no page errors", "; ".join(errors4)[:300])
            ctx4.close()
            sending.clear()                                            # as it was: the plug-in silent, the source 20 dB up
            direction.update({"az": -25.0, "el": 0.0, "db": 20.0, "old": False, "bg": 1.0})
            time.sleep(2.5)


            ctx3 = xr_context(ignore_https_errors=True)
            page = ctx3.new_page()
            errors = []
            page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.goto(f"http://127.0.0.1:{hp.http_port}/")
            chk.ok(page.url == f"https://127.0.0.1:{hp.https_port}/", "the short http address forwards to the https page", page.url)
            page.goto(f"https://127.0.0.1:{hp.https_port}/?bg=3&view=room&limit=bg")        # a 3 second listen, to keep the test short
            page.wait_for_function("window.__esv && __esv.helperPresent", timeout=15000)
            chk.ok(True, "the page knows it is served by the helper")
            page.wait_for_function("__esv.stream.connected", timeout=10000)
            page.wait_for_timeout(1800)
            st = page.evaluate("__esv.stream")
            shown = page.inner_text("#liveStatus")
            chk.ok(st["connected"] and not st["fresh"] and "getting none from the plug-in" in shown,
                   "with the plug-in silent, the page says the helper is getting no map from the plug-in", shown)
            sending.set()
            page.wait_for_function("__esv.stream.frames > 12", timeout=15000)
            st = page.evaluate("__esv.stream")
            shown = page.inner_text("#liveStatus")
            chk.ok(st["fresh"] and 4 < st["rate"] < 10, "maps arrive about 7 a second", f"{st['rate']:.1f} a second")
            chk.ok(st["mode"] == "PWD" and "a second" in shown, "the page shows the map mode and rate", shown)
            chk.ok(st["delayMs"] is not None and -5 <= st["delayMs"] < 250,
                   "age of a map on arrival is measured (same machine: small)",
                   "not measured" if st["delayMs"] is None else f"{st['delayMs']:.0f} ms")
            page.click("#startLive")
            page.wait_for_function("window.__esv.state === 'micTop'", timeout=15000)
            direction["db"] = None                                   # test sound off for the background step
            touch3 = register_with_controller(page)
            chk.ok(page.evaluate("__esv.state") == "bgReady", "registration done, background step offered")
            page.wait_for_timeout(600)
            page.evaluate("xrDevice.controllers.left.updateButtonValue('trigger', 1)")
            page.wait_for_timeout(120)
            page.evaluate("xrDevice.controllers.left.updateButtonValue('trigger', 0)")
            page.wait_for_function("__esv.state === 'live'", timeout=10000)
            b = page.evaluate("__esv.background")
            chk.ok(b["set"] and b["mode"] == 1 and b["maps"] >= 10, "background set from the plug-in's maps (PWD)", f"{b['maps']} maps")
            page.wait_for_timeout(1500)
            b = page.evaluate("__esv.background")
            chk.ok(not b["open"] and not page.evaluate("__esv.markerVisible"),
                   "test sound still off: nothing above the background, nothing drawn", b["line"])
            direction["db"] = 20.0                                   # test sound on
            page.wait_for_function("__esv.peak", timeout=5000)
            page.wait_for_timeout(1000)
            b = page.evaluate("__esv.background")
            chk.ok(b["open"] and abs(b["overDb"] - 20) < 1.5, "test sound on: read as 20 dB above the background", b["line"])
            pk = page.evaluate("({az: __esv.peak.az, el: __esv.peak.el, x: __esv.peak.x, h: __esv.peak.h})")
            chk.ok(near(pk["az"], -25, 0.4) and near(pk["el"], 0, 0.4), "hotspot from the helper's map: 25 deg right, level",
                   f"{pk['az']:.2f}, {pk['el']:.2f}")
            chk.ok(near(pk["x"], 1.5 * math.tan(math.radians(25)), 0.015) and near(pk["h"], 1.5, 0.015),
                   "on the wall 0.70 m right of C at mic height", f"x {pk['x']:.3f}, h {pk['h']:.3f}")
            direction["az"], direction["el"] = 15.0, -10.0           # the source moves
            page.wait_for_timeout(1800)
            pk = page.evaluate("({az: __esv.peak.az, el: __esv.peak.el})")
            chk.ok(near(pk["az"], 15, 0.5) and near(pk["el"], -10, 0.5), "the hotspot follows when the source moves",
                   f"{pk['az']:.2f}, {pk['el']:.2f}")
            page.screenshot(path=os.path.join(args.shots, "live-helper.png"))
            sending.clear()                                          # plug-in window closed
            page.wait_for_timeout(2200)
            st = page.evaluate("__esv.stream")
            chk.ok(not st["fresh"] and not page.evaluate("__esv.markerVisible"),
                   "when the maps stop, the page says so and hides the hotspot marker")
            sending.set()
            page.wait_for_function("__esv.stream.fresh && __esv.markerVisible", timeout=8000)
            chk.ok(True, "and carries on when they start again")
            chk.ok(not errors, "no page errors while the helper is running", "; ".join(errors)[:300])

            # ---- a connection that has died without the browser noticing (headset asleep, Wi-Fi blip)
            before = page.evaluate("__esv.stream.reconnects")
            page.evaluate("__esv.testStall()")                        # the page hears nothing more on this connection
            page.wait_for_timeout(2500)
            chk.ok(not page.evaluate("__esv.stream.fresh"), "connection gone quiet: the map stops, as on the headset")
            try:
                page.wait_for_function(f"__esv.stream.reconnects > {before} && __esv.stream.connected && __esv.stream.fresh", timeout=15000)
                back = True
            except Exception:
                back = False
            chk.ok(back, "the page notices within a few seconds, connects again by itself, and the map is back",
                   f"reconnected {page.evaluate('__esv.stream.reconnects') - before} time(s)")
            page.wait_for_function("__esv.peak && __esv.markerVisible", timeout=8000)
            chk.ok(page.evaluate("__esv.background.set"), "and the background that was set is still in use")

            # ------------------------------------ 6. maps as plug-in 0.2.0 sent them: no levels
            print("Maps from plug-in 0.2.0 (no levels)")
            direction["old"] = True
            page.wait_for_timeout(600)
            page.evaluate("xrDevice.controllers.left.updateButtonValue('trigger', 1)")
            page.wait_for_timeout(4300)
            page.evaluate("xrDevice.controllers.left.updateButtonValue('trigger', 0)")
            page.wait_for_function("__esv.state === 'micTop'", timeout=5000)
            register_with_controller(page)
            page.wait_for_function("__esv.peak", timeout=5000)
            b = page.evaluate("__esv.background")
            chk.ok(page.evaluate("__esv.state") == "live" and not b["set"] and b["why"] == "no-levels" and "0.3.0" in b["line"],
                   "no background step is offered, the map shows as before, and the panel says which plug-in is needed", b["line"])
            pk = page.evaluate("({az: __esv.peak.az, el: __esv.peak.el})")
            chk.ok(near(pk["az"], 15, 0.5) and near(pk["el"], -10, 0.5), "the hotspot is still in the right place",
                   f"{pk['az']:.2f}, {pk['el']:.2f}")
            chk.ok(page.evaluate("__esv.holdText(2500)") == "take the three points again",
                   "with no levels, holding for 2 s takes the three points again, as in 0.2")
            direction["old"] = False
            chk.ok(not errors, "no page errors with the old maps", "; ".join(errors)[:300])


            hp.stop()                                                # helper closed
            page.wait_for_function("!__esv.stream.connected", timeout=10000)
            page.wait_for_timeout(1500)
            chk.ok(page.evaluate("__esv.state") == "live" and "helper" in page.evaluate("document.getElementById('liveStatus').textContent"),
                   "when the helper is closed, the page keeps running and says it lost the helper",
                   page.evaluate("document.getElementById('liveStatus').textContent"))
            stop_sender.set()
            ctx3.close()

        browser.close()

    srv.shutdown()
    print(f"\n{chk.n - chk.bad} of {chk.n} checks passed")
    sys.exit(1 if chk.bad else 0)


if __name__ == "__main__":
    main()
