"""Attach to the user's running WhatsApp Desktop and run code in its page.

WhatsApp Desktop for Windows is a WebView2 shell around WhatsApp Web. WebView2
honours WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS from the *launching process's*
environment, so starting WhatsApp ourselves with

    --remote-debugging-port=<pinned port> --remote-debugging-address=127.0.0.1

gives a Chrome DevTools Protocol endpoint for that one app instance only: no
admin rights, no registry policy, no effect on any other WebView2 app. Through
it we evaluate page.js inside the signed-in client, so reads go through the
official client's own session — there is no second linked device.

Consequences that shape this module:
  * WhatsApp must have been started BY US to have the endpoint. If it is already
    running without it (started by the user or at login) it has to be restarted
    once; that is done automatically unless WHATSAPP_AUTO_RESTART=0.
  * The endpoint is reachable by any local program while WhatsApp runs. It is
    bound to 127.0.0.1 only.
  * CDP serves many clients at once, so there is no daemon and no single-writer
    problem — only the launch/restart is serialized (a lock file), so two AI
    clients starting together do not both restart WhatsApp.

Environment:
  WHATSAPP_CDP_PORT      pinned debugging port (default 7585; 7583 Signal, 7584 Telegram)
  WHATSAPP_DATA_DIR      lock file + logs (default ~/.multimcp/whatsapp)
  WHATSAPP_AUTO_RESTART  "0" = never restart a running WhatsApp, fail with instructions instead
  WHATSAPP_ALLOW_SEND    "1" = server.py also registers send_message (read by server.py, not here)

CLI (used by the tray app; prints one JSON object):
  multimcp-whatsapp-bridge status       no side effects
  multimcp-whatsapp-bridge connect      start / restart WhatsApp with the endpoint if needed
  multimcp-whatsapp-bridge disconnect   restart WhatsApp normally, closing the endpoint
"""

from __future__ import annotations

import json
import os
import socket
import subprocess
import sys
import time
import urllib.request
from importlib import resources
from pathlib import Path

from websockets.sync.client import connect as ws_connect

HOST = "127.0.0.1"
PORT = int(os.environ.get("WHATSAPP_CDP_PORT", "7585"))
DATA_DIR = Path(os.environ.get("WHATSAPP_DATA_DIR") or (Path.home() / ".multimcp" / "whatsapp"))
AUTO_RESTART = os.environ.get("WHATSAPP_AUTO_RESTART", "1") != "0"

PACKAGE_NAME = "5319275A.WhatsAppDesktop"
PACKAGE_FAMILY = "5319275A.WhatsAppDesktop_cv1g1gvanyjgm"
EXE_NAME = "WhatsApp.Root.exe"
PAGE_HOST = "web.whatsapp.com"
BROWSER_ARGS_ENV = "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"

PORT_WAIT_S = 45.0  # WhatsApp process start -> debugging endpoint listening
READY_WAIT_S = 90.0  # endpoint up -> signed-in client has loaded its chat list
EVAL_TIMEOUT_S = 120.0
LOCK_STALE_S = 180.0

_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)
_NO_PROXY = urllib.request.build_opener(urllib.request.ProxyHandler({}))


class WhatsAppError(RuntimeError):
    """A condition the user can act on; the message is shown to them verbatim."""


def _log(msg: str) -> None:
    print(f"[multimcp-whatsapp] {msg}", file=sys.stderr, flush=True)


# --------------------------------------------------------------------------- #
# Windows process plumbing
# --------------------------------------------------------------------------- #


def _run(cmd: list[str], timeout: float = 30.0) -> str:
    try:
        r = subprocess.run(
            cmd, capture_output=True, text=True, timeout=timeout, stdin=subprocess.DEVNULL, creationflags=_NO_WINDOW
        )
        return r.stdout or ""
    except (OSError, subprocess.SubprocessError):
        return ""


def is_running() -> bool:
    out = _run(["tasklist", "/FI", f"IMAGENAME eq {EXE_NAME}", "/FO", "CSV", "/NH"], timeout=15)
    return EXE_NAME.lower() in out.lower()


_install_cache: dict | None = None


def install_info(refresh: bool = False) -> dict:
    """{'location': str, 'version': str} for WhatsApp Desktop, or {} if absent.

    The install path contains the version and changes on every Store update, so
    it is looked up, never stored in a config file.
    """
    global _install_cache
    if _install_cache is not None and not refresh:
        return _install_cache
    out = _run(
        [
            "powershell.exe",
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            f"$p = Get-AppxPackage -Name {PACKAGE_NAME} | Select-Object -First 1; "
            "if ($p) { $p.InstallLocation; $p.Version }",
        ]
    )
    lines = [ln.strip() for ln in out.splitlines() if ln.strip()]
    _install_cache = {"location": lines[0], "version": lines[1] if len(lines) > 1 else ""} if lines else {}
    return _install_cache


def _exe_path() -> str:
    info = install_info(refresh=True)
    if not info:
        raise WhatsAppError("WhatsApp Desktop is not installed on this computer. Install it from the Microsoft Store and sign in.")
    exe = os.path.join(info["location"], EXE_NAME)
    if not os.path.exists(exe):
        raise WhatsAppError(
            f"This WhatsApp Desktop build ({info.get('version') or 'unknown version'}) is not the WebView2 edition "
            "this connector supports. Update WhatsApp from the Microsoft Store."
        )
    return exe


def _kill() -> None:
    _run(["taskkill", "/IM", EXE_NAME, "/F"], timeout=20)
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline and is_running():
        time.sleep(0.5)
    time.sleep(1.0)  # let WebView2 release the profile lock before relaunch


def _user_environment() -> dict[str, str]:
    """The user's full, fresh environment (what Explorer would give a new app).

    We must NOT hand WhatsApp our own environment: AI clients start MCP servers
    with a stripped one (no ProgramData, no ProgramFiles(x86), ...). WhatsApp
    inherits whatever we pass and keeps it for as long as it runs — observed
    live: Windows components under it then created a literal "%ProgramData%"
    folder in the working directory. So build the real one from the user token.
    """
    try:
        import ctypes
        from ctypes import wintypes

        adv = ctypes.WinDLL("advapi32", use_last_error=True)
        k32 = ctypes.WinDLL("kernel32", use_last_error=True)
        uenv = ctypes.WinDLL("userenv", use_last_error=True)
        k32.GetCurrentProcess.restype = wintypes.HANDLE
        token = wintypes.HANDLE()
        # TOKEN_QUERY | TOKEN_DUPLICATE | TOKEN_IMPERSONATE
        if not adv.OpenProcessToken(wintypes.HANDLE(k32.GetCurrentProcess()), 0x0008 | 0x0002 | 0x0004, ctypes.byref(token)):
            raise OSError(ctypes.get_last_error())
        block = ctypes.c_void_p()
        try:
            if not uenv.CreateEnvironmentBlock(ctypes.byref(block), token, False):
                raise OSError(ctypes.get_last_error())
            env: dict[str, str] = {}
            addr = block.value
            while True:
                entry = ctypes.wstring_at(addr)
                if not entry:
                    break
                addr += (len(entry) + 1) * ctypes.sizeof(ctypes.c_wchar)
                name, sep, value = entry.partition("=") if not entry.startswith("=") else ("", "", "")
                if sep and name:
                    env[name] = value
            uenv.DestroyEnvironmentBlock(block)
        finally:
            k32.CloseHandle(token)
        if env.get("SystemRoot") or env.get("SYSTEMROOT"):
            return env
    except Exception as e:  # noqa: BLE001 — fall back rather than fail the launch
        _log(f"could not build the user environment ({e}); using a patched copy of ours")
    env = dict(os.environ)
    drive = env.get("SystemDrive", "C:")
    env.setdefault("ProgramData", drive + "\\ProgramData")
    env.setdefault("ALLUSERSPROFILE", env["ProgramData"])
    return env


def _launch_with_endpoint() -> None:
    env = _user_environment()
    env[BROWSER_ARGS_ENV] = f"--remote-debugging-port={PORT} --remote-debugging-address={HOST}"
    # Detached + out of the caller's job object: AI clients job-object their MCP
    # servers and would otherwise take WhatsApp down with them on exit.
    flags = subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.DETACHED_PROCESS | 0x01000000  # CREATE_BREAKAWAY_FROM_JOB
    exe = _exe_path()
    # Neutral working directory too — never the AI client's or a project folder.
    cwd = env.get("USERPROFILE") or os.path.expanduser("~")
    kw = dict(env=env, cwd=cwd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, close_fds=True)
    try:
        subprocess.Popen([exe], creationflags=flags, **kw)
    except OSError:
        subprocess.Popen([exe], creationflags=flags & ~0x01000000, **kw)
    _log(f"started WhatsApp Desktop with a debugging endpoint on {HOST}:{PORT}")


def _launch_normally() -> None:
    subprocess.Popen(
        ["explorer.exe", f"shell:AppsFolder\\{PACKAGE_FAMILY}!App"],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        creationflags=_NO_WINDOW,
    )


class _LaunchLock:
    """Cross-process mutex around start/restart (exclusive-create lock file)."""

    def __init__(self) -> None:
        self.path = DATA_DIR / "launch.lock"
        self.held = False

    def __enter__(self) -> "_LaunchLock":
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        deadline = time.monotonic() + LOCK_STALE_S
        while True:
            try:
                fd = os.open(self.path, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
                os.write(fd, str(os.getpid()).encode())
                os.close(fd)
                self.held = True
                return self
            except FileExistsError:
                try:
                    if time.time() - self.path.stat().st_mtime > LOCK_STALE_S:
                        self.path.unlink(missing_ok=True)
                        continue
                except OSError:
                    continue
                if time.monotonic() > deadline:
                    raise WhatsAppError("Another program is still starting WhatsApp Desktop — try again in a minute.")
                time.sleep(0.5)

    def __exit__(self, *exc) -> None:
        if self.held:
            try:
                self.path.unlink(missing_ok=True)
            except OSError:
                pass


# --------------------------------------------------------------------------- #
# CDP
# --------------------------------------------------------------------------- #


def _port_open() -> bool:
    """Is anything listening on our port? A refused localhost connect takes ~2s on
    Windows, so bound it — status must stay cheap when WhatsApp is not attached."""
    try:
        socket.create_connection((HOST, PORT), timeout=0.5).close()
        return True
    except OSError:
        return False


def _page_ws_url() -> str | None:
    """The WhatsApp page's CDP websocket URL, or None if the endpoint is down."""
    if not _port_open():
        return None
    try:
        with _NO_PROXY.open(f"http://{HOST}:{PORT}/json/list", timeout=3) as r:
            targets = json.loads(r.read().decode("utf-8", "replace"))
    except (OSError, ValueError):
        return None
    for t in targets:
        if t.get("type") == "page" and PAGE_HOST in (t.get("url") or ""):
            return t.get("webSocketDebuggerUrl")
    return None


def _endpoint_owner_is_foreign() -> bool:
    """Something answers on our port but it is not WhatsApp's page."""
    if not _port_open():
        return False
    try:
        with _NO_PROXY.open(f"http://{HOST}:{PORT}/json/version", timeout=3) as r:
            r.read()
        return _page_ws_url() is None
    except (OSError, ValueError):
        return False


_PAGE_JS: str | None = None


def _page_js() -> str:
    global _PAGE_JS
    if _PAGE_JS is None:
        _PAGE_JS = resources.files("multimcp_whatsapp").joinpath("page.js").read_text(encoding="utf-8")
    return _PAGE_JS


def _evaluate(ws_url: str, method: str, params: dict | None = None):
    expr = f"{_page_js()}\n  return await __wa[{json.dumps(method)}]({json.dumps(params or {})});\n}})()"
    with ws_connect(ws_url, max_size=None, open_timeout=10, close_timeout=2, proxy=None) as ws:
        ws.send(
            json.dumps(
                {
                    "id": 1,
                    "method": "Runtime.evaluate",
                    "params": {"expression": expr, "returnByValue": True, "awaitPromise": True},
                }
            )
        )
        deadline = time.monotonic() + EVAL_TIMEOUT_S
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise WhatsAppError(f"WhatsApp Desktop did not answer {method} in time.")
            try:
                msg = json.loads(ws.recv(timeout=remaining))
            except TimeoutError:
                raise WhatsAppError(f"WhatsApp Desktop did not answer {method} in time.") from None
            if msg.get("id") == 1:
                break
    if "error" in msg:
        raise WhatsAppError(f"WhatsApp Desktop refused the request: {msg['error'].get('message')}")
    result = msg.get("result", {})
    exc = result.get("exceptionDetails")
    if exc:
        desc = (exc.get("exception") or {}).get("description") or exc.get("text") or "unknown error"
        first = desc.splitlines()[0]
        raise WhatsAppError(first[7:] if first.startswith("Error: ") else first)
    return (result.get("result") or {}).get("value")


# --------------------------------------------------------------------------- #
# Public API
# --------------------------------------------------------------------------- #


def connect(allow_restart: bool | None = None) -> str:
    """Make sure a signed-in WhatsApp Desktop is reachable; return its page ws URL.

    Fast path: the endpoint already answers. Otherwise start WhatsApp with the
    endpoint — restarting it first if it is running without one.
    """
    url = _page_ws_url()
    if url:
        return url
    if allow_restart is None:
        allow_restart = AUTO_RESTART
    with _LaunchLock():
        url = _page_ws_url()  # someone else may have just done it
        if not url:
            if _endpoint_owner_is_foreign():
                raise WhatsAppError(
                    f"Port {PORT} is in use by another program, so the WhatsApp connection cannot be opened. "
                    "Close that program or restart the computer."
                )
            if is_running():
                if not allow_restart:
                    raise WhatsAppError(
                        "WhatsApp Desktop is running but was not started by MultiMCP, so the AI cannot reach it. "
                        "Click Reconnect on the WhatsApp card in the MultiMCP tray app (this restarts WhatsApp once)."
                    )
                _log("WhatsApp is running without the endpoint — restarting it once")
                _kill()
            _launch_with_endpoint()
            deadline = time.monotonic() + PORT_WAIT_S
            while time.monotonic() < deadline and not url:
                time.sleep(1.0)
                url = _page_ws_url()
            if not url:
                raise WhatsAppError(
                    "WhatsApp Desktop started, but its connection endpoint did not come up. "
                    "WhatsApp may have been updated in a way this connector does not support yet."
                )
        # Fresh start: wait until the signed-in client has synced its chat list.
        deadline = time.monotonic() + READY_WAIT_S
        while time.monotonic() < deadline:
            try:
                if _evaluate(url, "ready"):
                    return url
            except (OSError, WhatsAppError):
                url = _page_ws_url() or url  # page may reload during startup
            time.sleep(2.0)
    return url  # not ready: the tool call itself reports "not signed in"


def call(method: str, params: dict | None = None):
    """Run one page.js method inside WhatsApp, connecting first if needed."""
    url = connect()
    try:
        return _evaluate(url, method, params)
    except OSError:
        # WhatsApp was closed or restarted between the probe and the call.
        return _evaluate(connect(), method, params)


def status() -> dict:
    """Snapshot for the tray app. Never starts, stops or restarts anything."""
    out: dict = {"installed": True, "running": False, "port": PORT, "attached": False, "ready": False}
    url = _page_ws_url()
    if not url:
        # Only the unattached case needs the (slow, PowerShell) install lookup.
        info = install_info()
        out["installed"] = bool(info)
        if not info:
            return out
        out["app_version"] = info.get("version", "")
    if url:
        out["running"] = True
        out["attached"] = True
        try:
            page = _evaluate(url, "status") or {}
            out["ready"] = bool(page.get("ready"))
            for k_src, k_dst in (
                ("phone", "phone"),
                ("name", "name"),
                ("chats", "chats"),
                ("unread_chats", "unread_chats"),
                ("version", "web_version"),
            ):
                if page.get(k_src) is not None:
                    out[k_dst] = page[k_src]
            out["socket"] = (page.get("socket") or {}).get("state")
            broken = page.get("broken") or []
            if broken:
                # A WhatsApp update moved internals page.js relies on. Say so
                # plainly (the card and whoami both show `error`).
                out["broken"] = broken
                out["error"] = (
                    "WhatsApp Desktop was updated and this connector no longer matches it "
                    f"(cannot: {', '.join(broken)}). Update Google Workspace Manager."
                )
        except (OSError, WhatsAppError) as e:
            out["error"] = str(e)
    else:
        out["running"] = is_running()
        if _endpoint_owner_is_foreign():
            out["error"] = f"Port {PORT} is in use by another program."
    return out


def disconnect() -> dict:
    """Close the endpoint by restarting WhatsApp the normal way (if it is open)."""
    if _page_ws_url():
        with _LaunchLock():
            _kill()
            _launch_normally()
        return {"ok": True, "restarted": True}
    return {"ok": True, "restarted": False}


def main() -> None:
    cmd = sys.argv[1] if len(sys.argv) > 1 else "status"
    try:
        if cmd == "status":
            out = status()
        elif cmd == "connect":
            connect(allow_restart="--no-restart" not in sys.argv)
            out = status()
        elif cmd == "disconnect":
            out = disconnect()
        else:
            out = {"error": f"unknown command {cmd!r}"}
    except WhatsAppError as e:
        out = dict(status(), error=str(e)) if cmd == "connect" else {"error": str(e)}
    except Exception as e:  # noqa: BLE001 — the tray app needs JSON, not a traceback
        out = {"error": f"{type(e).__name__}: {e}"}
    sys.stdout.write(json.dumps(out) + "\n")


if __name__ == "__main__":
    main()
