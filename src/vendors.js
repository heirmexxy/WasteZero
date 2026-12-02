import { sealSecret, openSecret, orgOf } from "./teams.js";

/**
 * Subscriptions and shadow AI, from the vendors' own admin APIs.
 *
 * A company connects read-only admin keys. Once a day (or on demand) WasteZero reads:
 *   - Cursor (Admin API): team members and who was active in the last 30 days → idle seats
 *   - GitHub Copilot (REST): seat assignments with last activity → idle seats
 *   - OpenAI (Admin API, costs) and Anthropic (Admin API, cost report): the organisation's total API
 *     spend in the last 30 days, compared with what went through WasteZero on the company's own
 *     keys. The difference is AI spend that bypasses WasteZero: no budgets, firewall or savings.
 *   - Anthropic (Claude Code analytics): who uses Claude Code on the company's Console organisation,
 *     so people not yet set up in WasteZero for Teams show up.
 * Keys are stored encrypted and used only for these reads. Only totals, emails/logins and dates are
 * kept, never content. Seat prices default to list prices and can be changed per company.
 */

const DAY = 86400_000;
export const SEAT_PRICES = { cursor: 40, copilot_business: 19, copilot_enterprise: 39 };   // USD per seat per month, list prices (Dec 2026)
const r2 = (n) => Math.round(n * 100) / 100;
const KINDS = {
  cursor: { label: "Cursor", min: 20 },
  copilot: { label: "GitHub Copilot", min: 20 },
  openai: { label: "OpenAI (admin key)", min: 20 },
  anthropic: { label: "Anthropic (admin key)", min: 20 }
};

export function vendorBases(env = {}) {
  return {
    cursor: env.CURSOR_API_BASE || "https://api.cursor.com",
    github: env.GITHUB_API_BASE || "https://api.github.com",
    openai: env.OPENAI_ADMIN_BASE || "https://api.openai.com/v1",
    anthropic: env.ANTHROPIC_ADMIN_BASE || "https://api.anthropic.com/v1"
  };
}

/** Store, replace or remove connections. input: { cursor: {key} | null, copilot: {org, token} | null, openai: {key} | null, anthropic: {key} | null, prices: {...} } */
export function setVendors(config, tenant, input) {
  const o = orgOf(tenant);
  const v = (o.vendors ||= {});
  for (const kind of Object.keys(KINDS)) {
    if (input[kind] === null) { delete v[kind]; continue; }
    const x = input[kind];
    if (!x) continue;
    const secret = String(x.key || x.token || "").trim();
    if (kind === "copilot") {
      const org = String(x.org || "").trim();
      if (!/^[\w.-]{1,39}$/.test(org)) throw new Error("GitHub organisation name is not valid");
      if (secret.length < KINDS[kind].min && !v.copilot) throw new Error("Paste a GitHub token that can read Copilot seats (manage_billing:copilot or read:org)");
      v.copilot = { org, token: secret.length >= KINDS[kind].min ? sealSecret(config, secret) : v.copilot.token };
      continue;
    }
    if (kind === "openai" && secret && !/^sk-admin-/.test(secret)) throw new Error("Use an OpenAI admin key (it starts with sk-admin-)");
    if (kind === "anthropic" && secret && !/^sk-ant-admin/.test(secret)) throw new Error("Use an Anthropic Admin API key (it starts with sk-ant-admin)");
    if (secret.length < KINDS[kind].min && !v[kind]) throw new Error(`Paste a ${KINDS[kind].label} key`);
    if (secret.length >= KINDS[kind].min) v[kind] = { key: sealSecret(config, secret) };
  }
  if (input.prices && typeof input.prices === "object") {
    const p = {};
    for (const k of Object.keys(SEAT_PRICES)) if (input.prices[k] != null) {
      const n = Number(input.prices[k]);
      if (!Number.isFinite(n) || n < 0 || n > 10000) throw new Error(`Seat price for ${k} must be between 0 and 10000`);
      p[k] = n;
    }
    o.vendorPrices = { ...(o.vendorPrices || {}), ...p };
  }
  return vendorsView(tenant);
}

export function vendorsView(tenant) {
  const v = tenant.org?.vendors || {};
  return {
    cursor: v.cursor ? { keyHint: v.cursor.key?.hint } : null, copilot: v.copilot ? { org: v.copilot.org, tokenHint: v.copilot.token?.hint } : null,
    openai: v.openai ? { keyHint: v.openai.key?.hint } : null, anthropic: v.anthropic ? { keyHint: v.anthropic.key?.hint } : null,
    prices: { ...SEAT_PRICES, ...(tenant.org?.vendorPrices || {}) }
  };
}

async function call(ctx, url, init = {}) {
  const r = await ctx.fetch(url, { ...init, signal: AbortSignal.timeout(20000), redirect: "error" });
  if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? `the key was refused (HTTP ${r.status})` : `HTTP ${r.status} from ${new URL(url).host}`);
  return r.json();
}
const open = (ctx, sealed, what) => { const k = openSecret(ctx.config, sealed); if (!k) throw new Error(`${what} can't be read: store it again`); return k; };

async function cursorSeats(ctx, c, now) {
  const base = ctx.config.vendors.cursor, auth = { authorization: `Basic ${Buffer.from(open(ctx, c.key, "Cursor key") + ":").toString("base64")}` };
  const members = (await call(ctx, `${base}/teams/members`, { headers: auth })).teamMembers || [];
  const active = new Map();
  const body = JSON.stringify({ startDate: now - 30 * DAY, endDate: now });
  const usage = await call(ctx, `${base}/teams/daily-usage-data`, { method: "POST", headers: { ...auth, "content-type": "application/json" }, body });
  for (const d of usage.data || []) {
    if (!d.email || !d.isActive) continue;
    const e = d.email.toLowerCase(), at = Number(d.date) || 0;
    if (!active.has(e) || at > active.get(e)) active.set(e, at);
  }
  const seats = members.filter((m) => !m.isRemoved).map((m) => {
    const e = String(m.email || "").toLowerCase();
    return { who: e, role: m.role || null, lastActiveAt: active.has(e) ? new Date(active.get(e)).toISOString() : null };
  });
  return { seats };
}

async function copilotSeats(ctx, c) {
  const base = ctx.config.vendors.github;
  const headers = { accept: "application/vnd.github+json", authorization: `Bearer ${open(ctx, c.token, "GitHub token")}`, "user-agent": "WasteZero", "x-github-api-version": "2022-11-28" };
  const seats = [];
  for (let page = 1; page <= 50; page++) {
    const d = await call(ctx, `${base}/orgs/${encodeURIComponent(c.org)}/copilot/billing/seats?per_page=100&page=${page}`, { headers });
    for (const s of d.seats || []) seats.push({ who: String(s.assignee?.login || "").toLowerCase(), plan: s.plan_type || "business", lastActiveAt: s.last_activity_at || null, since: s.created_at || null, cancelling: !!s.pending_cancellation_date });
    if (!d.seats || d.seats.length < 100) break;
  }
  return { seats };
}

async function openaiSpend(ctx, c, now) {
  const headers = { authorization: `Bearer ${open(ctx, c.key, "OpenAI admin key")}` };
  let total = 0, page = null;
  for (let i = 0; i < 5; i++) {
    const q = new URLSearchParams({ start_time: String(Math.floor((now - 30 * DAY) / 1000)), bucket_width: "1d", limit: "31", ...(page ? { page } : {}) });
    const d = await call(ctx, `${ctx.config.vendors.openai}/organization/costs?${q}`, { headers });
    for (const b of d.data || []) for (const x of b.results || []) total += Number(x.amount?.value) || 0;
    if (!d.has_more || !d.next_page) break;
    page = d.next_page;
  }
  return { spend30dUsd: r2(total) };
}

async function anthropicSpend(ctx, c, now) {
  const headers = { "x-api-key": open(ctx, c.key, "Anthropic admin key"), "anthropic-version": "2023-06-01" };
  const base = ctx.config.vendors.anthropic;
  let cents = 0, page = null;
  for (let i = 0; i < 5; i++) {
    const q = new URLSearchParams({ starting_at: new Date(now - 30 * DAY).toISOString().slice(0, 10) + "T00:00:00Z", limit: "31", ...(page ? { page } : {}) });
    const d = await call(ctx, `${base}/organizations/cost_report?${q}`, { headers });
    for (const b of d.data || []) for (const x of b.results || []) cents += Number(x.amount) || 0;      // lowest currency unit (cents)
    if (!d.has_more || !d.next_page) break;
    page = d.next_page;
  }
  // Claude Code users on the Console organisation, last 7 days (the report is one day per call).
  const users = {};
  for (let k = 1; k <= 7; k++) {
    const day = new Date(now - k * DAY).toISOString().slice(0, 10);
    let p = null;
    for (let i = 0; i < 5; i++) {
      const q = new URLSearchParams({ starting_at: day, limit: "1000", ...(p ? { page: p } : {}) });
      const d = await call(ctx, `${base}/organizations/usage_report/claude_code?${q}`, { headers });
      for (const r of d.data || []) {
        const who = r.actor?.email_address ? r.actor.email_address.toLowerCase() : r.actor?.api_key_name ? `key:${r.actor.api_key_name}` : null;
        if (!who) continue;
        const u = (users[who] ||= { sessions: 0, costUsd: 0 });
        u.sessions += r.core_metrics?.num_sessions || 0;
        for (const m of r.model_breakdown || []) u.costUsd += (Number(m.estimated_cost?.amount) || 0) / 100;
      }
      if (!d.has_more || !d.next_page) break;
      p = d.next_page;
    }
  }
  return { spend30dUsd: r2(cents / 100), claudeCode: Object.entries(users).map(([who, u]) => ({ who, sessions: u.sessions, costUsd: r2(u.costUsd) })) };
}

/** Read every connected vendor now. Errors are kept per vendor; the rest still syncs. */
export async function syncVendors(ctx, tenant, now = Date.now()) {
  const o = orgOf(tenant), v = o.vendors || {};
  const out = { at: new Date(now).toISOString(), errors: {} };
  const run = async (kind, fn) => { if (!v[kind]) return; try { out[kind] = await fn(ctx, v[kind], now); } catch (e) { out.errors[kind] = e.message; } };
  await run("cursor", cursorSeats);
  await run("copilot", copilotSeats);
  await run("openai", openaiSpend);
  await run("anthropic", anthropicSpend);
  o.vendorSync = out;
  await ctx.tenants.doc.save();
  return out;
}

/** Daily, for every company with a connection (run by the operator). */
export async function syncAllVendors(ctx, now = Date.now()) {
  let n = 0;
  for (const t of ctx.tenants.listCustomers()) {
    const v = t.org?.vendors;
    if (!v || !Object.keys(v).length) continue;
    const last = t.org.vendorSync?.at;
    if (last && now - Date.parse(last) < 20 * 3600_000) continue;
    await syncVendors(ctx, t, now); n++;
  }
  return n;
}

/** The report: idle seats with their monthly cost, spend that bypasses WasteZero, and unknown users. */
export function vendorReport(tenant, events, now = Date.now()) {
  const s = tenant.org?.vendorSync;
  const prices = { ...SEAT_PRICES, ...(tenant.org?.vendorPrices || {}) };
  const people = new Set((tenant.org?.people || []).flatMap((p) => [p.email, p.githubLogin].filter(Boolean).map((x) => String(x).toLowerCase())));
  const idleCut = now - 30 * DAY;
  const tools = [];
  const idle = (x) => !x.lastActiveAt || Date.parse(x.lastActiveAt) < idleCut;
  if (s?.cursor) {
    const seats = s.cursor.seats, idleSeats = seats.filter(idle);
    tools.push({ tool: "Cursor", seats: seats.length, active30: seats.length - idleSeats.length, idle: idleSeats, priceUsd: prices.cursor, idleMonthlyUsd: r2(idleSeats.length * prices.cursor),
      unknown: seats.filter((x) => people.size && !people.has(x.who)).map((x) => x.who) });
  }
  if (s?.copilot) {
    const seats = s.copilot.seats, idleSeats = seats.filter((x) => idle(x) && !x.cancelling && (!x.since || Date.parse(x.since) < idleCut));
    const price = (x) => (x.plan === "enterprise" ? prices.copilot_enterprise : prices.copilot_business);
    tools.push({ tool: "GitHub Copilot", seats: seats.length, active30: seats.filter((x) => !idle(x)).length, idle: idleSeats, priceUsd: seats.length ? r2(seats.reduce((a, x) => a + price(x), 0) / seats.length) : prices.copilot_business,
      idleMonthlyUsd: r2(idleSeats.reduce((a, x) => a + price(x), 0)), unknown: [] });
  }
  // Spend that bypasses WasteZero: the provider's total for the company's org minus what came through on the company's own keys.
  const since = now - 30 * DAY;
  const seen = { openai: 0, anthropic: 0 };
  for (const e of events) {
    if (e.tenantId !== tenant.id || e.keySource !== "customer" || Date.parse(e.timestamp) < since) continue;
    const fam = e.provider === "openai-eu" ? "openai" : e.provider;
    if (fam in seen) seen[fam] += e.actualCostUsd || 0;
  }
  const bypass = [];
  for (const [kind, label] of [["openai", "OpenAI API"], ["anthropic", "Anthropic API"]]) {
    if (!s?.[kind]) continue;
    const total = s[kind].spend30dUsd, through = r2(seen[kind]), outside = r2(Math.max(0, total - through));
    bypass.push({ provider: label, totalUsd: total, throughWasteZeroUsd: through, outsideUsd: outside, outsidePct: total > 0 ? Math.round((outside / total) * 100) : 0 });
  }
  const claudeCodeOutside = (s?.anthropic?.claudeCode || []).filter((u) => !u.who.startsWith("key:") && (!people.size || !people.has(u.who)));
  return {
    syncedAt: s?.at || null, errors: s?.errors || {}, connected: vendorsView(tenant), tools, bypass, claudeCodeOutside,
    idleMonthlyUsd: r2(tools.reduce((a, t) => a + t.idleMonthlyUsd, 0)),
    outsideUsd: r2(bypass.reduce((a, b) => a + b.outsideUsd, 0))
  };
}
