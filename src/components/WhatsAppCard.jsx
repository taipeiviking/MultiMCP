import React, { useState } from "react";

const api = window.api;

// WhatsApp section. There is no account to link here: the connector attaches to
// the WhatsApp Desktop app that is already signed in on this computer. So the
// card is one switch (enable / turn off) plus the state of that attachment.
// status.state comes from electron/services/whatsapp.js (deriveState).
const RISK_TEXT =
  "Turn on the WhatsApp connector?\n\n" +
  "• The AI will be able to read and search the chats in WhatsApp Desktop on this computer.\n" +
  "• WhatsApp Desktop is restarted once now, and again whenever it was opened outside this app.\n" +
  "• While WhatsApp is running, other programs on this computer could reach your WhatsApp session the same way.\n" +
  "• This is not an official WhatsApp feature. Automated access is against WhatsApp's terms and carries a risk of account restrictions.";

const SEND_RISK_TEXT =
  "Allow the AI to send WhatsApp messages?\n\n" +
  "• Messages go out from your own WhatsApp account and cannot be unsent by this app.\n" +
  "• The AI is told to send only what you ask and to confirm first, but it can make mistakes — including picking the wrong chat.\n" +
  "• Automated sending is what WhatsApp is most likely to act on; it raises the risk of your account being restricted.\n\n" +
  "Reading and searching keep working with this off.";

export default function WhatsAppCard({ status, onChanged }) {
  const [busy, setBusy] = useState(null); // label of the action in flight
  const [msg, setMsg] = useState(null); // { kind, text }

  if (!status || status.state === "unavailable") return null;

  async function run(label, fn) {
    setBusy(label);
    setMsg(null);
    try {
      const r = await fn();
      if (r && r.error) setMsg({ kind: "error", text: r.error });
    } catch (e) {
      setMsg({ kind: "error", text: String(e?.message || e) });
    } finally {
      setBusy(null);
      onChanged();
    }
  }

  const enable = () => {
    if (!window.confirm(RISK_TEXT)) return;
    run("Starting WhatsApp…", () => api.whatsapp.enable());
  };
  const disable = () => {
    if (!window.confirm("Turn off the WhatsApp connector? WhatsApp Desktop restarts once to close the connection, and the AI clients lose access.")) return;
    run("Turning off…", () => api.whatsapp.disable());
  };
  const reconnect = () => run("Restarting WhatsApp…", () => api.whatsapp.connect());
  const toggleAutoRestart = (on) => run(null, () => api.whatsapp.setAutoRestart(on));
  const toggleAllowSend = (on) => {
    if (on && !window.confirm(SEND_RISK_TEXT)) return;
    run(null, async () => {
      await api.whatsapp.setAllowSend(on);
      setMsg({
        kind: "info",
        text: "Sending " + (on ? "allowed" : "turned off") + " — write the Claude / Codex config below and restart the AI app for it to take effect.",
      });
    });
  };

  const state = status.state;
  const dot = state === "connected" ? "ok" : state === "detached" || state === "signed-out" ? "expired" : "off";

  const title = {
    "not-installed": "WhatsApp Desktop is not installed",
    off: "Not connected",
    stopped: status.account || "WhatsApp Desktop is not running",
    detached: status.account || "WhatsApp Desktop needs a restart",
    "signed-out": "WhatsApp Desktop is not signed in",
    connected: status.account || "Connected",
  }[state];

  const meta = {
    "not-installed": "install WhatsApp from the Microsoft Store and sign in, then come back here",
    off: "uses the WhatsApp Desktop app already signed in on this computer — nothing to link",
    stopped: "WhatsApp is closed — it is started automatically when the AI needs it",
    detached: status.autoRestart
      ? "WhatsApp was opened outside this app — it restarts once, automatically, when the AI needs it"
      : "WhatsApp was opened outside this app, so the AI cannot reach it until you reconnect",
    "signed-out": "open WhatsApp on this computer and link it with your phone",
    connected:
      `reading through WhatsApp Desktop — ${status.chats ?? "?"} chats` +
      (status.unread_chats ? `, ${status.unread_chats} unread` : ""),
  }[state];

  return (
    <div className="account-card account-card--stack">
      <div className="account-card__row">
        <div className="account-card__main">
          <span className={`status-dot status-dot--${dot}`} />
          <div>
            <div className="account-card__email">
              {title}
              {state === "connected" && <span className="account-label">connected</span>}
            </div>
            <div className="account-card__meta muted">{busy || meta}</div>
            {status.error && !busy && <div className="error">{status.error}</div>}
            {msg && <div className={msg.kind === "error" ? "error" : "muted small"}>{msg.text}</div>}
          </div>
        </div>
        <div className="account-card__actions">
          {state === "off" && (
            <button className="btn btn--small btn--primary" onClick={enable} disabled={!!busy}>
              Connect WhatsApp
            </button>
          )}
          {(state === "stopped" || state === "detached") && (
            <button className="btn btn--small btn--primary" onClick={reconnect} disabled={!!busy}>
              {state === "stopped" ? "Start WhatsApp" : "Reconnect"}
            </button>
          )}
          {status.enabled && state !== "not-installed" && (
            <button className="btn btn--small btn--danger-ghost" onClick={disable} disabled={!!busy}>
              Turn off
            </button>
          )}
        </div>
      </div>

      {status.enabled && state !== "not-installed" && (
        <div className="tg-setup">
          <label className="muted small" style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input
              type="checkbox"
              checked={!!status.autoRestart}
              onChange={(e) => toggleAutoRestart(e.target.checked)}
              disabled={!!busy}
            />
            Restart WhatsApp automatically when it was opened outside this app
          </label>
          <label className="muted small" style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 6 }}>
            <input
              type="checkbox"
              checked={!!status.allowSend}
              onChange={(e) => toggleAllowSend(e.target.checked)}
              disabled={!!busy}
            />
            Allow sending — let the AI send WhatsApp messages from your account (off = read-only)
          </label>
        </div>
      )}
    </div>
  );
}
