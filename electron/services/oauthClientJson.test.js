// Tests for oauthClientJson.js.  Run:  node electron/services/oauthClientJson.test.js

const assert = require("assert");
const { parseClientJson, REDIRECT_URI } = require("./oauthClientJson");

const ID = "123456789012-abc123def456.apps.googleusercontent.com";
const SECRET = "GOCSPX-example-secret";

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
  } catch (e) {
    console.error(`FAIL: ${name}\n  ${e.message}`);
    process.exitCode = 1;
  }
}

const web = (extra = {}) =>
  JSON.stringify({
    web: {
      client_id: ID,
      project_id: "my-project-1234",
      client_secret: SECRET,
      redirect_uris: [REDIRECT_URI],
      ...extra,
    },
  });

test("web client with the redirect URI: ok, no warnings", () => {
  const r = parseClientJson(web());
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.type, "web");
  assert.strictEqual(r.clientId, ID);
  assert.strictEqual(r.clientSecret, SECRET);
  assert.strictEqual(r.projectId, "my-project-1234");
  assert.deepStrictEqual(r.warnings, []);
});

test("a UTF-8 BOM and surrounding whitespace are tolerated", () => {
  const r = parseClientJson("﻿  " + web() + "\n");
  assert.strictEqual(r.ok, true);
});

test("values are trimmed", () => {
  const r = parseClientJson(web({ client_id: ` ${ID} `, client_secret: ` ${SECRET}\n` }));
  assert.strictEqual(r.clientId, ID);
  assert.strictEqual(r.clientSecret, SECRET);
});

test("web client missing the redirect URI: ok with a warning", () => {
  const r = parseClientJson(web({ redirect_uris: ["http://localhost:9000/oauth2callback"] }));
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.warnings.length, 1);
  assert.match(r.warnings[0], /redirect_uri_mismatch/);
});

test("web client with no redirect_uris key: ok with a warning", () => {
  const r = parseClientJson(JSON.stringify({ web: { client_id: ID, client_secret: SECRET } }));
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.warnings.length, 1);
});

test("desktop client: ok with a warning", () => {
  const r = parseClientJson(JSON.stringify({ installed: { client_id: ID, client_secret: SECRET } }));
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.type, "installed");
  assert.match(r.warnings[0], /Desktop client/);
});

test("file without a secret is refused with what to do", () => {
  const r = parseClientJson(web({ client_secret: undefined }));
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /no client secret/);
});

test("service-account key is named as such", () => {
  const r = parseClientJson(
    JSON.stringify({ type: "service_account", private_key: "x", client_id: "1" })
  );
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /service-account key/);
});

test("this app's own backup is pointed at Import configuration", () => {
  const r = parseClientJson(JSON.stringify({ appVersion: "0.11.4", accounts: [] }));
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /Import configuration/);
});

test("a client ID of the wrong shape is refused", () => {
  const r = parseClientJson(web({ client_id: "not-a-client-id" }));
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /apps\.googleusercontent\.com/);
});

for (const [name, input, re] of [
  ["empty string", "", /empty/],
  ["whitespace", "   \n", /empty/],
  ["non-string", null, /empty/],
  ["not JSON", "<html>", /not a JSON file/],
  ["JSON array", "[]", /does not contain/],
  ["JSON scalar", "42", /does not contain/],
  ["unrelated object", '{"api_key":"x"}', /No OAuth client found/],
  ["oversized", " ".repeat(70000) + "{}", /too large/],
]) {
  test(`${name} is refused`, () => {
    const r = parseClientJson(input);
    assert.strictEqual(r.ok, false);
    assert.match(r.error, re);
  });
}

test("a failure never carries a secret", () => {
  const r = parseClientJson(web({ client_id: "bad" }));
  assert.strictEqual(r.clientSecret, undefined);
  assert.ok(!JSON.stringify(r).includes(SECRET));
});

console.log(`${passed} passed${process.exitCode ? " (with failures)" : ""}`);
