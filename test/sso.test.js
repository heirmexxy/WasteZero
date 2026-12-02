import test from "node:test";
import assert from "node:assert/strict";
import { startApp } from "./helpers.js";

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
async function setup() {
  const s = await startApp({ PUBLIC_BASE_URL: "http://wz.test", GOOGLE_CLIENT_ID: "cid.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "secret-xyz" });
  const { json } = await s.admin("POST", "/admin/tenants", { name: "Acme", email: "owner@acme.test" });
  const t = s.ctx.tenants.get(json.tenant.id);
  t.billing = { ...(t.billing || {}), email: "owner@acme.test" };
  t.org = { enabled: true, people: [{ id: "p1", email: "dev@acme.test", active: true }], roles: [], teams: [], settings: {} };
  let claims = {};
  s.ctx.fetch = async (url, init) => {
    assert.match(String(url), /oauth2\.googleapis\.com\/token/);
    assert.match(String(init.body), /client_secret=secret-xyz/);
    return new Response(JSON.stringify({ id_token: `${b64({ alg: "RS256" })}.${b64(claims)}.sig` }), { status: 200 });
  };
  const signIn = async (email, extra = {}, purpose = "") => {
    const start = await fetch(s.base + "/signin/google" + purpose, { redirect: "manual" });
    assert.equal(start.status, 302);
    const loc = new URL(start.headers.get("location"));
    assert.equal(loc.host, "accounts.google.com"); assert.equal(loc.searchParams.get("redirect_uri"), "http://wz.test/signin/google/callback");
    const cookie = start.headers.get("set-cookie").split(";")[0];
    claims = { iss: "https://accounts.google.com", aud: "cid.apps.googleusercontent.com", exp: Math.floor(Date.now() / 1000) + 600, nonce: loc.searchParams.get("nonce"), email, email_verified: true, ...extra };
    return fetch(`${s.base}/signin/google/callback?state=${encodeURIComponent(loc.searchParams.get("state"))}&code=abc`, { redirect: "manual", headers: { cookie: extra.noCookie ? "" : cookie } });
  };
  return { ...s, t, signIn, apiKey: json.apiKey };
}

test("Google sign-in: account owner → dashboard, team member → own budget page, strangers refused", async () => {
  const s = await setup();
  const own = await s.signIn("Owner@acme.test");
  assert.equal(own.status, 303); assert.equal(own.headers.get("location"), "/app");
  const cookie = own.headers.get("set-cookie").split(";")[0];
  assert.match(cookie, /^wz_s=/);
  assert.equal((await fetch(s.base + "/app/api/overview", { headers: { cookie } })).status, 200);
  const dev = await s.signIn("dev@acme.test");
  assert.equal(dev.status, 303); assert.match(dev.headers.get("location"), /\/me\?token=/);
  assert.equal((await s.signIn("eve@evil.test")).status, 403);
  assert.equal((await s.signIn("owner@acme.test", { email_verified: false })).status, 400);
  assert.equal((await s.signIn("owner@acme.test", { aud: "other-app" })).status, 400);
  assert.equal((await s.signIn("owner@acme.test", { nonce: "replayed" })).status, 400);
  assert.equal((await s.signIn("owner@acme.test", { noCookie: true })).status, 400, "state must be bound to this browser");
  await s.close();
});

test("company domain and require-Google: wrong domain refused, emailed links switched off, API key still works", async () => {
  const s = await setup();
  const { setGoogleSso } = await import("../src/sso.js");
  assert.throws(() => setGoogleSso(s.ctx.config, s.t, { require: true }), /domain/);
  assert.throws(() => setGoogleSso(s.ctx.config, s.t, { domain: "acme.test", admins: "cfo@other.test" }), /isn't on acme.test/);
  setGoogleSso(s.ctx.config, s.t, { domain: "acme.test", admins: "cfo@acme.test", require: true });
  assert.equal((await s.signIn("owner@acme.test")).status, 403, "no hd claim: not from the company's Workspace");
  assert.equal((await s.signIn("owner@acme.test", { hd: "acme.test" })).status, 303);
  const cfo = await s.signIn("cfo@acme.test", { hd: "acme.test" });
  assert.equal(cfo.headers.get("location"), "/app", "listed admins get the dashboard");
  // Emailed sign-in links now point to Google instead.
  await fetch(s.base + "/signin", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "email=owner@acme.test" });
  const mail = (await s.ctx.outbox.all()).filter((m) => m.kind === "signin").at(-1);
  assert.match(mail.text, /signin\/google/); assert.doesNotMatch(mail.text, /signin\/verify/);
  // Break-glass: the API key.
  const keyIn = await fetch(s.base + "/signin/key", { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "apiKey=" + s.apiKey });
  assert.equal(keyIn.status, 303);
  const page = await (await fetch(s.base + "/signin")).text();
  assert.match(page, /Continue with Google/);
  await s.close();
});
