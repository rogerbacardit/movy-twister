#!/usr/bin/env python3
"""probe.py against a pretend Move: python3 scripts/usb-host/test_probe.py

What matters most is the way back: however the test ends, the Move must finish
in standalone mode, as a USB gadget, with a normal Movy running."""
import os
import struct
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.dont_write_bytecode = True
import probe  # noqa: E402

SAVED = {k: getattr(probe, k) for k in (
    "now", "sleep", "exists", "mkdir", "rmdir", "read", "write", "remove", "run", "sh", "pids",
    "kill", "bus", "usb_ids", "log", "spawn_watchdog")}


class FakeMove:
    """The parts of a Move the probe touches, with time that only sleep moves."""

    def __init__(self, flips=True, accepts=True, spi_dies=False, overlay_ok=True, cable=False):
        self.flips, self.accepts, self.spi_dies = flips, accepts, spi_dies
        self.overlay_ok, self.cable = overlay_ok, cable
        self.t, self.mode, self.tree, self.bound = 0.0, 1, "otg", True
        self.gadget, self.overlay, self.applied = probe.DEV, False, False
        self.movy, self.bus_on, self.stuck = True, False, False
        self.files, self.said, self.touched = set(), [], []
        for name in SAVED:
            if hasattr(self, "do_" + name):
                setattr(probe, name, getattr(self, "do_" + name))

    def do_now(self): return self.t
    def do_sleep(self, s): self.t += s
    def do_log(self, msg): self.said.append(msg)
    def do_spawn_watchdog(self): pass
    def do_mkdir(self, p): self.overlay = True; self.touched.append(p)
    def do_kill(self, pid, sig): pass

    def do_rmdir(self, p):
        assert not self.bound, "the overlay goes away with the driver unbound"
        self.overlay = self.applied = False
        self.tree = "otg"

    def do_exists(self, p):
        if p == probe.OVERLAY: return self.overlay
        if p == probe.DRV + "/" + probe.DEV: return self.bound
        if p in (probe.FLAG, probe.DONE): return p in self.files
        return True

    def do_read(self, p):
        return {probe.GADGET: self.gadget, probe.DBG + "/dr_mode": self.tree if self.bound else "",
                probe.OVERLAY + "/status": "applied" if self.applied else "unapplied",
                probe.UDC_STATE: "configured" if self.cable else "not attached",
                probe.DBG + "/regdump": "GINTSTS = 0x0440802%d" % (self.tree == "host")}.get(p, "")

    def do_write(self, p, data):
        self.touched.append(p)
        if p == probe.GADGET:
            assert data == "\n" or (self.bound and self.tree == "otg"), "the gadget needs dwc2 as a device"
            self.gadget = data.strip()
        elif p == probe.DRV + "/unbind":
            assert self.bound and not self.gadget, "unbinding dwc2 under a bound gadget wedges its name"
            self.bound = False
        elif p == probe.DRV + "/bind":
            assert not self.bound
            self.bound = True
        elif p == probe.OVERLAY + "/dtbo":
            assert not self.bound, "the overlay is applied with the driver unbound"
            self.applied = self.overlay_ok
            if self.overlay_ok: self.tree = "host"
        elif p in (probe.FLAG, probe.DONE):
            self.files.add(p)

    def do_remove(self, p): self.files.discard(p)
    def do_pids(self, name): return [42] if name == "movy-host" and (self.movy or self.stuck) else []

    def do_run(self, *cmd):
        self.t += 1
        if cmd == (probe.INIT, "stop"):
            self.stuck = self.spi_dies and self.mode == 2
            self.movy = self.bus_on = False
        elif cmd == (probe.INIT, "start"):
            self.movy, self.bus_on = True, probe.FLAG in self.files

    def do_sh(self, *cmd):
        if cmd[0] == "ip": return "3: wlan0 inet 192.168.1.2/24"
        if cmd[0] != probe.CLI: return "x"
        if self.movy or self.stuck: return "Can't open device"
        was, self.mode = self.mode, 1
        return "Control mode is already standalone" if was == 1 else "Setting control mode: standalone"

    def do_bus(self, line):
        if not self.bus_on or (self.spi_dies and self.mode == 2): raise OSError("refused")
        if line == "STATE": return "OK frame=%d running=1 engine_ready=1 late_frames=0" % (self.t * probe.FPS)
        assert line.startswith("UI_EVAL move_midi_internal_send([4, 240, 0, 33, 4, 29, 1, 1, 7, 70, ")
        if self.accepts: self.mode = int(line.split(", ")[10])
        return "OK true"

    def do_usb_ids(self):
        if not self.bound: return set()
        up = self.tree == "host" and self.mode == 2 and self.flips
        return {"1d6b:0002"} | ({probe.HUB, probe.XMOS} if up else set())

    def stock(self):
        return (self.mode, self.tree, self.bound, self.gadget, self.overlay, self.movy, self.bus_on,
                probe.FLAG in self.files) == (1, "otg", True, probe.DEV, False, True, False, False)


class Probe(unittest.TestCase):
    def setUp(self):
        self.euid, os.geteuid = os.geteuid, lambda: 0

    def tearDown(self):
        os.geteuid = self.euid
        for k, v in SAVED.items(): setattr(probe, k, v)

    def test_message_matches_the_one_movy_already_sends(self):
        # host/audio.c's power-button ack, known good on the hardware.
        self.assertEqual(bytes(probe.packets(0x39, 0x02)).hex(), "04f00021" "041d0101" "073902f7")
        self.assertEqual(bytes(probe.packets(0x46, 0x02)).hex(), "04f00021" "041d0101" "074602f7")
        self.assertEqual(bytes(probe.packets(0x47)).hex(), "04f00021" "041d0101" "0647f700")

    def test_overlay_changes_one_property(self):
        b = probe.overlay()
        magic, total, st, strs, rsv, ver, compat, _, nstr, nst = struct.unpack(">10I", b[:40])
        self.assertEqual((magic, total, ver, compat, rsv), (0xD00DFEED, len(b), 17, 16, 40))
        self.assertEqual((st + nst, strs + nstr), (strs, len(b)))
        path, props, i = [], {}, st
        while True:
            tok = struct.unpack(">I", b[i:i + 4])[0]
            i += 4
            if tok == 1:
                e = b.index(b"\0", i)
                path.append(b[i:e].decode())
                i = (e + 4) & ~3
            elif tok == 2:
                path.pop()
            elif tok == 3:
                n, off = struct.unpack(">II", b[i:i + 8])
                name = b[strs + off:b.index(b"\0", strs + off)].decode()
                props["/".join(path) + ":" + name] = b[i + 8:i + 8 + n]
                i = (i + 8 + n + 3) & ~3
            else:
                self.assertEqual((tok, path, i), (9, [], strs))
                break
        self.assertEqual(props, {"/fragment@0:target-path": b"/soc/usb@7e980000\0",
                                 "/fragment@0/__overlay__:dr_mode": b"host\0"})

    def test_go(self):
        m = FakeMove()
        self.assertTrue(probe.run_probe().startswith("GO: Linux sees the hub and the XMOS"))
        self.assertTrue(m.stock())
        self.assertIn("the Move is back to normal", m.said)

    def test_no_go_tells_whether_the_xmos_took_the_mode(self):
        m = FakeMove(flips=False)
        self.assertIn("had accepted", probe.run_probe())
        self.assertTrue(m.stock())
        m = FakeMove(flips=False, accepts=False)
        self.assertIn("refused or ignored", probe.run_probe())
        self.assertTrue(m.stock())

    def test_a_refused_overlay_never_reaches_mode_2(self):
        m = FakeMove(overlay_ok=False)
        self.assertTrue(probe.run_probe().startswith("NO RESULT"))
        self.assertTrue(m.stock())

    def test_a_wedged_movy_is_reported_not_hidden(self):
        m = FakeMove(spi_dies=True)
        self.assertTrue(probe.run_probe().startswith("HALF"))
        self.assertTrue(any(s.startswith("NOT BACK TO NORMAL") for s in m.said))
        # The rest was still put back, so a power cycle finds nothing odd.
        self.assertEqual((m.tree, m.gadget, m.overlay, probe.FLAG in m.files), ("otg", probe.DEV, False, False))

    def test_refuses_with_a_computer_plugged_in(self):
        m = FakeMove(cable=True)
        self.assertIsNone(probe.run_probe())
        self.assertEqual(m.touched, [])

    def test_restore_finishes_a_run_that_died_half_way(self):
        m = FakeMove()
        m.gadget, m.bound, m.overlay, m.applied, m.tree, m.mode, m.bus_on = "", True, True, True, "host", 2, True
        m.files.add(probe.FLAG)
        _, problems = probe.restore()
        self.assertEqual(problems, [])
        self.assertTrue(m.stock())

    def test_restore_on_a_healthy_move_only_restarts_movy(self):
        m = FakeMove()
        already, problems = probe.restore()
        self.assertEqual((already, problems, m.touched), (True, [], []))
        self.assertTrue(m.stock())


if __name__ == "__main__":
    unittest.main()
