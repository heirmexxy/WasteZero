import { createHash, createHmac, randomBytes } from "node:crypto";
import { JsonlLog } from "./store.js";

/**
 * Tasks, outcomes and the AI Cost Receipt.
 *
 * A task is one piece of business work (a support conversation resolved, a code change, a
 * document processed) that may take many AI calls. Calls are grouped by X-WasteZero-Task
 * (any id the customer chooses) and labelled by X-WasteZero-Task-Type (e.g. support-resolution).
 *
 * The customer reports how it ended: POST /v1/outcomes { task_id, success, value_usd?,
 * human_minutes_saved?, quality?, note? }. That makes "cost per successful outcome" possible.
 *
 * A receipt is the economic record of one task: every call with its cost, what it would have cost,
 * the verified saving and how it was made, the outcome, and an audit trail. Receipts are sealed
 * when the outcome arrives (or after a day without one): each sealed receipt carries the hash of
 * the previous one for that customer (a chain) and an HMAC signature, so any later edit or
 * deletion is detectable. Only values are recorded, never prompts or answers.
 */

const r6 = (n) => Math.round(n * 1e6) / 1e6;
const r2 = (n) => Math.round(n * 100) / 100;
export const sanitizeTaskId = (v) => { const s = String(v || "").trim().slice(0, 100); return /^[\w.:\/#@+-]{1,100}$/.test(s) ? s : null; };
export const sanitizeTaskType = (v) => { const s = String(v || "").trim().toLowerCase().slice(0, 60).replace(/[^a-z0-9._-]+/g, "-").replace(/^-|-$/g, ""); return s || null; };

/** Canonical JSON (sorted keys) so the hash doesn't depend on key order. */
export function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`;
  return JSON.stringify(v);
}
const sha = (s) => createHash("sha256").update(s).digest("hex");
const signingKey = (config) => createHash("sha256").update("wastezero-receipts:" + (config.signingSecret || config.adminKey || "")).digest();

export class ReceiptStore {
  constructor(outcomesFile, receiptsFile) { this.outcomes = new JsonlLog(outcomesFile); this.receipts = new JsonlLog(receiptsFile); this.last = new Map(); }
  async init() {
    for (const r of await this.receipts.all()) this.last.set(r.tenantId, r);
  }
}

/** Record an outcome (the latest report for a task wins). */
export async function recordOutcome(ctx, tenant, input) {
  const taskId = sanitizeTaskId(input.task_id ?? input.taskId);
  if (!taskId) throw new Error("task_id is required (letters, digits and . _ - : / # @ +, up to 100 characters)");
  if (typeof input.success !== "boolean") throw new Error("success must be true or false");
  const num = (v, name, max) => { if (v == null || v === "") return null; const n = Number(v); if (!Number.isFinite(n) || n < 0 || n > max) throw new Error(`${name} must be a number from 0 to ${max}`); return n; };
  const o = {
    tenantId: tenant.id, taskId, at: new Date().toISOString(), success: input.success,
    valueUsd: num(input.value_usd ?? input.valueUsd, "value_usd", 1e7), humanMinutesSaved: num(input.human_minutes_saved ?? input.humanMinutesSaved, "human_minutes_saved", 1e6),
    quality: num(input.quality, "quality", 1), taskType: sanitizeTaskType(input.task_type ?? input.taskType), note: String(input.note || "").slice(0, 300) || null
  };
  await ctx.receipts.outcomes.add(o);
  return o;
}

/** Group a customer's events into tasks. */
export function tasksFrom(events, tenantId, { since = 0 } = {}) {
  const tasks = new Map();
  for (const e of events) {
    if (e.tenantId !== tenantId || !e.taskId || Date.parse(e.timestamp) < since) continue;
    let t = tasks.get(e.taskId);
    if (!t) { t = { taskId: e.taskId, taskType: e.taskType || null, events: [] }; tasks.set(e.taskId, t); }
    if (!t.taskType && e.taskType) t.taskType = e.taskType;
    t.events.push(e);
  }
  return tasks;
}

export async function outcomesFor(ctx, tenantId) {
  const map = new Map();
  for (const o of await ctx.receipts.outcomes.all()) if (o.tenantId === tenantId) map.set(o.taskId, o);
  return map;
}

const METHOD = { cache: "Reused answer", route: "Cheaper model (tested)", prompt_cache: "Prompt caching", batch: "Half-price batch", offer: "Cheapest provider" };

/** Build the receipt for one task (not yet sealed). */
export function buildReceipt(tenant, task, outcome, rules = []) {
  const ev = task.events.slice().sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  const lines = ev.map((e, i) => ({
    n: i + 1, at: e.timestamp, provider: e.provider || null, requestedModel: e.requestedModel || e.model || null, servedModel: e.servedModel || e.requestedModel || null,
    promptTokens: e.promptTokens || 0, cachedTokens: e.cachedTokens || 0, completionTokens: e.completionTokens || 0,
    actualUsd: r6(e.actualCostUsd || 0), baselineUsd: r6(e.baselineCostUsd || e.actualCostUsd || 0),
    // A budget-forced switch to a cheaper model is policy, not optimisation: never counted as a saving.
    savingUsd: e.budgetFallbackFrom ? 0 : r6(Math.max(0, e.savingsUsd || 0)), method: e.budgetFallbackFrom ? "Budget limit (not a saving)" : METHOD[e.optimization] || null,
    status: e.status, latencyMs: e.latencyMs ?? null, overheadMs: e.overheadMs ?? null, blocked: e.blocked || null
  }));
  const actual = lines.reduce((a, l) => a + l.actualUsd, 0);
  const baseline = lines.reduce((a, l) => a + l.baselineUsd, 0);
  const saved = lines.reduce((a, l) => a + l.savingUsd, 0);
  const excluded = ev.filter((e) => e.budgetFallbackFrom).reduce((a, e) => a + Math.max(0, (e.baselineCostUsd || 0) - (e.actualCostUsd || 0)), 0);
  const methods = [...new Set(lines.map((l) => l.method).filter(Boolean))];
  const usedRules = rules.filter((r) => r.type === "route" && ev.some((e) => e.optimization === "route" && (e.servedModel === r.target) && (!r.match.tag || r.match.tag === e.tag)));
  const quality = usedRules.length ? usedRules.map((r) => ({ ruleId: r.id, change: `${r.match.model} → ${r.target}`, testedSamples: r.stats?.shadow?.n || 0, testPassRate: r.stats?.shadow?.n ? r6(r.stats.shadow.passed / r.stats.shadow.n) : null,
    liveChecks: r.stats?.audit?.n || 0, livePassRate: r.stats?.audit?.n ? r6(r.stats.audit.passed / r.stats.audit.n) : null, autoRollback: true })) : [];
  const start = ev[0]?.timestamp, end = ev.at(-1)?.timestamp;
  const value = outcome?.valueUsd ?? null;
  const models = [...new Set(lines.map((l) => l.servedModel).filter(Boolean))];
  return {
    object: "wastezero.receipt", version: 1,
    taskId: task.taskId, taskType: task.taskType || outcome?.taskType || null, tenantId: tenant.id,
    feature: ev[0]?.tag || null, person: ev.find((e) => e.personId)?.personId || null, team: ev.find((e) => e.teamId)?.teamId || null,
    customer: ev.find((e) => e.endUserLabel)?.endUserLabel || (ev.find((e) => e.endUser) ? "customer " + ev.find((e) => e.endUser).endUser.slice(0, 8) : null),
    startedAt: start || null, endedAt: end || null, durationMs: start && end ? Date.parse(end) - Date.parse(start) + (ev.at(-1).latencyMs || 0) : null,
    calls: lines.length, models,
    totals: { actualUsd: r6(actual), baselineUsd: r6(baseline), verifiedSavingUsd: r6(saved), excludedFromSavingsUsd: r6(excluded), savingPct: baseline > 0 ? r6(saved / baseline) : 0 },
    methods, quality,
    outcome: outcome ? { reported: true, success: outcome.success, valueUsd: value, humanMinutesSaved: outcome.humanMinutesSaved, quality: outcome.quality, note: outcome.note, reportedAt: outcome.at } : { reported: false },
    economics: value != null ? { netValueUsd: r6(value - actual), returnOnAiSpend: actual > 0 ? r2(value / actual) : null } : null,
    lines
  };
}

/** Seal a receipt: number it, chain it to the previous one for this customer, sign it. */
export function sealWith(config, receipt, prev, issuedAt = new Date().toISOString()) {
  const seq = (prev?.seq || 0) + 1;
  const sealed = { ...receipt, id: `WZR-${receipt.tenantId.slice(-4).toUpperCase()}-${String(seq).padStart(6, "0")}`, seq, issuedAt, prevHash: prev?.hash || null };
  sealed.hash = sha(canonical({ ...sealed, hash: undefined, signature: undefined }));
  sealed.signature = createHmac("sha256", signingKey(config)).update(sealed.hash).digest("hex");
  return sealed;
}

export async function sealReceipt(ctx, receipt) {
  const sealed = sealWith(ctx.config, receipt, ctx.receipts.last.get(receipt.tenantId));
  await ctx.receipts.receipts.add(sealed);
  ctx.receipts.last.set(sealed.tenantId, sealed);
  return sealed;
}

/** Check one receipt and its link to the previous one. */
export function verifyReceipt(config, receipt, prev = null) {
  const hash = sha(canonical({ ...receipt, hash: undefined, signature: undefined }));
  const hashOk = hash === receipt.hash;
  const sigOk = createHmac("sha256", signingKey(config)).update(receipt.hash || "").digest("hex") === receipt.signature;
  const chainOk = prev ? receipt.prevHash === prev.hash : receipt.seq === 1 ? receipt.prevHash === null : null;
  return { valid: hashOk && sigOk && chainOk !== false, hashOk, signatureOk: sigOk, chainOk };
}

/** Check a customer's whole chain: every receipt intact, none missing or reordered. */
export function verifyChain(config, receipts) {
  let prev = null, bad = [];
  for (const r of receipts.slice().sort((a, b) => a.seq - b.seq)) {
    const v = verifyReceipt(config, r, prev);
    // Every receipt intact, numbered without gaps from 1: a deleted or reordered receipt shows up.
    if (!v.valid || (prev ? r.seq !== prev.seq + 1 : r.seq !== 1)) bad.push(r.id);
    prev = r;
  }
  return { receipts: receipts.length, valid: bad.length === 0, broken: bad };
}

export async function sealedReceipts(ctx, tenantId) {
  return (await ctx.receipts.receipts.all()).filter((r) => r.tenantId === tenantId);
}

/**
 * Seal receipts for tasks that have an outcome, or that went quiet a day ago without one.
 * Run by the operator, and right after an outcome is reported.
 */
export async function sealDue(ctx, now = Date.now()) {
  let n = 0;
  const events = await ctx.events.all();
  const sealedIds = new Set((await ctx.receipts.receipts.all()).map((r) => `${r.tenantId}|${r.taskId}`));
  for (const tenant of ctx.tenants.listCustomers()) {
    const tasks = tasksFrom(events, tenant.id, { since: now - 45 * 86400_000 });
    if (!tasks.size) continue;
    const outcomes = await outcomesFor(ctx, tenant.id);
    const rules = ctx.rules.forTenant(tenant.id);
    for (const t of tasks.values()) {
      if (sealedIds.has(`${tenant.id}|${t.taskId}`)) continue;
      const out = outcomes.get(t.taskId);
      const last = Date.parse(t.events.at(-1).timestamp);
      if (!out && now - last < 24 * 3600_000) continue;
      await sealReceipt(ctx, buildReceipt(tenant, t, out || null, rules));
      n++;
    }
  }
  return n;
}

/** Cost per successful outcome, by task type, and by task type × model, with suggestions. */
export function unitEconomics(tenant, events, outcomes, { days = 30, now = Date.now() } = {}) {
  const tasks = tasksFrom(events, tenant.id, { since: now - days * 86400_000 });
  const types = new Map(), mix = new Map();
  for (const t of tasks.values()) {
    const o = outcomes.get(t.taskId);
    const type = t.taskType || o?.taskType || "(no type)";
    const cost = t.events.reduce((a, e) => a + (e.actualCostUsd || 0), 0);
    const without = t.events.reduce((a, e) => a + (e.baselineCostUsd || e.actualCostUsd || 0), 0);
    const dur = Date.parse(t.events.at(-1).timestamp) - Date.parse(t.events[0].timestamp) + (t.events.at(-1).latencyMs || 0);
    const x = types.get(type) || { taskType: type, tasks: 0, reported: 0, successes: 0, costUsd: 0, withoutUsd: 0, valueUsd: 0, minutesSaved: 0, durations: [], calls: 0 };
    x.tasks++; x.costUsd += cost; x.withoutUsd += without; x.calls += t.events.length; x.durations.push(dur);
    if (o) { x.reported++; if (o.success) x.successes++; x.valueUsd += o.success ? (o.valueUsd || 0) : 0; x.minutesSaved += o.success ? (o.humanMinutesSaved || 0) : 0; }
    types.set(type, x);
    const model = mainModel(t.events);
    const k = `${type}|${model}`;
    const y = mix.get(k) || { taskType: type, model, tasks: 0, reported: 0, successes: 0, costUsd: 0 };
    y.tasks++; y.costUsd += cost; if (o) { y.reported++; if (o.success) y.successes++; }
    mix.set(k, y);
  }
  const rows = [...types.values()].map((x) => {
    const sr = x.reported ? x.successes / x.reported : null;
    const durs = x.durations.sort((a, b) => a - b);
    return { taskType: x.taskType, tasks: x.tasks, reported: x.reported, successes: x.successes, successRate: sr != null ? r6(sr) : null,
      costUsd: r2(x.costUsd), withoutWasteZeroUsd: r2(x.withoutUsd), costPerTaskUsd: r6(x.costUsd / x.tasks),
      costPerSuccessUsd: x.successes ? r6(x.costUsd * (x.reported / x.tasks) / x.successes) : null,
      valueUsd: r2(x.valueUsd), netValueUsd: r2(x.valueUsd - x.costUsd * (x.reported / Math.max(1, x.tasks))), returnOnAiSpend: x.costUsd > 0 && x.valueUsd > 0 ? r2(x.valueUsd / (x.costUsd * (x.reported / x.tasks))) : null,
      hoursSaved: r2(x.minutesSaved / 60), callsPerTask: r2(x.calls / x.tasks), medianDurationMs: durs[Math.floor(durs.length / 2)] || null };
  }).sort((a, b) => b.costUsd - a.costUsd);
  const byModel = [...mix.values()].map((y) => ({ ...y, costUsd: r2(y.costUsd), successRate: y.reported ? r6(y.successes / y.reported) : null, costPerSuccessUsd: y.successes ? r6(y.costUsd * (y.reported / y.tasks) / y.successes) : null }));
  const suggestions = [];
  for (const type of new Set(byModel.map((b) => b.taskType))) {
    const opts = byModel.filter((b) => b.taskType === type && b.reported >= 20 && b.costPerSuccessUsd != null).sort((a, b) => a.costPerSuccessUsd - b.costPerSuccessUsd);
    if (opts.length < 2) continue;
    const cheap = opts[0], dear = opts.at(-1);
    if (cheap.successRate >= dear.successRate - 0.03 && dear.costPerSuccessUsd > cheap.costPerSuccessUsd * 1.3) {
      suggestions.push({ taskType: type, from: dear.model, to: cheap.model, fromCostPerSuccess: dear.costPerSuccessUsd, toCostPerSuccess: cheap.costPerSuccessUsd,
        text: `${type}: tasks on ${cheap.model} succeed about as often (${Math.round(cheap.successRate * 100)}% vs ${Math.round(dear.successRate * 100)}%) at $${cheap.costPerSuccessUsd.toFixed(3)} per success instead of $${dear.costPerSuccessUsd.toFixed(3)} on ${dear.model}. Test moving more of this work to ${cheap.model}.` });
    }
  }
  return { days, taskTypes: rows, byModel, suggestions, tasksTotal: tasks.size };
}

function mainModel(events) {
  const c = {};
  for (const e of events) { const m = e.servedModel || e.requestedModel || "?"; c[m] = (c[m] || 0) + (e.actualCostUsd || 0); }
  return Object.entries(c).sort((a, b) => b[1] - a[1])[0]?.[0] || "?";
}

/** Shareable link for finance: read-only view of one sealed receipt, valid 30 days. */
export function shareToken(config, signToken, receipt) { return signToken(config, { k: "rc", t: receipt.tenantId, r: receipt.id }, 30 * 86400); }

/** Accounting-friendly CSV: one row per sealed receipt. */
export function receiptsCsv(receipts, tenant) {
  const people = new Map((tenant.org?.people || []).map((p) => [p.id, p.email]));
  const teams = new Map((tenant.org?.teams || []).map((t) => [t.id, t.name]));
  const cols = ["receipt_id", "issued_at", "task_id", "task_type", "feature", "cost_centre", "person", "customer", "calls", "models", "ai_cost_usd", "cost_without_wastezero_usd", "verified_saving_usd", "saving_methods", "outcome", "value_usd", "net_value_usd", "hash"];
  const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const rows = receipts.map((r) => [r.id, r.issuedAt, r.taskId, r.taskType, r.feature, teams.get(r.team) || r.team || "", tenant.org?.settings?.privacyMode ? "" : people.get(r.person) || "", r.customer, r.calls, r.models.join(" "),
    r.totals.actualUsd, r.totals.baselineUsd, r.totals.verifiedSavingUsd, r.methods.join("; "), r.outcome.reported ? (r.outcome.success ? "success" : "failed") : "not reported", r.outcome.valueUsd ?? "", r.economics?.netValueUsd ?? "", r.hash].map(q).join(","));
  return [cols.join(","), ...rows].join("\n") + "\n";
}

export const newTaskId = () => "task_" + randomBytes(8).toString("hex");

/** Seal one task's receipt now (after its outcome is reported). Returns the receipt, or null. */
export async function sealTask(ctx, tenant, taskId) {
  const existing = (await ctx.receipts.receipts.all()).find((r) => r.tenantId === tenant.id && r.taskId === taskId);
  if (existing) return existing;
  const task = tasksFrom(await ctx.events.all(), tenant.id).get(taskId);
  if (!task) return null;
  const out = (await outcomesFor(ctx, tenant.id)).get(taskId) || null;
  return sealReceipt(ctx, buildReceipt(tenant, task, out, ctx.rules.forTenant(tenant.id)));
}

/**
 * Before and after a change (a new tool, model, prompt or workflow) for one kind of task: cost per
 * task, cost per success, calls and tokens per task, success rate. Equal windows either side of the
 * change date; the change day itself is left out. A neutral way to check claims like "this tool
 * cuts our agent costs".
 */
export function compareAround(tenant, events, outcomes, { taskType, changeAt, days = 14, now = Date.now() }) {
  const change = Date.parse(changeAt);
  if (!Number.isFinite(change)) throw new Error("Pick the date of the change");
  const span = Math.max(1, Math.min(90, Number(days) || 14)) * 86400_000;
  const all = tasksFrom(events, tenant.id, { since: change - span });
  const side = (from, to) => {
    const x = { tasks: 0, reported: 0, successes: 0, costUsd: 0, calls: 0, tokens: 0 };
    for (const t of all.values()) {
      const at = Date.parse(t.events[0].timestamp);
      if (at < from || at >= to) continue;
      const o = outcomes.get(t.taskId);
      if (taskType && (t.taskType || o?.taskType) !== taskType) continue;
      x.tasks++; x.calls += t.events.length;
      x.costUsd += t.events.reduce((a, e) => a + (e.actualCostUsd || 0), 0);
      x.tokens += t.events.reduce((a, e) => a + (e.promptTokens || 0) + (e.completionTokens || 0), 0);
      if (o) { x.reported++; if (o.success) x.successes++; }
    }
    return { tasks: x.tasks, costUsd: r2(x.costUsd), costPerTaskUsd: x.tasks ? r6(x.costUsd / x.tasks) : null,
      costPerSuccessUsd: x.successes ? r6(x.costUsd * (x.reported / x.tasks) / x.successes) : null,
      successRate: x.reported ? r6(x.successes / x.reported) : null, callsPerTask: x.tasks ? r2(x.calls / x.tasks) : null, tokensPerTask: x.tasks ? Math.round(x.tokens / x.tasks) : null };
  };
  const dayStart = Math.floor(change / 86400_000) * 86400_000;
  const before = side(dayStart - span, dayStart), after = side(dayStart + 86400_000, Math.min(now, dayStart + 86400_000 + span));
  const pct = (a, b) => (a != null && b != null && a > 0 ? Math.round(((b - a) / a) * 1000) / 10 : null);
  const enough = before.tasks >= 20 && after.tasks >= 20;
  return { taskType: taskType || null, changeAt: new Date(dayStart).toISOString().slice(0, 10), days: span / 86400_000, before, after, enough,
    change: { costPerTaskPct: pct(before.costPerTaskUsd, after.costPerTaskUsd), costPerSuccessPct: pct(before.costPerSuccessUsd, after.costPerSuccessUsd), tokensPerTaskPct: pct(before.tokensPerTask, after.tokensPerTask),
      successRatePts: before.successRate != null && after.successRate != null ? Math.round((after.successRate - before.successRate) * 1000) / 10 : null },
    note: enough ? null : "Fewer than 20 tasks on one side: treat this as an early signal, not a result." };
}
