#!/usr/bin/env python3
"""Task 97 harness — the signing-bridge helper auto-starts in the background.

Covers bridge/pdfbridge.py v1.1.0:
  A1  --help exposes the four auto-start flags
  A2  dry-run artifacts for all three OS flavors: windows .vbs (pythonw,
      hidden style 0), macOS LaunchAgent plist (RunAtLoad), Linux freedesktop
      .desktop (Terminal=false) — content invariants only, nothing written
  A3  REAL install on this host → artifact exists at the host path,
      --autostart-status reports installed=true → --uninstall-autostart
      removes it (status back to installed=false)
  A4  single-instance guard: with a live helper on a port, a second instance
      exits 0 printing "already running" instead of crashing on EADDRINUSE
  A5  the helper serves /bridge/v1/health WITHOUT any token (503 JSON
      ok:false, "library" mentioned) — an autostarted helper sits quietly
      until the token is inserted
  A6  --autostart-status.bridge_running tracks the live port (true while up,
      false after kill)
  A7  ask_pin() honors PDFBRIDGE_PIN (env wins, no prompt)

Run:  python3 scripts/verify_bridge_autostart.py
"""
import json
import os
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BRIDGE = os.path.join(ROOT, "bridge", "pdfbridge.py")
sys.path.insert(0, os.path.dirname(BRIDGE))
import pdfbridge as pb  # noqa: E402

PASS = 0
FAIL = 0


def ok(name):
    global PASS
    PASS += 1
    print(f"PASS: {name}")


def bad(name, detail=""):
    global FAIL
    FAIL += 1
    print(f"FAIL: {name}" + (f" — {detail}" if detail else ""))


def check(name, cond, detail=""):
    ok(name) if cond else bad(name, detail)
    return bool(cond)


def run_cli(*args):
    return subprocess.run([sys.executable, BRIDGE, *args], capture_output=True, text=True, timeout=60)


def wait_port(port, timeout=8.0):
    end = time.time() + timeout
    while time.time() < end:
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=0.5):
                return True
        except OSError:
            time.sleep(0.1)
    return False


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


def health(port):
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/bridge/v1/health", timeout=2.0) as r:
            return r.status, json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read().decode("utf-8"))


# A1 --help exposes the flags
h = run_cli("--help").stdout
check("A1a --help: --install-autostart", "--install-autostart" in h)
check("A1b --help: --uninstall-autostart", "--uninstall-autostart" in h)
check("A1c --help: --autostart-status", "--autostart-status" in h)
check("A1d --help: --autostart-dry-run", "--autostart-dry-run" in h)

# A2 dry-run artifacts (content only — nothing written anywhere)
win = run_cli("--autostart-dry-run", "windows")
check("A2a windows dry-run exit 0", win.returncode == 0, win.stderr[:200])
check("A2b windows vbs hidden style 0", ", 0, False" in win.stdout)
check("A2c windows vbs targets Startup folder", "Start Menu" in win.stdout and "Startup" in win.stdout and "pdfbridge.vbs" in win.stdout)
check("A2d windows vbs Run line present", 'sh.Run """' in win.stdout)
# pythonw substitution unit-tested directly (host interpreter on Linux is python3):
_real_exec = sys.executable
sys.executable = r"C:\Python312\python.exe"
try:
    _wp, _wc, _wn = pb._autostart_artifact("windows")
finally:
    sys.executable = _real_exec
check("A2e pythonw substituted from python.exe", "C:\\Python312\\pythonw.exe" in _wc, _wc)
check("A2f vbs quotes exe and script", 'pythonw.exe"" ""' in _wc, _wc)
mac = run_cli("--autostart-dry-run", "macos")
check("A2g macos dry-run exit 0", mac.returncode == 0, mac.stderr[:200])
check("A2h macos plist RunAtLoad", "<key>RunAtLoad</key><true/>" in mac.stdout)
check("A2i macos plist label", "com.pdfeditor.pdfbridge" in mac.stdout)
check("A2j macos plist path", "Library/LaunchAgents/com.pdfeditor.pdfbridge.plist" in mac.stdout)
lin = run_cli("--autostart-dry-run", "linux")
check("A2k linux dry-run exit 0", lin.returncode == 0, lin.stderr[:200])
check("A2l linux desktop Terminal=false", "Terminal=false" in lin.stdout)
check("A2m linux desktop Exec carries python + script", "Exec=" in lin.stdout and "pdfbridge.py" in lin.stdout)
check("A2n linux desktop path", "/.config/autostart/pdfbridge.desktop" in lin.stdout)
check("A2o dry-run wrote nothing", not os.path.exists(os.path.join(os.path.expanduser("~/.config"), "autostart", "pdfbridge.desktop")))

# A3 real install → status → uninstall (on THIS host's flavor)
run_cli("--uninstall-autostart")  # clean slate, idempotent
ins = run_cli("--install-autostart")
check("A3a install exit 0", ins.returncode == 0, ins.stderr[:200])
st = json.loads(run_cli("--autostart-status").stdout)
check("A3b status installed=true", st["installed"] is True, json.dumps(st))
check("A3c artifact exists on disk", st["artifact"] and os.path.isfile(st["artifact"]))
check("A3d artifact references this script", "pdfbridge.py" in open(st["artifact"], encoding="utf-8").read())
un = run_cli("--uninstall-autostart")
check("A3e uninstall exit 0", un.returncode == 0, un.stderr[:200])
st2 = json.loads(run_cli("--autostart-status").stdout)
check("A3f status installed=false after uninstall", st2["installed"] is False and st2["artifact"] is None, json.dumps(st2))

# A4/A5/A6 — live helper: single-instance guard, tokenless health, status
p = free_port()
inst1 = subprocess.Popen([sys.executable, BRIDGE, "--port", str(p)],
                         stdout=subprocess.PIPE, stderr=subprocess.PIPE)
try:
    check("A4a first instance binds the port", wait_port(p))
    inst2 = subprocess.run([sys.executable, BRIDGE, "--port", str(p)],
                           capture_output=True, text=True, timeout=30)
    check("A4b second instance exits 0", inst2.returncode == 0, f"rc={inst2.returncode} {inst2.stderr[:200]}")
    check("A4c second instance says already running", "already running" in inst2.stdout, inst2.stdout[:200])

    code, body = health(p)
    check("A5a health answers 503 without a token", code == 503, f"code={code}")
    check("A5b 503 body ok:false + library hint", body.get("ok") is False and "library" in str(body.get("error", "")), json.dumps(body))

    st3 = json.loads(run_cli("--autostart-status", "--port", str(p)).stdout)
    check("A6a status bridge_running=true (live)", st3["bridge_running"] is True, json.dumps(st3))
finally:
    inst1.terminate()
    try:
        inst1.wait(timeout=5)
    except subprocess.TimeoutExpired:
        inst1.kill()
time.sleep(0.4)
st4 = json.loads(run_cli("--autostart-status", "--port", str(p)).stdout)
check("A6b status bridge_running=false (killed)", st4["bridge_running"] is False, json.dumps(st4))

# A7 ask_pin honors PDFBRIDGE_PIN (no prompt, no GUI)
os.environ["PDFBRIDGE_PIN"] = "env-pin-42"
try:
    check("A7 ask_pin PDFBRIDGE_PIN wins", pb.ask_pin("x: ") == "env-pin-42")
except Exception as e:  # pragma: no cover
    bad("A7 ask_pin PDFBRIDGE_PIN wins", repr(e))
del os.environ["PDFBRIDGE_PIN"]

print("----------------------------------------")
print(f"RESULT: {PASS} PASS / {FAIL} FAIL")
sys.exit(0 if FAIL == 0 else 1)
