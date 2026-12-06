import React, { useEffect, useState } from "react";
import ImportSettings from "./ImportSettings.jsx";

const api = window.api;

// Must match SIGNIN_PORT in electron/services/serverManager.js.
const REDIRECT_URI = "http://localhost:8000/oauth2callback";
const CONSOLE = "https://console.cloud.google.com";
const APIS = "gmail.googleapis.com,drive.googleapis.com,calendar-json.googleapis.com";
const PROJECT_ID_RE = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const PROGRESS_KEY = "gwm.setupWizard.v1";

// The Google Cloud pages each step needs. With a project ID the link opens in
// that project; without one Google uses whichever project was open last.
function consoleUrl(path, projectId, query = "") {
  const params = [query, projectId ? `project=${encodeURIComponent(projectId)}` : ""]
    .filter(Boolean)
    .join("&");
  return `${CONSOLE}${path}${params ? `?${params}` : ""}`;
}

function loadProgress() {
  try {
    const v = JSON.parse(localStorage.getItem(PROGRESS_KEY) || "{}");
    return {
      done: Array.isArray(v.done) ? v.done : [],
      projectId: typeof v.projectId === "string" ? v.projectId : "",
    };
  } catch {
    return { done: [], projectId: "" };
  }
}

export default function CredentialsSetup({ creds, onSaved, editing }) {
  // A previous setup is still on this machine (token files and/or a stored secret)
  // but the Client ID is gone. Say so, instead of greeting the user as if they had
  // never configured the app - that framing sent them hunting for a bug in Claude
  // when what they actually needed was Import.
  const recovering = !editing && !!creds?.needsRecovery;
  const accounts = creds?.tokenCount || 0;

  return (
    <section className="card setup">
      <h1 className="setup__title">
        {editing
          ? "Google OAuth client (shared by all accounts)"
          : recovering
            ? "Restore your configuration"
            : "Connect Google: one-time setup"}
      </h1>

      {recovering && (
        <div className="notice notice--warn">
          <strong>Your settings appear to have been lost.</strong> This computer still has{" "}
          {accounts > 0 && (
            <>
              <strong>
                {accounts} signed-in account{accounts === 1 ? "" : "s"}
              </strong>
              {creds?.hasSecret ? " and " : ""}
            </>
          )}
          {creds?.hasSecret && <>your <strong>Client Secret</strong></>}, but the{" "}
          <strong>Client ID</strong> is missing — so this is a recovery, not a fresh
          setup. Import your exported configuration file below to restore everything,
          or give the app your Google client file again (step 5).
        </div>
      )}

      {editing ? (
        <>
          <p className="muted">
            This is your project's <strong>one</strong> OAuth client — the same{" "}
            <strong>Client ID</strong> and <strong>Client Secret</strong> are used to sign in{" "}
            <strong>every</strong> account you add (it is <em>not</em> per-account). The
            secret is stored in <strong>Windows Credential Manager</strong>, never in
            plaintext.
          </p>
          <ClientFile onSaved={onSaved} />
          <ManualEntry creds={creds} onSaved={onSaved} editing />
        </>
      ) : (
        <>
          {!recovering && (
            <div className="setup__import setup__import--top">
              <p className="muted small">
                <strong>Already set this up on another computer?</strong> Skip the steps
                below and bring everything over from a file you exported there:
              </p>
              <ImportSettings onImported={onSaved} label="📥 Import configuration from a file…" />
            </div>
          )}
          {recovering && (
            <div className="setup__import setup__import--top">
              <ImportSettings
                onImported={onSaved}
                label="📥 Import configuration from a file…"
                variant="btn--primary"
              />
            </div>
          )}
          <Wizard creds={creds} onSaved={onSaved} />
        </>
      )}

      <p className="muted small">
        Credentials dir (shared with Claude): <code>{creds?.credentialsDir}</code>
      </p>
    </section>
  );
}

function Wizard({ creds, onSaved }) {
  const [progress, setProgress] = useState(loadProgress);
  const [manual, setManual] = useState(false);
  const { done, projectId } = progress;
  const pid = PROJECT_ID_RE.test(projectId.trim()) ? projectId.trim() : "";

  useEffect(() => {
    try {
      localStorage.setItem(PROGRESS_KEY, JSON.stringify(progress));
    } catch {
      /* progress is a convenience only */
    }
  }, [progress]);

  const toggle = (n) =>
    setProgress((p) => ({
      ...p,
      done: p.done.includes(n) ? p.done.filter((x) => x !== n) : [...p.done, n],
    }));
  // The first step not ticked off is the one shown open.
  const current = [1, 2, 3, 4].find((n) => !done.includes(n)) || 5;

  function finished(r) {
    try {
      localStorage.removeItem(PROGRESS_KEY);
    } catch {
      /* ignore */
    }
    onSaved(r);
  }

  return (
    <>
      <p className="muted">
        Google only lets an app read your mail, files and calendar through an{" "}
        <strong>OAuth client</strong> that belongs to you. Creating one is free and takes
        about ten minutes, once. Each step below opens the right Google page in your
        browser; do what it says there, then tick the step off.
      </p>

      <ol className="wizard">
        <Step n={1} title="Create a Google Cloud project" done={done} current={current} onToggle={toggle}>
          <p>
            Sign in with any Google account you own. Name the project anything (for
            example <em>MultiMCP</em>), click <strong>Create</strong>, wait for the
            notification, then click <strong>Select project</strong>.
          </p>
          <OpenLink href={`${CONSOLE}/projectcreate`}>Open “New project”</OpenLink>
          <label className="field wizard__field">
            <span>
              Optional: paste the <strong>Project ID</strong> here (shown under the project
              name) and the next links open in that project.
            </span>
            <input
              value={projectId}
              onChange={(e) => setProgress((p) => ({ ...p, projectId: e.target.value }))}
              placeholder="multimcp-123456"
              spellCheck={false}
            />
          </label>
          {projectId.trim() && !pid && (
            <div className="error">
              That does not look like a Project ID (lowercase letters, digits and
              hyphens, 6 to 30 characters). The links will open without it.
            </div>
          )}
        </Step>

        <Step n={2} title="Turn on Gmail, Drive and Calendar" done={done} current={current} onToggle={toggle}>
          <p>
            Check that your new project is the one selected, then click{" "}
            <strong>Next</strong> and <strong>Enable</strong>. This switches on all three
            at once.
          </p>
          <OpenLink href={consoleUrl("/flows/enableapi", pid, `apiid=${APIS}`)}>
            Open “Enable APIs”
          </OpenLink>
        </Step>

        <Step n={3} title="Set up the sign-in screen" done={done} current={current} onToggle={toggle}>
          <p>
            Click <strong>Get started</strong>. App name: anything. Support email and
            contact email: your own. Audience: <strong>External</strong>. Agree to the
            policy and click <strong>Create</strong>.
          </p>
          <OpenLink href={consoleUrl("/auth/overview", pid)}>Open “Google Auth Platform”</OpenLink>
          <p>
            Then add the people who may sign in: under <strong>Test users</strong>, click{" "}
            <strong>Add users</strong> and enter <strong>every</strong> Google address you
            want to connect, including your own. An address that is not on this list is
            blocked at sign-in.
          </p>
          <OpenLink href={consoleUrl("/auth/audience", pid)}>Open “Audience”</OpenLink>
        </Step>

        <Step n={4} title="Create the client and download its file" done={done} current={current} onToggle={toggle}>
          <p>
            Application type: <strong>Web application</strong>. Under{" "}
            <strong>Authorized redirect URIs</strong> click <strong>Add URI</strong> and
            paste exactly this:
          </p>
          <CopyLine text={REDIRECT_URI} />
          <p>
            Click <strong>Create</strong>. In the window that appears, click{" "}
            <strong>Download JSON</strong>. Google shows the secret only this once, so
            download the file before closing that window.
          </p>
          <OpenLink href={consoleUrl("/auth/clients/create", pid)}>Open “Create OAuth client”</OpenLink>
        </Step>

        <Step n={5} title="Give the downloaded file to this app" done={done} current={current} last>
          <ClientFile onSaved={finished} />
          <p className="small muted">
            No file?{" "}
            <a href="#" onClick={(e) => { e.preventDefault(); setManual((m) => !m); }}>
              {manual ? "Hide the manual fields" : "Type the Client ID and Client Secret instead"}
            </a>
          </p>
          {manual && <ManualEntry creds={creds} onSaved={finished} />}
        </Step>
      </ol>

      <p className="muted small">
        Stuck? The <a href="#" onClick={(e) => { e.preventDefault(); api.help?.open(); }}>help page</a>{" "}
        has the same steps with more detail. The secret is stored in Windows Credential
        Manager, never in plaintext.
      </p>
    </>
  );
}

function Step({ n, title, done, current, onToggle, last, children }) {
  const isDone = done.includes(n);
  const [open, setOpen] = useState(null); // null = follow `current`
  const shown = open ?? (n === current || (last && current === 5));
  return (
    <li className={`wizard__step ${isDone ? "is-done" : ""} ${shown ? "is-open" : ""}`}>
      <button type="button" className="wizard__head" onClick={() => setOpen(!shown)}>
        <span className="wizard__num">{isDone ? "✓" : n}</span>
        <span className="wizard__title">{title}</span>
      </button>
      {shown && (
        <div className="wizard__body">
          {children}
          {!last && (
            <label className="toggle-row wizard__done">
              <input
                type="checkbox"
                checked={isDone}
                onChange={() => {
                  onToggle(n);
                  setOpen(null);
                }}
              />
              <span>I have done this step</span>
            </label>
          )}
        </div>
      )}
    </li>
  );
}

// target=_blank is routed to the system browser by the main process.
function OpenLink({ href, children }) {
  return (
    <a className="btn btn--small wizard__open" href={href} target="_blank" rel="noreferrer">
      {children} ↗
    </a>
  );
}

function CopyLine({ text }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* the text is selectable, so it can still be copied by hand */
    }
  }
  return (
    <div className="copyline">
      <code>{text}</code>
      <button type="button" className="btn btn--small" onClick={copy}>
        {copied ? "✓ Copied" : "Copy"}
      </button>
    </div>
  );
}

// Drop zone + file picker for Google's client_secret_*.json. The main process
// reads the ID and secret out of it and stores them; warnings (for example a
// missing redirect URI) are shown before moving on.
function ClientFile({ onSaved }) {
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [err, setErr] = useState("");
  const [result, setResult] = useState(null);

  // A file dropped beside the zone would otherwise make the window navigate to it.
  useEffect(() => {
    const stop = (e) => e.preventDefault();
    window.addEventListener("dragover", stop);
    window.addEventListener("drop", stop);
    return () => {
      window.removeEventListener("dragover", stop);
      window.removeEventListener("drop", stop);
    };
  }, []);

  function handle(r) {
    if (!r || r.canceled) return;
    if (!r.ok) return setErr(r.error || "Could not use that file.");
    if (r.warnings && r.warnings.length) return setResult(r);
    onSaved(r);
  }

  async function run(fn) {
    setBusy(true);
    setErr("");
    try {
      handle(await fn());
    } catch (e) {
      setErr(String(e.message || e));
    } finally {
      setBusy(false);
    }
  }

  function drop(e) {
    e.preventDefault();
    setOver(false);
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    if (file.size > 64 * 1024) {
      return setErr("That file is too large to be an OAuth client file.");
    }
    run(async () => api.credentials.importClientJson(await file.text()));
  }

  if (result) {
    return (
      <div className="notice notice--warn">
        <strong>Saved, with a warning.</strong>
        {result.warnings.map((w, i) => (
          <p key={i}>{w}</p>
        ))}
        <button className="btn btn--primary btn--small" onClick={() => onSaved(result)}>
          Continue
        </button>
      </div>
    );
  }

  return (
    <>
      <div
        className={`dropzone ${over ? "is-over" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
      >
        <p>
          Drop the downloaded <code>client_secret_….json</code> file here, or
        </p>
        <button
          className="btn btn--primary"
          disabled={busy}
          onClick={() => run(() => api.credentials.pickClientJson())}
        >
          {busy ? "Reading…" : "Choose the file…"}
        </button>
      </div>
      {err && <div className="error">{err}</div>}
    </>
  );
}

function ManualEntry({ creds, onSaved, editing }) {
  const [clientId, setClientId] = useState(creds?.clientId || "");
  const [clientSecret, setClientSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function save() {
    setBusy(true);
    setErr("");
    try {
      if (!clientId.trim()) throw new Error("Client ID is required.");
      if (!editing && !creds?.hasSecret && !clientSecret.trim()) {
        throw new Error("Client Secret is required.");
      }
      // A blank secret keeps the stored one.
      const res = await api.credentials.save(clientId, clientSecret);
      if (!res.ok) throw new Error(res.error || "Save failed.");
      onSaved();
    } catch (e) {
      setErr(String(e.message || e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <label className="field">
        <span>Client ID</span>
        <input
          value={clientId}
          onChange={(e) => setClientId(e.target.value)}
          placeholder="xxxxxxxx.apps.googleusercontent.com"
          spellCheck={false}
        />
      </label>

      <label className="field">
        <span>
          Client Secret{" "}
          {(editing || creds?.hasSecret) && <em className="muted">(leave blank to keep current)</em>}
        </span>
        <input
          type="password"
          value={clientSecret}
          onChange={(e) => setClientSecret(e.target.value)}
          placeholder="GOCSPX-…"
          spellCheck={false}
        />
      </label>

      {err && <div className="error">{err}</div>}

      <div className="setup__actions">
        <button className="btn btn--primary" onClick={save} disabled={busy}>
          {busy ? "Saving…" : "Save securely"}
        </button>
      </div>
    </>
  );
}
