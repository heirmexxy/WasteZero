import { randomBytes } from "node:crypto";
import { signToken, verifyToken } from "./tokens.js";
import { personByEmail, meLink } from "./teams.js";

/**
 * Single sign-on with Google (OpenID Connect, authorization-code flow).
 *
 * WasteZero has one Google OAuth client (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET). Anyone can
 * sign in with Google; what they get depends on their verified email:
 *   - the company's account email, or an email the company listed as a dashboard admin
 *       → the company dashboard
 *   - a person in the company's WasteZero for Teams list → their own budget page (/me)
 * Per company (Security tab): a Google Workspace domain (sign-ins must come from it, checked with
 * Google's "hd" claim) and "require Google": email sign-in links are then refused for that company.
 * Signing in with the WasteZero API key stays available as the owner's break-glass.
 *
 * The ID token comes straight from Google's token endpoint over TLS, which OpenID Connect allows
 * in place of checking its signature (Core 3.1.3.7); issuer, audience, expiry, nonce and verified
 * email are all checked.
 */

const AUTH = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN = "https://oauth2.googleapis.com/token";
const COOKIE = "wz_gs";
export const googleEnabled = (config) => !!(config.google?.clientId && config.google?.clientSecret && config.publicBaseUrl);
const redirectUri = (config) => `${config.publicBaseUrl}/signin/google/callback`;

export function ssoOf(tenant) { return tenant.sso?.google || null; }

/** Company settings: { domain, require, admins } */
export function setGoogleSso(config, tenant, input) {
  if (input === null) { delete tenant.sso; return null; }
  const domain = String(input.domain || "").trim().toLowerCase().replace(/^@/, "");
  if (domain && !/^(?=.{3,253}$)([a-z0-9-]+\.)+[a-z]{2,}$/.test(domain)) throw new Error("Enter your Google Workspace domain, like acme.com");
  const admins = [...new Set((Array.isArray(input.admins) ? input.admins : String(input.admins || "").split(/[\s,;]+/)).map((e) => String(e).trim().toLowerCase()).filter(Boolean))].slice(0, 50);
  const bad = admins.find((e) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));
  if (bad) throw new Error(`"${bad}" is not an email address`);
  if (domain) { const off = admins.find((e) => !e.endsWith("@" + domain)); if (off) throw new Error(`${off} isn't on ${domain}`); }
  const require = input.require === true;
  if (require && !googleEnabled(config)) throw new Error("Google sign-in isn't set up on this WasteZero server yet");
  if (require && !domain) throw new Error("Set your Google Workspace domain before requiring Google sign-in");
  tenant.sso = { google: { domain: domain || null, require, admins } };
  return tenant.sso.google;
}

/** Does this company refuse email sign-in links? */
export const requiresGoogle = (tenant) => !!ssoOf(tenant)?.require;

export function startGoogle(ctx, res, purpose = "app") {
  const { config } = ctx;
  const nonce = randomBytes(16).toString("base64url");
  const state = signToken(config, { k: "gs", n: nonce, f: purpose === "me" ? "me" : "app" }, 600);
  const q = new URLSearchParams({ client_id: config.google.clientId, redirect_uri: redirectUri(config), response_type: "code", scope: "openid email profile", state, nonce, prompt: "select_account" });
  const secure = config.publicBaseUrl.startsWith("https://") ? "; Secure" : "";
  res.writeHead(302, { location: `${AUTH}?${q}`, "set-cookie": `${COOKIE}=${nonce}; Path=/signin/google; HttpOnly; SameSite=Lax; Max-Age=600${secure}`, "cache-control": "no-store" });
  res.end();
}

const b64json = (s) => JSON.parse(Buffer.from(String(s).replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));

/** Finish the flow: returns { email, hd, purpose } or throws with a message for the person. */
export async function finishGoogle(ctx, req, url) {
  const { config } = ctx;
  if (url.searchParams.get("error")) throw new Error("Google sign-in was cancelled.");
  const state = verifyToken(config, url.searchParams.get("state"));
  const cookieNonce = /(?:^|;\s*)wz_gs=([\w-]+)/.exec(req.headers.cookie || "")?.[1];
  if (state?.k !== "gs" || !cookieNonce || cookieNonce !== state.n) throw new Error("That sign-in attempt expired. Try again.");
  const code = url.searchParams.get("code");
  if (!code) throw new Error("Google didn't return a sign-in code. Try again.");
  const r = await ctx.fetch(config.google.tokenUrl || TOKEN, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, signal: AbortSignal.timeout(15000),
    body: new URLSearchParams({ code, client_id: config.google.clientId, client_secret: config.google.clientSecret, redirect_uri: redirectUri(config), grant_type: "authorization_code" }) });
  if (!r.ok) throw new Error("Google didn't accept the sign-in. Try again.");
  const tok = await r.json();
  const parts = String(tok.id_token || "").split(".");
  if (parts.length !== 3) throw new Error("Google didn't return an identity. Try again.");
  const c = b64json(parts[1]);
  const now = Math.floor(Date.now() / 1000);
  if (!["https://accounts.google.com", "accounts.google.com"].includes(c.iss)) throw new Error("That sign-in didn't come from Google.");
  const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
  if (!aud.includes(config.google.clientId)) throw new Error("That sign-in was meant for another app.");
  if (!(c.exp > now - 60)) throw new Error("That sign-in expired. Try again.");
  if (c.nonce !== state.n) throw new Error("That sign-in attempt doesn't match. Try again.");
  if (!c.email || c.email_verified !== true) throw new Error("Your Google account's email isn't verified.");
  return { email: String(c.email).toLowerCase(), hd: c.hd ? String(c.hd).toLowerCase() : null, purpose: state.f };
}

const domainOk = (sso, who) => !sso?.domain || (who.hd === sso.domain && who.email.endsWith("@" + sso.domain));

/** Where this verified Google user may go. Returns { tenant, kind: "app" } | { tenant, person, kind: "me" } | null */
export function matchGoogleUser(ctx, who) {
  const tenants = ctx.tenants.list().filter((t) => !t.demo && !t.internal && t.active);
  if (who.purpose !== "me") {
    for (const t of tenants) {
      const sso = ssoOf(t);
      const isAdmin = t.billing?.email === who.email || sso?.admins?.includes(who.email);
      if (isAdmin && domainOk(sso, who)) return { tenant: t, kind: "app" };
    }
  }
  for (const t of tenants) {
    const p = t.org?.enabled ? personByEmail(t.org, who.email) : null;
    if (p && domainOk(ssoOf(t), who)) return { tenant: t, person: p, kind: "me", link: meLink(ctx, t, p, 8 * 3600) };
  }
  return null;
}
