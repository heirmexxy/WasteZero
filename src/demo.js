import { createHash, randomBytes } from "node:crypto";
import { Tenants } from "./tenants.js";
import { Rules } from "./rules.js";
import { SpendMeter } from "./guard.js";
import { Breaker } from "./breaker.js";
import { sealSecret, defaultOrg } from "./teams.js";
import { tasksFrom, buildReceipt, sealWith } from "./receipts.js";

/**
 * The live demo: "Northwind (demo)", a made-up software company with 35 days of sample traffic.
 *
 * Nothing about it touches real numbers. The demo account is a tenant flagged demo:true that
 * listCustomers() leaves out (no invoices, agents, benchmarks, console totals or public stats),
 * its sample events live only in memory (never written to the event log), it can't send traffic
 * (no key is ever shown), and the dashboard refuses every change while signed in as the demo.
 * The data is regenerated each day so the charts always end today.
 */

export const DEMO_ID = "t_demo_northwind";
const DAY = 86400_000;

function rng(seed) {                       // mulberry32: same day → same data
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const hash = (s) => createHash("sha256").update(s).digest("hex").slice(0, 16);
const r2 = (n) => Math.round(n * 1e6) / 1e6;

// $ per million tokens: [input, cached input, output]
const P = {
  "claude-opus-4-7": [15, 1.5, 75], "claude-sonnet-4-5": [3, 0.3, 15], "claude-haiku-4-5": [1, 0.1, 5],
  "gpt-4o": [2.5, 1.25, 10], "gpt-4o-mini": [0.15, 0.075, 0.6], "gemini-2.5-pro": [1.25, 0.31, 10], "gemini-2.5-flash": [0.3, 0.075, 2.5]
};
const cost = (model, inTok, cachedTok, outTok) => { const [i, c, o] = P[model]; return ((inTok - cachedTok) * i + cachedTok * c + outTok * o) / 1e6; };

const TEAMS = [{ id: "platform", name: "Platform" }, { id: "mobile", name: "Mobile" }, { id: "data", name: "Data & ML" }];
const PEOPLE = [
  ["amara@northwind.example", "Amara Okafor", "technical", "platform", null, "amara-o"],
  ["lin@northwind.example", "Lin Zhou", "technical", "platform", "amara@northwind.example", "linz"],
  ["tobi@northwind.example", "Tobi Adeyemi", "technical", "platform", "lin@northwind.example", "tobi-a"],
  ["sara@northwind.example", "Sara Mensah", "technical", "platform", "lin@northwind.example", "saram"],
  ["diego@northwind.example", "Diego Ruiz", "technical", "mobile", "amara@northwind.example", "druiz"],
  ["chidi@northwind.example", "Chidi Eze", "technical", "mobile", "diego@northwind.example", "chidi-e"],
  ["hana@northwind.example", "Hana Sato", "technical", "mobile", "diego@northwind.example", "hanas"],
  ["kofi@northwind.example", "Kofi Boateng", "delivery", "data", "amara@northwind.example", "kofib"],
  ["mei@northwind.example", "Mei Tan", "delivery", "data", "kofi@northwind.example", "meit"],
  ["omar@northwind.example", "Omar Haddad", "technical", "data", "kofi@northwind.example", "omarh"],
  ["ruth@northwind.example", "Ruth Wanjiru", "non-technical", "mobile", "diego@northwind.example", null],
  ["james@northwind.example", "James Cole", "non-technical", "platform", "lin@northwind.example", null]
];
const CUSTOMERS = Array.from({ length: 240 }, (_, i) => ({ id: `cust-${1000 + i}`, label: ["Acme Retail", "Blue Fin Bank", "Kora Health", "Lumen Labs", "Mosaic Learning", "Orbit Freight", "Pine Legal", "Quanta Insurance"][i % 8] + (i >= 8 ? ` ${Math.floor(i / 8) + 1}` : ""), plan: i % 11 === 0 ? "business" : i % 3 === 0 ? "pro" : "starter" }));

/** Create (or refresh) the demo account record. Idempotent. */
export async function ensureDemo(ctx) {
  let t = ctx.tenants.get(DEMO_ID);
  if (!t) {
    const created = await ctx.tenants.create({ name: "Northwind (demo)", email: "demo@northwind.example", source: "demo" });
    t = ctx.tenants.get(created.tenant.id);
    t.id = DEMO_ID;                 // a fixed id keeps links and sessions stable
    t.keys = [];                    // the demo can't send traffic
  }
  const now = Date.now();
  Object.assign(t, { demo: true, name: "Northwind (demo)", active: true });
  t.policy = { ...t.policy, planPrices: { starter: 29, pro: 99, business: 299 }, budgets: { ...t.policy.budgets, monthlyUsd: 9000 },
    credits: [{ id: "anth-2026", provider: "anthropic", amountUsd: 12000, startAt: new Date(now - 50 * DAY).toISOString(), expiresAt: new Date(now + 25 * DAY).toISOString(), originalModel: "gemini-2.5-pro", cheaperModel: "gemini-2.5-flash", method: "judge", score: null, note: "Annual commit" }],
    allowedOptimizations: ["cache", "route", "prompt_cache"], marginAlertPct: 30 };
  const o = defaultOrg();
  o.enabled = true;
  o.teams = TEAMS.map((x) => ({ ...x, leadId: null }));
  o.people = PEOPLE.map(([email, name, roleId, teamId, , gh], i) => ({ id: `p_demo${String(i).padStart(4, "0")}`, email, name, roleId, teamId, githubLogin: gh, active: true, keyId: gh ? `k_demo${i}` : null }));
  for (const [i, row] of PEOPLE.entries()) { const m = row[4] && o.people.find((p) => p.email === row[4]); o.people[i].managerId = m ? m.id : null; }
  for (const team of o.teams) team.leadId = o.people.find((p) => p.teamId === team.id && !o.people.some((q) => q.id === p.managerId && q.teamId === team.id))?.id || null;
  o.people.find((p) => p.email === "diego@northwind.example").seat = "Claude Team Premium";
  o.settings.slackWebhookUrl = "";
  o.integrations = { github: { org: "northwind-demo", token: { ...sealSecret(ctx.config, "demo-token-not-real"), hint: "ghp_…demo" } } };
  o.exceptions = [{ id: "ex_demo000001", personId: o.people[2].id, amountUsd: 400, reason: "Migrating the billing service to the new API this sprint", roi: "Replaces about two weeks of manual refactoring; 14 PRs merged last month at $31 each.", level: 2, days: 90, state: "pending",
    groups: [{ name: "third-line manager", emails: ["amara@northwind.example"], approvedBy: null }], createdAt: new Date(now - 6 * 3600_000).toISOString() }];
  t.org = o;
  await ctx.tenants.doc.save();
  return t;
}

let cache = { day: null, events: null, outcomes: null, receipts: null };
let meterCache = { events: null, meter: null };

/** 35 days of sample traffic ending now. */
export function demoEvents(now = Date.now()) {
  const dayKey = Math.floor(now / DAY);
  if (cache.day === dayKey && cache.events) return cache.events;
  const rand = rng(dayKey * 7919);
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  const people = PEOPLE.map((_, i) => ({ id: `p_demo${String(i).padStart(4, "0")}`, team: PEOPLE[i][3], heavy: [1, 2, 5, 9].includes(i) ? 2.2 : PEOPLE[i][2] === "non-technical" ? 0.15 : 1 }));
  const weighted = people.flatMap((p) => Array(Math.max(1, Math.round(p.heavy * 4))).fill(p));
  const events = [], outcomes = [];
  const start = now - 35 * DAY;
  for (let d = 0; d < 35; d++) {
    const dayStart = start + d * DAY;
    const dow = new Date(dayStart).getUTCDay();
    const weekday = dow === 0 || dow === 6 ? 0.35 : 1;
    const growth = 0.8 + d * 0.012;
    const routedSupport = d >= 13;            // the support-chat route went live ~3 weeks ago
    const at = () => new Date(dayStart + (7 + rand() * 13) * 3600_000).toISOString();
    const base = (extra) => ({ tenantId: DEMO_ID, status: 200, keySource: "customer", overheadMs: Math.round(1 + rand() * 3), latencyMs: Math.round(400 + rand() * 2600), ...extra });

    // 1) Coding agents (Claude Code through WasteZero for Teams)
    for (let i = 0, n = Math.round(260 * weekday * growth); i < n; i++) {
      const p = pick(weighted);
      const model = rand() < 0.16 ? "claude-opus-4-7" : rand() < 0.1 ? "claude-haiku-4-5" : "claude-sonnet-4-5";
      // 12 days ago the team gave its agents a code map, so they stopped re-reading the same files.
      const mapped = d >= 35 - 12, task = hash(p.id + d + Math.floor(i / 12));
      const inTok = Math.round((60000 + rand() * 110000) * (mapped ? 0.68 : 1)), cached = Math.round(inTok * (0.3 + rand() * 0.35)), out = Math.round(1500 + rand() * 4500);
      const actual = cost(model, inTok, cached, out), baseline = cost(model, inTok, 0, out);
      const reads = mapped ? [[hash(task + "r" + i), 3000]] : [[hash(task + "f" + (i % 2)), 5200], [hash(task + "g" + (i % 3)), 3800]];
      const fw = rand() < 0.012 ? { secrets: { aws_access_key: 1 }, pii: {}, secretsAction: "masked", piiAction: null } : null;
      events.push(base({ timestamp: at(), provider: "anthropic", format: "anthropic", tag: "code-agent", requestedModel: model, servedModel: model, promptTokens: inTok, cachedTokens: cached, completionTokens: out,
        actualCostUsd: r2(actual), baselineCostUsd: r2(baseline), savingsUsd: r2(baseline - actual), optimization: "prompt_cache", personId: p.id, teamId: p.team, sessionKey: `${DEMO_ID}|${p.id}|${hash(p.id + d + Math.floor(i / 12))}`, taskId: `chg-${task}`, taskType: "code-change", toolCalls: ["read_file"], toolResults: reads.length, toolResultHashes: reads, ...(fw ? { firewall: fw } : {}) }));
    }
    // 2) Customer support assistant: conversations (tasks) of 1-4 calls, billing or technical
    for (let k = 0, n = Math.round(330 * (0.7 + weekday * 0.3) * growth); k < n; k++) {
      const c = CUSTOMERS[Math.floor(Math.pow(rand(), 1.8) * CUSTOMERS.length)];
      const tech = rand() < 0.45;
      const taskId = `conv-${d}-${k}`, taskType = tech ? "technical-support" : "billing-support";
      const calls = 1 + Math.floor(rand() * (tech ? 4 : 2));
      const routed = routedSupport && rand() < (tech ? 0.5 : 0.75);
      const t0 = dayStart + (7 + rand() * 13) * 3600_000;
      for (let j = 0; j < calls; j++) {
        const inTok = Math.round((tech ? 14000 : 7000) + rand() * (tech ? 16000 : 6000) + j * 1500), out = Math.round(350 + rand() * 650);
        const baseline = cost("gpt-4o", inTok, 0, out);
        let model = "gpt-4o", actual = baseline, opt = null;
        if (!tech && j === 0 && rand() < 0.08) { actual = 0; opt = "cache"; }
        else if (routed) { model = "gpt-4o-mini"; actual = cost(model, inTok, 0, out); opt = "route"; }
        const fw = rand() < 0.02 ? { secrets: {}, pii: { email: 1 }, secretsAction: null, piiAction: "logged" } : null;
        events.push(base({ timestamp: new Date(t0 + j * 40_000).toISOString(), provider: "openai", format: "openai", tag: "support-chat", requestedModel: "gpt-4o", servedModel: model, promptTokens: inTok, cachedTokens: 0, completionTokens: out,
          actualCostUsd: r2(actual), baselineCostUsd: r2(baseline), savingsUsd: r2(baseline - actual), optimization: opt, endUser: hash(c.id), endUserLabel: c.label, plan: c.plan, taskId, taskType, ...(fw ? { firewall: fw } : {}) }));
      }
      const success = rand() < (tech ? (routed ? 0.70 : 0.73) : (routed ? 0.92 : 0.93));
      outcomes.push({ tenantId: DEMO_ID, taskId, taskType, at: new Date(t0 + calls * 40_000 + 60_000).toISOString(), success, valueUsd: success ? (tech ? 9.5 : 3.2) : 0, humanMinutesSaved: success ? (tech ? 14 : 5) : 0, quality: null, note: null });
    }
    // 3) Search answers (cheap, often repeated)
    for (let i = 0, n = Math.round(520 * (0.6 + weekday * 0.4) * growth); i < n; i++) {
      const c = pick(CUSTOMERS);
      const inTok = Math.round(1800 + rand() * 1500), out = Math.round(120 + rand() * 200);
      const baseline = cost("gpt-4o-mini", inTok, 0, out);
      const hit = rand() < 0.31;
      events.push(base({ timestamp: at(), provider: "openai", format: "openai", tag: "search-answers", requestedModel: "gpt-4o-mini", servedModel: "gpt-4o-mini", promptTokens: inTok, cachedTokens: 0, completionTokens: out,
        actualCostUsd: hit ? 0 : r2(baseline), baselineCostUsd: r2(baseline), savingsUsd: hit ? r2(baseline) : 0, optimization: hit ? "cache" : null, endUser: hash(c.id), endUserLabel: c.label, plan: c.plan }));
    }
    // 4) Document extraction (Gemini Pro; a cheaper model is being tested)
    for (let i = 0, n = Math.round(160 * weekday * growth); i < n; i++) {
      const inTok = Math.round(40000 + rand() * 60000), out = Math.round(1500 + rand() * 2500);
      const c = cost("gemini-2.5-pro", inTok, 0, out);
      const ts = at(), taskId = `doc-${d}-${i}`;
      events.push(base({ timestamp: ts, provider: "gemini", format: "openai", tag: "doc-extraction", requestedModel: "gemini-2.5-pro", servedModel: "gemini-2.5-pro", promptTokens: inTok, cachedTokens: 0, completionTokens: out, actualCostUsd: r2(c), baselineCostUsd: r2(c), savingsUsd: 0, optimization: null, taskId, taskType: "document-processing" }));
      const ok = rand() < 0.96;
      outcomes.push({ tenantId: DEMO_ID, taskId, taskType: "document-processing", at: new Date(Date.parse(ts) + 30_000).toISOString(), success: ok, valueUsd: ok ? 1.8 : 0, humanMinutesSaved: ok ? 4 : 0, quality: null, note: null });
    }
    // 5) Nightly reports through the half-price batch service
    for (let i = 0; i < 80; i++) {
      const inTok = Math.round(60000 + rand() * 60000), out = Math.round(3000 + rand() * 4000);
      const full = cost("claude-sonnet-4-5", inTok, 0, out);
      events.push(base({ timestamp: new Date(dayStart + (2 + rand()) * 3600_000).toISOString(), provider: "anthropic", format: "anthropic", tag: "nightly-report", requestedModel: "claude-sonnet-4-5", servedModel: "claude-sonnet-4-5", deferred: true,
        promptTokens: inTok, cachedTokens: 0, completionTokens: out, actualCostUsd: r2(full / 2), baselineCostUsd: r2(full), savingsUsd: r2(full / 2), optimization: "batch" }));
    }
    // 6) Weekly evaluation run, not yet batched (shows up as "could be half price")
    if (dow === 3) for (let i = 0; i < 900; i++) {
      const inTok = Math.round(12000 + rand() * 10000), out = Math.round(300 + rand() * 300);
      const c = cost("gpt-4o", inTok, 0, out);
      events.push(base({ timestamp: new Date(dayStart + (14 + rand() * 2) * 3600_000).toISOString(), provider: "openai", format: "openai", tag: "weekly-eval", requestedModel: "gpt-4o", servedModel: "gpt-4o", promptTokens: inTok, cachedTokens: 0, completionTokens: out, actualCostUsd: r2(c), baselineCostUsd: r2(c), savingsUsd: 0, optimization: null }));
    }
    // 7) Research agent (last week): orchestrator → researchers (sub-agents with tools) → writer → reviewer
    if (d >= 35 - 7) for (let k = 0, n = Math.round(7 * (0.5 + weekday * 0.5)); k < n; k++) {
      const taskId = `run-${d}-${k}`, t0 = dayStart + (8 + rand() * 10) * 3600_000;
      let t = t0;
      const loop = rand() < 0.18, bloat = !loop && rand() < 0.15, injected = rand() < 0.12, rereads = !loop && rand() < 0.25;
      const call = (span, parent, agent, step, model, inTok, out, extra = {}) => {
        const c = cost(model, inTok, 0, out), lat = Math.round(1200 + rand() * 5000);
        events.push(base({ timestamp: new Date(t).toISOString(), latencyMs: lat, provider: model.startsWith("claude") ? "anthropic" : "openai", format: model.startsWith("claude") ? "anthropic" : "openai", tag: "research-agent",
          requestedModel: model, servedModel: model, promptTokens: inTok, cachedTokens: 0, completionTokens: out, actualCostUsd: r2(c), baselineCostUsd: r2(c), savingsUsd: 0, optimization: null,
          taskId, taskType: "market-research", spanId: span, ...(parent ? { parentSpanId: parent } : {}), agent, step, fingerprint: hash(taskId + span + t), ...extra }));
        t += lat + 400;
      };
      call("plan", null, "orchestrator", "Plan the research", "claude-sonnet-4-5", 6000, 1200, { toolCalls: ["delegate", "delegate", "delegate"] });
      const topics = ["Competitors", "Pricing", "Customer reviews", "Regulation"].slice(0, 3 + Math.floor(rand() * 2));
      topics.forEach((topic, i) => {
        const span = `research-${i + 1}`, bad = loop && i === 1;
        let ctxTok = 4000;
        const steps = bad ? 11 : 2 + Math.floor(rand() * 3);
        for (let j = 0; j < steps; j++) {
          const failing = bad && j >= 2;
          ctxTok += bloat && i === 0 ? 9000 + rand() * 6000 : 1500 + rand() * 1500;
          call(span, "plan", "researcher", `Research: ${topic}`, "gpt-4o", Math.round(ctxTok), Math.round(300 + rand() * 400), {
            toolCalls: [j % 2 ? "fetch_page" : "web_search"], ...(j ? { toolResults: 1 } : {}),
            ...(j && rereads ? { toolResultHashes: [[hash(taskId + "src" + (j % 2)), 5500], [hash(taskId + "notes"), 2500]] } : {}),
            ...(injected && i === 2 && j === 1 ? { firewall: { secrets: {}, pii: {}, secretsAction: null, piiAction: null, injection: { override: 1, exfiltration: 1 }, injectionWhere: ["tool"], injectionAction: "logged" } } : {}), ...(failing ? { toolErrors: 1, toolErrorNames: ["fetch_page"], toolCalls: ["fetch_page"], fingerprint: hash(taskId + "loop") } : {}) });
        }
      });
      call("write", "plan", "writer", "Write the report", "claude-sonnet-4-5", Math.round(18000 + rand() * 12000), Math.round(2500 + rand() * 2000));
      call("review", "write", "reviewer", "Check facts and tone", "gpt-4o-mini", Math.round(9000 + rand() * 4000), 600, { toolCalls: ["cite_check"] });
      call("write", "plan", "writer", "Write the report", "claude-sonnet-4-5", Math.round(22000 + rand() * 8000), Math.round(1500 + rand() * 1500), { toolResults: 1 });
      const ok = !loop || rand() < 0.5;
      outcomes.push({ tenantId: DEMO_ID, taskId, taskType: "market-research", at: new Date(t + 30_000).toISOString(), success: ok, valueUsd: ok ? 40 : 0, humanMinutesSaved: ok ? 90 : 0, quality: null, note: null });
    }
    // a runaway agent session, caught by the circuit breaker, 9 days ago
    if (d === 26) {
      const p = people[5];
      for (let i = 0; i < 160; i++) {
        const c = cost("claude-opus-4-7", 90000, 60000, 3000);
        events.push(base({ timestamp: new Date(dayStart + 23 * 3600_000 + i * 12_000).toISOString(), provider: "anthropic", format: "anthropic", tag: "code-agent", requestedModel: "claude-opus-4-7", servedModel: "claude-opus-4-7", promptTokens: 90000, cachedTokens: 60000, completionTokens: 3000,
          actualCostUsd: r2(c), baselineCostUsd: r2(cost("claude-opus-4-7", 90000, 0, 3000)), savingsUsd: r2(cost("claude-opus-4-7", 90000, 0, 3000) - c), optimization: "prompt_cache", personId: p.id, teamId: p.team, sessionKey: `${DEMO_ID}|${p.id}|runaway` }));
      }
      events.push(base({ timestamp: new Date(dayStart + 23 * 3600_000 + 41 * 12_000).toISOString(), status: 429, provider: "anthropic", tag: "code-agent", requestedModel: "claude-opus-4-7", blocked: "session_paused", actualCostUsd: 0, baselineCostUsd: 0, savingsUsd: 0, personId: p.id, teamId: p.team }));
    }
  }
  events.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  const seen = new Set();
  for (const e of events) {
    if (e.taskType !== "code-change" || seen.has(e.taskId)) continue;
    seen.add(e.taskId);
    const merged = rand() < 0.64;
    outcomes.push({ tenantId: DEMO_ID, taskId: e.taskId, taskType: "code-change", at: new Date(Date.parse(e.timestamp) + 3 * 3600_000).toISOString(), success: merged, valueUsd: merged ? 45 : 0, humanMinutesSaved: merged ? 90 : 0, quality: null, note: merged ? "pull request merged" : "not merged" });
  }
  cache = { day: dayKey, events, outcomes, receipts: null };
  return events;
}

function demoRules(now = Date.now()) {
  const iso = (ms) => new Date(ms).toISOString();
  const stats = (shadow, audit) => ({ shadow: { evalSpendUsd: 3.1, referenceCostUsd: 41.2, candidateCostUsd: 2.6, ...shadow }, audit: { evalSpendUsd: 1.4, recent: Array(40).fill(1).map((x, i) => (i % 17 === 3 ? 0 : 1)), ...audit } });
  return [
    { id: "r_demo_route1", tenantId: DEMO_ID, type: "route", match: { model: "gpt-4o", tag: "support-chat" }, target: "gpt-4o-mini", state: "active", estMonthlySavingsUsd: 1180,
      evidence: { reason: "Most support replies are short answers from the help centre" }, stats: stats({ n: 60, passed: 57 }, { n: 412, passed: 399 }),
      samples: [
        { at: iso(now - 2 * 3600_000), passed: true, method: "judge", score: 0.96, request: "How do I export last month's invoices as PDF?", originalModel: "gpt-4o", cheaperModel: "gpt-4o-mini",
          original: "Go to Billing → Invoices, pick the month, then choose Export → PDF. You can also select several invoices and download them as one ZIP file.",
          cheaper: "Open Billing → Invoices, select the month and click Export → PDF. To download several at once, tick them and choose Download as ZIP." },
        { at: iso(now - 7 * 3600_000), passed: true, method: "judge", score: 0.93, request: "Can I change the email address on my account?", originalModel: "gpt-4o", cheaperModel: "gpt-4o-mini",
          original: "Yes. Go to Settings → Profile, edit the email field and confirm the change from the link we send to your new address.",
          cheaper: "Yes: Settings → Profile → Email. We'll send a confirmation link to the new address; the change applies once you click it." }
      ], createdAt: iso(now - 24 * DAY), updatedAt: iso(now - 22 * DAY), history: [{ at: iso(now - 24 * DAY), from: null, to: "proposed", actor: "operator", reason: "created" }, { at: iso(now - 23 * DAY), from: "proposed", to: "shadow", actor: "customer", reason: "Customer approved testing" }, { at: iso(now - 22 * DAY), from: "shadow", to: "active", actor: "customer", reason: "Customer approved after quality tests" }] },
    { id: "r_demo_route2", tenantId: DEMO_ID, type: "route", match: { model: "gemini-2.5-pro", tag: "doc-extraction" }, target: "gemini-2.5-flash", state: "shadow", estMonthlySavingsUsd: 640,
      evidence: { reason: "Structured extraction with a fixed schema" }, stats: stats({ n: 46, passed: 44, referenceCostUsd: 22.4, candidateCostUsd: 5.1 }, { n: 0, passed: 0, recent: [] }),
      samples: [
        { at: iso(now - 3 * 3600_000), passed: true, request: "Extract the fields from this document", original: '{"invoice_no":"INV-20931","total":"4,180.00","currency":"EUR","due":"2026-12-14"}', cheaper: '{"invoice_no":"INV-20931","total":"4,180.00","currency":"EUR","due":"2026-12-14"}', originalModel: "gemini-2.5-pro", cheaperModel: "gemini-2.5-flash", method: "judge", score: null, note: "Identical fields" },
        { at: iso(now - 9 * 3600_000), passed: true, request: "Extract the fields from this document", original: '{"party":"Orbit Freight Ltd","term_months":24,"notice_days":60}', cheaper: '{"party":"Orbit Freight Ltd.","term_months":24,"notice_days":60}', originalModel: "gemini-2.5-pro", cheaperModel: "gemini-2.5-flash", method: "judge", score: null, note: "Same meaning (punctuation only)" },
        { at: iso(now - 20 * 3600_000), passed: false, request: "Extract the fields from this document", original: '{"line_items":7,"tax":"19%"}', cheaper: '{"line_items":6,"tax":"19%"}', originalModel: "gemini-2.5-pro", cheaperModel: "gemini-2.5-flash", method: "judge", score: null, note: "Missed one line item on a scanned page" }
      ], createdAt: iso(now - 5 * DAY), updatedAt: iso(now - 4 * DAY), history: [{ at: iso(now - 5 * DAY), from: null, to: "proposed", actor: "operator", reason: "created" }, { at: iso(now - 4 * DAY), from: "proposed", to: "shadow", actor: "customer", reason: "Customer approved testing" }] },
    { id: "r_demo_cache1", tenantId: DEMO_ID, type: "cache", match: { model: "gpt-4o-mini", tag: "search-answers" }, target: null, state: "active", estMonthlySavingsUsd: 210,
      evidence: { reason: "31% of search questions repeat word for word within a day" }, stats: stats({ n: 0, passed: 0 }, { n: 0, passed: 0, recent: [] }), samples: [], createdAt: iso(now - 30 * DAY), updatedAt: iso(now - 30 * DAY), history: [] },
    { id: "r_demo_sem1", tenantId: DEMO_ID, type: "semantic", match: { model: "gpt-4o", tag: "billing-support" }, target: null, state: "shadow", estMonthlySavingsUsd: 380,
      evidence: { startedBy: "customer" }, stats: stats({ n: 27, passed: 26, referenceCostUsd: 3.9, candidateCostUsd: 0 }, { n: 0, passed: 0, recent: [] }), samples: [], createdAt: iso(now - 3 * DAY), updatedAt: iso(now - 3 * DAY),
      history: [{ at: iso(now - 3 * DAY), from: null, to: "proposed", actor: "customer", reason: "created" }, { at: iso(now - 3 * DAY), from: "proposed", to: "shadow", actor: "customer", reason: "Customer started testing similar-question reuse" }] },
    { id: "r_demo_route3", tenantId: DEMO_ID, type: "route", match: { model: "claude-opus-4-7", tag: "code-agent" }, target: "claude-sonnet-4-5", state: "proposed", estMonthlySavingsUsd: 2350,
      evidence: { reason: "Short edits and test runs on the top model: 61% of Opus calls are under 2,000 output tokens" }, stats: stats({ n: 0, passed: 0, referenceCostUsd: 0, candidateCostUsd: 0, evalSpendUsd: 0 }, { n: 0, passed: 0, recent: [] }), samples: [], createdAt: iso(now - 1 * DAY), updatedAt: iso(now - 1 * DAY), history: [] }
  ];
}

function demoInvoices(now = Date.now()) {
  const m = (k) => { const d = new Date(now); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - k); return d.toISOString().slice(0, 7); };
  return [
    { id: "inv_demo_2", tenantId: DEMO_ID, period: m(2), status: "paid", savingsUsd: 3120.4, feeUsd: 624.08, baseFeeUsd: 0, usageUsd: 0, totalUsd: 684.08, seats: 12, seatPriceUsd: 5, seatsUsd: 60, createdAt: new Date(now - 40 * DAY).toISOString(), payment: { paidAt: new Date(now - 38 * DAY).toISOString() } },
    { id: "inv_demo_1", tenantId: DEMO_ID, period: m(1), status: "paid", savingsUsd: 4486.9, feeUsd: 897.38, baseFeeUsd: 0, usageUsd: 0, totalUsd: 957.38, seats: 12, seatPriceUsd: 5, seatsUsd: 60, createdAt: new Date(now - 10 * DAY).toISOString(), payment: { paidAt: new Date(now - 8 * DAY).toISOString() } }
  ];
}

/**
 * A view of the app's context for the demo account: sample events, a meter built from them,
 * sample rules and invoices, one paused agent session. Everything else is the real context.
 */
export function demoContext(ctx, sandboxId = null) {
  const events = demoEvents();
  if (meterCache.events !== events) { const mt = new SpendMeter(); for (const e of events) mt.add(e); meterCache = { events, meter: mt }; }
  const meter = meterCache.meter;
  const breaker = new Breaker();
  breaker.pause(`${DEMO_ID}|p_demo0005|sess-demo`, 60, "spent $41.80 in 10 minutes (limit $25)");
  breaker.state(`${DEMO_ID}|p_demo0005|sess-demo`).label = "session 7c1e92aa";
  const rules = demoRules();
  const tenant = ctx.tenants.get(DEMO_ID);
  if (tenant?.org) {                                    // ROI data, as if GitHub had been synced today
    const period = new Date().toISOString().slice(0, 7);
    const byLogin = { "amara-o": 6, linz: 19, "tobi-a": 23, saram: 11, druiz: 9, "chidi-e": 17, hanas: 12, kofib: 4, meit: 5, omarh: 14 };
    tenant.org.roi = { [period]: { at: new Date().toISOString(), errors: {}, github: { byLogin: { ...byLogin, "ci-bot": 31 }, total: Object.values(byLogin).reduce((a, b) => a + b, 0) + 31 } } };
  }
  const receipts = demoReceipts(ctx, tenant, rules);
  if (!events.walletMarked) {                           // the search feature runs on managed models, paid from the wallet
    for (const e of events) {
      if (e.status !== 200 || !(e.tag === "search-answers" || e.tag === "doc-extraction")) continue;
      if (e.tag === "search-answers") e.requestedModel = "wz/fast";
      e.keySource = "wastezero"; e.walletUsd = Math.round(e.actualCostUsd * 1.05 * 1e6) / 1e6;
    }
    events.walletMarked = true;
  }
  if (tenant) {
    tenant.wallet = { enabled: true, balanceUsd: 412.37, autoTopUp: { enabled: true, belowUsd: 100, amountUsd: 500 }, lowAlertUsd: 150, lastTopUpAt: new Date(Date.now() - 9 * DAY).toISOString() };
    tenant.billing = { ...(tenant.billing || {}), status: "card_on_file", cardBrand: "visa", cardLast4: "4242" };
    const iso = (d) => new Date(Date.now() - d * DAY).toISOString();
    tenant.org.vendors = { cursor: { key: { hint: "…k9Qe" } }, copilot: { org: "northwind", token: { hint: "…a1F2" } }, openai: { key: { hint: "…admin" } }, anthropic: { key: { hint: "…admin" } } };
    tenant.org.vendorSync = { at: iso(0.2), errors: {},
      cursor: { seats: [...PEOPLE.slice(0, 10).map(([email], i) => ({ who: email, role: i === 0 ? "owner" : "member", lastActiveAt: [7, 9].includes(i) ? (i === 7 ? iso(41) : null) : iso(i % 3) })),
        { who: "contractor.felix@northwind.example", role: "member", lastActiveAt: iso(64) }, { who: "intern2025@northwind.example", role: "member", lastActiveAt: null }] },
      copilot: { seats: PEOPLE.slice(0, 10).filter((p) => p[5]).map(([, , , , , gh], i) => ({ who: gh, plan: "business", lastActiveAt: [3, 8].includes(i) ? iso(52) : iso(1 + (i % 4)), since: iso(200), cancelling: false })) },
      openai: { spend30dUsd: 2140.55 }, anthropic: { spend30dUsd: 3988.2, claudeCode: [{ who: "tobi@northwind.example", sessions: 61, costUsd: 212.4 }, { who: "key:ops-bot", sessions: 140, costUsd: 388 }, { who: "nkem@northwind.example", sessions: 23, costUsd: 96.1 }, { who: "felix.c@agency.example", sessions: 9, costUsd: 31.75 }] } };
    tenant.policy.autoModels = { "*": "wz/balanced", "search-answers": "wz/fast", "contract-review": "wz/best" };
  }
  const ledger = [
    { at: new Date(Date.now() - 9 * DAY).toISOString(), tenantId: DEMO_ID, type: "topup", amountUsd: 500, balanceUsd: 655.12, by: "auto" },
    { at: new Date(Date.now() - 31 * DAY).toISOString(), tenantId: DEMO_ID, type: "topup", amountUsd: 500, balanceUsd: 538.4, by: "auto" },
    { at: new Date(Date.now() - 34 * DAY).toISOString(), tenantId: DEMO_ID, type: "topup", amountUsd: 250, balanceUsd: 250, by: "customer" }
  ];
  const shared = {
    wallet: { add: async () => null, forTenant: async () => ledger, log: { all: async () => ledger } },
    demo: true, receipts,
    events: { all: async () => events, query: async (fn, limit) => events.filter(fn).slice(0, limit) },
    meter, breaker,
    rules: { forTenant: (id) => (id === DEMO_ID ? rules : []), get: (id) => rules.find((r) => r.id === id) || null, list: (fn = () => true) => rules.filter(fn) },
    invoices: { all: async () => demoInvoices() },
    payments: { enabled: true }
  };
  if (!sandboxId || !tenant) return Object.assign(Object.create(ctx), shared);
  return Object.assign(Object.create(ctx), shared, sandbox(sandboxId, { tenant, rules, ledger, breaker, config: ctx.config }));
}

// ---- Playable demo: every visitor gets a private copy that lives in memory for 30 minutes ----
const SANDBOX_TTL = 30 * 60_000, SANDBOX_MAX = 300;
const sandboxes = new Map();
export const newSandboxId = () => randomBytes(12).toString("hex");
export const validSandboxId = (id) => typeof id === "string" && /^[a-f0-9]{24}$/.test(id);
export function resetSandbox(id) { sandboxes.delete(id); }

function sandbox(id, base) {
  const now = Date.now();
  for (const [k, v] of sandboxes) if (now - v.at > SANDBOX_TTL) sandboxes.delete(k);
  let sb = sandboxes.get(id);
  if (!sb) {
    while (sandboxes.size >= SANDBOX_MAX) sandboxes.delete(sandboxes.keys().next().value);
    const tenants = Object.create(Tenants.prototype);
    tenants.doc = { data: { tenants: [structuredClone(base.tenant)] }, save: async () => {} };
    const rules = Object.create(Rules.prototype);
    rules.doc = { data: { rules: structuredClone(base.rules) }, save: async () => {} };
    const breaker = new Breaker();
    for (const [k, v] of base.breaker.sessions) breaker.sessions.set(k, structuredClone(v));
    const ledger = structuredClone(base.ledger), audit = [];
    sb = { at: now, tenants, rules, breaker, ledger, audit };
    sandboxes.set(id, sb);
  }
  sb.at = now;
  const nothing = async () => null;
  return {
    sandboxId: id, tenants: sb.tenants, rules: sb.rules, breaker: sb.breaker,
    wallet: { add: async (e) => { const x = { at: new Date().toISOString(), ...e }; sb.ledger.unshift(x); return x; }, forTenant: async () => sb.ledger, log: { all: async () => sb.ledger } },
    audit: { add: async (e) => { sb.audit.push(e); if (sb.audit.length > 200) sb.audit.shift(); }, query: async (fn, limit = 100) => sb.audit.filter(fn).slice(-limit).reverse(), all: async () => sb.audit },
    // Nothing a visitor does here can reach the outside world.
    outbox: { add: nothing, all: async () => [], query: async () => [] }, mailer: { send: nothing, enabled: false },
    payments: { enabled: true, charge: async () => ({ status: "paid", providerRef: "demo" }) },
    config: { ...base.config, telegram: {}, escalationWebhookUrl: null }
  };
}

/** Changes a visitor can't make even in their own copy: they'd need real cards, keys or third-party accounts. */
export function sandboxBlocked(api, method) {
  if (method === "GET") return null;
  if (api === "/card-link") return "Adding a card is switched off in the demo. Everything else works: try topping up the wallet.";
  if (api === "/keys" || api.startsWith("/keys/")) return "API keys are switched off in the demo. Create a free account to get a real key.";
  if (api === "/teams/provider-keys" || api === "/insights/integrations" || api === "/insights/roi/sync" || api.startsWith("/subscriptions/")) return "Connecting real accounts is switched off in the demo.";
  if (api === "/teams/invite-all" || /\/share$/.test(api)) return "Emails and share links are switched off in the demo.";
  return null;
}

export const DEMO_READ_ONLY = "This is the live demo with sample data, so changes are switched off. Create a free account to try it on your own traffic.";

/** Receipts for the demo: the last week's finished tasks, sealed in memory (never written to disk). */
function demoReceipts(ctx, tenant, rules) {
  demoEvents();
  if (cache.receipts) return cache.receipts;
  const store = { outcomes: { all: async () => cache.outcomes }, receipts: { list: [], all: async () => store.receipts.list, add: async (r) => { store.receipts.list.push(r); } }, last: new Map() };
  cache.receipts = store;
  const since = Date.now() - 7 * DAY;
  const tasks = tasksFrom(cache.events, DEMO_ID, { since });
  const outs = new Map(cache.outcomes.map((o) => [o.taskId, o]));
  const list = [...tasks.values()].filter((t) => outs.has(t.taskId)).sort((a, b) => a.events.at(-1).timestamp.localeCompare(b.events.at(-1).timestamp)).slice(-400);
  let prev = null;
  for (const t of list) {
    const o = outs.get(t.taskId);
    prev = sealWith(ctx.config, buildReceipt(tenant, t, o, rules), prev, o.at);
    store.receipts.list.push(prev);
  }
  store.last.set(DEMO_ID, prev);
  return store;
}
