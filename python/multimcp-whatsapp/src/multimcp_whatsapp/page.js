// Runs INSIDE WhatsApp Desktop's web.whatsapp.com page (sent over CDP by
// bridge.py on every call — nothing is left installed in the page).
//
// It talks to WhatsApp Web's own in-page module registry (window.require).
// Those module names are WhatsApp internals and DO change with WhatsApp
// updates; everything that touches them is in this one file so a break is a
// one-file fix. Last verified against WhatsApp Web 2.3000.1057574009.
//
// bridge.py appends:  return await __wa[<method>](<params>); })()
(async () => {
  const req = (name) => {
    try {
      return window.require(name);
    } catch (e) {
      throw new Error(`WhatsApp internals changed: module ${name} not found (the connector needs an update)`);
    }
  };

  const idStr = (wid) => (wid ? (wid._serialized || wid.toString()) : null);
  const iso = (t) => (t ? new Date(t * 1000).toISOString() : null);

  function socketState() {
    try {
      const S = window.require("WAWebSocketModel").Socket;
      return { state: S.state, stream: S.stream };
    } catch (e) {
      return { state: "UNKNOWN", stream: "UNKNOWN" };
    }
  }

  // Signed in AND the chat list has been loaded into the page.
  function ready() {
    if (typeof window.require !== "function") return false;
    let C;
    try {
      C = window.require("WAWebCollections");
    } catch (e) {
      return false;
    }
    return socketState().state === "CONNECTED" && C.Chat.getModelsArray().length > 0;
  }

  function collections() {
    if (typeof window.require !== "function") throw new Error("WhatsApp Desktop is still loading — try again in a few seconds");
    const C = req("WAWebCollections");
    const st = socketState();
    if (st.state !== "CONNECTED" && C.Chat.getModelsArray().length === 0) {
      throw new Error(
        `WhatsApp Desktop is not signed in or still syncing (state: ${st.state}). Open WhatsApp on this computer and link it with your phone.`
      );
    }
    return C;
  }

  // Which features no longer find the WhatsApp internals they depend on. A
  // WhatsApp update can rename any of these without notice; without this the
  // first sign is one tool failing in the middle of a conversation (or, if the
  // chat list itself moved, a misleading "not signed in"). Reported through
  // status so the tray card and whoami can say "the connector needs an update"
  // up front. Only checks that the entry points exist — it calls none of them.
  function selfCheck() {
    if (typeof window.require !== "function") return [];
    const has = (mod, path) => {
      try {
        let o = window.require(mod);
        for (const k of path) o = o == null ? undefined : o[k];
        return typeof o === "function" || (path.length === 0 && !!o);
      } catch (e) {
        return false;
      }
    };
    const checks = [
      ["list chats", has("WAWebCollections", ["Chat", "getModelsArray"])],
      ["read messages", has("WAWebChatLoadMessages", ["loadEarlierMsgs"])],
      ["search messages", has("WAWebCollections", ["Msg", "search"])],
      ["send messages", has("WAWebSendTextMsgChatAction", ["sendTextMsgToChat"])],
      ["connection state", has("WAWebSocketModel", [])],
    ];
    return checks.filter(([, ok]) => !ok).map(([name]) => name);
  }

  const isGroup = (c) => c.id.server === "g.us";

  function contactName(contact) {
    if (!contact) return null;
    return contact.name || contact.pushname || contact.verifiedName || contact.formattedName || null;
  }

  function contactPhone(contact) {
    try {
      const pn = contact && (contact.phoneNumber || (contact.id && contact.id.server === "c.us" ? contact.id : null));
      return pn && pn.user ? `+${pn.user}` : null;
    } catch (e) {
      return null;
    }
  }

  function chatName(c) {
    return (
      c.formattedTitle ||
      c.name ||
      (c.groupMetadata && c.groupMetadata.subject) ||
      contactName(c.contact) ||
      contactPhone(c.contact) ||
      c.id.user
    );
  }

  function chatSummary(c) {
    const out = {
      id: idStr(c.id),
      name: chatName(c),
      type: isGroup(c) ? "group" : c.id.server === "newsletter" ? "channel" : "direct",
      unread: c.unreadCount > 0 ? c.unreadCount : 0,
      last_activity: iso(c.t),
    };
    if (!isGroup(c)) {
      const phone = contactPhone(c.contact);
      if (phone) out.phone = phone;
    }
    if (c.archive) out.archived = true;
    if (c.pin) out.pinned = true;
    if (c.mute && c.mute.isMuted) out.muted = true;
    return out;
  }

  const TEXT_TYPES = new Set(["chat"]);
  const SYSTEM_TYPES = new Set(["gp2", "e2e_notification", "notification_template", "protocol", "ciphertext"]);

  function msgSummary(m, C) {
    const fromMe = !!m.id.fromMe;
    const senderWid = m.author || m.from;
    let senderName = null;
    if (fromMe) senderName = "me";
    else {
      const so = m.senderObj || (senderWid && C.Contact.get(senderWid));
      senderName = contactName(so) || contactPhone(so) || (senderWid && senderWid.user) || null;
    }
    const out = {
      id: idStr(m.id),
      chat_id: idStr(m.id.remote),
      time: iso(m.t),
      from_me: fromMe,
      sender: senderName,
      type: m.type,
    };
    // For media, m.body is a base64 thumbnail — never return it as text.
    if (TEXT_TYPES.has(m.type)) out.text = typeof m.body === "string" ? m.body : "";
    else if (m.type === "revoked") out.text = "[message deleted]";
    else if (m.type === "call_log") out.text = "[call]";
    else if (m.type === "location") out.text = `[location${m.loc ? ": " + m.loc : ""}]`;
    else if (m.type === "vcard" || m.type === "multi_vcard") out.text = "[contact card]";
    else if (m.type === "poll_creation") out.text = `[poll] ${m.pollName || ""}`.trim();
    else if (SYSTEM_TYPES.has(m.type)) out.text = "[system message]";
    else {
      out.text = m.caption || "";
      out.media = { kind: m.type };
      if (m.mimetype) out.media.mimetype = m.mimetype;
      if (m.filename) out.media.filename = m.filename;
      if (m.size) out.media.bytes = m.size;
      if (m.duration) out.media.seconds = Number(m.duration);
    }
    try {
      const q = m.quotedMsg;
      if (q) out.reply_to = TEXT_TYPES.has(q.type) ? String(q.body || "").slice(0, 300) : `[${q.type}] ${q.caption || ""}`.trim();
    } catch (e) {
      /* quoted message not materialised */
    }
    if (m.isForwarded) out.forwarded = true;
    if (m.star) out.starred = true;
    return out;
  }

  // Resolve the user's `chat` argument to exactly one chat: exact id, then exact
  // name, then phone number, then a UNIQUE name fragment. Ambiguity is an error
  // that lists the candidates — guessing the wrong chat is worse than asking.
  function resolveChat(C, ref) {
    const chats = C.Chat.getModelsArray();
    const raw = String(ref == null ? "" : ref).trim();
    if (!raw) throw new Error("chat is required: pass a chat id from list_chats, a name, or a phone number");
    const byId = chats.find((c) => idStr(c.id) === raw);
    if (byId) return byId;
    const needle = raw.toLowerCase();
    const exact = chats.filter((c) => String(chatName(c) || "").toLowerCase() === needle);
    if (exact.length === 1) return exact[0];
    const digits = raw.replace(/[^0-9]/g, "");
    if (digits.length >= 6 && /^[+0-9 ()-]+$/.test(raw)) {
      const byPhone = chats.filter((c) => {
        if (isGroup(c)) return false;
        const p = (contactPhone(c.contact) || "").replace(/[^0-9]/g, "");
        return p === digits || c.id.user === digits;
      });
      if (byPhone.length === 1) return byPhone[0];
    }
    const pool = exact.length > 1 ? exact : chats.filter((c) => String(chatName(c) || "").toLowerCase().includes(needle));
    if (pool.length === 1) return pool[0];
    if (pool.length === 0) throw new Error(`No WhatsApp chat matches "${raw}". Use list_chats to find the chat id.`);
    const list = pool
      .slice()
      .sort((a, b) => (b.t || 0) - (a.t || 0))
      .slice(0, 10)
      .map((c) => `${chatName(c)} [${isGroup(c) ? "group" : "direct"}] id=${idStr(c.id)}`)
      .join("; ");
    throw new Error(`"${raw}" matches ${pool.length} chats — pass the exact id instead. Most recent: ${list}`);
  }

  const clamp = (n, lo, hi, dflt) => {
    const v = Number.isFinite(Number(n)) ? Math.floor(Number(n)) : dflt;
    return Math.max(lo, Math.min(hi, v));
  };

  const api = {
    ready() {
      return ready();
    },

    status() {
      const out = { socket: socketState(), ready: ready() };
      try {
        out.version = window.Debug && window.Debug.VERSION;
      } catch (e) {
        /* optional */
      }
      if (typeof window.require !== "function") return out;
      try {
        const me = window.require("WAWebUserPrefsMeUser").getMaybeMePnUser();
        if (me && me.user) out.phone = `+${me.user}`;
      } catch (e) {
        /* not signed in */
      }
      try {
        const Conn = window.require("WAWebConnModel").Conn;
        if (Conn.pushname) out.name = Conn.pushname;
      } catch (e) {
        /* optional */
      }
      try {
        const chats = window.require("WAWebCollections").Chat.getModelsArray();
        out.chats = chats.length;
        out.unread_chats = chats.filter((c) => c.unreadCount > 0).length;
      } catch (e) {
        /* not loaded yet */
      }
      out.broken = selfCheck();
      return out;
    },

    listChats({ limit, query, unread_only, include_archived }) {
      const C = collections();
      const needle = query ? String(query).toLowerCase() : null;
      let chats = C.Chat.getModelsArray().slice();
      if (!include_archived) chats = chats.filter((c) => !c.archive);
      if (unread_only) chats = chats.filter((c) => c.unreadCount > 0);
      if (needle) {
        const digits = needle.replace(/[^0-9]/g, "");
        chats = chats.filter((c) => {
          if (String(chatName(c) || "").toLowerCase().includes(needle)) return true;
          if (digits.length < 4) return false;
          return ((contactPhone(c.contact) || "") + c.id.user).includes(digits);
        });
      }
      chats.sort((a, b) => (b.t || 0) - (a.t || 0));
      return chats.slice(0, clamp(limit, 1, 500, 50)).map(chatSummary);
    },

    async getMessages({ chat, limit }) {
      const C = collections();
      const c = resolveChat(C, chat);
      const want = clamp(limit, 1, 1000, 50);
      const L = req("WAWebChatLoadMessages");
      // Only the newest message is in memory until the chat is opened; page
      // older ones in (50 per round trip) until we have enough or hit the top.
      for (let i = 0; i < 40 && c.msgs.length < want; i++) {
        const before = c.msgs.length;
        let got;
        try {
          got = await L.loadEarlierMsgs({ chat: c });
        } catch (e) {
          if (before === 0) throw new Error(`Could not load messages for this chat: ${String(e).slice(0, 160)}`);
          break;
        }
        if (c.msgs.length <= before || (Array.isArray(got) && got.length === 0)) break;
      }
      const msgs = c.msgs.getModelsArray().slice().sort((a, b) => (a.t || 0) - (b.t || 0));
      return {
        chat: chatSummary(c),
        messages: msgs.slice(-want).map((m) => msgSummary(m, C)),
        reached_start_of_history: msgs.length < want,
      };
    },

    async searchMessages({ query, chat, limit }) {
      const C = collections();
      const q = String(query == null ? "" : query).trim();
      if (!q) throw new Error("query is required");
      const c = chat ? resolveChat(C, chat) : null;
      const want = clamp(limit, 1, 200, 25);
      if (typeof C.Msg.search !== "function") throw new Error("WhatsApp internals changed: message search not found (the connector needs an update)");
      const r = await C.Msg.search(q, 1, want, c ? c.id : undefined);
      const found = (r && r.messages) || [];
      return found.slice(0, want).map((m) => {
        const s = msgSummary(m, C);
        const owner = C.Chat.get(m.id.remote);
        if (owner) s.chat_name = chatName(owner);
        return s;
      });
    },

    // The one write. Goes through the same action the composer's Send button
    // uses, so the message is an ordinary message from the desktop client.
    async sendMessage({ chat, message }) {
      const C = collections();
      const c = resolveChat(C, chat);
      const text = String(message == null ? "" : message);
      if (!text.trim()) throw new Error("message is empty — nothing was sent");
      if (socketState().state !== "CONNECTED") {
        throw new Error("WhatsApp Desktop is offline — nothing was sent. Check the connection and try again.");
      }
      const A = req("WAWebSendTextMsgChatAction");
      if (typeof A.sendTextMsgToChat !== "function") {
        throw new Error("WhatsApp internals changed: send action not found (the connector needs an update) — nothing was sent");
      }
      const since = Math.floor(Date.now() / 1000) - 5;
      const known = new Set(c.msgs.getModelsArray().map((m) => idStr(m.id)));
      await A.sendTextMsgToChat(c, text, {});
      // Confirm from the chat itself rather than trusting the call's return value:
      // find the new outgoing message and wait briefly for the server ack.
      const find = () =>
        c.msgs
          .getModelsArray()
          .filter((m) => m.id.fromMe && !known.has(idStr(m.id)) && (m.t || 0) >= since && m.body === text)
          .pop();
      let m = null;
      for (let i = 0; i < 40; i++) {
        m = find();
        if (m && m.ack >= 1) break;
        await new Promise((r) => setTimeout(r, 250));
      }
      const out = { chat: chatSummary(c) };
      if (!m) {
        out.status = "unconfirmed";
        out.note = "WhatsApp accepted the request but the message did not appear in the chat. Do NOT resend automatically — ask the user to check WhatsApp.";
        return out;
      }
      out.message = msgSummary(m, C);
      if (m.ack < 0) {
        out.status = "failed";
        out.note = "WhatsApp reported a send error for this message.";
      } else if (m.ack === 0) {
        out.status = "queued";
        out.note = "The message is in the chat and waiting to go out (WhatsApp shows a clock). Do not resend.";
      } else {
        out.status = m.ack >= 3 ? "read" : m.ack === 2 ? "delivered" : "sent";
      }
      return out;
    },
  };

  const __wa = api;
