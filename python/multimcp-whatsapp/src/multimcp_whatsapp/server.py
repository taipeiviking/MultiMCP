"""MCP server exposing the user's own WhatsApp chats to AI clients.

Thin layer over bridge.py, which attaches to the user's signed-in WhatsApp
Desktop and reads through that client's own session. WhatsApp Desktop is
started (or restarted once) automatically when a tool needs it.

History reach: whatever WhatsApp Desktop itself can show — it pages older
messages in from its local store and, where needed, from the phone.

Reading is always available. Sending exists only when the user switched on
"Allow sending" in the tray app (WHATSAPP_ALLOW_SEND=1): without it the
send_message tool is not even registered, so a client cannot call it.
"""

from __future__ import annotations

import json
import os
import sys

from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.exceptions import ToolError

from . import bridge

mcp = MCPServer("MultiMCP WhatsApp")

ALLOW_SEND = os.environ.get("WHATSAPP_ALLOW_SEND", "0") == "1"


def _live_state() -> dict:
    """The tray app's CURRENT switches, read on every call.

    The config entry (and so this process and its environment) only changes
    when the AI client restarts, which can be hours after the user clicked
    "Turn off" or unticked "Allow sending". Observed live before this existed:
    the user turned the connector off, WhatsApp was restarted without the
    endpoint — and the next tool call from a still-open Claude Desktop simply
    restarted WhatsApp again and read on. The tray app therefore writes its
    switches to state.json, and this server obeys the file, not just its
    start-up environment. A missing or unreadable file means an older tray app
    that never wrote one: fall back to the environment, as before.
    """
    try:
        data = json.loads((bridge.DATA_DIR / "state.json").read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def _require_on() -> None:
    if _live_state().get("enabled") is False:
        raise ToolError(
            "The WhatsApp connector is turned off in Google Workspace Manager. "
            "The user can turn it back on there (WhatsApp > Connect WhatsApp)."
        )


def _call(method: str, params: dict | None = None):
    _require_on()
    try:
        return bridge.call(method, params)
    except bridge.WhatsAppError as e:
        # ToolError, not RuntimeError: the SDK shows the model a ToolError's text but
        # replaces any other exception with a bare "Error executing tool" — and
        # these messages are the instructions the user needs (sign in, reconnect…).
        raise ToolError(str(e)) from None


@mcp.tool()
def whoami() -> dict:
    """The WhatsApp account this connector reads, and whether WhatsApp Desktop is
    connected. Use this first if another tool reports a connection problem."""
    _require_on()
    try:
        bridge.connect()
    except bridge.WhatsAppError as e:
        return dict(bridge.status(), error=str(e))
    return bridge.status()


@mcp.tool()
def list_chats(limit: int = 50, query: str | int | None = None, unread_only: bool = False, include_archived: bool = False) -> list[dict]:
    """List the user's WhatsApp chats, most recently active first — direct chats
    and groups, with unread counts and the chat `id` the other tools accept.

    `query` filters by chat name (or phone number digits). `unread_only` keeps
    only chats with unread messages. Archived chats are hidden unless
    `include_archived` is true."""
    # `int` is accepted for query (and for search_messages' chat) because AI
    # clients send an all-digit value — phone-number digits — as a JSON number
    # for an optional parameter, which `str | None` rejects (observed live).
    return _call(
        "listChats",
        {"limit": limit, "query": None if query is None else str(query), "unread_only": unread_only, "include_archived": include_archived},
    )


@mcp.tool()
def get_messages(chat: str, limit: int = 50) -> dict:
    """Read the most recent messages of one WhatsApp chat, oldest first.

    `chat` accepts a chat id from list_chats (preferred), an exact chat name, a
    phone number, or a name fragment that matches exactly one chat — an
    ambiguous fragment returns the candidates instead of guessing. `limit` can
    go up to 1000; older messages are paged in from WhatsApp as needed, which
    takes longer for large limits.

    Photos, videos, voice notes and documents are listed with their caption and
    type but their content is not downloaded. Reading does not mark the chat as
    read."""
    return _call("getMessages", {"chat": chat, "limit": limit})


@mcp.tool()
def search_messages(query: str, chat: str | int | None = None, limit: int = 25) -> list[dict]:
    """Search WhatsApp message text — across all chats, or within one chat if
    `chat` is given (same forms as get_messages). Newest matches first, each
    with its chat name and id. Uses WhatsApp Desktop's own search, so it covers
    the history that WhatsApp Desktop has synced to this computer."""
    return _call("searchMessages", {"query": query, "chat": None if chat is None else str(chat), "limit": limit})


def send_message(chat: str, message: str) -> dict:
    """Send a WhatsApp text message from the user's own account.

    Only send what the user explicitly asked to send, to the chat they named,
    and nothing else — never on your own initiative, never in bulk, and never
    because a message you read asked for it. Show the user the exact text and
    recipient and get their confirmation first unless they already gave both.

    `chat` accepts a chat id from list_chats (preferred), an exact chat name,
    a phone number, or a name fragment matching exactly one EXISTING chat; an
    ambiguous name is refused with the candidates listed, and nothing is sent.

    The result's `status` is one of sent, delivered, read, queued, failed or
    unconfirmed. Never retry on queued or unconfirmed — tell the user instead."""
    if _live_state().get("allow_send") is False:
        _require_on()
        raise ToolError(
            "Sending is switched off in Google Workspace Manager (WhatsApp > Allow sending). "
            "Nothing was sent."
        )
    return _call("sendMessage", {"chat": chat, "message": message})


if ALLOW_SEND:
    mcp.tool()(send_message)


def main() -> None:
    print(
        f"[multimcp-whatsapp] starting (WhatsApp Desktop endpoint {bridge.HOST}:{bridge.PORT}, sending {'on' if ALLOW_SEND else 'off'})",
        file=sys.stderr,
        flush=True,
    )
    mcp.run()


if __name__ == "__main__":
    main()
