"""Grafikkarten-Umgebung für TTML Auto-Sync.

Die normale App-Umgebung (uv, PyPI) enthält PyTorch nur für den Prozessor. Für die Grafikkarte braucht es eine
eigene PyTorch-Version: AMD Radeon -> ROCm (von repo.amd.com), Nvidia -> CUDA (von download.pytorch.org).
Diese Datei erkennt die Grafikkarte, richtet die zweite Umgebung ein (einmalig, ca. 4 GB) und sagt, womit die App
gestartet werden muss. Die normale Umgebung bleibt unverändert (sicherer Rückfall).
"""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

NO_WINDOW = 0x08000000 if os.name == "nt" else 0
ENV_DIR = Path(os.environ.get("LOCALAPPDATA") or tempfile.gettempdir()) / "TTML-AutoSync" / "gpu-env"
PYTHON = "3.12"
# alle übrigen Pakete der App (wie im Skript-Kopf von autosync_gui.py, ohne torch/torchaudio)
PACKAGES = ["faster-whisper", "mutagen", "demucs", "numpy", "num2words", "tkinterdnd2", "qwen-asr", "audio-separator[cpu]",
            "audioread"]
# AMD: PyTorch für Windows mit ROCm (https://rocm.docs.amd.com/.../pytorch/install.html)
AMD_INDEX = "https://repo.amd.com/rocm/whl-multi-arch/"
AMD_TORCH = "2.12.0+rocm7.14.1"
AMD_AUDIO = "2.11.0+rocm7.14.1"
AMD_VISION = "0.27.0+rocm7.14.1"  # passend zu torch; sonst holt audio-separator eine CPU-Version (Qwen bricht)
NVIDIA_INDEX = "https://download.pytorch.org/whl/cu128"
NVIDIA_TORCH = "2.8.0"
NVIDIA_VISION = "0.23.0"
# Radeon-Modell -> Grafikchip-Architektur (für das passende ROCm-Paket)
AMD_ARCH = [(r"RX 79\d\d", "gfx1100"), (r"RX 7[78]\d\d", "gfx1101"), (r"RX 76\d\d", "gfx1102"),
            (r"RX 90[67]\d", "gfx1201"), (r"RX 906\d", "gfx1200"), (r"PRO W79\d\d", "gfx1100"),
            (r"PRO W78\d\d", "gfx1101"), (r"PRO W77\d\d", "gfx1101")]


def graphics_cards():
    """Namen der Grafikkarten (Windows)."""
    try:
        out = subprocess.run(["powershell", "-NoProfile", "-Command",
                              "(Get-CimInstance Win32_VideoController).Name"], capture_output=True, text=True,
                             timeout=20, creationflags=NO_WINDOW).stdout
        return [l.strip() for l in out.splitlines() if l.strip()]
    except Exception:
        return []


def detect():
    """(Hersteller "nvidia"/"amd"/None, Kartenname, AMD-Architektur oder None, Hinweis)."""
    cards = graphics_cards()
    for c in cards:
        if "nvidia" in c.lower():
            return "nvidia", c, None, ""
    for c in cards:
        if "radeon" in c.lower() or "amd" in c.lower():
            for pat, arch in AMD_ARCH:
                if re.search(pat, c, re.I):
                    return "amd", c, arch, ""
    amd = [c for c in cards if "radeon" in c.lower()]
    if amd:
        return None, amd[0], None, (f"{amd[0]} wird von PyTorch-ROCm unter Windows nicht unterstützt "
                                    f"(nur Radeon RX 7000/9000 und PRO W7000).")
    return None, cards[0] if cards else "", None, "Keine Nvidia- oder passende AMD-Grafikkarte gefunden."


def python_exe(gui=False):
    """Python der GPU-Umgebung (pythonw = ohne Konsolenfenster) oder None, wenn nicht eingerichtet."""
    p = ENV_DIR / "Scripts" / ("pythonw.exe" if gui else "python.exe")
    return p if p.exists() and (ENV_DIR / "gpu.json").exists() else None


def info():
    try:
        return json.loads((ENV_DIR / "gpu.json").read_text(encoding="utf-8"))
    except Exception:
        return {}


def find_uv():
    uv = shutil.which("uv")
    if uv:
        return uv
    for c in [Path.home() / ".local" / "bin" / "uv.exe", Path.home() / ".cargo" / "bin" / "uv.exe",
              Path(os.environ.get("LOCALAPPDATA", "")) / "Programs" / "uv" / "uv.exe"]:
        if c.exists():
            return str(c)
    return None


def _run(cmd, log, check_cancel):
    """Befehl ausführen, Ausgabe zeilenweise ins Protokoll, abbrechbar."""
    log("  > " + " ".join(str(c) for c in cmd[:6]) + (" ..." if len(cmd) > 6 else ""))
    p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, creationflags=NO_WINDOW,
                         text=True, encoding="utf-8", errors="replace")
    last = ""
    for line in p.stdout:
        line = line.rstrip()
        if check_cancel():
            p.kill()
            raise RuntimeError("abgebrochen")
        if line and line != last and not line.startswith(" + "):
            log("    " + line[:160])
            last = line
    if p.wait() != 0:
        raise RuntimeError(f"Befehl fehlgeschlagen (Code {p.returncode})")


def install(log=print, check_cancel=lambda: False):
    """GPU-Umgebung einrichten. Gibt (True, Meldung) oder (False, Fehlermeldung) zurück."""
    vendor, card, arch, hint = detect()
    if not vendor:
        return False, hint
    uv = find_uv()
    if not uv:
        return False, "uv wurde nicht gefunden (wird zum Einrichten gebraucht)."
    log(f"GPU-Umgebung einrichten für: {card} ({'ROCm ' + arch if vendor == 'amd' else 'CUDA'})")
    log(f"  Ordner: {ENV_DIR}  (einmalig ca. 4 GB Download, das dauert einige Minuten)")
    try:
        if ENV_DIR.exists():
            shutil.rmtree(ENV_DIR, ignore_errors=True)
        ENV_DIR.parent.mkdir(parents=True, exist_ok=True)
        _run([uv, "venv", "--python", PYTHON, str(ENV_DIR)], log, check_cancel)
        py = str(ENV_DIR / "Scripts" / "python.exe")
        if vendor == "amd":
            torch = [f"torch[device-{arch}]=={AMD_TORCH}", f"torchaudio=={AMD_AUDIO}",
                     f"torchvision[device-{arch}]=={AMD_VISION}"]
            _run([uv, "pip", "install", "--python", py, "--index-url", AMD_INDEX] + torch, log, check_cancel)
        else:
            torch = [f"torch=={NVIDIA_TORCH}", f"torchaudio=={NVIDIA_TORCH}", f"torchvision=={NVIDIA_VISION}"]
            _run([uv, "pip", "install", "--python", py, "--index-url", NVIDIA_INDEX] + torch, log, check_cancel)
        # übrige Pakete von PyPI; das schon installierte GPU-PyTorch bleibt dabei erhalten
        _run([uv, "pip", "install", "--python", py] + PACKAGES, log, check_cancel)
        log("  Prüfe die Grafikkarte ...")
        out = subprocess.run([py, "-c", "import torch;print(torch.cuda.is_available());"
                                        "print(max(range(torch.cuda.device_count()),key=lambda i:"
                                        "torch.cuda.get_device_properties(i).total_memory) if torch.cuda.is_available() else -1)"],
                             capture_output=True, text=True, timeout=300, creationflags=NO_WINDOW).stdout.split()
        if not out or out[0] != "True":
            return False, ("PyTorch sieht die Grafikkarte nicht. Evtl. ist der Grafiktreiber zu alt "
                           "(AMD: aktuellen Adrenalin-Treiber installieren).")
        (ENV_DIR / "gpu.json").write_text(json.dumps({"vendor": vendor, "card": card, "arch": arch}),
                                          encoding="utf-8")
        return True, f"GPU-Umgebung fertig ({card})."
    except Exception as e:
        return False, f"Einrichtung fehlgeschlagen: {e}"


def running_in_gpu_env():
    try:
        return Path(sys.executable).resolve().parent.parent == ENV_DIR.resolve()
    except Exception:
        return False
