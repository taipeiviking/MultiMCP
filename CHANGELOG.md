# Changelog

All notable changes to **Google Workspace Manager** (MultiMCP), newest first. Every version is
also a [GitHub Release](https://github.com/taipeiviking/MultiMCP/releases) with the Windows
installer attached. Versioning is `MAJOR.MINOR.PATCH`.

## v0.12.0 — 2026-12-07
*Setting up Google is now a guided, step-by-step screen.*

### Added
- **Guided Google setup.** The first screen is now a five-step guide instead of two empty
  boxes for a Client ID and Secret. Each step has a button that opens the exact Google Cloud
  page it needs (new project, enable the three APIs in one go, sign-in screen, test users,
  create the client), the redirect URI has a **Copy** button, and progress is remembered if
  you close the window.
- **Import Google's client file.** Instead of copying the Client ID and Secret by hand, drop
  the `client_secret_….json` file Google downloads onto the app, or pick it. The app checks
  it first and says what is wrong in plain words: a service-account key, a file with no
  secret, a client without the `http://localhost:8000/oauth2callback` redirect URI. Typing
  the two values is still possible, and the same import is in **Edit credentials**.

## v0.11.4 — 2026-12-06
*Documentation release — no change to how the app or the connectors work.*

### Changed
- **The help now covers Signal and Telegram.** Both connectors had no section in the guide;
  they now have their own, next to WhatsApp: how to turn each on and off, what the AI can do,
  where the data is stored and what to remove when uninstalling.
- **README, spec and client guides brought up to date** with all four connectors.
- **Examples use placeholder addresses** (`alex@example.com`) throughout, and the screenshots
  in the add-account walkthrough no longer show real account details.
- **MIT license file added.** The project was already declared MIT; the `LICENSE` file is now
  in the repository.
- The packaging helper `scripts/dist-build.ps1` no longer assumes one computer's folder layout.

## v0.11.3 — 2026-12-06
*Fixes from a full test of every tool in all four connectors.*

### Fixed
- **No more empty terminal window from Telegram.** When an AI app (rather than this app) was
  the first to need Telegram, the background helper was started in a way that opened an empty
  terminal window, which stayed open as long as the helper ran; closing it stopped the helper,
  so the next Telegram request opened it again. The helper now starts as a single, truly
  windowless process, from the AI apps and from this app alike.
- **Signal: messages the AI sends now show up in the history.** `send_message` worked, but the
  sent message never appeared in `get_recent_messages` / `search_messages`, so conversations
  read half.
- **Signal: outgoing messages record who they were sent to.** Messages you sent from your phone
  were captured without a recipient, so filtering by contact missed them. (Messages captured
  before this version keep the gap.)
- **Phone numbers and chat ids made only of digits are accepted.** WhatsApp `list_chats` /
  `search_messages`, Telegram `search_messages` and Signal `send_message` /
  `get_recent_messages` rejected an all-digit value ("Input should be a valid string"), because
  AI apps send those as numbers.
- **Upgrades stop the Telegram helper in its new form**, so an upgrade does not fail on files
  it holds open.

## v0.11.2 — 2026-12-06
*"Turn off" now really turns WhatsApp off, at once.*

### Fixed
- **Turning the WhatsApp connector off takes effect immediately.** Before, an AI app that was
  already open kept its running connector, and that connector's next request simply restarted
  WhatsApp and read on — so "Turn off" only held until the AI app was restarted *and* **Write
  config** was clicked. Now the app's switches are checked on every request: once the connector
  is off, an open AI app is refused with a clear message. The connector is also removed from the
  Claude and Codex configs right away, without a **Write config** click.
- **Unticking "Allow sending" takes effect immediately** in the same way: an AI app that still
  has the send tool is refused, and nothing is sent. (Ticking it still needs **Write config** and
  an AI-app restart — granting access stays a deliberate step.)
- **A leftover WhatsApp connection is closed.** If the connector is off but WhatsApp Desktop
  is still running with the connector's endpoint (possible after the bug above), the app closes
  it at startup. Uninstalling the app now closes it too; before, it stayed open until WhatsApp
  was next restarted.
- **Signal and Telegram tools always say why they failed.** With newer versions of the MCP
  library a failed tool reached the AI as a bare "Error executing tool" with the reason
  stripped. The bundled version was not affected, but the servers no longer depend on that.

### Added
- **WhatsApp update check.** The connector relies on WhatsApp Desktop internals that a WhatsApp
  update can change. The WhatsApp card and the `whoami` tool now say so up front — "WhatsApp
  Desktop was updated and this connector no longer matches it (cannot: …)" — instead of one tool
  failing in the middle of a conversation.

## v0.11.1 — 2026-12-06
*Upgrading no longer switches off "start at login".*

### Fixed
- **Autostart survives an upgrade.** Installing a new version over an old one removed the
  "start at login" scheduled task (and the Run-key fallback): an upgrade runs the previous
  version's uninstaller, which deleted both as if the app were being removed. The app put them
  back the next time it was opened, so a PC where it was not opened again after upgrading would
  not start it at the next login. The uninstaller now leaves them alone during an upgrade, and
  the installer also saves and restores them itself, so upgrading **from** v0.11.0 or older is
  covered too. A real uninstall still removes them.

## v0.11.0 — 2026-12-06
*WhatsApp joins the hub — read and search your chats through the WhatsApp Desktop app you already use.*

### Added
- **WhatsApp connector (beta).** A new **WhatsApp** section on the dashboard. There is nothing to
  link: the connector attaches to the **WhatsApp Desktop** app that is already signed in on this
  computer and reads through that app's own session — no second linked device, no QR code. Click
  **Connect WhatsApp**, accept the risk notice, then **Write config**: Claude Desktop and OpenAI
  Codex get a fourth connector, **`MultiMCP-WhatsApp`**, with tools to list chats, read a chat,
  and search messages. History reaches as far back as WhatsApp Desktop itself can show.
- **Sending is a separate opt-in.** The card's **Allow sending** checkbox (off by default, with
  its own warning) adds a `send_message` tool. While it is off the tool does not exist for the AI
  at all. Sending is text only, to chats that already exist, and the result is confirmed from the
  chat itself (`sent` / `delivered` / `read` / `queued` / `failed` / `unconfirmed`).
- **WhatsApp is started for you.** If WhatsApp is closed, the connector starts it when the AI
  needs it. If WhatsApp was opened outside this app, it is restarted once (a few seconds) so the
  connector can reach it — automatic by default, or on a **Reconnect** click if you untick
  *Restart WhatsApp automatically*.

### Fixed
- **Config changes now reach newer Claude Desktop builds.** Recent Claude Desktop (seen with the
  Microsoft Store build) moved its settings from `%APPDATA%\Claude` to
  `%LOCALAPPDATA%\Claude-Data\<id>\`. The app kept writing the old file, which is left behind
  and looks healthy, so it showed "in sync" while Claude never saw the change. The app now
  writes Claude's new location when it exists and falls back to the old one otherwise.
- **Upgrading while an AI app is open no longer fails.** The installer's step that stops the
  app's background processes never matched anything (it ran a 32-bit PowerShell, which cannot
  read the paths of 64-bit processes), so an upgrade with Claude Desktop open ended in "Failed
  to uninstall old application files". It now stops everything running from the install folder.
  Connectors that an open Claude Desktop or Codex had started stop too — restart that app after
  upgrading.

### Notes
- **How it works:** WhatsApp Desktop for Windows is a WebView2 shell around WhatsApp Web. The
  app starts it with a debugging endpoint bound to `127.0.0.1:7585` and runs its reads inside
  the signed-in page. Nothing is installed into WhatsApp, no admin rights or registry changes are
  needed, and no other app is affected. Unlike Signal and Telegram there is no daemon and no
  local message store — every read is live.
- **Risks you accept when you turn it on:** this is not an official WhatsApp feature and
  automated access is against WhatsApp's terms, so account restrictions are possible (sending
  raises that risk most); while WhatsApp is running, other programs on this computer could reach
  the same endpoint; and a WhatsApp update can break the connector until this app is updated —
  the tools then fail with a clear "WhatsApp internals changed" message rather than wrong data.
- **Turn off** restarts WhatsApp normally, which closes the endpoint, and resets *Allow sending*.
- Requires the Microsoft Store edition of WhatsApp Desktop, signed in. Photos, videos, voice
  notes and documents are listed with their type and caption; their content is not downloaded.
- New in-repo Python package `multimcp-whatsapp` (MCP server + the bridge that attaches to
  WhatsApp); the page-side code that touches WhatsApp internals is isolated in one file,
  `page.js`.

## v0.10.2 — 2026-07-29
*No more stray console window — the MCP servers run fully hidden.*

### Fixed
- **The Telegram (and Signal) MCP server no longer flashes a console window.** The AI client
  launched the server via `uv run`, which made `uv.exe` spawn a **child** `python.exe` that
  escaped the client's window-hiding and showed a terminal. The config entry now points directly
  at the connector's venv `python.exe` (a single process the client hides), and both venvs are
  synced quietly at app startup so the direct form is ready on first use. Existing installs
  self-heal their config to the new form on launch.

## v0.10.1 — 2026-07-29
*Telegram setup with zero copy-paste — the app gets your API credentials for you.*

### Added
- **Guided Telegram setup.** Instead of visiting my.telegram.org, creating an application, and
  copying two values, you now just enter your phone number and the one code Telegram sends you.
  The app completes the my.telegram.org exchange in the background — logging in, registering the
  application if needed, and capturing your `api_id`/`api_hash` — then rolls straight into the
  connector sign-in. Manual entry stays available as a one-click fallback (the portal is
  unofficial and occasionally refuses automated app creation).

### Notes
- The my.telegram.org web session used for guided setup is held only in memory for that single
  exchange and never stored — only the resulting api_id (settings) and api_hash (Windows
  Credential Manager) are kept, exactly as with manual entry.

## v0.10.0 — 2026-07-29
*Telegram joins the hub — your full server-side history, readable and searchable from the AI.*

### Added
- **Telegram connector (beta).** A new **Telegram** section on the dashboard: enter your own
  (free) API credentials from [my.telegram.org/apps](https://my.telegram.org/apps) once, sign in
  with your phone number + login code (and 2FA password if set) — no QR needed. **Write config**
  then adds a third connector, **`MultiMCP-Telegram`**, to Claude Desktop and ChatGPT Codex,
  with tools to list chats, read any chat, search, and send messages. Unlike Signal, Telegram
  stores history **server-side** — the connector reads your entire history live, so there is no
  collector and nothing to import.
- Same architecture as Signal under the hood: one shared daemon (a Telethon client on pinned
  local port `7584` — Telethon sessions must never be used by two processes) that every AI
  client's server connects to, spawning it only if absent. The daemon and server ship as an
  in-repo Python package (`multimcp-telegram`) launched via `uv run --project`.

### Internal
- The Codex config writer's extra-entry handling (upsert/remove/validate/heal per connector) is
  now a loop over a connector registry rather than Signal-specific code — the fourth connector
  will be UI + a service module only.
- The installer's daemon-stopper now also covers python daemons running from the install dir.

## v0.9.1 — 2026-07-29
*Back-fill your Signal history: one click imports everything from Signal Desktop.*

### Added
- **Import Signal Desktop history.** A new button in the Signal collector box reads Signal
  Desktop's local database (via the bundled [sigtop](https://github.com/tbvdm/sigtop), decrypted
  as the same Windows user) and merges its entire message history into the connector's store —
  in a first live run, ~19,000 messages across 70 conversations. Deduplicated against live
  captures, so it's safe to re-run any time (e.g. periodically, to pick up whatever Signal
  Desktop saw while the collector wasn't running). Signal Desktop must be closed during the
  import; the button says so instead of failing cryptically.

### Fixed
- **Upgrades no longer hang while the Signal engine is running.** The background daemon (a
  java process running from the app's own resources) locked files the installer needed to
  replace, and a silent upgrade would stall indefinitely. The installer now stops exactly the
  java processes running from its install directory (never unrelated Java apps) before writing
  files — on install and uninstall. (Applies to installers built from this version onward.)

### Notes
- The import reaches back to when Signal Desktop was first linked. History from before that
  (or from a phone-only past) exists only in phone backups — Android's encrypted backup file
  could be a future import source; iPhone offers no export.

## v0.9.0 — 2026-07-29
*Signal messenger joins Gmail/Drive/Calendar — link once with a QR code, then message from Claude or Codex.*

### Added
- **Signal messenger connector (beta).** A new **Signal** card on the dashboard links your Signal
  account to this computer as a companion device — scan a QR code with your phone (Signal →
  Settings → Linked devices), exactly like linking Signal Desktop. Once linked, **Write config**
  adds a second connector, **`MultiMCP-Signal`**, next to the Google one (both Claude Desktop and
  ChatGPT Codex), with tools to list contacts and groups, send messages, read and search received
  messages, and wait for a reply. Unlink any time — from the card or from your phone.
- **Bundled Signal engine.** [`signal-cli`](https://github.com/AsamK/signal-cli) 0.14.6 and a
  Temurin 25 Java runtime ship inside the installer (like the bundled `uv`) — nothing to
  install. The MCP server itself is a small Python package (`multimcp-signal`) shipped with the
  app and launched by the bundled `uvx`, mirroring how the Google server runs. The installer is
  now ~240 MB (up from ~90 MB).
- All shared Signal state lives in `~\.multimcp\signal`; the AI clients spawn their own server
  processes which coordinate through **one** background signal-cli daemon on a pinned local port
  (`7583`) — the same "shared state, per-client server" design the Google side uses.

### Fixed
- **Removed the floating version bubble** in the top-right of the dashboard. It overlapped the
  intro text at some window widths, and it only repeated the version that the window's title bar
  already shows.

### Fixed during live testing (before first release of the connector)
- **Message capture actually receives messages now.** signal-cli's multi-account daemon pushes
  nothing to a client until it calls `subscribeReceive` — and then wraps notifications in a
  subscription object. The server now subscribes on connect and parses both notification shapes.
- **The connector survives daemon loss.** A hard kill of the daemon (reboot, process cleanup)
  used to leave a dead connection that silently answered forever; the reader now detects the
  loss and every tool call transparently reconnects — respawning the daemon if needed.
- **The daemon survives its spawner.** MCP clients put server processes in a Windows Job Object
  that kills children on teardown; the daemon is now spawned with `CREATE_BREAKAWAY_FROM_JOB`
  (with a graceful fallback) so it keeps running between sessions as designed.
- **signal-cli is started via direct `java` invocation, never its `.bat` launcher.** The batch
  file expands a ~100-jar classpath inline, which exceeds cmd.exe's 8191-character line limit
  from the installed app's path ("The input line is too long") — the engine could not start (or
  link) from a real install. Java expands the wildcard classpath itself, so the command stays
  short from any path.
- **The server is launched with `uv run --project`, not `uvx --from`.** uvx caches the built
  tool environment and keeps serving STALE code after the source changes — which would have
  pinned every user to the old server across app upgrades. `uv run` re-syncs an editable
  install on each launch.

- **Always-on message collector in the tray app.** Signal keeps no history on its servers, so a
  message is only stored if something is listening when it arrives. The tray app (which
  autostarts anyway) now holds a windowless background connection to the Signal engine and
  collects messages around the clock — no AI chat needs to be open, and no console window
  appears. A status box under the Signal card shows the collector state, message count, and
  recent activity.

### Notes
- Signal keeps **no server-side message history**: the connector reads/searches what the
  collector has stored since linking.
- Sending always requires your explicit ask in the AI client; the usage-rules feature and tool
  descriptions steer the AI to never message anyone unprompted.
- After linking (or unlinking), click **Write config** (Claude and/or Codex) and restart that
  client — the strips turn amber to remind you.

## v0.8.2 — 2026-07-16
*Autostart stays in the tray on restart — no more dashboard popping open every login.*

### Fixed
- **The main window no longer opens on every PC restart.** Autostart deliberately registers **two** launchers for reliability — a scheduled logon task *and* an HKCU `Run` key — and both fire at login with `--hidden`. The first instance starts hidden and takes the single-instance lock; the second can't, so it fell through to the `second-instance` handler, which **unconditionally showed the window**. The handler now ignores autostart relaunches (they carry `--hidden`) and only surfaces the dashboard for a genuine user-initiated relaunch (e.g. double-clicking the icon). Net: a restart lands silently in the system tray, exactly as intended.

## v0.8.1 — 2026-07-15
*ChatGPT Codex: clean up the old connector so it can't reopen sign-in tabs.*

### Fixed
- **The ChatGPT Codex config now drops the old `google_workspace` entry when it writes the new
  `MultiMCP` one.** On a machine whose `~/.codex/config.toml` still had the pre-rename
  `[mcp_servers.google_workspace]` block (written by an older build), Codex kept spawning **both**
  Workspace servers — and the old one lacked the OAuth-tab fix (`MCP_SINGLE_USER_MODE` + the no-op
  `BROWSER` shim), so it still threw a Google sign-in tab on the second account in a session. The
  Codex service now strips the legacy entry on write, reports it as "not in sync" while one lingers,
  and **auto-migrates it on launch** — the exact cleanup the Claude Desktop side already did. (The
  Codex CLI was always detected correctly at `%LOCALAPPDATA%\OpenAI\Codex\bin`; detection was never
  the problem.) Your other Codex servers (e.g. `node_repl`) and all non-MCP settings are preserved
  untouched, with a timestamped `config.toml` backup.

### Internal
- New `tomlEdit.removeTable()` primitive (structural, comment-safe table removal) with adversarial
  tests; the legacy drop is a separately-validated edit because `validateEdit` forbids any sibling
  under `mcp_servers` from changing during the `MultiMCP` upsert.

## v0.8.0 — 2026-07-15
*Label your accounts ("Personal", "Work") so the AI picks the right one.*

### Added
- **Account labels.** Give each account a short label — **Personal**, **Work**, **Client** — right on
  its card. When you ask "check my personal email", the AI can now map that to the correct account
  instead of guessing (it picked the wrong one before). The labels are woven into the **usage rules**
  the "Add usage rules…" button writes, so a fresh session gets the mapping too: *Connected accounts:
  alex@example.com (Personal), alex@example.org (Work), …*

## v0.7.1 — 2026-07-15
*Make the Codex usage rules actually stick.*

### Changed
- The **ChatGPT Codex** usage rules now also write a note into Codex's **durable memory**
  (`~/.codex/memories/…/notes`), not just `AGENTS.md`. In practice `AGENTS.md` alone wasn't always
  enough — a fresh Codex task could still fall back to its built-in single-account Gmail — and the
  memory note is what makes a new session comply. (Codex's own memory system treats these notes as
  authoritative.) The button now shows both targets, detects an existing note so it never
  duplicates, and only offers the memory note when Codex's memory store exists.
- The rule wording is stronger and now covers skill-recommended integrations too ("even if one is
  available or recommended"), while keeping the point that several accounts are connected and the
  agent must always name the account.

## v0.7.0 — 2026-07-15
*Teach the AI to actually use MultiMCP — not its built-in single-account Gmail.*

### Added
- **"Add usage rules…" button on each card.** A connector alone isn't enough: a client that also
  has a built-in Gmail/Drive/Calendar integration will often reach for *that* instead — and only for
  the one account it was set up with. This button adds a short standing instruction telling the AI to
  use **only MultiMCP** for Google Workspace, and to **always specify which of your connected
  accounts** to act on.
- It opens a **diff-style preview** of exactly what will be added, and **checks whether the guidance
  is already there** — if so, it doesn't duplicate it and marks the step done. (Rules you wrote
  yourself, like an existing `AGENTS.md`, are recognised too.)
- Targets per client:
  - **ChatGPT Codex** → `~/.codex/AGENTS.md` (the file Codex reads as rules).
  - **Claude** → `~/.claude/CLAUDE.md` (Claude Code's memory file) as a diff, **and** a copy box for
    **Claude Desktop → Settings → custom instructions**, since Claude Desktop has no rules file.
- The **Done** button moved left; the new **usage-rules** button sits to its right.

## v0.6.0 — 2026-07-15
*A "how to use it here" guide on each connector card.*

### Added
- Each config card now has a **"How to use in …" link** that opens a step-by-step guide on GitHub
  for that specific client — [Claude Desktop](docs/README_Claude.md) and
  [ChatGPT Codex](docs/README_ChatGPT.md). Each guide covers install, configuration, restarting the
  client, example prompts you can type in a chat, how to verify it works, and troubleshooting.

## v0.5.2 — 2026-07-15
*Naming.*

### Changed
- The Codex row now says **ChatGPT Codex**, not just "Codex" — it is clearer which product it means.

## v0.5.1 — 2026-07-15
*Keeps itself correct while you aren't looking.*

### Fixed
- **The connector entry can no longer be undone by Claude Desktop.** Claude writes
  `claude_desktop_config.json` too — it persists the connector list it loaded at *its* startup back
  to the file. So a Claude that is still running an old config would put the old `google_workspace`
  entry back, and your **next** Claude launch would load it: the OAuth-tab bug appearing to rise
  from the dead. (Seen live: a key we had already renamed reappeared while Claude was open.) The app
  now **watches both client config files and repairs them within a second** of any external change,
  so the order in which you restart things no longer matters.
- **A corrupted token file now repairs itself instead of demanding a re-auth.** `workspace-mcp`
  writes token files by truncating and rewriting them, with no lock — which was harmless with one
  client and is not, now that Claude *and* Codex can each run their own copy of the server against
  the same credentials folder. We cannot fix their writer, so the app keeps a shadow copy of every
  healthy token file and restores it automatically if one is found damaged. Nothing of value is
  lost: the access token is regenerated on demand from the refresh token, which is the part that
  actually matters.
- Claude's config is now written **atomically** (temp file, flushed, renamed) and re-read to verify
  what actually landed, rolling back to the backup if not — the same treatment `settings.json` got
  in v0.3.9 and the Codex config got in v0.5.0. A locked or unreadable config is also no longer
  mistaken for an empty one, which would have silently dropped your other MCP servers.

### Changed
- The header no longer claims this app is only for Claude Desktop — it serves Codex too.
- The Codex row is no longer painted red when you simply haven't set it up yet. Not doing an
  optional thing is not an error.

## v0.5.0 — 2026-07-15
*The same accounts, now in OpenAI Codex too.*

### Added
- **"Write Codex config" button.** Your Google accounts can now be used from **OpenAI Codex** as
  well as Claude Desktop, from the same sign-ins — no re-authorizing. The app merges a `MultiMCP`
  server into `~/.codex/config.toml` (or `$CODEX_HOME/config.toml`). Codex reads that same file
  whether you use the CLI, the IDE extension, or Codex inside the ChatGPT desktop app. Ordinary
  ChatGPT conversations **cannot** use it — they only support remote MCP servers, not local ones.
- The Codex row is hidden behind a plain explanation when Codex isn't installed, rather than a
  dead button.

### Notes on how it is done
- **Codex gets its own port (9001).** Every MCP client spawns its *own* copy of the server, so
  Claude (9000), Codex (9001) and the app's sign-in (8000) must never collide. Like 9000, port
  9001 is deliberately **not** a registered redirect URI — the same safety interlock.
- `MCP_SINGLE_USER_MODE=1` and the no-browser shim are set for Codex too, so it cannot suffer the
  spurious sign-in tabs fixed in v0.4.0. Codex wipes the environment before launching a server, so
  every variable is passed explicitly — including `BROWSER`, which *must* be set, because an unset
  one falls through to the real browser.
- Timeouts are raised (`startup_timeout_sec = 120`, `tool_timeout_sec = 300`): Codex's 10-second
  default kills the server during a cold `uvx` start, and a Gmail batch fetch can outrun the
  60-second tool default.
- **Your `config.toml` is edited surgically, never rewritten.** It is a file you and the Codex app
  both own — it holds your model, plugins, project trust levels and other MCP servers. The app
  replaces only its own table, preserving every other byte including comments; it validates the
  result in memory *before* touching the disk, takes a timestamped backup, writes atomically, then
  re-reads and re-validates — and restores the backup if anything is off. If it finds a shape it
  cannot edit safely, it refuses and says so rather than guessing.
- The client secret is written into `config.toml`, exactly as it already is for Claude
  (SPEC §9) — the server needs it to refresh tokens.

### Known limitation
- Claude and Codex share one credentials directory, and `workspace-mcp` writes token files
  non-atomically. If both refresh the *same* account at the same instant, that account's token can
  be corrupted and need re-signing. Narrow window, but real — and using both clients at once is
  what makes it reachable.

## v0.4.0 — 2026-07-15
*No more surprise Google sign-in tabs — and the connector is now called **MultiMCP**.*

### Fixed
- **The connector no longer opens unwanted Google sign-in tabs.** Using more than one account
  in a single Claude conversation would open a browser tab per account — every one of them
  landing on *"Access blocked: this app's request is invalid — Error 400: redirect_uri_mismatch"*.
  The cause was in `workspace-mcp`: it binds the MCP session to the **first** account that
  refreshes a token, and that binding is immutable
  (`auth/oauth21_session_store.py:653-665`). For every *later* account the token refreshes
  successfully and is written to disk — and then the binding check raises `ValueError`, which a
  broad `except Exception` around the refresh swallows and returns as "no credentials"
  (`auth/google_auth.py:1167-1172`). The server concludes you are not signed in and launches an
  OAuth flow. Because access tokens last an hour, this fired in essentially every real session —
  it was triggered by *using multiple accounts*, which is the whole point of this app. We now
  run the server with `MCP_SINGLE_USER_MODE=1`, which bypasses that session→user binding and
  looks credentials up by the email the tool was called with. (Despite the name it does **not**
  limit you to one account.)
- **Claude's background server can no longer open a browser at all.** Even with the above, a
  genuinely revoked token could still reach the same code path. Its `BROWSER` is now pointed at a
  no-op shim, so it is physically incapable of hijacking your browser. When an account really does
  need signing in, the app tells you with a notification instead — sign in from the app, on the
  registered port, as always.
- **Port 9000 is deliberately still not a registered redirect URI.** That is a safety interlock,
  not an oversight: a background process silently completing an OAuth consent — possibly for the
  wrong account — is worse than a visible failure.

### Changed
- **The connector is now called `MultiMCP` in Claude, matching the app.** It used to appear as
  `google_workspace`, which made it unclear the tray app and the connector were the same thing.
  The old entry is removed automatically when the new one is written — you won't get two.
- Config repair now notices when *any* load-bearing setting has drifted, not just the port, so
  existing installs actually receive fixes like this one.

## v0.3.9 — 2026-07-14
*Stops a PC restart from wiping your settings — the real cause of the "not set up" screen.*

### Fixed
- **Your configuration can no longer be lost on reboot.** `settings.json` was written with a
  plain in-place write, so an unclean shutdown could leave it truncated. The next read then
  silently fell back to "empty settings", and the next save (even just moving the window) wrote
  that emptiness back over the file — permanently erasing the Client ID. Settings are now written
  **atomically** (temp file, flushed, then renamed) and a rolling `settings.json.bak` is kept.
  A corrupt file is recovered from the backup automatically, and if the settings can't be read at
  all, the app now **refuses to overwrite them** rather than replacing them with an empty file.
  This — not the Credential Manager timing fixed in v0.3.8 — was the real reason the setup screen
  kept coming back.
- **The connector is restored automatically after a Claude Desktop reinstall.** Reinstalling
  Claude replaces `claude_desktop_config.json`, which dropped the `google_workspace` entry. The
  app now puts it back on launch on any machine where it previously wrote it.

### Changed
- **The first-run screen tells the truth when settings go missing.** If sign-ins and a stored
  Client Secret are still present but the Client ID is gone, the app now says *"Your settings
  appear to have been lost"* and points to Import — instead of greeting you as a brand-new user.

## v0.3.8 — 2026-07-14
*No more false "not set up" screen at boot.*

### Fixed
- **Setup screen no longer appears at startup when you're already configured.** When the app
  autostarts hidden right after login (especially after a Fast Startup resume), Windows
  Credential Manager can briefly be unavailable, so the first credentials read came back empty
  and the app fell to the first-run "Connect your Google OAuth client" screen — even though the
  Client ID and secret were safely stored. Now the main process retries the Credential Manager
  read with a short backoff, and the UI re-checks a few times before showing setup. Your data
  was never lost in this case; a restart already fixed it — this stops it happening.

## v0.3.7 — 2026-07-13
*Longer sign-in window for unverified-app consent.*

### Fixed
- **Sign-in no longer times out mid-consent.** The callback server waited only 3 minutes,
  but an **unverified** app makes you click through several "Google hasn't verified this app"
  screens — especially for a **personal @gmail account** with restricted scopes — which often
  takes longer. When the window elapsed, the browser redirect landed on a closed port and
  "nothing happened." The wait is now **10 minutes**, and the timeout message explains what to
  do. (Tip: the fastest path is still to click through consent promptly.)

## v0.3.6 — 2026-07-13
*More reliable autostart (survives Windows Fast Startup).*

### Fixed
- **Autostart now uses a Task Scheduler "At log on" task**, not just the `HKCU\…\Run`
  registry value. Run-key entries can be silently skipped after a Windows **Fast Startup**
  (hybrid shutdown) resume, so the tray app sometimes didn't come back after boot. The logon
  task fires reliably; the Run key is kept as a fallback. The task is registered per-user via
  PowerShell's `Register-ScheduledTask` (no admin needed), created/reconciled on launch, and
  removed on uninstall.
- Note: the app starts **hidden in the system tray** (no window) — expand the tray's `^`
  chevron to find it. This is by design; "no window" doesn't mean it didn't start.

## v0.3.5 — 2026-06-24
*Live verification, production mode, and a faster Claude attach.*

### Added
- **Live re-auth status.** Each account is verified against Google with a real token refresh —
  on launch, every 6 h, and via a new **Check now** button. Cards show
  "connected ✓ · verified Xm ago", and only say "re-auth needed" when a sign-in *actually* fails
  (no more guessing from a fixed 7-day clock).
- **"OAuth app published to production" toggle.** Removes the weekly re-auth countdown once your
  OAuth consent screen is published to production — and auto-detects production once a token
  survives past 7 days.
- **New guide:** [`docs/ADD_ACCOUNT.md`](docs/ADD_ACCOUNT.md) — an illustrated walkthrough for
  adding a Google account and getting out of Testing mode.

### Fixed
- **"Could not attach to MCP server google_workspace."** A cold-start timeout: when
  `workspace-mcp` publishes a new version, `uvx` cold-installs ~90 packages, which could exceed
  Claude Desktop's MCP attach timeout. The app now **pre-warms** the engine in the background
  (on launch + every 6 h), so that one-time install happens off Claude's attach path.

### Notes
- Multiple Google accounts are fully supported — add each email and Sign in; Claude picks the
  account per request via `user_google_email`.

## v0.3.4 — 2026-06-04
### Fixed
- **`redirect_uri_mismatch` during sign-in (root cause).** The tray app's interactive sign-in
  and Claude's persistent server both started their OAuth helper on port **8000**; whichever
  lost the race fell back to an unregistered port, breaking consent. Claude's background server
  is now pinned to **9000** (it only refreshes tokens, so it needs no registered redirect URI),
  keeping **8000** free for the interactive sign-in. Sign-in also verifies 8000 is free first and
  shows a clear error instead of silently using 8002. Stale configs auto-heal to 9000 on launch.

## v0.3.3 — 2026-06-04
### Fixed
- Pinned the OAuth callback port to **8000** (the registered redirect URI) — one cause of
  `redirect_uri_mismatch`. Fully resolved in v0.3.4.

## v0.3.2 — 2026-06-03
### Added
- App version shown in the OS title bar.
### Changed
- The `uvx` prerequisite check now actually runs `uvx --version` (not just a path check), so a
  blocked or quarantined engine is detected and reported.

## v0.3.1 — 2026-06-03
### Fixed
- **`spawn uvx ENOENT`.** The app auto-heals a stale Claude config on launch, rewriting a bare
  `uvx` (or a path that no longer exists) to the bundled absolute `uvx` path.

## v0.3.0 — 2026-06-03
### Added
- **Bundled `uv`/`uvx` engine** in the installer — no separate engine install, and Claude can
  always launch it by absolute path. The footer shows "Engine ready (bundled)".

## v0.2.5 — 2026-06-03
### Changed
- Installer shows detailed progress, including when it closes a running instance before updating.

## v0.2.3 — 2026-06-03
### Added
- App version shown in the title bar and an in-app badge.
### Changed
- Made the **Import settings** button prominent.

## v0.2.2 — 2026-06-03
### Internal
- Track the NSIS installer source (`build/installer.nsh`) needed to build the installer.

## v0.2.1 — 2026-06-03
### Added
- Allow **Import settings** from the first-run screen — move a setup to a new computer without
  retyping the Client ID/Secret first.

## v0.2.0 — 2026-06-03
### Added
- **Export / Import settings** — move a whole setup (Client ID + secret, accounts, and sign-in
  tokens) between computers in one file.
- README "Connecting to Claude Desktop" + export/import documentation.

## v0.1.0 — 2026-06-01
- First public Windows installer via GitHub Releases (includes the SmartScreen "unverified app"
  note for unsigned builds).
