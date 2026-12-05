"""MCP server exposing the user's own WhatsApp chats to AI clients (read-only).

Thin layer over bridge.py, which attaches to the user's signed-in WhatsApp
Desktop and reads through that client's own session. WhatsApp Desktop is
started (or restarted once) automatically when a tool needs it.

History reach: whatever WhatsApp Desktop itself can show — it pages older
messages in from its local store and, where needed, from the phone.

Sending is deliberately not offered by this version.
"""

from __future__ import annotations

import sys

from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.exceptions import ToolError

from . import bridge

mcp = MCPServer("MultiMCP WhatsApp")


def _call(method: str, params: dict | None = None):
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
    try:
        bridge.connect()
    except bridge.WhatsAppError as e:
        return dict(bridge.status(), error=str(e))
    return bridge.status()


@mcp.tool()
def list_chats(limit: int = 50, query: str | None = None, unread_only: bool = False, include_archived: bool = False) -> list[dict]:
    """List the user's WhatsApp chats, most recently active first — direct chats
    and groups, with unread counts and the chat `id` the other tools accept.

    `query` filters by chat name (or phone number digits). `unread_only` keeps
    only chats with unread messages. Archived chats are hidden unless
    `include_archived` is true."""
    return _call(
        "listChats",
        {"limit": limit, "query": query, "unread_only": unread_only, "include_archived": include_archived},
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
def search_messages(query: str, chat: str | None = None, limit: int = 25) -> list[dict]:
    """Search WhatsApp message text — across all chats, or within one chat if
    `chat` is given (same forms as get_messages). Newest matches first, each
    with its chat name and id. Uses WhatsApp Desktop's own search, so it covers
    the history that WhatsApp Desktop has synced to this computer."""
    return _call("searchMessages", {"query": query, "chat": chat, "limit": limit})


def main() -> None:
    print(f"[multimcp-whatsapp] starting (WhatsApp Desktop endpoint {bridge.HOST}:{bridge.PORT})", file=sys.stderr, flush=True)
    mcp.run()


if __name__ == "__main__":
    main()
