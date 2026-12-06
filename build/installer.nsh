; Custom NSIS hooks for Google Workspace Manager.
;
; Problem this solves: the app runs as a background TRAY app (and can autostart at
; login). If it is running when the user installs/updates, the .exe is locked and
; the install silently fails — leaving the OLD version in place. We forcibly close
; any running instance BEFORE files are written, and surface DETAILED progress text
; in the installer's "Show details" log so the user can see what's happening.
;
; Hooks electron-builder honors (defined as macros here):
;   customInit              - very early in .onInit (UI/details panel not up yet)
;   customCheckAppRunning   - REPLACES the built-in "app is running" check; runs in
;                             the install Section, where DetailPrint is VISIBLE.
;   customUnInit            - early in un.onInit (uninstall side)
;
; Detection note: we do NOT parse tasklist text directly (its output is truncated to
; the column width — "Google Workspace Manager." — and the "no tasks" line is
; localized on non-English Windows). Instead we pipe tasklist through find and read
; the EXIT CODE: find returns 0 when the name matches (app running), 1 otherwise.
; This is locale-independent and survives the name truncation. taskkill's own exit
; code is unreliable here (a graceful /T returns 128 even when the app is running,
; because Electron's child processes refuse a non-forced close).

; electron-builder's common.nsh sets `ShowInstDetails nevershow`, which HIDES the
; install log entirely (the user only sees a progress animation). Override it so our
; progress messages are actually shown. customHeader is injected at top level, after
; common.nsh, so this wins.
!macro customHeader
  ShowInstDetails show
  ShowUninstDetails show
!macroend

; Since v0.9.x the app (and the AI clients) spawn a signal-cli daemon — a
; java.exe running FROM $INSTDIR\resources\signal — which outlives the app by
; design. It locks the JRE/jar files, and NSIS then hangs on "can't write file"
; during an upgrade (observed live: silent installer stuck indefinitely). Kill
; exactly the java processes whose image path is under our install dir — never
; unrelated Java applications.
!macro GWM_StopDaemon
  ; java = signal-cli daemon; python/pythonw = multimcp-telegram daemon (pythonw
  ; is the windowless variant it now runs as); uv = the launcher. All matched BY
  ; PATH — only processes running from our install dir are ever touched, never
  ; unrelated Java/Python apps. Missing pythonw here left the daemon locking the
  ; venv and made an upgrade fail with "Failed to uninstall old application
  ; files".
  ;
  ; v0.11.0: this used `Get-Process ... | Where Path -like '$INSTDIR\*'`, which
  ; NEVER matched anything. NSIS is a 32-bit program, so `powershell` here is the
  ; 32-bit one, and 32-bit PowerShell cannot read the Path of 64-bit processes
  ; (it comes back empty) — observed live: 0 of 10 lockers matched and the
  ; upgrade failed with "Failed to uninstall old application files". CIM's
  ; ExecutablePath works regardless of bitness. It also no longer lists names:
  ; ANYTHING running from our install dir locks files (uvx.exe, launched by the
  ; AI clients for the Google connector, was missing from the old list). The
  ; uninstaller itself is excluded. Side effect, by design: MCP servers that an
  ; open Claude Desktop / Codex started from this folder are stopped too; those
  ; apps need a restart after an upgrade.
  ;
  ; v0.11.3: the Telegram daemon now runs as the BASE interpreter's pythonw.exe
  ; (outside $INSTDIR — see telegram.js spawnDaemon for why), while still
  ; holding the venv's files under $INSTDIR open. Path matching alone would
  ; miss it and the upgrade would fail on locked files again, so our Python
  ; processes are also matched by their `-m multimcp_…` command line.
  nsExec::Exec `powershell -NoProfile -NonInteractive -Command "Get-CimInstance Win32_Process | Where-Object { ($$_.ExecutablePath -like '$INSTDIR\*' -and $$_.Name -notlike 'Uninstall*') -or ($$_.Name -like 'python*' -and $$_.CommandLine -like '*-m multimcp_*') } | ForEach-Object { Stop-Process -Id $$_.ProcessId -Force -ErrorAction SilentlyContinue }"`
  Sleep 1500 ; let Windows release the file handles of what was just stopped
!macroend

!macro GWM_StopApp
  ; IMPORTANT: electron-builder's installSection.nsh runs `SetDetailsPrint none`
  ; just before this check, which would SWALLOW our DetailPrint messages. Turn
  ; printing back on for our messages, then restore `none` so the rest of the
  ; template behaves exactly as it expects.
  SetDetailsPrint both

  DetailPrint "Checking whether Google Workspace Manager is running..."

  nsExec::Exec 'cmd /c tasklist /FI "IMAGENAME eq Google Workspace Manager.exe" /NH | find /I "Google Workspace Manager"'
  Pop $0 ; 0 = found (running); non-zero = not running

  ${If} $0 == 0
    DetailPrint "Google Workspace Manager is running - terminating app before install..."
    nsExec::ExecToLog 'taskkill /IM "Google Workspace Manager.exe" /T'
    Sleep 800

    ; Force-kill anything still alive (Electron children resist a graceful close),
    ; so no file stays locked during extraction.
    DetailPrint "Ensuring all processes have stopped (force terminating)..."
    nsExec::ExecToLog 'taskkill /F /IM "Google Workspace Manager.exe" /T'
    Sleep 500

    DetailPrint "Google Workspace Manager has been closed - continuing installation."
  ${Else}
    DetailPrint "Google Workspace Manager is not running - continuing installation."
  ${EndIf}

  DetailPrint "Stopping the bundled Signal engine (if running)..."
  !insertmacro GWM_StopDaemon

  SetDetailsPrint lastused ; restore the template's expected (quiet) state
!macroend

; ---- INSTALL: replace the built-in running-app check with our own (visible) -----
!macro customCheckAppRunning
  !insertmacro GWM_StopApp
!macroend

; Belt-and-suspenders: an early (pre-UI) force close. DetailPrint isn't visible this
; early, so we stay silent here; the visible messaging happens in customCheckAppRunning.
!macro customInit
  nsExec::Exec 'taskkill /F /IM "Google Workspace Manager.exe" /T'
  Sleep 300
  !insertmacro GWM_StopDaemon
  !insertmacro GWM_SaveAutostart
!macroend

; ---- Keep "start at login" across an upgrade -------------------------------------
; An upgrade first runs the PREVIOUS version's uninstaller, and every uninstaller
; up to v0.11.0 deleted the autostart logon task and Run value unconditionally
; (observed live: the task was gone after upgrading, and only came back when the
; app was next started by hand — so a PC that was not restarted into the app would
; not start it at the next login). customUnInit below now skips that on an upgrade,
; but that only helps when upgrading FROM a fixed version. So the installer also
; saves both entries before the old uninstaller runs (customInit) and puts them
; back once the new files are in place (customInstall). The install dir is the
; same, so the saved command still points at the right exe. State is kept in
; $PLUGINSDIR files rather than a Var, which would be "unused" in the uninstaller
; build and fail it (warnings are errors).
!define GWM_TASK "GoogleWorkspaceManagerAutostart"
!define GWM_RUN_KEY "Software\Microsoft\Windows\CurrentVersion\Run"
!define GWM_RUN_VALUE "com.local.googleworkspacemanager"

!macro GWM_SaveAutostart
  InitPluginsDir
  Push $0
  ; Exit code 0 = the task exists and its definition was written to the file.
  nsExec::Exec 'cmd /c schtasks /Query /TN "${GWM_TASK}" /XML > "$PLUGINSDIR\gwm-task.xml"'
  Pop $0
  ${If} $0 == 0
    WriteINIStr "$PLUGINSDIR\gwm-autostart.ini" "autostart" "task" "1"
  ${EndIf}
  ReadRegStr $0 HKCU "${GWM_RUN_KEY}" "${GWM_RUN_VALUE}"
  ${If} $0 != ""
    WriteINIStr "$PLUGINSDIR\gwm-autostart.ini" "autostart" "run" "1"
  ${EndIf}
  Pop $0
!macroend

!macro customInstall
  Push $0
  ReadINIStr $0 "$PLUGINSDIR\gwm-autostart.ini" "autostart" "task"
  ${If} $0 == "1"
    nsExec::Exec 'schtasks /Create /TN "${GWM_TASK}" /XML "$PLUGINSDIR\gwm-task.xml" /F'
    Pop $0
  ${EndIf}
  ReadINIStr $0 "$PLUGINSDIR\gwm-autostart.ini" "autostart" "run"
  ${If} $0 == "1"
    ; Same command the app writes (main.js autostartCommand).
    WriteRegStr HKCU "${GWM_RUN_KEY}" "${GWM_RUN_VALUE}" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --hidden'
  ${EndIf}
  Pop $0
!macroend

; ---- UNINSTALL: close the app + remove the autostart logon task -----------------
!macro customUnInit
  DetailPrint "Closing Google Workspace Manager before uninstalling..."
  nsExec::ExecToLog 'taskkill /F /IM "Google Workspace Manager.exe" /T'
  Sleep 400
  !insertmacro GWM_StopDaemon
  ; Remove the "At log on" scheduled task the app creates for autostart, so we
  ; don't leave an orphan task pointing at a deleted exe. (The HKCU Run value lives
  ; under the user's registry and is harmless if left, but we remove it too.)
  ; Not during an upgrade (the installer runs this uninstaller with --updated):
  ; the user is keeping the app, so "start at login" must survive.
  ${IfNot} ${isUpdated}
    DetailPrint "Removing autostart entries..."
    nsExec::ExecToLog 'schtasks /Delete /TN "GoogleWorkspaceManagerAutostart" /F'
    nsExec::ExecToLog 'reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Run" /v "com.local.googleworkspacemanager" /f'
    ; If the WhatsApp connector had WhatsApp Desktop open, its localhost
    ; debugging endpoint (127.0.0.1:7585) would outlive the app until WhatsApp
    ; is next restarted (observed live after an uninstall). Close WhatsApp so the
    ; endpoint goes with us — but only when the port really serves WhatsApp Web
    ; (asked over HTTP: Get-NetTCPConnection does not list this listener).
    DetailPrint "Closing the WhatsApp connector endpoint (if open)..."
    nsExec::Exec `powershell -NoProfile -NonInteractive -Command "try { $$l = Invoke-RestMethod 'http://127.0.0.1:7585/json/list' -TimeoutSec 3; if ($$l | Where-Object { $$_.url -like '*web.whatsapp.com*' }) { Stop-Process -Name 'WhatsApp.Root' -Force -ErrorAction SilentlyContinue } } catch { }"`
  ${EndIf}
!macroend
