"""MCP server exposing the user's own Telegram account to AI clients.

Thin JSON-RPC client over the shared daemon (daemon.py) — connect-first,
spawn-if-absent, exactly the multimcp-signal pattern. The daemon owns the
Telethon session; this process owns nothing but a socket, so any number of AI
clients can run concurrently.

Telegram stores history server-side, so unlike Signal there is no local capture
store: reads and searches are live and reach the user's full history.
"""

from __future__ import annotations

import functools
import json
import os
import socket
import subprocess
import sys
import threading
import time
from pathlib import Path

from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.exceptions import ToolError

HOST = "127.0.0.1"
PORT = int(os.environ.get("TELEGRAM_DAEMON_PORT", "7584"))
SESSION_DIR = os.environ.get("TELEGRAM_SESSION_DIR", "")
DAEMON_START_TIMEOUT_S = 60.0
RPC_TIMEOUT_S = 90.0


def _log(msg: str) -> None:
    print(f"[multimcp-telegram] {msg}", file=sys.stderr, flush=True)


def _try_connect(timeout: float = 2.0) -> socket.socket | None:
    try:
        s = socket.create_connection((HOST, PORT), timeout=timeout)
        s.settimeout(None)
        return s
    except OSError:
        return None


def _spawn_daemon() -> None:
    """Start the shared daemon detached (same venv — sys.executable -m).

    CREATE_BREAKAWAY_FROM_JOB with fallback, mirroring multimcp-signal: MCP
    clients job-object their servers and reap detached children otherwise.
    """
    log_path = Path(SESSION_DIR or ".") / "daemon.log"
    log_path.parent.mkdir(parents=True, exist_ok=True)
    # Use pythonw.exe (no console) so the background daemon never flashes a
    # terminal window — whether spawned from here (under `uv run` python.exe) or
    # directly by the tray app. The daemon needs no stdio, so windowless is fine.
    #
    # v0.11.3: the venv's pythonw.exe is NOT enough. It is a small launcher that
    # starts the real interpreter as a child — and with uv's venvs that child is
    # the console python.exe. A console program started by a windowless parent
    # gets a brand-new, VISIBLE console: observed live as an empty Windows
    # Terminal window that stayed open for as long as the daemon ran (and closing
    # it killed the daemon, so the next Telegram call opened it again). So start
    # the base interpreter's pythonw.exe directly — one truly windowless process
    # — and point it at this venv the way the launcher itself does
    # (__PYVENV_LAUNCHER__). Falls back to the venv launcher if there is no base
    # pythonw.exe; the hidden STARTUPINFO below covers that case.
    exe = sys.executable
    env = None
    startupinfo = None
    if os.name == "nt":
        venv_w = exe.replace("python.exe", "pythonw.exe")
        base = getattr(sys, "_base_executable", "") or ""
        base_w = os.path.join(os.path.dirname(base), "pythonw.exe") if base else ""
        if base_w and os.path.exists(base_w) and os.path.normcase(base) != os.path.normcase(exe):
            env = dict(os.environ, __PYVENV_LAUNCHER__=venv_w if os.path.exists(venv_w) else exe)
            exe = base_w
        elif os.path.exists(venv_w):
            exe = venv_w
        startupinfo = subprocess.STARTUPINFO()
        startupinfo.dwFlags |= subprocess.STARTF_USESHOWWINDOW
        startupinfo.wShowWindow = 0  # SW_HIDE
    cmd = [exe, "-m", "multimcp_telegram.daemon"]
    if os.name == "nt":
        flags = (
            subprocess.CREATE_NEW_PROCESS_GROUP
            | subprocess.DETACHED_PROCESS
            | subprocess.CREATE_NO_WINDOW
            | 0x01000000  # CREATE_BREAKAWAY_FROM_JOB
        )
    else:
        flags = 0
    with open(log_path, "ab") as log_file:
        try:
            subprocess.Popen(
                cmd, stdin=subprocess.DEVNULL, stdout=log_file, stderr=log_file, creationflags=flags, close_fds=True,
                env=env, startupinfo=startupinfo,
            )
        except OSError:
            subprocess.Popen(
                cmd, stdin=subprocess.DEVNULL, stdout=log_file, stderr=log_file, creationflags=flags & ~0x01000000, close_fds=True,
                env=env, startupinfo=startupinfo,
            )
    _log(f"spawned telegram daemon on {HOST}:{PORT}")


class Rpc:
    def __init__(self) -> None:
        self._sock: socket.socket | None = None
        self._lock = threading.Lock()
        self._next_id = 1
        self._pending: dict[int, dict] = {}
        self._events: dict[int, threading.Event] = {}

    def ensure(self) -> None:
        with self._lock:
            if self._sock is not None:
                return
            sock = _try_connect()
            if sock is None:
                _spawn_daemon()
                deadline = time.monotonic() + DAEMON_START_TIMEOUT_S
                while time.monotonic() < deadline and sock is None:
                    time.sleep(1.0)
                    sock = _try_connect()
            if sock is None:
                raise RuntimeError(f"telegram daemon not reachable on {HOST}:{PORT} — see daemon.log in the session dir")
            self._sock = sock
            threading.Thread(target=self._read_loop, daemon=True).start()

    def _read_loop(self) -> None:
        try:
            f = self._sock.makefile("r", encoding="utf-8", errors="replace")
            for line in f:
                try:
                    obj = json.loads(line)
                except ValueError:
                    continue
                if "id" in obj and obj["id"] is not None:
                    with self._lock:
                        self._pending[obj["id"]] = obj
                        ev = self._events.get(obj["id"])
                    if ev:
                        ev.set()
        except OSError as e:
            _log(f"daemon connection lost: {e}")
        finally:
            with self._lock:
                self._sock = None
                for ev in self._events.values():
                    ev.set()

    def call(self, method: str, params: dict | None = None, _retried: bool = False) -> dict | list:
        self.ensure()
        with self._lock:
            rid = self._next_id
            self._next_id += 1
            ev = threading.Event()
            self._events[rid] = ev
            sock = self._sock
        try:
            if sock is None:
                raise OSError("no daemon connection")
            sock.sendall((json.dumps({"jsonrpc": "2.0", "id": rid, "method": method, "params": params or {}}) + "\n").encode("utf-8"))
            if not ev.wait(RPC_TIMEOUT_S):
                raise RuntimeError(f"telegram daemon did not answer {method!r} within {RPC_TIMEOUT_S:.0f}s")
            with self._lock:
                resp = self._pending.pop(rid, None)
            if resp is None:
                raise OSError("connection lost mid-call")
        except OSError:
            if _retried:
                raise
            with self._lock:
                self._sock = None
            return self.call(method, params, _retried=True)
        finally:
            with self._lock:
                self._events.pop(rid, None)
        if "error" in resp:
            raise RuntimeError(f"telegram: {resp['error'].get('message')}")
        return resp.get("result")


RPC = Rpc()
mcp = MCPServer("MultiMCP Telegram")


def _tool(fn):
    """@mcp.tool() that keeps the reason for a failure visible to the AI.

    Newer MCP SDKs (seen with 2.3) replace any exception that is not a ToolError
    with a bare "Error executing tool <name>" — the model then cannot tell the
    user WHY (daemon not running, not linked, bad recipient…). Older ones (2.0)
    passed the text through. Converting here makes it the same on both.
    """

    @functools.wraps(fn)
    def wrapper(*args, **kwargs):
        try:
            return fn(*args, **kwargs)
        except ToolError:
            raise
        except Exception as e:  # noqa: BLE001 — every failure must reach the model as text
            raise ToolError(str(e) or type(e).__name__) from None

    return mcp.tool()(wrapper)

@_tool
def whoami() -> dict:
    """The Telegram account this connector is signed in as."""
    return RPC.call("status", {})


@_tool
def list_chats(limit: int = 50) -> list[dict]:
    """List the user's Telegram chats (dialogs), most recently active first —
    direct chats, groups, and channels, with unread counts."""
    return RPC.call("list_dialogs", {"limit": limit})


@_tool
def get_messages(chat: str, limit: int = 50) -> list[dict]:
    """Read the most recent messages of one chat, oldest first.

    `chat` accepts a numeric chat id (from list_chats), an @username, or a
    display-name fragment. Telegram keeps full server-side history, so this
    reaches back as far as the chat itself does."""
    return RPC.call("get_messages", {"chat": chat, "limit": limit})


@_tool
def search_messages(query: str, chat: str | int | None = None, limit: int = 25) -> list[dict]:
    """Search messages by text — across all chats, or within one chat if given.
    Searches the user's full server-side history."""
    # `int` is accepted because AI clients send an all-digit value (a numeric
    # chat id) as a JSON number for an optional parameter, which a plain
    # `str | None` rejects with a validation error (observed live on WhatsApp).
    return RPC.call("search_messages", {"query": query, "chat": None if chat is None else str(chat), "limit": limit})


@_tool
def send_message(chat: str, message: str) -> dict:
    """Send a Telegram message to a chat (id, @username, or name fragment).

    The message is sent from the user's own account — only send what the user
    asked to send, and nothing else."""
    return RPC.call("send_message", {"chat": chat, "message": message})


def main() -> None:
    missing = [
        n
        for n, v in (
            ("TELEGRAM_API_ID", os.environ.get("TELEGRAM_API_ID", "")),
            ("TELEGRAM_API_HASH", os.environ.get("TELEGRAM_API_HASH", "")),
            ("TELEGRAM_SESSION_DIR", SESSION_DIR),
        )
        if not v
    ]
    if missing:
        _log(f"missing required environment: {', '.join(missing)}")
        sys.exit(1)
    _log(f"starting (daemon port {PORT})")
    mcp.run()


if __name__ == "__main__":
    main()
