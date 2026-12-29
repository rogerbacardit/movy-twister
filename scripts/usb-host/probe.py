#!/usr/bin/env python3
"""USB host probe: can the Move's Linux side drive a sound card on USB-C?

Phase 0 of plans/2026-12-29-usb-multichannel-audio.md. Runs ON the Move, as
root, over Wi-Fi, with NOTHING plugged into USB-C. scripts/usb-host-probe.sh
ships it and starts it.

  probe.py check     read-only: is everything the run needs in place?
  probe.py run       the test, about 2 min; puts everything back by itself
  probe.py restore   puts everything back by hand

Three things have to be true at the same time:
 1. The XMOS takes control mode 2 ("cmIsUsbHost" in Ableton's MoveXmosCli) and
    the internal USB2533 hub then hangs from the CM4 instead of from USB-C.
 2. dwc2 works as a host. It is dr_mode=otg with the ID pin on "device", so the
    role is forced by a device-tree overlay, applied live and taken away after.
 3. Movy keeps running on SPI meanwhile. The control modes exclude each other,
    and mode 1 (standalone) is the only one Movy is known to work in.

Ableton's `MoveXmosCli --set-control-mode standalone` is the judge and the way
back: it asks the XMOS first, and answers "already" when the mode was 1. It
needs the SPI device, so it only runs while Movy is stopped.
"""
import glob
import os
import re
import signal
import socket
import struct
import subprocess
import sys
import time

DEV = "fe980000.usb"
DRV = "/sys/bus/platform/drivers/dwc2"
DBG = "/sys/kernel/debug/usb/" + DEV
UDC_STATE = "/sys/class/udc/" + DEV + "/state"
GADGET = "/sys/kernel/config/usb_gadget/g1/UDC"
OVERLAYS = "/sys/kernel/config/device-tree/overlays"
OVERLAY = OVERLAYS + "/movy-usbhost"
FLAG = "/dev/shm/.movy-testbus"
INIT = "/etc/init.d/move"
CLI = "/opt/move/MoveXmosCli"
MOVY = "/data/UserData/schwung/modules/tools/movy/movy-host"
DIR = "/data/UserData/movy-usbhost"
DONE = DIR + "/done"
HUB, XMOS = "0424:2533", "2982:1958"
NAMES = {HUB: "internal hub", XMOS: "Move's own XMOS", "1d6b:0002": "root hub"}
HOLD_S, WATCHDOG_S = 25, 240
FPS = 44100 / 128


class Fail(Exception):
    pass


# --- everything that touches the Move; test_probe.py replaces these ----------
now, sleep = time.monotonic, time.sleep
exists, mkdir, rmdir = os.path.exists, os.mkdir, os.rmdir


def read(path):
    try:
        with open(path, "rb") as f:
            return f.read().decode(errors="replace").strip("\0\n ")
    except OSError:
        return ""


def write(path, data):
    with open(path, "wb", buffering=0) as f:
        f.write(data if isinstance(data, bytes) else data.encode())


def remove(path):
    if os.path.exists(path):
        os.remove(path)


def run(*cmd):
    """No pipes: a daemon the command starts would hold them open."""
    subprocess.run(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                   stderr=subprocess.DEVNULL, timeout=30)


def sh(*cmd):
    p = subprocess.run(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                       stderr=subprocess.STDOUT, timeout=20)
    return p.stdout.decode(errors="replace").strip()


def pids(name):
    return [int(p.split("/")[2]) for p in glob.glob("/proc/[0-9]*/comm") if read(p) == name]


def kill(pid, sig):
    try:
        os.kill(pid, sig)
    except ProcessLookupError:
        pass


def bus(line):
    """One command on movy-host's test bus (docs/standalone/testbus.md)."""
    with socket.create_connection(("127.0.0.1", 47777), 8) as s:
        s.sendall(line.encode() + b"\n")
        return s.makefile("r", errors="replace").readline().strip()


def usb_ids():
    return {read(p) + ":" + read(p[:-6] + "Product") for p in glob.glob("/sys/bus/usb/devices/*/idVendor")}


# --- pure parts --------------------------------------------------------------
def packets(*body):
    """An XMOS SysEx as USB-MIDI packets on cable 0, like host/audio.c's ack."""
    msg = [0xF0, 0x00, 0x21, 0x1D, 0x01, 0x01, *body, 0xF7]
    out = []
    for i in range(0, len(msg), 3):
        part = msg[i:i + 3]
        # 4 = the SysEx goes on; 5, 6, 7 = it ends here with 1, 2, 3 bytes.
        out += [4 if i + 3 < len(msg) else 4 + len(part), *part, *[0] * (3 - len(part))]
    return out


def overlay():
    """A device-tree overlay with one change: dr_mode = "host" on the USB
    controller. Assembled here because neither the Move nor the Mac has dtc."""
    names = bytearray()

    def u32(v):
        return struct.pack(">I", v)

    def pad(b):
        return b + b"\0" * (-len(b) % 4)

    def begin(name):
        return u32(1) + pad(name.encode() + b"\0")

    def prop(name, value):
        key = name.encode() + b"\0"
        if key not in names:
            names.extend(key)
        value = value.encode() + b"\0"
        return u32(3) + u32(len(value)) + u32(names.index(key)) + pad(value)

    end = u32(2)
    body = (begin("") + begin("fragment@0") + prop("target-path", "/soc/usb@7e980000")
            + begin("__overlay__") + prop("dr_mode", "host") + end + end + end + u32(9))
    head = 40 + 16   # the header, then an empty memory reserve map
    return (struct.pack(">10I", 0xD00DFEED, head + len(body) + len(names), head, head + len(body),
                        40, 17, 16, 0, len(names), len(body)) + b"\0" * 16 + body + bytes(names))


# --- steps -------------------------------------------------------------------
def log(msg):
    print(time.strftime("%H:%M:%S ") + msg, flush=True)


def wait(cond, secs, what):
    end = now() + secs
    while not cond():
        if now() > end:
            raise Fail("timeout: " + what)
        sleep(0.25)


def state():
    """Movy's own health, {} when its bus does not answer."""
    try:
        return dict(f.split("=", 1) for f in bus("STATE").split()[1:] if "=" in f)
    except OSError:
        return {}


def set_mode(mode):
    reply = bus("UI_EVAL move_midi_internal_send(%s)" % packets(0x46, mode))
    if reply != "OK true":
        raise Fail("Movy did not take the mode message: " + reply)


def judge():
    """Standalone mode through Ableton's tool. True = the XMOS already was."""
    out = sh(CLI, "--set-control-mode", "standalone")
    log("MoveXmosCli: " + " | ".join(out.splitlines()))
    if "already" in out:
        return True
    if not out or re.search(r"Failed|Error|Can't", out):
        raise Fail("MoveXmosCli could not set standalone mode")
    return False


def stop_movy():
    run(INIT, "stop")
    # A boot-door movy-host is not always the launcher's child
    # (test-device/transport-standalone.ts, adoptForeignHost).
    for p in pids("movy-host"):
        kill(p, signal.SIGTERM)
    try:
        wait(lambda: not pids("movy-host"), 15, "Movy did not stop")
    except Fail:
        # Nothing supervises it any more, so nothing is handed over wrongly.
        for p in pids("movy-host"):
            kill(p, signal.SIGKILL)
        wait(lambda: not pids("movy-host"), 5, "Movy does not die: it is stuck in SPI")


def start_movy(with_bus):
    if with_bus:
        write(FLAG, "")
        run("chown", "ableton:users", FLAG)
    run(INIT, "start")
    wait(lambda: pids("movy-host"), 40, "Movy did not start")
    if with_bus:
        wait(lambda: state().get("running") == "1" and state().get("engine_ready") == "1",
             40, "Movy's test bus does not answer")
        remove(FLAG)   # read once, at start; left behind it changes how Movy closes


def usb_role(host):
    if read(GADGET):
        write(GADGET, "\n")
    if exists(DRV + "/" + DEV):
        write(DRV + "/unbind", DEV)
    if host:
        mkdir(OVERLAY)
        write(OVERLAY + "/dtbo", overlay())
        if read(OVERLAY + "/status") != "applied":
            raise Fail("the kernel refused the overlay")
    elif exists(OVERLAY):
        rmdir(OVERLAY)
    write(DRV + "/bind", DEV)
    want = "host" if host else "otg"
    wait(lambda: read(DBG + "/dr_mode") == want, 5, "dwc2 did not come back as " + want)
    if not host:
        write(GADGET, DEV)


def in_host_mode():
    m = re.search(r"GINTSTS = (0x[0-9a-f]+)", read(DBG + "/regdump"))
    return bool(m and int(m.group(1), 16) & 1)


def observe():
    base = usb_ids()
    log("controller in host mode: %s; USB devices: %s" % (in_host_mode(), " ".join(sorted(base)) or "none"))
    s0, t0, seen = state(), now(), {}
    set_mode(2)
    log("mode 2 sent. NOW, FOR %d s: play the pads, turn a knob, listen, look at the screen" % HOLD_S)
    while now() - t0 < HOLD_S:
        for i in usb_ids() - base - set(seen):
            seen[i] = now() - t0
            log("  +%.1f s  %s  %s" % (seen[i], i, NAMES.get(i, "")))
        sleep(0.25)
    s1 = state()
    secs = now() - t0
    fps = (int(s1.get("frame", 0)) - int(s0.get("frame", 0))) / secs if s1 else 0.0
    late = int(s1.get("late_frames", 0)) - int(s0.get("late_frames", 0)) if s1 else -1
    log("Movy meanwhile: %.0f frames/s (normal: %.0f), %d late" % (fps, FPS, late))
    if seen:
        write(DIR + "/lsusb.txt", sh("lsusb", "-t") + "\n\n" + sh("lsusb", "-v"))
    write(DIR + "/dmesg.txt", "\n".join(sh("dmesg").splitlines()[-80:]))
    return {"seen": seen, "spi": fps > FPS * 0.97, "late": late}


def restore(ask_xmos=False):
    """Everything back to stock; each step runs even when an earlier one failed.
    ask_xmos leaves the mode alone, so that Ableton's tool can tell whether the
    XMOS had taken mode 2. Returns (the tool's answer, the problems)."""
    problems = []

    def step(what, fn):
        try:
            return fn()
        except Exception as e:   # noqa: BLE001 - the next step must still run
            problems.append("%s: %s" % (what, e))
            log("PROBLEM, %s: %s" % (what, e))

    if not ask_xmos and state():
        def mode_back():
            set_mode(1)
            wait(lambda: HUB not in usb_ids(), 5, "the hub did not turn back")
        step("mode 1", mode_back)
    if exists(OVERLAY) or read(DBG + "/dr_mode") != "otg" or not read(GADGET):
        step("USB back to normal", lambda: usb_role(False))
    step("stopping Movy", stop_movy)
    already = step("asking the XMOS", judge)
    step("removing the test flag", lambda: remove(FLAG))
    step("starting Movy", lambda: start_movy(False))
    return already, problems


def verdict(result, already, problems):
    if result is None:
        text = "NO RESULT: the test did not get as far as mode 2"
    elif HUB in result["seen"] and result["spi"]:
        text = "GO: Linux sees the hub%s and Movy kept running" % (" and the XMOS" if XMOS in result["seen"] else "")
    elif HUB in result["seen"]:
        text = "HALF: the hub turned round, but Movy lost its connection to the hardware"
    else:
        took = {True: "refused or ignored mode 2", False: "had accepted mode 2"}
        text = "NO-GO: the hub did not turn round (the XMOS %s)" % took.get(already, "could not be asked")
    log("VERDICT " + text)
    closing(problems)
    return text


def closing(problems):
    log("the Move is back to normal" if not problems else
        "NOT BACK TO NORMAL. Hold the power button to switch the Move off and on, then run `check`")


def check():
    wifi = re.search(r"inet ([0-9.]+)", sh("ip", "-4", "-o", "addr", "show", "wlan0"))
    copying = [n for n in ("tar", "scp", "rsync", "sftp-server") if pids(n)]
    rows = [
        ("running as root", os.geteuid() == 0, ""),
        ("overlays can be applied live", exists(OVERLAYS) and not exists(OVERLAY), ""),
        ("USB controller in its stock state", read(DBG + "/dr_mode") == "otg" and bool(read(GADGET)), ""),
        ("no computer on USB-C", read(UDC_STATE) != "configured", read(UDC_STATE)),
        ("Wi-Fi is up", bool(wifi), wifi.group(1) if wifi else ""),
        ("Movy is running", bool(pids("movy-host")), ""),
        ("this Movy can send the message", exists(MOVY) and "UI_EVAL: not built in" not in read(MOVY), ""),
        ("Ableton's tool is there", exists(CLI), ""),
        ("nobody is copying files", not copying, " ".join(copying)),
    ]
    for what, ok, detail in rows:
        log("%s  %s%s" % ("ok " if ok else "NO ", what, " (%s)" % detail if detail else ""))
    return all(ok for _, ok, _ in rows)


def interrupted(*_):
    raise Fail("interrupted")


def run_probe():
    if not check():
        log("nothing was changed")
        return None
    remove(DONE)
    spawn_watchdog()
    for s in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
        signal.signal(s, interrupted)
    result = None
    try:
        stop_movy()
        if not judge():
            log("note: the XMOS was not in standalone mode before the test")
        start_movy(True)
        usb_role(True)
        result = observe()
    except Exception as e:   # noqa: BLE001 - whatever it was, put things back
        log("STOPPED: %s" % e)
    for s in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
        signal.signal(s, signal.SIG_IGN)
    already, problems = restore(ask_xmos=result is not None and HUB not in result["seen"])
    write(DONE, "")
    return verdict(result, already, problems)


def spawn_watchdog():
    subprocess.Popen([sys.executable, os.path.abspath(__file__), "watchdog", str(os.getpid())],
                     stdin=subprocess.DEVNULL, start_new_session=True)


def watchdog(pid):
    """Its own process: puts things back if the run hangs or dies half way."""
    end = now() + WATCHDOG_S
    while now() < end and exists("/proc/%d" % pid):
        if exists(DONE):
            return
        sleep(1)
    if exists(DONE):
        return
    log("WATCHDOG: the run did not finish; putting things back")
    kill(pid, signal.SIGKILL)
    closing(restore()[1])
    log("END")


if __name__ == "__main__":
    action = sys.argv[1] if len(sys.argv) > 1 else "check"
    if action == "check":
        sys.exit(0 if check() else 2)
    elif action == "run":
        run_probe()
        log("END")
    elif action == "restore":
        closing(restore()[1])
        log("END")
    elif action == "watchdog":
        watchdog(int(sys.argv[2]))
    else:
        sys.exit(__doc__)
