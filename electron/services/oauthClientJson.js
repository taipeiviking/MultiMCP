// Reads the file Google gives you when you click "Download JSON" on an OAuth
// client, so the user does not have to copy the Client ID and Client Secret by
// hand. Pure (no electron, no fs) so it can be tested with plain node:
//   node electron/services/oauthClientJson.test.js
//
// Google's file looks like one of:
//   { "web":       { "client_id": "...", "client_secret": "...", "redirect_uris": [...] } }
//   { "installed": { "client_id": "...", "client_secret": "..." } }
// Everything else people are likely to pick by mistake (a service-account key,
// this app's own backup file, an API key file) gets a message that says what it
// is and what to do instead, because "invalid file" sent nobody anywhere.

// Must match SIGNIN_PORT in serverManager.js.
const REDIRECT_URI = "http://localhost:8000/oauth2callback";
const MAX_BYTES = 64 * 1024; // the real file is under 1 KB
const CLIENT_ID_RE = /^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/i;

function fail(error) {
  return { ok: false, error };
}

function parseClientJson(input) {
  if (typeof input !== "string" || !input.trim()) {
    return fail("That file is empty.");
  }
  if (input.length > MAX_BYTES) {
    return fail(
      "That file is too large to be an OAuth client file. Pick the small JSON file " +
        "that Google downloads when you click Download JSON on the client."
    );
  }

  let doc;
  try {
    doc = JSON.parse(input.replace(/^﻿/, ""));
  } catch {
    return fail(
      "That is not a JSON file. Pick the file Google downloads when you click " +
        "Download JSON on the client (its name starts with client_secret_)."
    );
  }
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) {
    return fail("That JSON file does not contain an OAuth client.");
  }

  if (doc.type === "service_account" || doc.private_key) {
    return fail(
      "That is a service-account key, not an OAuth client. In Google Cloud, " +
        "create an OAuth client ID (type Web application) and download its JSON."
    );
  }

  const type = doc.web ? "web" : doc.installed ? "installed" : null;
  if (!type) {
    if (doc.accounts || doc.credentialFiles || doc.appVersion) {
      return fail(
        "That looks like a configuration exported from this app. Use " +
          "Import configuration from a file instead."
      );
    }
    return fail(
      "No OAuth client found in that file. Pick the file Google downloads when " +
        "you click Download JSON on the client."
    );
  }

  const c = doc[type];
  const clientId = typeof c.client_id === "string" ? c.client_id.trim() : "";
  const clientSecret = typeof c.client_secret === "string" ? c.client_secret.trim() : "";

  if (!clientId) return fail("That file has no client_id in it.");
  if (!CLIENT_ID_RE.test(clientId)) {
    return fail(
      "The client_id in that file does not look like a Google OAuth client ID " +
        "(it should end with .apps.googleusercontent.com)."
    );
  }
  if (!clientSecret) {
    return fail(
      "That file has no client secret in it. Google only includes the secret in " +
        "a file downloaded right after the client (or a new secret) is created. " +
        "Open the client in Google Cloud, add a new secret, and download the JSON again."
    );
  }

  const warnings = [];
  if (type === "web") {
    const uris = Array.isArray(c.redirect_uris) ? c.redirect_uris : [];
    if (!uris.includes(REDIRECT_URI)) {
      warnings.push(
        `This client does not list ${REDIRECT_URI} as an authorized redirect URI. ` +
          "Add it to the client in Google Cloud, or sign-in will fail with " +
          "redirect_uri_mismatch."
      );
    }
  } else {
    warnings.push(
      "This is a Desktop client. The app is built for a Web application client; " +
        "if sign-in fails, create a Web application client with the redirect URI " +
        `${REDIRECT_URI} instead.`
    );
  }

  return {
    ok: true,
    type,
    clientId,
    clientSecret,
    projectId: typeof c.project_id === "string" ? c.project_id : "",
    warnings,
  };
}

module.exports = { parseClientJson, REDIRECT_URI };
